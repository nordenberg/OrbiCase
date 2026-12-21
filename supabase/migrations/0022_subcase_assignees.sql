-- Names of the assignees in the subcase table (decision 2026-12-21). Reuses case_people (no new
-- lookup in auth.users, see the rule in section 4): per subcase it checks that I have access to
-- that subcase, so a subcase I cannot open gives no name. The assignee is a participant of the
-- case (0016), so case_people knows them.
create or replace function public.subcase_assignees(p_case uuid)
returns table (case_id uuid, user_id uuid, display_name text, is_erased boolean)
language sql stable security definer set search_path = public as $$
    select s.id, cp.user_id, cp.display_name, cp.is_erased
    from cases s
    cross join lateral case_people(s.id) cp
    where p_case = any (s.ancestor_ids)
      and s.assignee_id is not null
      and cp.user_id = s.assignee_id
      and has_case_access(p_case);
$$;

revoke execute on function public.subcase_assignees(uuid) from public, anon;
grant execute on function public.subcase_assignees(uuid) to authenticated;
