-- Team planning (decision 2026-12-26): the cases planned in time lent to a customer show their
-- titles to the own organization's admin, like the organization's own cases. Only those cases:
-- the ones an own member works on in the engagement (team_load lists only the team's work).
create or replace function public.team_load(p_org uuid)
returns table (user_id uuid, is_own boolean, case_id uuid, title text, owner_org_id uuid, owner_org_name text,
               pool_org uuid, project_id uuid, project_title text, due_date date, start_date date,
               remaining_minutes int, priority int)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_team_access(p_org);
    return query
    select tm.user_id, tm.is_own, l.case_id,
           coalesce(l.title, case when c.owner_org_id = p_org or (tm.is_own and l.pool_org is not null) then c.title end),
           l.owner_org_id, o.name, l.pool_org,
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
