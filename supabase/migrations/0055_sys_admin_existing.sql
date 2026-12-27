-- 0055_sys_admin_existing.sql – the system admin makes an existing member admin directly
--
-- 0052 invites a company's admin so that every admin has said yes. Someone already in the company
-- has said yes to being there: sys_invite_admin now gives them the role at once (null = no
-- invitation was needed). The admin rule (0053) still applies: only where they are employed, or
-- where it becomes their employer when they have none.

create or replace function public.sys_invite_admin(p_org uuid, p_email text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_user uuid;
begin
    perform check_system_admin();
    if not exists (select 1 from organizations where id = p_org and org_type = 'business') then
        raise exception 'not_found';
    end if;
    v_user := find_user_by_email(lower(btrim(coalesce(p_email, ''))));
    if v_user is not null and exists (select 1 from organization_members where org_id = p_org and user_id = v_user) then
        if exists (select 1 from organization_members where org_id = p_org and user_id = v_user and role = 'member') then
            update organization_members set role = 'admin' where org_id = p_org and user_id = v_user;
            insert into audit_log (org_id, actor_id, action, target_id, details)
            values (p_org, (select auth.uid()), 'admin_granted', v_user, jsonb_build_object('user_id', v_user, 'system', true));
        end if;
        return null;
    end if;
    return create_org_invitation(p_org, p_email, 'admin');
end $$;
