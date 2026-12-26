-- Team planning (3.H.5, decision 2026-12-26): an organization's admin sees its people × weeks and
-- its projects × weeks, in two calls however large the team is.
--
-- Who is in the team: members whose own organization this is (all their time), and consultants
-- with an accepted engagement here (only the engagement's time and this organization's cases).
-- Members with another own organization and no engagement are not planned here.
--
-- What the admin sees (decision 2026-12-26): the project's name, deadlines and hours – not
-- descriptions, threads or files. A case's own title only with access to it. Work in other
-- organizations (an own member's customers) shows only as "at <organization>".

create function public.team_members(p_org uuid)
returns table (user_id uuid, is_own boolean)
language sql stable security definer set search_path = public as $$
    select m.user_id, true
      from organization_members m
     where m.org_id = p_org and own_org(m.user_id) = p_org
    union
    select m.user_id, false
      from organization_members m
     where m.org_id = p_org and own_org(m.user_id) is distinct from p_org
       and exists (select 1 from engagements e
                    where e.user_id = m.user_id and e.org_id = p_org and e.accepted_at is not null);
$$;

create function public.check_team_access(p_org uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
    if not is_org_member(p_org, 'admin') then
        raise exception 'forbidden';
    end if;
    if not org_has_planning(p_org) then
        raise exception 'planning_not_included';
    end if;
end $$;

-- Everyone's open work, with its project.
create function public.team_load(p_org uuid)
returns table (user_id uuid, is_own boolean, case_id uuid, title text, owner_org_id uuid, owner_org_name text,
               pool_org uuid, project_id uuid, project_title text, due_date date, start_date date,
               remaining_minutes int, priority int)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_team_access(p_org);
    return query
    select tm.user_id, tm.is_own, l.case_id, l.title, l.owner_org_id, o.name, l.pool_org,
           case when r.kind = 'project' then r.id end,
           case when r.kind = 'project'
                     and (c.owner_org_id = p_org
                          or exists (select 1 from case_access ca where ca.case_id = r.id and ca.user_id = (select auth.uid())))
                then r.title end,
           l.due_date, l.start_date, l.remaining_minutes, l.priority
      from team_members(p_org) tm
      cross join lateral planning_load(tm.user_id, case when tm.is_own then null else p_org end) l
      join cases c on c.id = l.case_id
      left join cases r on r.id = c.root_case_id
      left join organizations o on o.id = c.owner_org_id;
end $$;

-- Everyone's time per pool and day (as planning_time).
create function public.team_time(p_org uuid, p_from date, p_to date)
returns table (user_id uuid, day date, org_id uuid, minutes int, effective int, wanted int)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_team_access(p_org);
    return query
    select tm.user_id, t.day, t.org_id, t.minutes, t.effective, t.wanted
      from team_members(p_org) tm
      cross join lateral planning_time(tm.user_id, p_from, p_to, case when tm.is_own then null else p_org end) t;
end $$;

revoke all on function public.team_members(uuid), public.check_team_access(uuid), public.team_load(uuid),
    public.team_time(uuid, date, date) from public, anon;
grant execute on function public.team_load(uuid), public.team_time(uuid, date, date) to authenticated;
