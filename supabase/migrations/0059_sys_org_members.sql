-- 0059_sys_org_members.sql – the system admin sees a company's members (not their cases)
--
-- For support and billing: who is in the company, their role, whether employed there and their
-- address at the company (else the sign-in address). Never cases or anything inside them.

create function public.sys_org_members(p_org uuid)
returns table (user_id uuid, display_name text, avatar_path text, email text, role text, employment text, leaving boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_system_admin();
    return query
    select m.user_id, coalesce(p.display_name, split_part(u.email, '@', 1)), p.avatar_path, coalesce(i.email, u.email), m.role,
           case when own_org(m.user_id) = p_org then 'primary' when m.is_employee then 'secondary' end,
           m.leaving_since is not null
      from organization_members m
      left join user_preferences p on p.user_id = m.user_id
      left join auth.users u on u.id = m.user_id
      left join user_identities i on i.user_id = m.user_id and i.org_id = p_org and i.is_verified
     where m.org_id = p_org
     order by m.role <> 'member' desc, 2, m.user_id;
end $$;

revoke all on function public.sys_org_members(uuid) from public, anon;
grant execute on function public.sys_org_members(uuid) to authenticated;
