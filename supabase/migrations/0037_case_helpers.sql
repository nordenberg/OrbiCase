-- Resources on a case (decision 2026-12-26): a person who helps with a number of hours.
--
-- * The helper's hours are taken from the assignee's share; the case's time left is unchanged.
--   The assignee plans (time left − all helpers' hours), each helper plans their own hours.
-- * The helpers' hours together may never exceed the time left. When the time left goes down
--   below them, the helpers added last give way first.
-- * A helper becomes a participant of the case (access as usual) and sees their hours in their
--   inbox and planning. The assignee cannot be a helper on the same case.
-- * Changed by whoever may edit the case, or by the organization's admin from team planning.
--   Every change is written in the thread ('helper_changed').
-- * Team planning may also change the time left (team_update_case gets p_remaining).

create table public.case_helpers (
    case_id     uuid not null references public.cases(id) on delete cascade,
    user_id     uuid not null references auth.users(id) on delete cascade,
    minutes     int not null check (minutes > 0 and minutes <= 100000),
    added_by    uuid default auth.uid(),
    created_at  timestamptz not null default clock_timestamp(),
    primary key (case_id, user_id)
);
create index idx_case_helpers_user on public.case_helpers (user_id);
alter table public.case_helpers enable row level security;
create policy "Access views helpers" on public.case_helpers
    for select to authenticated using (public.has_case_access(case_id));
revoke all on public.case_helpers from anon, authenticated;
grant select on public.case_helpers to authenticated;

alter table public.case_events drop constraint case_events_event_type_check;
alter table public.case_events add constraint case_events_event_type_check
    check (event_type in ('message', 'status_change', 'email_in', 'file_added', 'github_event',
                          'topic_resolved', 'topic_reopened', 'topic_converted', 'topic_origin',
                          'participant_added', 'participant_removed', 'file_removed', 'planning_update',
                          'helper_changed'));

-- My share of a case's time left: the assignee's after the helpers, a helper's own hours.
create function public.my_case_minutes(p_case uuid, p_user uuid)
returns int language sql stable security definer set search_path = public as $$
    select case
        when c.status not in ('open', 'waiting') or c.kind <> 'case' then 0
        when c.assignee_id = p_user then
            greatest(coalesce(c.remaining_minutes, 0)
                     - coalesce((select sum(h.minutes) from case_helpers h where h.case_id = c.id), 0), 0)::int
        else coalesce((select h.minutes from case_helpers h where h.case_id = c.id and h.user_id = p_user), 0)
    end
    from cases c where c.id = p_case;
$$;

-- ----------------------------------------------------------------------------
-- Inbox: "time left" is my share (0015 otherwise unchanged)
-- ----------------------------------------------------------------------------
create or replace function public.sync_inbox_rows(p_case_ids uuid[], p_users uuid[])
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
        my_remaining_minutes = coalesce(my_case_minutes(c.id, u.user_id), 0),
        root_case_id         = c.root_case_id,
        root_title           = coalesce(r.title, c.title),
        path_ids             = c.ancestor_ids,
        path_titles          = coalesce((
                                   select array_agg(t.title order by t.depth)
                                   from cases t where t.id = any (c.ancestor_ids)), '{}'),
        nearest_project_id   = np.id,
        project_path         = np.path
    from cases c
    join organizations o on o.id = c.owner_org_id
    left join cases r on r.id = c.root_case_id
    left join lateral (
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
      and u.user_id = any (p_users)
      and u.case_origin = current_origin()
      and u.case_id = c.id;
$$;

-- ----------------------------------------------------------------------------
-- Planning: the assignee's share and the helpers' hours (0031 otherwise unchanged)
-- ----------------------------------------------------------------------------
create or replace function public.planning_load(p_user uuid, p_org uuid default null)
returns table (case_id uuid, title text, owner_org_id uuid, pool_org uuid, due_date date, start_date date,
               remaining_minutes int, priority int)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_planning_access(p_user, p_org);
    return query
    select c.id,
           case when exists (select 1 from case_access ca where ca.case_id = c.id and ca.user_id = (select auth.uid()))
                then c.title end,
           c.owner_org_id, x.pool, c.due_date, c.start_date, m.minutes, c.priority::int
      from cases c
      cross join lateral (select my_case_minutes(c.id, p_user) as minutes) m
      cross join lateral (
          select case when exists (select 1 from engagements e
                                    where e.user_id = p_user and e.org_id = c.owner_org_id and engagement_counts(e, p_org))
                      then c.owner_org_id end as pool) x
     where (c.assignee_id = p_user
            or c.id in (select h.case_id from case_helpers h where h.user_id = p_user))
       and c.status in ('open', 'waiting') and c.kind = 'case'
       and m.minutes > 0
       and (p_org is null or x.pool = p_org)
     order by c.due_date nulls last, c.id;
end $$;

-- ----------------------------------------------------------------------------
-- Consistency: time left going down, the assignee becoming a helper
-- ----------------------------------------------------------------------------
create function public.cases_helpers_fit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_excess int;
    h record;
    v_changed boolean := false;
begin
    -- The new assignee is no longer a helper on the case.
    if new.assignee_id is distinct from old.assignee_id and new.assignee_id is not null then
        delete from case_helpers where case_id = new.id and user_id = new.assignee_id;
        v_changed := found;
    end if;
    -- The helpers' hours must fit in the time left: the last added give way first.
    v_excess := coalesce((select sum(minutes) from case_helpers where case_id = new.id), 0)
                - coalesce(new.remaining_minutes, 0);
    if v_excess > 0 then
        for h in select * from case_helpers where case_id = new.id order by created_at desc, user_id loop
            exit when v_excess <= 0;
            if h.minutes <= v_excess then
                delete from case_helpers where case_id = h.case_id and user_id = h.user_id;
                v_excess := v_excess - h.minutes;
            else
                update case_helpers set minutes = minutes - v_excess where case_id = h.case_id and user_id = h.user_id;
                v_excess := 0;
            end if;
        end loop;
        v_changed := true;
    end if;
    if v_changed then
        perform deliver_inbox(participants_of(array[new.id]), array[new.id], 'refresh');
    end if;
    return null;
end $$;
create trigger trg_cases_helpers_fit after update of remaining_minutes, assignee_id on public.cases
    for each row execute function public.cases_helpers_fit();
revoke execute on function public.cases_helpers_fit() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- Add, change or remove a helper (p_minutes null or 0 = remove)
-- ----------------------------------------------------------------------------
create function public.set_case_helper(p_case uuid, p_user uuid, p_minutes int, p_org uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
    c cases%rowtype;
    v_old int;
    v_others int;
begin
    select * into c from cases where id = p_case for update;
    if not found then
        raise exception 'not_found';
    end if;
    -- From team planning: the organization's admin; otherwise whoever may edit the case.
    if p_org is not null then
        perform check_team_access(p_org);
        if c.owner_org_id <> p_org then
            raise exception 'not_found';
        end if;
    elsif not can_contribute(p_case) then
        raise exception 'forbidden';
    end if;
    if c.kind <> 'case' then
        raise exception 'invalid';
    end if;
    if p_user = c.assignee_id then
        raise exception 'helper_is_assignee';
    end if;

    select minutes into v_old from case_helpers where case_id = p_case and user_id = p_user;
    if coalesce(p_minutes, 0) <= 0 then
        if v_old is null then
            return;
        end if;
        delete from case_helpers where case_id = p_case and user_id = p_user;
    else
        if v_old is not distinct from p_minutes then
            return;
        end if;
        if v_old is null
           and not exists (select 1 from organization_members where org_id = c.owner_org_id and user_id = p_user)
           and not exists (select 1 from case_access where case_id = p_case and user_id = p_user) then
            raise exception 'assignee_needs_access';
        end if;
        v_others := coalesce((select sum(minutes) from case_helpers where case_id = p_case and user_id <> p_user), 0);
        if v_others + p_minutes > coalesce(c.remaining_minutes, 0) then
            raise exception 'helper_exceeds_remaining';
        end if;
        insert into case_helpers (case_id, user_id, minutes) values (p_case, p_user, p_minutes)
            on conflict (case_id, user_id) do update set minutes = excluded.minutes;
        -- The helper takes part in the case (access, inbox).
        insert into case_participants (case_id, user_id, role) values (p_case, p_user, 'participant')
            on conflict do nothing;
    end if;

    perform deliver_inbox(participants_of(array[p_case]), array[p_case], 'refresh');
    insert into case_events (case_id, actor_id, event_type, metadata)
    values (p_case, (select auth.uid()), 'helper_changed',
            jsonb_build_object('user_id', p_user, 'from', v_old, 'to', nullif(coalesce(p_minutes, 0), 0),
                               'team', p_org is not null));
end $$;

-- ----------------------------------------------------------------------------
-- Team planning: the case's helpers, and changing its time left (0036)
-- ----------------------------------------------------------------------------
drop function public.team_case(uuid, uuid);
create function public.team_case(p_org uuid, p_case uuid)
returns table (id uuid, title text, kind text, status text, project_title text, due_date date, start_date date,
               remaining_minutes int, priority int, assignee_id uuid, has_access boolean, helpers jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_team_access(p_org);
    return query
    select c.id, c.title, c.kind::text, c.status::text, case when r.kind = 'project' and r.id <> c.id then r.title end,
           c.due_date, c.start_date, c.remaining_minutes::int, c.priority::int, c.assignee_id,
           exists (select 1 from case_access ca where ca.case_id = c.id and ca.user_id = (select auth.uid())),
           coalesce((select jsonb_agg(jsonb_build_object('user_id', h.user_id, 'minutes', h.minutes) order by h.created_at)
                       from case_helpers h where h.case_id = c.id), '[]'::jsonb)
      from cases c
      left join cases r on r.id = c.root_case_id
     where c.id = p_case and c.owner_org_id = p_org;
    if not found then
        raise exception 'not_found';
    end if;
end $$;

drop function public.team_update_case(uuid, uuid, date, uuid);
create function public.team_update_case(p_org uuid, p_case uuid, p_due date, p_assignee uuid, p_remaining int)
returns void language plpgsql security definer set search_path = public as $$
declare
    c cases%rowtype;
    v_changes jsonb := '{}'::jsonb;
begin
    perform check_team_access(p_org);
    select * into c from cases where id = p_case and owner_org_id = p_org and kind = 'case' for update;
    if not found then
        raise exception 'not_found';
    end if;
    if p_due is null or p_assignee is null or p_remaining is null or p_remaining < 0 or p_remaining > 100000 then
        raise exception 'invalid';
    end if;
    if not exists (select 1 from organization_members where org_id = p_org and user_id = p_assignee) then
        raise exception 'assignee_needs_access';
    end if;

    if c.due_date is distinct from p_due then
        v_changes := v_changes || jsonb_build_object('due_date', jsonb_build_object('from', c.due_date, 'to', p_due));
    end if;
    if c.assignee_id is distinct from p_assignee then
        v_changes := v_changes || jsonb_build_object('assignee', jsonb_build_object('from', c.assignee_id, 'to', p_assignee));
    end if;
    if c.remaining_minutes is distinct from p_remaining then
        v_changes := v_changes || jsonb_build_object('remaining', jsonb_build_object('from', c.remaining_minutes, 'to', p_remaining));
    end if;
    if v_changes = '{}'::jsonb then
        return;
    end if;

    perform set_config('orbicase.team_edit', p_org::text, true);
    update cases
       set due_date = p_due,
           assignee_id = p_assignee,
           remaining_minutes = p_remaining,
           start_date = case when start_date > p_due then null else start_date end
     where id = p_case;
    perform set_config('orbicase.team_edit', '', true);

    insert into case_events (case_id, actor_id, event_type, metadata)
    values (p_case, (select auth.uid()), 'planning_update', v_changes);
end $$;

-- Existing inbox rows for cases held here: my share. (Not current_origin(): a new database has no
-- region row yet while the migrations run.)
update user_inbox_items u set my_remaining_minutes = coalesce(my_case_minutes(u.case_id, u.user_id), 0)
 where exists (select 1 from cases c where c.id = u.case_id)
   and u.my_remaining_minutes is distinct from coalesce(my_case_minutes(u.case_id, u.user_id), 0);

revoke all on function public.my_case_minutes(uuid, uuid), public.set_case_helper(uuid, uuid, int, uuid),
    public.team_case(uuid, uuid), public.team_update_case(uuid, uuid, date, uuid, int) from public, anon;
revoke all on function public.my_case_minutes(uuid, uuid) from authenticated;
grant execute on function public.set_case_helper(uuid, uuid, int, uuid), public.team_case(uuid, uuid),
    public.team_update_case(uuid, uuid, date, uuid, int) to authenticated;
