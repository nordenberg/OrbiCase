-- ============================================================================
-- 0003_inbox.sql – global inbox (JOIN-free read path)
-- Spec: docs/spec/3-funktioner.md section A, docs/spec/6-dataregioner.md (case_origin)
--
-- One row per case I am DIRECTLY involved in (owner, participant, guest; the
-- assignee becomes a participant). Inherited access gives no row.
--
-- Now: rows are maintained by triggers in the same transaction.
-- TODO (worker, section 2 principle 2): other users' rows (title change, status change,
-- project path in subtrees, summaries and lifts) move to apps/worker.
-- Kept synchronous: the user's own row.
-- ============================================================================

create table public.user_inbox_items (
    user_id               uuid not null references auth.users(id) on delete cascade,
    case_origin           text not null default public.current_origin(),  -- the system's address
    case_id               uuid not null,         -- no FK: the case may live in another region/system
    -- Identity (the user picks per row)
    identity_id           uuid references public.user_identities(id) on delete set null,
    identity_type         text not null default 'business' check (identity_type in ('business', 'personal')),
    -- Copy of the case (NULL for text when the case lives in another region)
    my_role               text not null check (my_role in ('owner', 'participant', 'guest')),
    owner_org_id          uuid not null,
    org_name              text,
    case_title            text,
    case_kind             text not null default 'case',
    case_status           text not null,
    parent_case_id        uuid,
    assignee_id           uuid,
    due_date              date,
    priority              smallint,
    nearest_project_id    uuid,                  -- for the project view
    project_path          text[],                -- titles from the root to the nearest project
    -- Subtree summary (updated silently, without lifting)
    subtree_total         int not null default 0,
    subtree_done          int not null default 0,
    subtree_waiting       int not null default 0,
    subtree_overdue       int not null default 0,
    subtree_next_due      date,
    my_remaining_minutes  int not null default 0,
    last_message_preview  text,
    -- My state for the row
    inbox_state           text not null default 'inbox' check (inbox_state in ('inbox', 'snoozed', 'done')),
    is_unread             boolean not null default true,
    snoozed_until         timestamptz,
    last_activity_at      timestamptz not null default now(),
    primary key (user_id, case_origin, case_id)
);
create index idx_inbox_active on public.user_inbox_items (user_id, last_activity_at desc)
    where inbox_state = 'inbox';
create index idx_inbox_case on public.user_inbox_items (case_origin, case_id);

-- ----------------------------------------------------------------------------
-- Updates the denormalized columns for the given cases (all their rows).
-- ----------------------------------------------------------------------------
create or replace function public.sync_inbox_rows(p_case_ids uuid[])
returns void language sql security definer set search_path = public as $$
    update user_inbox_items u set
        org_name             = o.name,
        case_title           = c.title,
        case_kind            = c.kind,
        case_status          = c.status,
        parent_case_id       = c.parent_case_id,
        assignee_id          = c.assignee_id,
        due_date             = c.due_date,
        priority             = c.priority,
        my_remaining_minutes = case when c.assignee_id = u.user_id
                                    and c.status in ('open', 'waiting')
                                    then coalesce(c.remaining_minutes, 0) else 0 end,
        nearest_project_id   = np.id,
        project_path         = np.path
    from cases c
    join organizations o on o.id = c.owner_org_id
    left join lateral (
        -- nearest project: the case itself (if a project) or the nearest project above
        select pr.id,
               (select array_agg(t.title order by t.depth)
                from cases t
                where t.id = any (pr.ancestor_ids || pr.id)) as path
        from cases pr
        where pr.kind = 'project' and (pr.id = c.id or pr.id = any (c.ancestor_ids))
        order by pr.depth desc
        limit 1
    ) np on true
    where c.id = any (p_case_ids)
      and u.case_origin = current_origin()
      and u.case_id = c.id;
$$;

-- ----------------------------------------------------------------------------
-- Participant → inbox row
-- ----------------------------------------------------------------------------
create or replace function public.inbox_on_participant()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op = 'DELETE' then
        delete from user_inbox_items
        where user_id = old.user_id and case_origin = current_origin() and case_id = old.case_id;
        return null;
    end if;

    if tg_op = 'UPDATE' then
        update user_inbox_items set my_role = new.role
        where user_id = new.user_id and case_origin = current_origin() and case_id = new.case_id;
        return null;
    end if;

    -- Users with an account in another region get their row via region sync (built when the US opens).
    if not exists (select 1 from auth.users where id = new.user_id) then
        return null;
    end if;

    insert into user_inbox_items (
        user_id, case_id, my_role, owner_org_id, case_status, identity_type, is_unread, last_activity_at)
    select new.user_id, c.id, new.role, c.owner_org_id, c.status,
           case when o.org_type = 'personal' then 'personal' else 'business' end,
           -- own row is read; someone added by another user gets an unread row
           new.user_id is distinct from (select auth.uid()),
           now()
    from cases c
    join organizations o on o.id = c.owner_org_id
    where c.id = new.case_id
    on conflict (user_id, case_origin, case_id) do update set my_role = excluded.my_role;

    perform sync_inbox_rows(array[new.case_id]);
    return null;
end $$;

create trigger trg_inbox_on_participant
    after insert or delete or update of role on public.case_participants
    for each row execute function public.inbox_on_participant();

-- ----------------------------------------------------------------------------
-- The case changes → inbox rows (silently, without lifting)
-- Title/kind/move affect project_path in the whole subtree.
-- ----------------------------------------------------------------------------
create or replace function public.inbox_on_case_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.title is distinct from old.title
       or new.kind is distinct from old.kind
       or new.parent_case_id is distinct from old.parent_case_id then
        perform sync_inbox_rows(array(
            select c.id from cases c where c.id = new.id or new.id = any (c.ancestor_ids)));
    else
        perform sync_inbox_rows(array[new.id]);
    end if;
    return null;
end $$;

create trigger trg_inbox_on_case_change
    after update of title, kind, status, parent_case_id, assignee_id, due_date, priority, remaining_minutes
    on public.cases
    for each row execute function public.inbox_on_case_change();

create or replace function public.inbox_on_org_rename()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    update user_inbox_items set org_name = new.name where owner_org_id = new.id;
    return null;
end $$;

create trigger trg_inbox_on_org_rename after update of name on public.organizations
    for each row when (old.name is distinct from new.name)
    execute function public.inbox_on_org_rename();

-- ----------------------------------------------------------------------------
-- The user switches identity on a row: the type follows the identity.
-- ----------------------------------------------------------------------------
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

create trigger trg_inbox_identity_guard before update of identity_id on public.user_inbox_items
    for each row when (old.identity_id is distinct from new.identity_id)
    execute function public.inbox_identity_guard();

-- ----------------------------------------------------------------------------
-- Permissions: read own rows, change only state/identity
-- ----------------------------------------------------------------------------
alter table public.user_inbox_items enable row level security;

create policy "Users view own inbox" on public.user_inbox_items
    for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users update own inbox state" on public.user_inbox_items
    for update to authenticated
    using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

grant select on public.user_inbox_items to authenticated;
grant update (inbox_state, is_unread, snoozed_until, identity_id) on public.user_inbox_items to authenticated;

revoke execute on function
    public.sync_inbox_rows(uuid[]),
    public.inbox_on_participant(),
    public.inbox_on_case_change(),
    public.inbox_on_org_rename(),
    public.inbox_identity_guard()
from public, anon, authenticated;
