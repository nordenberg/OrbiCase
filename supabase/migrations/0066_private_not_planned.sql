-- 0066_private_not_planned.sql – private cases are not planned against the organization
--
-- (Decision 2026-12-27.) Time left on a case in a private workspace has no time bank to be counted
-- against, and it must not take time from the own organization. planning_load (0053) leaves such
-- cases out – unless the private workspace is the person's own organization (no company), when
-- it is their only planning. team_load reads planning_load, so the team planning follows.

create or replace function public.planning_load(p_user uuid, p_org uuid default null)
returns table (case_id uuid, title text, owner_org_id uuid, pool_org uuid, due_date date, start_date date,
               remaining_minutes int, priority int)
language plpgsql stable security definer set search_path = public as $$
declare
    v_own uuid := own_org(p_user);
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
       -- A private case (someone's private workspace) has no time bank: not counted against the
       -- own organization. Only for a person whose own organization is the private workspace.
       and not (c.owner_org_id is distinct from v_own
                and exists (select 1 from organizations po where po.id = c.owner_org_id and po.org_type = 'personal'))
     order by c.due_date nulls last, c.id;
end $$;
