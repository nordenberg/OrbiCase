-- ============================================================================
-- 0007_case_events.sql – the thread of a case (events)
-- Spec: docs/spec/3-funktioner.md sections B and D (private posts),
--       docs/spec/5-avvikelser-och-oppna-fragor.md (erasure vs archive)
--
-- Decision 2026-12-21, erasure vs archive: THE CONTENT IS KEPT, THE PERSON IS
-- ANONYMIZED. Therefore:
--   * an event carries only actor_id (a pseudonymous id), never a name;
--     the name is looked up from the account when shown (case_people) and
--     disappears when the account is deleted → "deleted user",
--   * actor_email exists only for senders without an account (email bridge)
--     and is cleared by erase_user(),
--   * events are immutable for the client; only the server function
--     erase_user() may clear personal data (edits: see 0010).
-- ============================================================================

create table public.case_events (
    id                   uuid primary key default gen_random_uuid(),
    case_id              uuid not null references public.cases(id) on delete cascade,
    actor_id             uuid default auth.uid(),       -- NULL = the system or a sender without an account
    actor_email          text check (actor_email = lower(actor_email)),  -- only senders without an account
    event_type           text not null default 'message'
        check (event_type in ('message', 'status_change', 'email_in', 'file_added', 'github_event')),
    visible_to_user_ids  uuid[],                        -- NULL = everyone with access; otherwise the author + listed
    content_json         jsonb,                         -- Tiptap document (once the editor exists)
    content_text         text check (length(content_text) <= 100000),  -- plain text: search and preview
    external_event_id    text unique,                   -- idempotens (Message-ID, GitHub delivery)
    metadata             jsonb not null default '{}'::jsonb,
    created_at           timestamptz not null default now(),
    -- A message must not be empty.
    check (event_type <> 'message' or length(btrim(coalesce(content_text, ''))) > 0 or content_json is not null)
);
create index idx_case_events_case_created on public.case_events (case_id, created_at);
create index idx_case_events_actor on public.case_events (actor_id) where actor_id is not null;
create index idx_case_events_visibility on public.case_events using gin (visible_to_user_ids);

-- Do all given users have access to the case? (recipients of private posts)
create or replace function public.all_have_case_access(target_case_id uuid, ids uuid[])
returns boolean language sql stable security definer set search_path = public as $$
    select coalesce(bool_and(exists (
        select 1 from case_access a where a.case_id = target_case_id and a.user_id = x.v
    )), true)
    from unnest(ids) as x(v);
$$;

-- ----------------------------------------------------------------------------
-- New event → the case and the inboxes (silent for the writer, lifted for others)
-- ----------------------------------------------------------------------------
create or replace function public.case_events_after_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_preview text := left(regexp_replace(coalesce(new.content_text, ''), '\s+', ' ', 'g'), 140);
begin
    -- Lift (3.A): only the rows of the directly involved for this very case,
    -- and only those who may see the event. Nothing is lifted up the tree.
    update user_inbox_items u
    set inbox_state = 'inbox',
        is_unread = true,
        snoozed_until = null,
        last_message_preview = case when new.event_type = 'message' then v_preview else u.last_message_preview end,
        last_activity_at = new.created_at
    where u.case_origin = current_origin()
      and u.case_id = new.case_id
      and u.user_id is distinct from new.actor_id
      and (new.visible_to_user_ids is null or u.user_id = any (new.visible_to_user_ids));

    -- The writer's own row: current but not unread.
    if new.actor_id is not null then
        update user_inbox_items
        set last_message_preview = case when new.event_type = 'message' then v_preview else last_message_preview end,
            last_activity_at = new.created_at
        where case_origin = current_origin() and case_id = new.case_id and user_id = new.actor_id;
    end if;
    return null;
end $$;

create trigger trg_case_events_after_insert after insert on public.case_events
    for each row execute function public.case_events_after_insert();

-- Status change → an event in the thread (and thereby a lift).
create or replace function public.cases_status_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    insert into case_events (case_id, actor_id, event_type, metadata)
    values (new.id, (select auth.uid()), 'status_change',
            jsonb_build_object('from', old.status, 'to', new.status));
    return null;
end $$;

create trigger trg_cases_status_event after update of status on public.cases
    for each row when (old.status is distinct from new.status)
    execute function public.cases_status_event();

-- ----------------------------------------------------------------------------
-- Names of the people in a case (participants and everyone who has written).
-- The name comes from the account – a deleted account gives NULL ("deleted user").
-- TODO (multiple regions): names for accounts in other regions come from the home region.
-- ----------------------------------------------------------------------------
create or replace function public.case_people(p_case_id uuid)
returns table (user_id uuid, display_name text, role text, is_erased boolean)
language sql stable security definer set search_path = public as $$
    with people as (
        select p.user_id, p.role from case_participants p where p.case_id = p_case_id
        union
        select distinct e.actor_id, null::text from case_events e
        where e.case_id = p_case_id and e.actor_id is not null
          and not exists (select 1 from case_participants p
                          where p.case_id = p_case_id and p.user_id = e.actor_id)
    )
    select pe.user_id,
           coalesce(pr.display_name, split_part(au.email, '@', 1)),
           pe.role,
           au.id is null
    from people pe
    left join auth.users au on au.id = pe.user_id
    left join user_preferences pr on pr.user_id = pe.user_id
    where has_case_access(p_case_id);
$$;

-- ----------------------------------------------------------------------------
-- Erasing a user (server code, service role): the content is kept,
-- the person is anonymized. The account in auth.users is deleted by the caller afterwards
-- (auth.admin.deleteUser); names and identities then disappear too (cascade).
-- TODO (multiple regions): the home region sends user_erase to all regions (section 6).
-- ----------------------------------------------------------------------------
create or replace function public.erase_user(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    update case_events set actor_email = null where actor_id = p_user and actor_email is not null;
    delete from case_participants where user_id = p_user;
    delete from case_access_exclusions where user_id = p_user;
    delete from organization_members where user_id = p_user;
    update cases set assignee_id = null where assignee_id = p_user;
    delete from user_inbox_items where user_id = p_user;
end $$;

-- ----------------------------------------------------------------------------
-- Permissions
-- ----------------------------------------------------------------------------
alter table public.case_events enable row level security;

create policy "Access views permitted events" on public.case_events
    for select to authenticated using (
        public.has_case_access(case_id) and (
            visible_to_user_ids is null
            or actor_id = (select auth.uid())
            or (select auth.uid()) = any (visible_to_user_ids)
        )
    );

-- The client writes only its own messages; private ones only to people with access.
create policy "Access posts messages" on public.case_events
    for insert to authenticated with check (
        public.has_case_access(case_id)
        and actor_id = (select auth.uid())
        and event_type = 'message'
        and actor_email is null
        and external_event_id is null
        and (visible_to_user_ids is null or public.all_have_case_access(case_id, visible_to_user_ids))
    );

-- Immutable: no UPDATE/DELETE for the client. actor_id and event_type
-- get their defaults (signed-in user, 'message').
grant select on public.case_events to authenticated;
grant insert (id, case_id, content_json, content_text, visible_to_user_ids) on public.case_events to authenticated;

grant execute on function public.case_people(uuid) to authenticated;
revoke execute on function public.case_people(uuid) from public, anon;
grant execute on function public.all_have_case_access(uuid, uuid[]) to authenticated;

revoke execute on function
    public.case_events_after_insert(),
    public.cases_status_event(),
    public.erase_user(uuid)
from public, anon, authenticated;
