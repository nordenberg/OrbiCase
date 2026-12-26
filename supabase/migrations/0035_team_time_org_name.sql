-- Team planning (decision 2026-12-26): seen from the own organization, time lent to a customer is
-- taken in full. The app shows it as "lent to <customer>" with the engagement's hours, so the
-- time rows carry the customer's name.
drop function public.team_time(uuid, date, date);
create function public.team_time(p_org uuid, p_from date, p_to date)
returns table (user_id uuid, day date, org_id uuid, org_name text, minutes int, effective int, wanted int)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_team_access(p_org);
    return query
    select tm.user_id, t.day, t.org_id, o.name, t.minutes, t.effective, t.wanted
      from team_members(p_org) tm
      cross join lateral planning_time(tm.user_id, p_from, p_to, case when tm.is_own then null else p_org end) t
      left join organizations o on o.id = t.org_id;
end $$;
revoke all on function public.team_time(uuid, date, date) from public, anon;
grant execute on function public.team_time(uuid, date, date) to authenticated;
