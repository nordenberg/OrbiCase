-- ============================================================================
-- 0002_cases_and_access.sql – ärendeträdet, deltagare och åtkomst
-- Spec: docs/spec/3-funktioner.md avsnitt C (träd, projekt, fasta attribut) och D (åtkomst)
--
-- Åtkomst räknas färdigt i case_access av triggers i samma transaktion.
-- TODO (worker, avsnitt 2 princip 2): vid stora förändringar (t.ex. ändrat
-- access_mode högt upp i ett stort träd) ska omräkningen göras av apps/worker.
-- refresh_case_access() är skriven så att workern kan anropa samma funktion.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Ärenden
-- ----------------------------------------------------------------------------
create table public.cases (
    -- Identitet och träd
    id                    uuid primary key default gen_random_uuid(),
    owner_org_id          uuid not null references public.organizations(id) on delete cascade
                              default public.my_personal_org_id(),
    parent_case_id        uuid references public.cases(id) on delete cascade,
    root_case_id          uuid not null,
    ancestor_ids          uuid[] not null default '{}',   -- roten först, föräldern sist
    depth                 int not null default 0 check (depth between 0 and 5),  -- max 6 nivåer
    kind                  text not null default 'case' check (kind in ('case', 'project')),
    -- Innehåll
    title                 text not null check (length(btrim(title)) between 1 and 500),
    description_json      jsonb,
    -- Arbetsflöde
    status                text not null default 'open' check (status in ('open', 'waiting', 'resolved', 'closed')),
    assignee_id           uuid,               -- ingen FK: kan ha konto i annan region
    due_date              date,
    start_date            date,
    remaining_minutes     int check (remaining_minutes >= 0),
    priority              smallint check (priority in (1, 2, 3)),   -- 1 = viktigast, NULL = ingen
    -- Åtkomst (NULL vid insert = ärv förälderns child_access_default, se trigger)
    access_mode           text not null check (access_mode in ('inherit', 'org', 'owners')),
    child_access_default  text not null default 'inherit' check (child_access_default in ('inherit', 'org', 'owners')),
    -- Livscykel
    created_by            uuid not null default auth.uid(),
    created_at            timestamptz not null default now(),
    updated_at            timestamptz not null default now(),
    closed_at             timestamptz,
    -- Övrigt
    custom_fields         jsonb not null default '{}'::jsonb,
    check (start_date is null or due_date is null or start_date <= due_date)
);
create index idx_cases_parent on public.cases (parent_case_id);
create index idx_cases_ancestors on public.cases using gin (ancestor_ids);
create index idx_cases_org on public.cases (owner_org_id);
create index idx_cases_assignee_open on public.cases (assignee_id, due_date)
    where assignee_id is not null and status in ('open', 'waiting');

-- ----------------------------------------------------------------------------
-- 2. Deltagare, undantag och färdigräknad åtkomst
-- ----------------------------------------------------------------------------
-- Ingen FK mot auth.users: deltagare kan ha sitt konto i en annan region.
create table public.case_participants (
    case_id       uuid not null references public.cases(id) on delete cascade,
    user_id       uuid not null,
    role          text not null default 'participant' check (role in ('owner', 'participant', 'guest')),
    notify_email  text check (notify_email = lower(notify_email)),  -- adressen personen bjöds in på
    added_by      uuid default auth.uid(),
    added_at      timestamptz not null default now(),
    primary key (case_id, user_id)
);
create index idx_case_participants_user on public.case_participants (user_id);

-- "Klicka ur": en lista över undantag, inte en frusen lista över vilka som har åtkomst.
create table public.case_access_exclusions (
    case_id     uuid not null references public.cases(id) on delete cascade,
    user_id     uuid not null,
    created_by  uuid default auth.uid(),
    created_at  timestamptz not null default now(),
    primary key (case_id, user_id)
);

-- Vem har åtkomst – underhålls av refresh_case_access(), läses av RLS.
create table public.case_access (
    user_id  uuid not null,
    case_id  uuid not null references public.cases(id) on delete cascade,
    primary key (user_id, case_id)
);
create index idx_case_access_case on public.case_access (case_id);

-- ----------------------------------------------------------------------------
-- 3. Behörighetsfunktioner (används i policies)
-- ----------------------------------------------------------------------------
create or replace function public.has_case_access(target_case_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from case_access
        where user_id = (select auth.uid()) and case_id = target_case_id
    );
$$;

-- Ägare av ärendet eller av något överordnat ärende.
create or replace function public.is_case_owner(target_case_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1
        from cases c
        join case_participants p
          on p.case_id = c.id or p.case_id = any (c.ancestor_ids)
        where c.id = target_case_id
          and p.user_id = (select auth.uid())
          and p.role = 'owner'
    );
$$;

-- Får skapa underärenden och redigera: åtkomst + (medlem i ägarorganisationen eller
-- direkt ägare/deltagare i ärendet eller ovanför). Gäster får inte skapa i ägarorganisationen.
create or replace function public.can_contribute(target_case_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select has_case_access(target_case_id) and exists (
        select 1 from cases c
        where c.id = target_case_id
          and (
            is_org_member(c.owner_org_id)
            or exists (
                select 1 from case_participants p
                where p.user_id = (select auth.uid())
                  and p.role in ('owner', 'participant')
                  and (p.case_id = c.id or p.case_id = any (c.ancestor_ids))
            )
          )
    );
$$;

-- ----------------------------------------------------------------------------
-- 4. Åtkomstberäkning (avsnitt 3.D)
-- En person har åtkomst om:
--   1. hen är direkt inblandad (ägare, deltagare, gäst – ansvarig blir deltagare),
--   2. hen äger något överordnat ärende (kan inte klickas ur),
--   3. hen har åtkomst till föräldern och access_mode tillåter arv
--      (inherit: alla utom urklickade; org: bara ägarorganisationens medlemmar
--       utom urklickade; owners: inget arv).
-- Räknar om ärendet och hela dess underträd, uppifrån och ned.
-- ----------------------------------------------------------------------------
create or replace function public.refresh_case_access(p_case_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    r record;
begin
    for r in
        select c.id, c.parent_case_id, c.access_mode, c.owner_org_id, c.ancestor_ids
        from cases c
        where c.id = p_case_id or p_case_id = any (c.ancestor_ids)
        order by c.depth
    loop
        delete from case_access where case_id = r.id;

        insert into case_access (user_id, case_id)
        select distinct s.user_id, r.id
        from (
            -- 1. direkt inblandade
            select p.user_id from case_participants p where p.case_id = r.id
            union
            -- 2. ägare ovanför
            select p.user_id from case_participants p
            where p.case_id = any (r.ancestor_ids) and p.role = 'owner'
            union
            -- 3. arv från föräldern (föräldern är redan omräknad: ordning på depth)
            select a.user_id from case_access a
            where r.parent_case_id is not null
              and a.case_id = r.parent_case_id
              and r.access_mode in ('inherit', 'org')
              and not exists (
                  select 1 from case_access_exclusions e
                  where e.case_id = r.id and e.user_id = a.user_id)
              and (r.access_mode = 'inherit' or exists (
                  select 1 from organization_members m
                  where m.org_id = r.owner_org_id and m.user_id = a.user_id))
        ) s;
    end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 5. Triggers på cases
-- ----------------------------------------------------------------------------

-- 5.1 Före insert: fyll trädfälten från föräldern och kontrollera reglerna.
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
            raise exception 'Överordnat ärende finns inte';
        end if;
        -- Ett underärende har alltid samma ägarorganisation (och region) som föräldern.
        new.owner_org_id := p.owner_org_id;
        new.root_case_id := p.root_case_id;
        new.ancestor_ids := p.ancestor_ids || p.id;
        new.depth := p.depth + 1;
        new.access_mode := coalesce(new.access_mode, p.child_access_default);
        if new.depth > 5 then
            raise exception 'Max 6 nivåer i ett ärendeträd';
        end if;
        if new.kind = 'project' and p.kind <> 'project' then
            raise exception 'Ett projekt får bara ligga på toppnivå eller under ett annat projekt';
        end if;
    end if;

    if new.status = 'closed' then
        new.closed_at := coalesce(new.closed_at, now());
    else
        new.closed_at := null;
    end if;
    return new;
end $$;

create trigger trg_cases_before_insert before insert on public.cases
    for each row execute function public.cases_before_insert();

-- 5.2 Före update: livscykel, ägarbehörighet, projektregler och flytt.
create or replace function public.cases_before_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    p cases%rowtype;
    v_subtree_extra int;
begin
    new.updated_at := now();

    -- Underträdets trädfält skrivs av cases_after_update (nästlad trigger) när ett
    -- överordnat ärende flyttas – släpp igenom den uppdateringen oförändrad.
    if pg_trigger_depth() > 1 and new.parent_case_id is not distinct from old.parent_case_id then
        return new;
    end if;

    -- Trädfälten ändras bara här, aldrig direkt.
    new.root_case_id := old.root_case_id;
    new.ancestor_ids := old.ancestor_ids;
    new.depth := old.depth;
    new.owner_org_id := old.owner_org_id;

    if new.status is distinct from old.status then
        new.closed_at := case when new.status = 'closed' then now() end;
    end if;

    -- Bara ägare (av ärendet eller ovanför) får ändra synlighet eller flytta.
    -- auth.uid() är NULL för server-kod (service role), som alltid får.
    if (select auth.uid()) is not null
       and (new.access_mode is distinct from old.access_mode
            or new.child_access_default is distinct from old.child_access_default
            or new.parent_case_id is distinct from old.parent_case_id)
       and not is_case_owner(old.id) then
        raise exception 'Bara ägare får ändra synlighet eller flytta ärendet';
    end if;

    -- Flytt i trädet
    if new.parent_case_id is distinct from old.parent_case_id then
        if new.parent_case_id is null then
            new.root_case_id := new.id;
            new.ancestor_ids := '{}';
            new.depth := 0;
        else
            select * into p from cases where id = new.parent_case_id for share;
            if not found then
                raise exception 'Överordnat ärende finns inte';
            end if;
            if p.id = new.id or new.id = any (p.ancestor_ids) then
                raise exception 'Ett ärende kan inte flyttas in under sig självt';
            end if;
            if p.owner_org_id <> old.owner_org_id then
                raise exception 'Ett ärende kan inte flyttas till en annan organisation';
            end if;
            if (select auth.uid()) is not null and not can_contribute(p.id) then
                raise exception 'Saknar behörighet till det nya överordnade ärendet';
            end if;
            new.root_case_id := p.root_case_id;
            new.ancestor_ids := p.ancestor_ids || p.id;
            new.depth := p.depth + 1;
        end if;

        select coalesce(max(c.depth) - old.depth, 0) into v_subtree_extra
        from cases c where old.id = any (c.ancestor_ids);
        if new.depth + v_subtree_extra > 5 then
            raise exception 'Max 6 nivåer i ett ärendeträd';
        end if;
    end if;

    -- Projektregler (gäller både befordran och flytt)
    if new.kind = 'project' and new.parent_case_id is not null
       and (select kind from cases where id = new.parent_case_id) <> 'project' then
        raise exception 'Ett projekt får bara ligga på toppnivå eller under ett annat projekt';
    end if;
    if new.kind = 'case' and old.kind = 'project' and exists (
        select 1 from cases where parent_case_id = old.id and kind = 'project') then
        raise exception 'Projektet har delprojekt och kan inte göras om till ett vanligt ärende';
    end if;

    return new;
end $$;

create trigger trg_cases_before_update before update on public.cases
    for each row execute function public.cases_before_update();

-- 5.3 Efter insert: skaparen blir ägare, ansvarig blir deltagare, åtkomst räknas.
create or replace function public.cases_after_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    insert into case_participants (case_id, user_id, role, added_by)
    values (new.id, new.created_by, 'owner', new.created_by)
    on conflict do nothing;

    if new.assignee_id is not null then
        insert into case_participants (case_id, user_id, role, added_by)
        values (new.id, new.assignee_id, 'participant', new.created_by)
        on conflict do nothing;
    end if;

    perform refresh_case_access(new.id);
    return null;
end $$;

create trigger trg_cases_after_insert after insert on public.cases
    for each row execute function public.cases_after_insert();

-- 5.4 Efter update: flytta underträdet, ny ansvarig blir deltagare, räkna om åtkomst.
create or replace function public.cases_after_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.parent_case_id is distinct from old.parent_case_id then
        update cases c set
            root_case_id = new.root_case_id,
            ancestor_ids = new.ancestor_ids || new.id || c.ancestor_ids[old.depth + 2 :],
            depth = c.depth - old.depth + new.depth
        where old.id = any (c.ancestor_ids);
    end if;

    if new.assignee_id is not null and new.assignee_id is distinct from old.assignee_id then
        insert into case_participants (case_id, user_id, role)
        values (new.id, new.assignee_id, 'participant')
        on conflict do nothing;
    end if;

    if new.parent_case_id is distinct from old.parent_case_id
       or new.access_mode is distinct from old.access_mode then
        perform refresh_case_access(new.id);
    end if;
    return null;
end $$;

create trigger trg_cases_after_update after update of parent_case_id, access_mode, assignee_id
    on public.cases
    for each row execute function public.cases_after_update();

-- ----------------------------------------------------------------------------
-- 6. Triggers på deltagare, undantag och medlemskap → räkna om åtkomst
-- ----------------------------------------------------------------------------
create or replace function public.case_participants_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op = 'DELETE' then
        perform refresh_case_access(old.case_id);
    else
        perform refresh_case_access(new.case_id);
    end if;
    return null;
end $$;

create trigger trg_case_participants_changed
    after insert or delete or update of role on public.case_participants
    for each row execute function public.case_participants_changed();

create or replace function public.case_access_exclusions_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op = 'DELETE' then
        perform refresh_case_access(old.case_id);
    else
        perform refresh_case_access(new.case_id);
    end if;
    return null;
end $$;

create trigger trg_case_access_exclusions_changed
    after insert or delete on public.case_access_exclusions
    for each row execute function public.case_access_exclusions_changed();

-- Medlemskap påverkar ärenden med access_mode = 'org' i organisationen.
-- TODO (worker): flyttas till apps/worker – kan beröra många ärenden.
create or replace function public.organization_members_changed()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_org uuid := coalesce(new.org_id, old.org_id);
    r record;
begin
    for r in
        select c.id from cases c
        where c.owner_org_id = v_org and c.access_mode = 'org'
          -- bara de översta org-ärendena; refresh tar underträdet
          and not exists (
              select 1 from cases a
              where a.id = any (c.ancestor_ids) and a.access_mode = 'org')
    loop
        perform refresh_case_access(r.id);
    end loop;
    return null;
end $$;

create trigger trg_organization_members_changed
    after insert or delete on public.organization_members
    for each row execute function public.organization_members_changed();

-- ----------------------------------------------------------------------------
-- 7. Row Level Security
-- ----------------------------------------------------------------------------
alter table public.cases                  enable row level security;
alter table public.case_participants      enable row level security;
alter table public.case_access_exclusions enable row level security;
alter table public.case_access            enable row level security;

-- Klienten skapar ärenden med eget id och läser sedan (ingen INSERT … RETURNING),
-- så policyn behöver inget undantag för skaparen.
create policy "Access views cases" on public.cases
    for select to authenticated using (public.has_case_access(id));
create policy "Members and contributors create cases" on public.cases
    for insert to authenticated with check (
        created_by = (select auth.uid())
        and case
            when parent_case_id is null then public.is_org_member(owner_org_id)
            else public.can_contribute(parent_case_id)
        end
    );
create policy "Contributors update cases" on public.cases
    for update to authenticated
    using (public.can_contribute(id)) with check (public.can_contribute(id));
create policy "Owners delete cases" on public.cases
    for delete to authenticated using (public.is_case_owner(id));

create policy "Access views participants" on public.case_participants
    for select to authenticated using (public.has_case_access(case_id));
create policy "Owners add participants" on public.case_participants
    for insert to authenticated with check (public.is_case_owner(case_id));
create policy "Owners change roles" on public.case_participants
    for update to authenticated
    using (public.is_case_owner(case_id)) with check (public.is_case_owner(case_id));
create policy "Owners remove participants, users leave" on public.case_participants
    for delete to authenticated
    using (user_id = (select auth.uid()) or public.is_case_owner(case_id));

create policy "Access views exclusions" on public.case_access_exclusions
    for select to authenticated using (public.has_case_access(case_id));
create policy "Owners add exclusions" on public.case_access_exclusions
    for insert to authenticated with check (public.is_case_owner(case_id));
create policy "Owners remove exclusions" on public.case_access_exclusions
    for delete to authenticated using (public.is_case_owner(case_id));

create policy "Users view own access" on public.case_access
    for select to authenticated using (user_id = (select auth.uid()));

-- ----------------------------------------------------------------------------
-- 8. Rättigheter (vad klienten får läsa och skriva)
-- ----------------------------------------------------------------------------
grant select, delete on public.cases to authenticated;
grant insert (id, owner_org_id, parent_case_id, kind, title, description_json, status,
              assignee_id, due_date, start_date, remaining_minutes, priority,
              access_mode, child_access_default, custom_fields)
    on public.cases to authenticated;
grant update (parent_case_id, kind, title, description_json, status, assignee_id,
              due_date, start_date, remaining_minutes, priority,
              access_mode, child_access_default, custom_fields)
    on public.cases to authenticated;

grant select, delete on public.case_participants to authenticated;
grant insert (case_id, user_id, role) on public.case_participants to authenticated;
grant update (role) on public.case_participants to authenticated;

grant select, delete on public.case_access_exclusions to authenticated;
grant insert (case_id, user_id) on public.case_access_exclusions to authenticated;

grant select on public.case_access to authenticated;

grant execute on function
    public.has_case_access(uuid),
    public.is_case_owner(uuid),
    public.can_contribute(uuid),
    public.is_org_member(uuid, text),
    public.my_personal_org_id()
to authenticated;

revoke execute on function
    public.refresh_case_access(uuid),
    public.cases_before_insert(),
    public.cases_before_update(),
    public.cases_after_insert(),
    public.cases_after_update(),
    public.case_participants_changed(),
    public.case_access_exclusions_changed(),
    public.organization_members_changed()
from public, anon, authenticated;
