-- ============================================================================
-- 0002_multi_region.sql – flera dataregioner (EU + USA)
--
-- Princip (se CLAUDE.md avsnitt 6):
--   * Ett ÄRENDE lagras i ägarorganisationens region (cases, events, tasks, filer).
--   * En ANVÄNDARES konto, identiteter, inkorg och uppgiftsbelastning lagras i
--     användarens hemregion.
--   * Mellan regioner skickas bara metadata (id:n, status, tider, minuter) –
--     aldrig titel, text eller förhandsvisning.
--   * All överföring går via region_outbox → relay (edge function) →
--     apply_region_batch() i mottagarregionen.
--
-- Samma migration körs i alla regionprojekt. Efteråt, EN gång per projekt:
--   insert into public.region_config (region) values ('eu-north-1');  -- resp. 'us-east-1'
-- ============================================================================

-- ============================================================================
-- 1. REGION
-- ============================================================================

create table public.region_config (
    id boolean primary key default true check (id),
    region text not null check (region in ('eu-north-1', 'us-east-1'))
);
alter table public.region_config enable row level security; -- inga policies: bara server

create or replace function public.all_regions()
returns text[] language sql immutable as $$
    select array['eu-north-1', 'us-east-1'];
$$;

create or replace function public.current_region()
returns text language plpgsql stable security definer set search_path = public as $$
declare
    v text;
begin
    select region into v from region_config;
    if v is null then
        raise exception 'region_config saknar rad – kör insert into region_config för detta projekt';
    end if;
    return v;
end $$;

-- Organisationer skapas alltid i den region de ska lagras i
alter table public.organizations alter column data_region set default public.current_region();

create or replace function public.enforce_org_region()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.data_region <> current_region() then
        raise exception 'Organisationen hör till % men databasen är %', new.data_region, current_region();
    end if;
    return new;
end $$;

create trigger trg_enforce_org_region before insert or update of data_region on public.organizations
    for each row execute function public.enforce_org_region();

-- ============================================================================
-- 2. GLOBAL KATALOG (replikeras till alla regioner, bara server läser)
-- ============================================================================

create or replace function public.email_hash(email text)
returns text language sql immutable as $$
    select encode(sha256(convert_to(lower(trim(email)), 'UTF8')), 'hex');
$$;

create table public.user_directory (
    user_id uuid primary key,
    home_region text not null check (home_region in ('eu-north-1', 'us-east-1')),
    updated_at timestamptz not null default now()
);

-- Bara verifierade adresser, och bara som hash
create table public.email_directory (
    email_hash text primary key,
    user_id uuid not null,
    updated_at timestamptz not null default now()
);
create index idx_email_directory_user on public.email_directory (user_id);

alter table public.user_directory  enable row level security;
alter table public.email_directory enable row level security;

create or replace function public.home_region_of(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
    select coalesce(
        (select home_region from user_directory where user_id = p_user),
        current_region());
$$;

-- Används i RLS: äger inloggad användare denna verifierade adress (i vilken region som helst)?
create or replace function public.owns_verified_email(p_email text)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from email_directory
        where email_hash = email_hash(p_email) and user_id = auth.uid());
$$;

-- ============================================================================
-- 3. ANVÄNDARE KAN LIGGA I ANNAN REGION → inga FK mot lokala auth.users
--    på tabeller där deltagare/medlemmar kan vara utländska
-- ============================================================================

alter table public.organization_members drop constraint if exists organization_members_user_id_fkey;
alter table public.groups               drop constraint if exists groups_created_by_fkey;
alter table public.group_members        drop constraint if exists group_members_user_id_fkey;
alter table public.cases                drop constraint if exists cases_assignee_id_fkey;
alter table public.cases                drop constraint if exists cases_created_by_fkey;
alter table public.case_participants    drop constraint if exists case_participants_user_id_fkey;
alter table public.case_events          drop constraint if exists case_events_actor_id_fkey;
alter table public.stored_files         drop constraint if exists stored_files_uploaded_by_fkey;
alter table public.case_attachments     drop constraint if exists case_attachments_attached_by_fkey;
alter table public.case_tasks           drop constraint if exists case_tasks_assignee_id_fkey;
alter table public.case_tasks           drop constraint if exists case_tasks_created_by_fkey;
alter table public.test_cases           drop constraint if exists test_cases_created_by_fkey;
alter table public.test_runs            drop constraint if exists test_runs_created_by_fkey;
alter table public.test_run_results     drop constraint if exists test_run_results_assignee_id_fkey;
alter table public.test_run_results     drop constraint if exists test_run_results_executed_by_fkey;

-- Inkorgen kan peka på ärenden i en annan region
alter table public.user_inbox_items drop constraint if exists user_inbox_items_case_id_fkey;
-- Default sätts separat: annars utvärderas current_region() under migrationen, innan region_config har en rad.
alter table public.user_inbox_items add column case_region text
    check (case_region in ('eu-north-1', 'us-east-1'));
alter table public.user_inbox_items alter column case_region set default public.current_region();
alter table public.user_inbox_items alter column case_region set not null;
-- Titel/organisationsnamn finns bara för ärenden i samma region; övriga hämtar klienten från ärendets region.
alter table public.user_inbox_items alter column case_title drop not null;
alter table public.user_inbox_items alter column org_name drop not null;

-- Deltagarens identitet ligger i hemregionen. Ärendet sparar bara adressen personen
-- bjöds in på (behövs för e-post); inkorgen i hemregionen matchar den mot identiteten.
drop trigger if exists trg_sync_inbox_participant on public.case_participants;
drop policy if exists "Users set own identity on case" on public.case_participants;
alter table public.case_participants drop column identity_id;
alter table public.case_participants add column notify_email text check (notify_email = lower(notify_email));

-- Användaren väljer identitet per ärende i sin egen inkorg; typen härleds från identiteten
grant update (identity_id) on public.user_inbox_items to authenticated;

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
            raise exception 'Identiteten tillhör inte användaren';
        end if;
    end if;
    return new;
end $$;

create trigger trg_inbox_identity_guard before update of identity_id on public.user_inbox_items
    for each row when (old.identity_id is distinct from new.identity_id)
    execute function public.inbox_identity_guard();

-- ============================================================================
-- 4. UPPGIFTSBELASTNING I HEMREGIONEN (för 40h-mätaren)
-- ============================================================================

create table public.user_task_load (
    task_id uuid primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    case_id uuid not null,
    case_region text not null check (case_region in ('eu-north-1', 'us-east-1')),
    due_at timestamptz,
    remaining_minutes int not null default 0 check (remaining_minutes >= 0),
    is_completed boolean not null default false,
    updated_at timestamptz not null default now()
);
create index idx_user_task_load_user on public.user_task_load (user_id, due_at) where not is_completed;
create index idx_user_task_load_case on public.user_task_load (user_id, case_id);

alter table public.user_task_load enable row level security;
create policy "Users view own task load" on public.user_task_load
    for select to authenticated using ((select auth.uid()) = user_id);
revoke insert, update, delete on public.user_task_load from anon, authenticated;

create or replace function public.refresh_my_task_stats(p_user uuid, p_case uuid)
returns void language sql security definer set search_path = public as $$
    update user_inbox_items set
        my_next_task_due_at = (
            select min(l.due_at) from user_task_load l
            where l.user_id = p_user and l.case_id = p_case and not l.is_completed),
        my_remaining_minutes = coalesce((
            select sum(l.remaining_minutes) from user_task_load l
            where l.user_id = p_user and l.case_id = p_case and not l.is_completed), 0)
    where user_id = p_user and case_id = p_case;
$$;

create or replace function public.on_task_load_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op <> 'INSERT' then
        perform refresh_my_task_stats(old.user_id, old.case_id);
    end if;
    if tg_op <> 'DELETE' then
        perform refresh_my_task_stats(new.user_id, new.case_id);
    end if;
    return null;
end $$;

create trigger trg_task_load_change after insert or update or delete on public.user_task_load
    for each row execute function public.on_task_load_change();

-- ============================================================================
-- 5. MEDDELANDEN MELLAN REGIONER
-- ============================================================================

create table public.region_outbox (
    id bigint generated always as identity primary key,
    target_region text not null check (target_region in ('eu-north-1', 'us-east-1')),
    kind text not null,
    payload jsonb not null,
    created_at timestamptz not null default now(),
    delivered_at timestamptz,
    attempts int not null default 0,
    last_error text
);
create index idx_region_outbox_pending on public.region_outbox (target_region, id) where delivered_at is null;

create table public.region_inbox_applied (
    source_region text not null,
    message_id bigint not null,
    applied_at timestamptz not null default now(),
    primary key (source_region, message_id)
);

alter table public.region_outbox        enable row level security;
alter table public.region_inbox_applied enable row level security;

-- Tillämpar ett meddelande på hemregionens data. Samma kod används lokalt och för
-- meddelanden från andra regioner.
create or replace function public.apply_region_message(p_kind text, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_user uuid := (p ->> 'user_id')::uuid;
    v_case uuid := (p ->> 'case_id')::uuid;
    v_raise boolean := coalesce((p ->> 'raise')::boolean, false);
begin
    case p_kind
    when 'inbox_upsert' then
        insert into user_inbox_items (
            user_id, case_id, case_region, owner_org_id, org_name, case_title, case_status,
            assignee_id, github_status, last_activity_at, is_unread, total_open_tasks,
            identity_id, identity_type)
        select v_user, v_case, p ->> 'case_region', (p ->> 'owner_org_id')::uuid,
               p ->> 'org_name', p ->> 'case_title', p ->> 'case_status',
               (p ->> 'assignee_id')::uuid, p ->> 'github_status',
               coalesce((p ->> 'last_activity_at')::timestamptz, now()),
               coalesce((p ->> 'is_unread')::boolean, true),
               coalesce((p ->> 'total_open_tasks')::int, 0),
               i.id, coalesce(i.identity_type, 'business')
        from (select 1) as one
        left join user_identities i
               on i.user_id = v_user and i.is_verified
              and email_hash(i.email) = p ->> 'notify_email_hash'
        where exists (select 1 from auth.users where id = v_user)
        on conflict (user_id, case_id) do update set
            case_status = excluded.case_status,
            assignee_id = excluded.assignee_id,
            github_status = excluded.github_status,
            total_open_tasks = excluded.total_open_tasks;
        perform refresh_my_task_stats(v_user, v_case);

    when 'inbox_delete' then
        delete from user_inbox_items where user_id = v_user and case_id = v_case;

    when 'inbox_patch' then
        update user_inbox_items set
            case_title    = case when p ? 'case_title'    then p ->> 'case_title'    else case_title end,
            org_name      = case when p ? 'org_name'      then p ->> 'org_name'      else org_name end,
            case_status   = case when p ? 'case_status'   then p ->> 'case_status'   else case_status end,
            assignee_id   = case when p ? 'assignee_id'   then (p ->> 'assignee_id')::uuid else assignee_id end,
            github_status = case when p ? 'github_status' then p ->> 'github_status' else github_status end,
            total_open_tasks = case when p ? 'total_open_tasks'
                                    then (p ->> 'total_open_tasks')::int else total_open_tasks end,
            last_message_preview = case when p ? 'last_message_preview'
                                        then p ->> 'last_message_preview' else last_message_preview end,
            last_activity_at = case when p ? 'last_activity_at'
                                    then (p ->> 'last_activity_at')::timestamptz else last_activity_at end,
            inbox_state   = case when v_raise then 'inbox' else inbox_state end,
            is_unread     = case when v_raise then true else is_unread end,
            snoozed_until = case when v_raise then null else snoozed_until end
        where user_id = v_user and case_id = v_case;

    when 'task_load_upsert' then
        insert into user_task_load (task_id, user_id, case_id, case_region, due_at, remaining_minutes, is_completed)
        select (p ->> 'task_id')::uuid, v_user, v_case, p ->> 'case_region',
               (p ->> 'due_at')::timestamptz, coalesce((p ->> 'remaining_minutes')::int, 0),
               coalesce((p ->> 'is_completed')::boolean, false)
        where exists (select 1 from auth.users where id = v_user)
        on conflict (task_id) do update set
            user_id = excluded.user_id,
            case_id = excluded.case_id,
            due_at = excluded.due_at,
            remaining_minutes = excluded.remaining_minutes,
            is_completed = excluded.is_completed,
            updated_at = now();

    when 'task_load_delete' then
        delete from user_task_load where task_id = (p ->> 'task_id')::uuid and user_id = v_user;

    when 'directory_user' then
        insert into user_directory (user_id, home_region) values (v_user, p ->> 'home_region')
        on conflict (user_id) do update set home_region = excluded.home_region, updated_at = now();

    when 'directory_email_upsert' then
        insert into email_directory (email_hash, user_id) values (p ->> 'email_hash', v_user)
        on conflict (email_hash) do update set user_id = excluded.user_id, updated_at = now();

    when 'directory_email_delete' then
        delete from email_directory where email_hash = p ->> 'email_hash' and user_id = v_user;

    when 'user_erase' then
        -- Kontot är raderat i hemregionen: ta bort personen ur ärenden och organisationer här.
        -- (case_events behåller actor_id som pseudonym; se CLAUDE.md om radering.)
        delete from case_participants where user_id = v_user;
        delete from organization_members where user_id = v_user;
        update case_tasks set assignee_id = null where assignee_id = v_user;
        update cases set assignee_id = null where assignee_id = v_user;
        delete from email_directory where user_id = v_user;
        delete from user_directory where user_id = v_user;

    else
        raise exception 'Okänd regionmeddelandetyp: %', p_kind;
    end case;
end $$;

-- Skicka något som rör en användares hemdata: lokalt direkt, annars via outbox.
-- Text (titel, organisationsnamn, förhandsvisning) lämnar aldrig regionen.
create or replace function public.deliver_to_user(p_user uuid, p_kind text, p_payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_home text := home_region_of(p_user);
begin
    if v_home = current_region() then
        perform apply_region_message(p_kind, p_payload);
    else
        insert into region_outbox (target_region, kind, payload)
        values (v_home, p_kind, p_payload - array['case_title', 'org_name', 'last_message_preview']);
    end if;
end $$;

-- Katalogändringar: tillämpa lokalt och skicka till alla andra regioner
create or replace function public.broadcast_region_message(p_kind text, p_payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
    perform apply_region_message(p_kind, p_payload);
    insert into region_outbox (target_region, kind, payload)
    select r, p_kind, p_payload
    from unnest(all_regions()) as r
    where r <> current_region();
end $$;

-- Anropas av relay med service role i mottagarregionen. Idempotent per (källa, id).
create or replace function public.apply_region_batch(p_source text, p_messages jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare
    m jsonb;
    n int := 0;
begin
    for m in select value from jsonb_array_elements(p_messages) order by (value ->> 'id')::bigint loop
        insert into region_inbox_applied (source_region, message_id)
        values (p_source, (m ->> 'id')::bigint)
        on conflict do nothing;
        if found then
            perform apply_region_message(m ->> 'kind', m -> 'payload');
            n := n + 1;
        end if;
    end loop;
    return n;
end $$;

-- Relay hämtar väntande meddelanden i ordning och markerar resultatet
create or replace function public.fetch_region_outbox(p_target text, p_limit int default 500)
returns table (id bigint, kind text, payload jsonb)
language sql stable security definer set search_path = public as $$
    select o.id, o.kind, o.payload
    from region_outbox o
    where o.target_region = p_target and o.delivered_at is null
    order by o.id
    limit p_limit;
$$;

create or replace function public.mark_region_outbox(p_ids bigint[], p_error text default null)
returns void language sql security definer set search_path = public as $$
    update region_outbox
    set delivered_at = case when p_error is null then now() else delivered_at end,
        attempts = attempts + 1,
        last_error = p_error
    where id = any(p_ids);
$$;

-- ============================================================================
-- 6. KATALOGTRIGGERS I HEMREGIONEN
-- ============================================================================

create or replace function public.on_auth_user_directory()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op = 'INSERT' then
        perform broadcast_region_message('directory_user',
            jsonb_build_object('user_id', new.id, 'home_region', current_region()));
        return new;
    else
        perform broadcast_region_message('user_erase', jsonb_build_object('user_id', old.id));
        return old;
    end if;
end $$;

-- Namnet sorterar före on_auth_user_created så katalograden finns först
create trigger on_auth_user_a_directory after insert or delete on auth.users
    for each row execute function public.on_auth_user_directory();

create or replace function public.sync_email_directory()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op <> 'INSERT' and old.is_verified then
        perform broadcast_region_message('directory_email_delete',
            jsonb_build_object('user_id', old.user_id, 'email_hash', email_hash(old.email)));
    end if;
    if tg_op <> 'DELETE' and new.is_verified then
        perform broadcast_region_message('directory_email_upsert',
            jsonb_build_object('user_id', new.user_id, 'email_hash', email_hash(new.email)));
    end if;
    return null;
end $$;

create trigger trg_sync_email_directory after insert or delete or update of is_verified, email
    on public.user_identities
    for each row execute function public.sync_email_directory();

-- ============================================================================
-- 7. ÄRENDETRIGGERS SKRIVNA OM: går via deliver_to_user
-- ============================================================================

-- 7.1 Deltagare → inkorgsrad i deltagarens hemregion
create or replace function public.sync_inbox_on_participant()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op = 'INSERT' then
        perform deliver_to_user(new.user_id, 'inbox_upsert', jsonb_build_object(
            'user_id', new.user_id,
            'case_id', c.id,
            'case_region', current_region(),
            'owner_org_id', c.owner_org_id,
            'org_name', o.name,
            'case_title', c.title,
            'case_status', c.status,
            'assignee_id', c.assignee_id,
            'github_status', c.github_status,
            'last_activity_at', c.updated_at,
            'is_unread', new.user_id is distinct from c.created_by,
            'notify_email_hash', case when new.notify_email is null then null else email_hash(new.notify_email) end,
            'total_open_tasks', (select count(*) from case_tasks t where t.case_id = c.id and not t.is_completed)))
        from cases c
        join organizations o on o.id = c.owner_org_id
        where c.id = new.case_id;
        return new;
    else
        perform deliver_to_user(old.user_id, 'inbox_delete',
            jsonb_build_object('user_id', old.user_id, 'case_id', old.case_id));
        return old;
    end if;
end $$;

create trigger trg_sync_inbox_participant after insert or delete on public.case_participants
    for each row execute function public.sync_inbox_on_participant();

-- Skaparen: sätt inbjudningsadressen till hens e-post i JWT
create or replace function public.add_case_creator_as_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.created_by is not null then
        insert into case_participants (case_id, user_id, role, notify_email)
        values (new.id, new.created_by, 'owner', lower(auth.jwt() ->> 'email'))
        on conflict (user_id, case_id) do nothing;
    end if;
    return null;
end $$;

-- 7.2 Ärendeändring → alla deltagares inkorgar
create or replace function public.sync_inbox_on_case_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    r record;
begin
    for r in select user_id from case_participants where case_id = new.id loop
        perform deliver_to_user(r.user_id, 'inbox_patch', jsonb_build_object(
            'user_id', r.user_id,
            'case_id', new.id,
            'case_title', new.title,
            'case_status', new.status,
            'assignee_id', new.assignee_id,
            'github_status', new.github_status));
    end loop;
    return null;
end $$;

-- 7.3 Ny händelse → lyft upp hos mottagarna (respekterar visible_to_user_ids)
create or replace function public.sync_inbox_on_new_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    r record;
    v_preview text := left(coalesce(new.content_text, ''), 140);
begin
    for r in select user_id from case_participants where case_id = new.case_id loop
        if new.actor_id is not null and r.user_id = new.actor_id then
            perform deliver_to_user(r.user_id, 'inbox_patch', jsonb_build_object(
                'user_id', r.user_id, 'case_id', new.case_id,
                'last_message_preview', v_preview, 'last_activity_at', new.created_at));
        elsif new.visible_to_user_ids is null or r.user_id = any(new.visible_to_user_ids) then
            perform deliver_to_user(r.user_id, 'inbox_patch', jsonb_build_object(
                'user_id', r.user_id, 'case_id', new.case_id, 'raise', true,
                'last_message_preview', v_preview, 'last_activity_at', new.created_at));
        end if;
    end loop;

    update cases set updated_at = new.created_at where id = new.case_id;
    return null;
end $$;

-- 7.4 Deluppgifter → belastning hos ansvarig + antal öppna hos alla deltagare
create or replace function public.sync_inbox_on_task_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_case uuid;
    v_open int;
    r record;
begin
    -- Tidigare ansvarig tappar uppgiften
    if tg_op <> 'INSERT' and old.assignee_id is not null
       and (tg_op = 'DELETE' or new.assignee_id is distinct from old.assignee_id) then
        perform deliver_to_user(old.assignee_id, 'task_load_delete',
            jsonb_build_object('user_id', old.assignee_id, 'task_id', old.id));
    end if;

    -- Nuvarande ansvarig får aktuell belastning
    if tg_op <> 'DELETE' and new.assignee_id is not null then
        perform deliver_to_user(new.assignee_id, 'task_load_upsert', jsonb_build_object(
            'user_id', new.assignee_id,
            'task_id', new.id,
            'case_id', new.case_id,
            'case_region', current_region(),
            'due_at', new.due_at,
            'remaining_minutes', new.remaining_minutes,
            'is_completed', new.is_completed));
    end if;

    -- Antal öppna uppgifter ändras bara vid insert/delete/klarmarkering
    if tg_op = 'UPDATE' and new.is_completed is not distinct from old.is_completed
       and new.case_id is not distinct from old.case_id then
        return null;
    end if;

    v_case := case when tg_op = 'DELETE' then old.case_id else new.case_id end;
    select count(*) into v_open from case_tasks where case_id = v_case and not is_completed;
    for r in select user_id from case_participants where case_id = v_case loop
        perform deliver_to_user(r.user_id, 'inbox_patch', jsonb_build_object(
            'user_id', r.user_id, 'case_id', v_case, 'total_open_tasks', v_open));
    end loop;
    return null;
end $$;

-- Ersatt av user_task_load + inbox_patch
drop function if exists public.refresh_inbox_task_stats(uuid);

-- ============================================================================
-- 8. RLS: avsändaradress kontrolleras mot den globala katalogen
-- ============================================================================

drop policy if exists "Participants post messages" on public.case_events;
create policy "Participants post messages" on public.case_events
    for insert to authenticated with check (
        public.is_case_participant(case_id)
        and actor_id = (select auth.uid())
        and event_type = 'message'
        and external_event_id is null
        and public.owns_verified_email(actor_email)
        and (visible_to_user_ids is null or public.all_are_participants(case_id, visible_to_user_ids))
    );

-- ============================================================================
-- 9. KAPACITET: läser user_task_load (täcker ärenden i alla regioner)
-- ============================================================================

create or replace function public.get_user_weekly_capacity(
    weeks_ahead int default 4,
    exclude_personal boolean default true,
    filter_identity_ids uuid[] default null
)
returns table (
    iso_year int, iso_week int, week_start date,
    booked_minutes bigint, capacity_minutes int, remaining_minutes bigint, is_overbooked boolean
)
language sql stable security definer set search_path = public as $$
    with cap as (
        select coalesce(
            (select p.weekly_capacity_minutes from user_preferences p where p.user_id = auth.uid()),
            2400) as c
    ),
    weeks as (
        select (date_trunc('week', (now() at time zone 'Europe/Stockholm'))
                + make_interval(weeks => g))::date as w_start
        from generate_series(0, greatest(weeks_ahead, 0)) as g
    ),
    my_tasks as (
        select date_trunc('week', l.due_at at time zone 'Europe/Stockholm')::date as w_start,
               l.remaining_minutes as mins
        from user_task_load l
        left join user_inbox_items u on u.case_id = l.case_id and u.user_id = l.user_id
        where l.user_id = auth.uid()
          and not l.is_completed
          and l.due_at is not null
          and (not exclude_personal or coalesce(u.identity_type, 'business') <> 'personal')
          and (filter_identity_ids is null or u.identity_id = any(filter_identity_ids))
    )
    select extract(isoyear from w.w_start)::int,
           extract(week from w.w_start)::int,
           w.w_start,
           coalesce(sum(m.mins), 0)::bigint,
           (select c from cap),
           ((select c from cap) - coalesce(sum(m.mins), 0))::bigint,
           coalesce(sum(m.mins), 0) > (select c from cap)
    from weeks w
    left join my_tasks m on m.w_start = w.w_start
    group by w.w_start
    order by w.w_start;
$$;

-- ============================================================================
-- 10. RÄTTIGHETER PÅ FUNKTIONER
-- ============================================================================

revoke execute on function
    public.enforce_org_region(),
    public.inbox_identity_guard(),
    public.home_region_of(uuid),
    public.refresh_my_task_stats(uuid, uuid),
    public.on_task_load_change(),
    public.apply_region_message(text, jsonb),
    public.deliver_to_user(uuid, text, jsonb),
    public.broadcast_region_message(text, jsonb),
    public.apply_region_batch(text, jsonb),
    public.fetch_region_outbox(text, int),
    public.mark_region_outbox(bigint[], text),
    public.on_auth_user_directory(),
    public.sync_email_directory(),
    public.sync_inbox_on_participant(),
    public.add_case_creator_as_owner(),
    public.sync_inbox_on_case_change(),
    public.sync_inbox_on_new_event(),
    public.sync_inbox_on_task_change()
from public, anon, authenticated;

grant execute on function
    public.apply_region_batch(text, jsonb),
    public.fetch_region_outbox(text, int),
    public.mark_region_outbox(bigint[], text)
to service_role;

alter publication supabase_realtime add table public.user_task_load;
