-- ============================================================================
-- 0012_english_error_codes.sql – database errors as codes, user language
-- Decision 2026-12-21: code and database in English, the UI in several languages.
--
--   * Functions raise short codes (e.g. 'event_not_found') instead of Swedish
--     sentences; the app translates the code into the user's language
--     (packages/shared/src/i18n). The database never stores translated text.
--   * The functions below are the latest definitions from 0001–0011 (whose
--     comments and messages were translated in place), re-applied so that an
--     existing database gets the codes.
--   * user_preferences.locale: the user's chosen UI language (NULL = browser).
-- ============================================================================

alter table public.user_preferences
    add column locale text check (locale in ('sv', 'en'));
grant update (locale) on public.user_preferences to authenticated;

-- from 0001_core.sql
create or replace function public.current_region()
returns text language plpgsql stable security definer set search_path = public as $$
declare
    v text;
begin
    select region into v from region_config;
    if v is null then
        raise exception 'region_config has no row – run insert into region_config for this project';
    end if;
    return v;
end $$;

-- from 0001_core.sql
create or replace function public.enforce_org_region()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.data_region <> current_region() then
        raise exception 'organization belongs to % but this database is %', new.data_region, current_region();
    end if;
    return new;
end $$;

-- from 0001_core.sql
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_org uuid;
    v_name text := coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1));
begin
    insert into organizations (name, slug, org_type, plan_tier)
    values (coalesce(v_name, 'Workspace'), 'u-' || replace(new.id::text, '-', ''), 'personal', 'free')
    returning id into v_org;

    insert into organization_members (org_id, user_id, role) values (v_org, new.id, 'owner');
    insert into user_preferences (user_id, display_name) values (new.id, v_name);

    if new.email is not null then
        insert into user_identities (user_id, email, label, identity_type, is_verified)
        values (new.id, lower(new.email), lower(new.email), 'personal', new.email_confirmed_at is not null)
        on conflict do nothing;
    end if;
    return new;
end $$;

-- from 0002_cases_and_access.sql
create or replace function public.cases_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    p cases%rowtype;
begin
    if new.parent_case_id is null then
        new.root_case_id := new.id;
        new.ancestor_ids := '{}';
        new.depth := 0;
        new.access_mode := coalesce(new.access_mode, 'inherit');
    else
        select * into p from cases where id = new.parent_case_id for share;
        if not found then
            raise exception 'parent_case_not_found';
        end if;
        -- A subcase always has the same owner organization (and region) as its parent.
        new.owner_org_id := p.owner_org_id;
        new.root_case_id := p.root_case_id;
        new.ancestor_ids := p.ancestor_ids || p.id;
        new.depth := p.depth + 1;
        new.access_mode := coalesce(new.access_mode, p.child_access_default);
        if new.depth > 5 then
            raise exception 'case_tree_too_deep';
        end if;
        if new.kind = 'project' and p.kind <> 'project' then
            raise exception 'project_must_be_top_or_under_project';
        end if;
    end if;

    if new.status = 'closed' then
        new.closed_at := coalesce(new.closed_at, now());
    else
        new.closed_at := null;
    end if;
    return new;
end $$;

-- from 0002_cases_and_access.sql
create or replace function public.cases_before_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    p cases%rowtype;
    v_subtree_extra int;
begin
    new.updated_at := now();

    -- The subtree's tree fields are written by cases_after_update (nested trigger) when an
    -- ancestor is moved – let that update through unchanged.
    if pg_trigger_depth() > 1 and new.parent_case_id is not distinct from old.parent_case_id then
        return new;
    end if;

    -- Tree fields are only changed here, never directly.
    new.root_case_id := old.root_case_id;
    new.ancestor_ids := old.ancestor_ids;
    new.depth := old.depth;
    new.owner_org_id := old.owner_org_id;

    if new.status is distinct from old.status then
        new.closed_at := case when new.status = 'closed' then now() end;
    end if;

    -- Only owners (of the case or above) may change visibility or move.
    -- auth.uid() is NULL for server code (service role), which is always allowed.
    if (select auth.uid()) is not null
       and (new.access_mode is distinct from old.access_mode
            or new.child_access_default is distinct from old.child_access_default
            or new.parent_case_id is distinct from old.parent_case_id)
       and not is_case_owner(old.id) then
        raise exception 'owner_only_visibility_or_move';
    end if;

    -- Move within the tree
    if new.parent_case_id is distinct from old.parent_case_id then
        if new.parent_case_id is null then
            new.root_case_id := new.id;
            new.ancestor_ids := '{}';
            new.depth := 0;
        else
            select * into p from cases where id = new.parent_case_id for share;
            if not found then
                raise exception 'parent_case_not_found';
            end if;
            if p.id = new.id or new.id = any (p.ancestor_ids) then
                raise exception 'case_move_into_itself';
            end if;
            if p.owner_org_id <> old.owner_org_id then
                raise exception 'case_move_other_org';
            end if;
            if (select auth.uid()) is not null and not can_contribute(p.id) then
                raise exception 'case_move_no_access_to_parent';
            end if;
            new.root_case_id := p.root_case_id;
            new.ancestor_ids := p.ancestor_ids || p.id;
            new.depth := p.depth + 1;
        end if;

        select coalesce(max(c.depth) - old.depth, 0) into v_subtree_extra
        from cases c where old.id = any (c.ancestor_ids);
        if new.depth + v_subtree_extra > 5 then
            raise exception 'case_tree_too_deep';
        end if;
    end if;

    -- Project rules (apply to both promotion and moves)
    if new.kind = 'project' and new.parent_case_id is not null
       and (select kind from cases where id = new.parent_case_id) <> 'project' then
        raise exception 'project_must_be_top_or_under_project';
    end if;
    if new.kind = 'case' and old.kind = 'project' and exists (
        select 1 from cases where parent_case_id = old.id and kind = 'project') then
        raise exception 'project_has_subprojects';
    end if;

    return new;
end $$;

-- from 0003_inbox.sql
create or replace function public.inbox_identity_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.identity_id is null then
        new.identity_type := 'business';
    else
        select i.identity_type into new.identity_type
        from user_identities i
        where i.id = new.identity_id and i.user_id = new.user_id;
        if not found then
            raise exception 'identity_not_owned';
        end if;
    end if;
    return new;
end $$;

-- from 0008_topics.sql
create or replace function public.case_events_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    t case_events%rowtype;
begin
    if new.parent_event_id is null then
        return new;
    end if;
    select * into t from case_events where id = new.parent_event_id;
    if not found or t.case_id <> new.case_id then
        raise exception 'topic_not_found';
    end if;
    if t.parent_event_id is not null or t.event_type not in ('message', 'email_in') then
        raise exception 'reply_to_reply_not_allowed';
    end if;
    if (select auth.uid()) is not null and not can_see_event(t.case_id, t.actor_id, t.visible_to_user_ids) then
        raise exception 'topic_not_found';
    end if;
    -- Replies inherit the topic's visibility; the topic author always sees the replies.
    new.visible_to_user_ids := case
        when t.visible_to_user_ids is null then null
        else array(select distinct x from unnest(t.visible_to_user_ids || t.actor_id) as x where x is not null)
    end;
    return new;
end $$;

-- from 0008_topics.sql
create or replace function public.set_topic_resolved(p_topic uuid, p_resolved boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
    t case_topics%rowtype;
    v_me uuid := (select auth.uid());
begin
    select * into t from case_topics where topic_event_id = p_topic for update;
    if not found or not can_see_event(t.case_id, t.author_id, t.visible_to_user_ids) then
        raise exception 'topic_not_found';
    end if;
    if not (t.author_id = v_me or can_contribute(t.case_id)) then
        raise exception 'topic_resolve_forbidden';
    end if;
    if (t.resolved_at is not null) = p_resolved then
        return;
    end if;
    update case_topics
    set resolved_at = case when p_resolved then now() end,
        resolved_by = case when p_resolved then v_me end
    where topic_event_id = p_topic;
    insert into case_events (case_id, actor_id, event_type, parent_event_id)
    values (t.case_id, v_me, case when p_resolved then 'topic_resolved' else 'topic_reopened' end, p_topic);
end $$;

-- from 0008_topics.sql
create or replace function public.topic_to_subcase(p_topic uuid, p_title text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    t case_topics%rowtype;
    e case_events%rowtype;
    v_me uuid := (select auth.uid());
    v_new uuid := gen_random_uuid();
    v_title text := btrim(p_title);
begin
    select * into t from case_topics where topic_event_id = p_topic for update;
    if not found or not can_see_event(t.case_id, t.author_id, t.visible_to_user_ids) then
        raise exception 'topic_not_found';
    end if;
    if t.visible_to_user_ids is not null then
        raise exception 'private_topic_cannot_convert';
    end if;
    if t.converted_case_id is not null then
        raise exception 'topic_already_converted';
    end if;
    if not can_contribute(t.case_id) then
        raise exception 'subcase_create_forbidden';
    end if;
    select * into e from case_events where id = p_topic;

    -- Same rules as when the client creates a subcase (triggers on cases).
    insert into cases (id, parent_case_id, title, created_by)
    values (v_new, t.case_id, v_title, v_me);

    insert into case_events (case_id, actor_id, event_type, content_text, content_json, metadata)
    values (v_new, e.actor_id, 'topic_origin', e.content_text, e.content_json,
            jsonb_build_object('source_case_id', t.case_id, 'source_event_id', p_topic, 'converted_by', v_me));

    update case_topics
    set converted_case_id = v_new, resolved_at = now(), resolved_by = v_me
    where topic_event_id = p_topic;

    insert into case_events (case_id, actor_id, event_type, parent_event_id, metadata)
    values (t.case_id, v_me, 'topic_converted', p_topic, jsonb_build_object('case_id', v_new, 'title', v_title));

    return v_new;
end $$;

-- from 0010_edit_delete_events.sql
create or replace function public.edit_event(p_event uuid, p_text text)
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
    v_text text := btrim(coalesce(p_text, ''));
begin
    select * into e from case_events where id = p_event for update;
    if not found or not can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) then
        raise exception 'event_not_found';
    end if;
    if e.actor_id is distinct from (select auth.uid()) then
        raise exception 'event_edit_forbidden';
    end if;
    if e.event_type not in ('message', 'email_in') or e.deleted_at is not null then
        raise exception 'event_not_editable';
    end if;
    if v_text = '' then
        raise exception 'event_empty';
    end if;
    if v_text = coalesce(e.content_text, '') then
        return;
    end if;
    perform save_revision(e, 'edit');
    -- Direct UPDATE: insert triggers do not run, so the inbox is not lifted.
    update case_events set content_text = v_text, content_json = null, edited_at = now() where id = p_event;
end $$;

-- from 0011_event_reports.sql
create or replace function public.report_event(p_event uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
    v_org uuid;
    v_reason text := btrim(coalesce(p_reason, ''));
begin
    select * into e from case_events where id = p_event;
    if not found or not can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) then
        raise exception 'event_not_found';
    end if;
    if e.event_type not in ('message', 'email_in') or e.deleted_at is not null then
        raise exception 'event_not_reportable';
    end if;
    if e.actor_id = (select auth.uid()) then
        raise exception 'report_own_event';
    end if;
    if v_reason = '' then
        raise exception 'report_reason_required';
    end if;
    select owner_org_id into v_org from cases where id = e.case_id;
    insert into event_reports (event_id, case_id, org_id, reported_by, reason)
    values (p_event, e.case_id, v_org, (select auth.uid()), left(v_reason, 1000))
    on conflict (event_id, reported_by) where status = 'open' do nothing;
end $$;

-- from 0011_event_reports.sql
create or replace function public.open_reports()
returns table (
    event_id uuid, org_name text, author_name text, content_text text,
    written_at timestamptz, edited_at timestamptz,
    reports jsonb, first_reported_at timestamptz)
language sql stable security definer set search_path = public as $$
    select e.id, o.name,
           coalesce(pa.display_name, split_part(ua.email, '@', 1), e.actor_email),
           e.content_text, e.created_at, e.edited_at,
           jsonb_agg(jsonb_build_object(
               'reason', r.reason, 'at', r.created_at,
               'by', coalesce(pr.display_name, split_part(ur.email, '@', 1)))
               order by r.created_at),
           min(r.created_at)
    from event_reports r
    join case_events e on e.id = r.event_id
    join organizations o on o.id = r.org_id
    left join auth.users ua on ua.id = e.actor_id
    left join user_preferences pa on pa.user_id = e.actor_id
    left join auth.users ur on ur.id = r.reported_by
    left join user_preferences pr on pr.user_id = r.reported_by
    where r.status = 'open' and is_org_member(r.org_id, 'admin')
    group by e.id, o.name, pa.display_name, ua.email, e.actor_email, e.content_text, e.created_at, e.edited_at
    order by min(r.created_at);
$$;

-- from 0011_event_reports.sql
create or replace function public.dismiss_reports(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_org uuid;
begin
    if not admin_of_reported_event(p_event) then
        raise exception 'no_open_report';
    end if;
    select org_id into v_org from event_reports where event_id = p_event and status = 'open' limit 1;
    perform close_reports(p_event, 'dismissed');
    insert into audit_log (org_id, actor_id, action, target_id)
    values (v_org, (select auth.uid()), 'report_dismissed', p_event);
end $$;

-- from 0011_event_reports.sql
create or replace function public.delete_event(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
    v_mine boolean;
    v_via_report boolean := admin_of_reported_event(p_event);
    v_org uuid;
begin
    select * into e from case_events where id = p_event for update;
    if not found or not (can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) or v_via_report) then
        raise exception 'event_not_found';
    end if;
    v_mine := e.actor_id = (select auth.uid());
    if not v_mine and not event_case_admin(p_event) then
        raise exception 'event_delete_forbidden';
    end if;
    if e.event_type not in ('message', 'email_in') then
        raise exception 'event_not_deletable';
    end if;
    if e.deleted_at is null then
        perform save_revision(e, 'delete');
        update case_events
        set content_text = null, content_json = null, deleted_at = now(), deleted_by = (select auth.uid())
        where id = p_event;
    end if;
    perform close_reports(p_event, 'removed');
    if not v_mine then
        select owner_org_id into v_org from cases where id = e.case_id;
        insert into audit_log (org_id, actor_id, action, target_id, details)
        values (v_org, (select auth.uid()), 'event_removed', p_event,
                jsonb_build_object('case_id', e.case_id, 'author_id', e.actor_id, 'via_report', v_via_report));
    end if;
end $$;

-- from 0011_event_reports.sql
create or replace function public.purge_event(p_event uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
    v_org uuid;
    v_via_report boolean := admin_of_reported_event(p_event);
begin
    select * into e from case_events where id = p_event for update;
    if not found or not event_case_admin(p_event)
       or not (can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) or v_via_report) then
        raise exception 'purge_forbidden';
    end if;
    select owner_org_id into v_org from cases where id = e.case_id;

    delete from case_event_revisions where event_id = p_event;
    update case_events
    set content_text = null, content_json = null,
        deleted_at = coalesce(deleted_at, now()), deleted_by = coalesce(deleted_by, (select auth.uid()))
    where id = p_event;
    update case_events
    set content_text = null, content_json = null, deleted_at = coalesce(deleted_at, now()),
        deleted_by = coalesce(deleted_by, (select auth.uid()))
    where event_type = 'topic_origin' and metadata ->> 'source_event_id' = p_event::text;
    perform close_reports(p_event, 'purged');

    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_org, (select auth.uid()), 'event_purged', p_event,
            jsonb_build_object('case_id', e.case_id, 'author_id', e.actor_id, 'reason', p_reason,
                               'via_report', v_via_report));
end $$;
