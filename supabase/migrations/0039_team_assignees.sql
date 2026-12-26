-- Team planning assigns only within the team (decision 2026-12-26): the assignee of a case and a
-- resource with hours, chosen from team planning, must be in the organization's team – members
-- who have it as their own organization, or people lent to it with an accepted engagement
-- (team_members, 0034). Otherwise the work would vanish from the team view: the person's time is
-- planned elsewhere. Owners and members of a new project only need to be in the organization.

create function public.check_team_person(p_org uuid, p_user uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
    if not exists (select 1 from team_members(p_org) t where t.user_id = p_user) then
        raise exception 'assignee_not_in_team';
    end if;
end $$;

-- The people who can be given work from team planning.
create function public.team_people(p_org uuid)
returns table (user_id uuid, display_name text, is_own boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_team_access(p_org);
    return query
    select t.user_id, p.display_name, t.is_own
      from team_members(p_org) t
      left join user_preferences p on p.user_id = t.user_id
     order by 3 desc, 2, 1;
end $$;

-- 0037, with the team rule for the assignee.
create or replace function public.team_update_case(p_org uuid, p_case uuid, p_due date, p_assignee uuid, p_remaining int)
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
    if c.assignee_id is distinct from p_assignee then
        perform check_team_person(p_org, p_assignee);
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

-- 0038, with the team rule for the assignee.
create or replace function public.team_add_subcase(p_org uuid, p_parent uuid, p_title text, p_assignee uuid,
                                                   p_due date default null, p_remaining int default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    v_title text := btrim(coalesce(p_title, ''));
    v_id uuid := gen_random_uuid();
    v_had boolean;
begin
    perform check_team_access(p_org);
    if not exists (select 1 from cases where id = p_parent and owner_org_id = p_org) then
        raise exception 'not_found';
    end if;
    if length(v_title) not between 1 and 500 or p_assignee is null
       or (p_remaining is not null and (p_remaining < 0 or p_remaining > 100000)) then
        raise exception 'invalid';
    end if;
    perform check_team_person(p_org, p_assignee);
    perform hit_rate_limit('team_create', 200, interval '1 hour');
    v_had := has_case_access(p_parent);

    perform set_config('orbicase.team_edit', p_org::text, true);
    insert into cases (id, owner_org_id, parent_case_id, title, kind, assignee_id, due_date, remaining_minutes, created_by)
    values (v_id, p_org, p_parent, v_title, 'case', p_assignee, p_due, p_remaining, v_me);
    perform set_config('orbicase.team_edit', '', true);

    if not v_had and p_assignee <> v_me then
        delete from case_participants where case_id = v_id and user_id = v_me;
    end if;
    insert into case_events (case_id, actor_id, event_type, metadata)
    values (v_id, v_me, 'team_created', '{}'::jsonb);
    return v_id;
end $$;

-- 0037, with the team rule for a resource added from team planning.
create or replace function public.set_case_helper(p_case uuid, p_user uuid, p_minutes int, p_org uuid default null)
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
        if v_old is null and p_org is not null then
            perform check_team_person(p_org, p_user);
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
        insert into case_participants (case_id, user_id, role) values (p_case, p_user, 'participant')
            on conflict do nothing;
    end if;

    perform deliver_inbox(participants_of(array[p_case]), array[p_case], 'refresh');
    insert into case_events (case_id, actor_id, event_type, metadata)
    values (p_case, (select auth.uid()), 'helper_changed',
            jsonb_build_object('user_id', p_user, 'from', v_old, 'to', nullif(coalesce(p_minutes, 0), 0),
                               'team', p_org is not null));
end $$;

revoke all on function public.check_team_person(uuid, uuid), public.team_people(uuid) from public, anon;
revoke all on function public.check_team_person(uuid, uuid) from authenticated;
grant execute on function public.team_people(uuid) to authenticated;
