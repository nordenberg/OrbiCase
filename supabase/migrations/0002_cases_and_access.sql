-- ============================================================================
-- 0002_cases_and_access.sql – the case tree, participants and access
-- Spec: docs/spec/3-funktioner.md section C (tree, projects, fixed attributes) and D (access)
--
-- Access is precomputed in case_access by triggers in the same transaction.
-- TODO (worker, section 2 principle 2): for large changes (e.g. access_mode
-- changed high up in a big tree) the recomputation should be done by apps/worker.
-- refresh_case_access() is written so that the worker can call the same function.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Cases
-- ----------------------------------------------------------------------------
create table public.cases (
    -- Identity and tree
    id                    uuid primary key default gen_random_uuid(),
    owner_org_id          uuid not null references public.organizations(id) on delete cascade
                              default public.my_personal_org_id(),
    parent_case_id        uuid references public.cases(id) on delete cascade,
    root_case_id          uuid not null,
    ancestor_ids          uuid[] not null default '{}',   -- root first, parent last
    depth                 int not null default 0 check (depth between 0 and 5),  -- max 6 levels
    kind                  text not null default 'case' check (kind in ('case', 'project')),
    -- Content
    title                 text not null check (length(btrim(title)) between 1 and 500),
    description_json      jsonb,
    -- Workflow
    status                text not null default 'open' check (status in ('open', 'waiting', 'resolved', 'closed')),
    assignee_id           uuid,               -- no FK: may have an account in another region
    due_date              date,
    start_date            date,
    remaining_minutes     int check (remaining_minutes >= 0),
    priority              smallint check (priority in (1, 2, 3)),   -- 1 = most important, NULL = none
    -- Access (NULL on insert = inherit the parent's child_access_default, see trigger)
    access_mode           text not null check (access_mode in ('inherit', 'org', 'owners')),
    child_access_default  text not null default 'inherit' check (child_access_default in ('inherit', 'org', 'owners')),
    -- Lifecycle
    created_by            uuid not null default auth.uid(),
    created_at            timestamptz not null default now(),
    updated_at            timestamptz not null default now(),
    closed_at             timestamptz,
    -- Other
    custom_fields         jsonb not null default '{}'::jsonb,
    check (start_date is null or due_date is null or start_date <= due_date)
);
create index idx_cases_parent on public.cases (parent_case_id);
create index idx_cases_ancestors on public.cases using gin (ancestor_ids);
create index idx_cases_org on public.cases (owner_org_id);
create index idx_cases_assignee_open on public.cases (assignee_id, due_date)
    where assignee_id is not null and status in ('open', 'waiting');

-- ----------------------------------------------------------------------------
-- 2. Participants, exclusions and precomputed access
-- ----------------------------------------------------------------------------
-- No FK to auth.users: participants may have their account in another region.
create table public.case_participants (
    case_id       uuid not null references public.cases(id) on delete cascade,
    user_id       uuid not null,
    role          text not null default 'participant' check (role in ('owner', 'participant', 'guest')),
    notify_email  text check (notify_email = lower(notify_email)),  -- the address the person was invited at
    added_by      uuid default auth.uid(),
    added_at      timestamptz not null default now(),
    primary key (case_id, user_id)
);
create index idx_case_participants_user on public.case_participants (user_id);

-- "Click out": a list of exclusions, not a frozen list of who has access.
create table public.case_access_exclusions (
    case_id     uuid not null references public.cases(id) on delete cascade,
    user_id     uuid not null,
    created_by  uuid default auth.uid(),
    created_at  timestamptz not null default now(),
    primary key (case_id, user_id)
);

-- Who has access – maintained by refresh_case_access(), read by RLS.
create table public.case_access (
    user_id  uuid not null,
    case_id  uuid not null references public.cases(id) on delete cascade,
    primary key (user_id, case_id)
);
create index idx_case_access_case on public.case_access (case_id);

-- ----------------------------------------------------------------------------
-- 3. Permission functions (used in policies)
-- ----------------------------------------------------------------------------
create or replace function public.has_case_access(target_case_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from case_access
        where user_id = (select auth.uid()) and case_id = target_case_id
    );
$$;

-- Owner of the case or of any ancestor case.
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

-- May create subcases and edit: access + (member of the owner organization or
-- direct owner/participant in the case or above). Guests may not create in the owner organization.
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
-- 4. Access computation (section 3.D)
-- A person has access if:
--   1. they are directly involved (owner, participant, guest – the assignee becomes a participant),
--   2. they own an ancestor case (cannot be clicked out),
--   3. they have access to the parent and access_mode allows inheritance
--      (inherit: everyone except the clicked out; org: only members of the owner
--       organization except the clicked out; owners: no inheritance).
-- Recomputes the case and its whole subtree, top-down.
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
            -- 1. directly involved
            select p.user_id from case_participants p where p.case_id = r.id
            union
            -- 2. owners above
            select p.user_id from case_participants p
            where p.case_id = any (r.ancestor_ids) and p.role = 'owner'
            union
            -- 3. inherited from the parent (the parent is already recomputed: ordered by depth)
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
-- 5. Triggers on cases
-- ----------------------------------------------------------------------------

-- 5.1 Before insert: fill the tree fields from the parent and check the rules.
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

create trigger trg_cases_before_insert before insert on public.cases
    for each row execute function public.cases_before_insert();

-- 5.2 Before update: lifecycle, owner permission, project rules and moves.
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

create trigger trg_cases_before_update before update on public.cases
    for each row execute function public.cases_before_update();

-- 5.3 After insert: the creator becomes owner, the assignee a participant, access is computed.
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

-- 5.4 After update: move the subtree, a new assignee becomes a participant, recompute access.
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
-- 6. Triggers on participants, exclusions and membership → recompute access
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

-- Membership affects cases with access_mode = 'org' in the organization.
-- TODO (worker): move to apps/worker – may touch many cases.
create or replace function public.organization_members_changed()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_org uuid := coalesce(new.org_id, old.org_id);
    r record;
begin
    for r in
        select c.id from cases c
        where c.owner_org_id = v_org and c.access_mode = 'org'
          -- only the topmost org cases; refresh covers the subtree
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

-- The client creates cases with its own id and then reads (no INSERT … RETURNING),
-- so the policy needs no exception for the creator.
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
-- 8. Grants (what the client may read and write)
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
