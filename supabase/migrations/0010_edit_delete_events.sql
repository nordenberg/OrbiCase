-- ============================================================================
-- 0010_edit_delete_events.sql – edit and delete posts (decision 2026-12-21)
-- Spec: docs/spec/3-funktioner.md section B.
--
--   * The author can edit and delete their posts, with no time limit.
--     An admin of the owner organization can delete others' posts – in cases they
--     themselves have access to (admins do not see all cases).
--   * Earlier versions are kept in case_event_revisions (append-only).
--     The history is always visible to the author and the admin. Changes made
--     more than 15 minutes after the post was written are visible to everyone
--     who sees the post (grace period for typos).
--   * "Purge" (admin only) removes the text for good, also from the history
--     and from copies in subcases, and is logged in audit_log.
--   * Changes do not lift the inbox.
--   * The client still has no UPDATE/DELETE on case_events; everything goes
--     through the functions below.
-- ============================================================================

alter table public.case_events
    add column edited_at  timestamptz,
    add column deleted_at timestamptz,
    add column deleted_by uuid;

-- A deleted message may lack text.
alter table public.case_events drop constraint case_events_check;
alter table public.case_events add constraint case_events_message_not_empty check (
    event_type <> 'message' or deleted_at is not null
    or length(btrim(coalesce(content_text, ''))) > 0 or content_json is not null);

-- ----------------------------------------------------------------------------
-- Versions
-- ----------------------------------------------------------------------------
create table public.case_event_revisions (
    id                  uuid primary key default gen_random_uuid(),
    event_id            uuid not null references public.case_events(id) on delete cascade,
    content_text        text,
    content_json        jsonb,
    version_written_at  timestamptz not null,   -- when this version was written
    replaced_at         timestamptz not null default now(),
    replaced_by         uuid,
    change              text not null check (change in ('edit', 'delete')),
    is_public           boolean not null        -- changed after the grace period → visible to everyone
);
create index idx_event_revisions_event on public.case_event_revisions (event_id, replaced_at);

-- ----------------------------------------------------------------------------
-- Audit log (section 7). Append-only, read by the organization's admins.
-- Starts with purges; access changes are added later.
-- ----------------------------------------------------------------------------
create table public.audit_log (
    id          bigint generated always as identity primary key,
    org_id      uuid not null references public.organizations(id) on delete cascade,
    actor_id    uuid,
    action      text not null,
    target_id   uuid,
    details     jsonb not null default '{}'::jsonb,
    created_at  timestamptz not null default now()
);
create index idx_audit_log_org on public.audit_log (org_id, created_at desc);

-- ----------------------------------------------------------------------------
-- Helpers
-- ----------------------------------------------------------------------------
create or replace function public.event_case_admin(p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from case_events e join cases c on c.id = e.case_id
        where e.id = p_event and is_org_member(c.owner_org_id, 'admin'));
$$;

-- May the signed-in user see an earlier version?
create or replace function public.can_see_revision(p_event uuid, p_is_public boolean)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from case_events e
        where e.id = p_event
          and can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids)
          and (p_is_public or e.actor_id = (select auth.uid()) or event_case_admin(e.id)));
$$;

create or replace function public.save_revision(e case_events, p_change text)
returns void language sql security definer set search_path = public as $$
    insert into case_event_revisions
        (event_id, content_text, content_json, version_written_at, replaced_by, change, is_public)
    values (e.id, e.content_text, e.content_json, coalesce(e.edited_at, e.created_at),
            auth.uid(), p_change, now() > e.created_at + interval '15 minutes');
$$;

-- ----------------------------------------------------------------------------
-- Edit (author only)
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- Delete (the author, or an admin). The text is kept in the history.
-- ----------------------------------------------------------------------------
create or replace function public.delete_event(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
begin
    select * into e from case_events where id = p_event for update;
    if not found or not can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) then
        raise exception 'event_not_found';
    end if;
    if e.actor_id is distinct from (select auth.uid()) and not event_case_admin(p_event) then
        raise exception 'event_delete_forbidden';
    end if;
    if e.event_type not in ('message', 'email_in') then
        raise exception 'event_not_deletable';
    end if;
    if e.deleted_at is not null then
        return;
    end if;
    perform save_revision(e, 'delete');
    update case_events
    set content_text = null, content_json = null, deleted_at = now(), deleted_by = (select auth.uid())
    where id = p_event;
end $$;

-- ----------------------------------------------------------------------------
-- Purge (admin only): e.g. a personal identity number shared by mistake.
-- Removes the text from the post, the history and copies in subcases; logged.
-- ----------------------------------------------------------------------------
create or replace function public.purge_event(p_event uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
    v_org uuid;
begin
    select * into e from case_events where id = p_event for update;
    if not found or not can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) or not event_case_admin(p_event) then
        raise exception 'purge_forbidden';
    end if;
    select owner_org_id into v_org from cases where id = e.case_id;

    delete from case_event_revisions where event_id = p_event;
    update case_events
    set content_text = null, content_json = null,
        deleted_at = coalesce(deleted_at, now()), deleted_by = coalesce(deleted_by, (select auth.uid()))
    where id = p_event;
    -- Copies: the origin text in subcases created from the topic.
    update case_events
    set content_text = null, content_json = null, deleted_at = coalesce(deleted_at, now()),
        deleted_by = coalesce(deleted_by, (select auth.uid()))
    where event_type = 'topic_origin' and metadata ->> 'source_event_id' = p_event::text;

    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_org, (select auth.uid()), 'event_purged', p_event,
            jsonb_build_object('case_id', e.case_id, 'author_id', e.actor_id, 'reason', p_reason));
end $$;

-- ----------------------------------------------------------------------------
-- Permissions
-- ----------------------------------------------------------------------------
alter table public.case_event_revisions enable row level security;
alter table public.audit_log            enable row level security;

create policy "View permitted revisions" on public.case_event_revisions
    for select to authenticated using (public.can_see_revision(event_id, is_public));

create policy "Admins view audit log" on public.audit_log
    for select to authenticated using (public.is_org_member(org_id, 'admin'));

grant select on public.case_event_revisions to authenticated;
grant select on public.audit_log to authenticated;

grant execute on function
    public.edit_event(uuid, text),
    public.delete_event(uuid),
    public.purge_event(uuid, text),
    public.event_case_admin(uuid),
    public.can_see_revision(uuid, boolean)
to authenticated;
revoke execute on function
    public.edit_event(uuid, text),
    public.delete_event(uuid),
    public.purge_event(uuid, text)
from public, anon;
revoke execute on function public.save_revision(public.case_events, text) from public, anon, authenticated;
