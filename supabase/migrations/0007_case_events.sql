-- ============================================================================
-- 0007_case_events.sql – tråden i ett ärende (händelser)
-- Spec: docs/spec/3-funktioner.md avsnitt B och D (privata inlägg),
--       docs/spec/5-avvikelser-och-oppna-fragor.md (radering kontra arkiv)
--
-- Beslut 2026-12-21, radering kontra arkiv: INNEHÅLLET SPARAS, PERSONEN
-- ANONYMISERAS. Därför:
--   * en händelse bär bara actor_id (pseudonymt id), aldrig namn;
--     namnet hämtas från kontot vid visning (case_people) och försvinner
--     när kontot raderas → "Raderad användare",
--   * actor_email finns bara för avsändare utan konto (e-postbryggan) och
--     töms av erase_user(),
--   * händelser är oföränderliga för klienten; bara server-funktionen
--     erase_user() får tömma personuppgifter.
--
-- Lyft i inkorgen görs nu av trigger i samma transaktion.
-- TODO (worker, avsnitt 2 princip 2): andras rader lyfts av apps/worker;
-- skribentens egen rad stannar synkront.
-- ============================================================================

create table public.case_events (
    id                   uuid primary key default gen_random_uuid(),
    case_id              uuid not null references public.cases(id) on delete cascade,
    actor_id             uuid default auth.uid(),       -- NULL = systemet eller avsändare utan konto
    actor_email          text check (actor_email = lower(actor_email)),  -- bara avsändare utan konto
    event_type           text not null default 'message'
        check (event_type in ('message', 'status_change', 'email_in', 'file_added', 'github_event')),
    visible_to_user_ids  uuid[],                        -- NULL = alla med åtkomst; annars författaren + listade
    content_json         jsonb,                         -- Tiptap-dokument (när editorn finns)
    content_text         text check (length(content_text) <= 100000),  -- ren text: sök och förhandsvisning
    external_event_id    text unique,                   -- idempotens (Message-ID, GitHub delivery)
    metadata             jsonb not null default '{}'::jsonb,
    created_at           timestamptz not null default now(),
    -- Ett meddelande får inte vara tomt.
    check (event_type <> 'message' or length(btrim(coalesce(content_text, ''))) > 0 or content_json is not null)
);
create index idx_case_events_case_created on public.case_events (case_id, created_at);
create index idx_case_events_actor on public.case_events (actor_id) where actor_id is not null;
create index idx_case_events_visibility on public.case_events using gin (visible_to_user_ids);

-- Har alla angivna användare åtkomst till ärendet? (mottagare av privata inlägg)
create or replace function public.all_have_case_access(target_case_id uuid, ids uuid[])
returns boolean language sql stable security definer set search_path = public as $$
    select coalesce(bool_and(exists (
        select 1 from case_access a where a.case_id = target_case_id and a.user_id = x.v
    )), true)
    from unnest(ids) as x(v);
$$;

-- ----------------------------------------------------------------------------
-- Ny händelse → ärendet och inkorgarna (tyst för skribenten, lyft för övriga)
-- ----------------------------------------------------------------------------
create or replace function public.case_events_after_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_preview text := left(regexp_replace(coalesce(new.content_text, ''), '\s+', ' ', 'g'), 140);
begin
    -- Lyft (3.A): bara direkt inblandades rader för just det här ärendet,
    -- och bara de som får se händelsen. Ingenting lyfts uppåt i trädet.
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

    -- Skribentens egen rad: aktuell men inte oläst.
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

-- Statusändring → händelse i tråden (och därmed lyft).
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
-- Namn på personerna i ett ärende (deltagare och alla som skrivit).
-- Namnet hämtas från kontot – raderat konto ger NULL ("Raderad användare").
-- TODO (flera regioner): namn för konton i andra regioner hämtas från hemregionen.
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
-- Radering av en användare (server-kod, service role): innehållet sparas,
-- personen anonymiseras. Kontot i auth.users raderas av anroparen efteråt
-- (auth.admin.deleteUser); då försvinner även namn och identiteter (cascade).
-- TODO (flera regioner): hemregionen skickar user_erase till alla regioner (avsnitt 6).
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
-- Behörighet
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

-- Klienten skriver bara egna meddelanden; privata bara till personer med åtkomst.
create policy "Access posts messages" on public.case_events
    for insert to authenticated with check (
        public.has_case_access(case_id)
        and actor_id = (select auth.uid())
        and event_type = 'message'
        and actor_email is null
        and external_event_id is null
        and (visible_to_user_ids is null or public.all_have_case_access(case_id, visible_to_user_ids))
    );

-- Oföränderliga: ingen UPDATE/DELETE för klienten. actor_id och event_type
-- får sina standardvärden (inloggad användare, 'message').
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
