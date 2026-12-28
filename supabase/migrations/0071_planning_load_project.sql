-- 0071 – planning_load names the main case ("project") a case belongs to, like team_load does (0053):
-- the load card unfolds an organization into its projects, exactly as the team planning
-- (decision 2026-12-28). The title only for those who may read the main case.

drop function public.planning_load(uuid, uuid);
create function public.planning_load(p_user uuid, p_org uuid default null)
returns table (case_id uuid, title text, owner_org_id uuid, pool_org uuid, due_date date, start_date date,
               remaining_minutes int, priority int, owner_org_name text, owner_is_personal boolean,
               project_id uuid, project_title text)
language plpgsql stable security definer set search_path = public as $$
declare
    v_own uuid := own_org(p_user);
begin
    perform check_planning_access(p_user, p_org);
    return query
    select c.id,
           case when exists (select 1 from case_access ca where ca.case_id = c.id and ca.user_id = (select auth.uid()))
                then c.title end,
           c.owner_org_id, x.pool, c.due_date, c.start_date, m.minutes, c.priority::int,
           oo.name, oo.org_type = 'personal',
           case when g.is_tree then r.id end,
           case when g.is_tree and exists (select 1 from case_access ca where ca.case_id = r.id and ca.user_id = (select auth.uid()))
                then r.title end
      from cases c
      join organizations oo on oo.id = c.owner_org_id
      left join cases r on r.id = c.root_case_id
      cross join lateral (
          select r.id is not null
                 and (r.id <> c.id or exists (select 1 from cases ch where ch.parent_case_id = r.id)) as is_tree
      ) g
      cross join lateral (select my_case_minutes(c.id, p_user) as minutes) m
      cross join lateral (
          select case when exists (select 1 from engagements e
                                    where e.user_id = p_user and e.org_id = c.owner_org_id and engagement_counts(e, p_org))
                        or (c.owner_org_id is distinct from v_own
                            and exists (select 1 from employer_time t where t.user_id = p_user and t.org_id = c.owner_org_id))
                      then c.owner_org_id end as pool) x
     where (c.assignee_id = p_user
            or c.id in (select h.case_id from case_helpers h where h.user_id = p_user))
       and c.status in ('open', 'waiting') and c.kind = 'case'
       and m.minutes > 0
       and (p_org is null or x.pool = p_org)
       and not (x.pool is null and c.owner_org_id is distinct from v_own
                and exists (select 1 from organization_members om
                             where om.user_id = p_user and om.org_id = c.owner_org_id and om.is_employee))
       and not (c.owner_org_id is distinct from v_own and oo.org_type = 'personal')
     order by c.due_date nulls last, c.id;
end $$;
revoke all on function public.planning_load(uuid, uuid) from public, anon;
grant execute on function public.planning_load(uuid, uuid) to authenticated;
