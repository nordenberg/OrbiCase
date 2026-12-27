-- 0058_sys_admin_address.sql – the system admin sees each admin's address at that company
--
-- sys_orgs (0056) showed the sign-in address. An admin is admin as an employee of the company, so
-- the address shown is the one tied to it (0050), with the sign-in address only as a fallback.
-- sys_set_admin finds the person by either address.

create or replace function public.sys_orgs()
returns table (id uuid, name text, plan_tier text, is_demo boolean, members int, licenses int, admins jsonb,
               price_per_user_ore int, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_system_admin();
    return query
    select o.id, o.name, o.plan_tier, o.is_demo,
           (select count(*)::int from organization_members m where m.org_id = o.id),
           (select count(*)::int from organization_members m where m.org_id = o.id and license_org(m.user_id) = o.id),
           coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role,
                                                         'name', coalesce(p.display_name, split_part(u.email, '@', 1)),
                                                         'email', coalesce(i.email, u.email)) order by m.role, p.display_name)
                       from organization_members m
                       left join user_preferences p on p.user_id = m.user_id
                       left join auth.users u on u.id = m.user_id
                       left join user_identities i on i.user_id = m.user_id and i.org_id = o.id and i.is_verified
                      where m.org_id = o.id and m.role in ('owner', 'admin')), '[]'::jsonb),
           b.price_per_user_ore, o.created_at
      from organizations o
      left join org_billing b on b.org_id = o.id
     where o.org_type = 'business' and o.managed_by_org_id is null
     order by o.is_demo, o.name, o.id;
end $$;
