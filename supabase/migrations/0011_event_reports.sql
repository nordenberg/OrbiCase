-- ============================================================================
-- 0011_event_reports.sql – report a post (decision 2026-12-21)
-- Spec: docs/spec/3-funktioner.md sections B and D.
--
--   * Admins do not read cases they are not part of. Instead a participant
--     who sees a post can report it; the admin of the case's owner
--     organization then sees that post only (not the case) and can
--     delete it, purge it or dismiss the report.
--   * The reporter sees their own report; admins see all in their
--     organization. Everything an admin does with a reported post is logged.
-- ============================================================================

create table public.event_reports (
    id           uuid primary key default gen_random_uuid(),
    event_id     uuid not null references public.case_events(id) on delete cascade,
    case_id      uuid not null references public.cases(id) on delete cascade,
    org_id       uuid not null references public.organizations(id) on delete cascade,
    reported_by  uuid not null default auth.uid(),
    reason       text not null check (length(btrim(reason)) between 1 and 1000),
    created_at   timestamptz not null default now(),
    status       text not null default 'open' check (status in ('open', 'removed', 'purged', 'dismissed')),
    handled_by   uuid,
    handled_at   timestamptz
);
create unique index uq_event_reports_open on public.event_reports (event_id, reported_by) where status = 'open';
create index idx_event_reports_org_open on public.event_reports (org_id, created_at) where status = 'open';
create index idx_event_reports_case on public.event_reports (case_id);

-- Is there an open report on the post, and is the signed-in user an admin for it?
create or replace function public.admin_of_reported_event(p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from event_reports r
        where r.event_id = p_event and r.status = 'open' and is_org_member(r.org_id, 'admin'));
$$;

-- ----------------------------------------------------------------------------
-- Report
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- The admin's list: only the reported post, never the case.
-- Names are NULL for deleted accounts; the UI shows "deleted user".
-- ----------------------------------------------------------------------------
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

create or replace function public.open_report_count()
returns int language sql stable security definer set search_path = public as $$
    select count(distinct event_id)::int from event_reports
    where status = 'open' and is_org_member(org_id, 'admin');
$$;

create or replace function public.close_reports(p_event uuid, p_status text)
returns void language sql security definer set search_path = public as $$
    update event_reports set status = p_status, handled_by = auth.uid(), handled_at = now()
    where event_id = p_event and status = 'open';
$$;

-- Dismiss: the post stays.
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

-- ----------------------------------------------------------------------------
-- Delete / purge: now also for an admin through an open report.
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- Permissions
-- ----------------------------------------------------------------------------
alter table public.event_reports enable row level security;

create policy "View own or administered reports" on public.event_reports
    for select to authenticated
    using (reported_by = (select auth.uid()) or public.is_org_member(org_id, 'admin'));

grant select on public.event_reports to authenticated;

grant execute on function
    public.report_event(uuid, text),
    public.open_reports(),
    public.open_report_count(),
    public.dismiss_reports(uuid)
to authenticated;
revoke execute on function
    public.report_event(uuid, text),
    public.open_reports(),
    public.open_report_count(),
    public.dismiss_reports(uuid)
from public, anon;
revoke execute on function
    public.close_reports(uuid, text),
    public.admin_of_reported_event(uuid)
from public, anon, authenticated;
