-- 0052_invitation_links.sql – the invitation link proves the address; roles; admins by invitation
-- (decision 2026-12-27, 3.I)
--
-- 1. Every invitation to an organization has a secret link. Whoever opens it, signed in with any
--    account (typically a private one), has shown they can read mail at the invited address: on
--    accepting, the address is added to their account, verified and tied to the organization.
--    The link works once and expires after 7 days; inviting again renews it. Until email is sent
--    (Postmark) the admin copies the link and sends it themselves.
-- 2. An admin changes a member's role (member <-> admin); the last admin cannot step down.
-- 3. The system admin appoints a company's admin by invitation too (sys_invite_admin), so every
--    admin has said yes. Demo organizations keep sys_set_admin.

alter table public.org_invitations
    add column token text not null unique
        default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
    add column expires_at timestamptz not null default now() + interval '7 days',
    add column answered_by uuid;

-- ----------------------------------------------------------------------------
-- Creating an invitation (shared by the admin's and the system admin's way)
-- ----------------------------------------------------------------------------
create function public.create_org_invitation(p_org uuid, p_email text, p_role text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_email text := lower(btrim(coalesce(p_email, '')));
    v_id uuid;
begin
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or p_role not in ('member', 'admin') then
        raise exception 'invalid';
    end if;
    if exists (select 1 from organization_members
                where org_id = p_org and user_id = find_user_by_email(v_email)) then
        raise exception 'already_member';
    end if;
    perform hit_rate_limit('org_invite', 100, interval '1 hour');
    -- Inviting again renews the link and its 7 days.
    insert into org_invitations (org_id, email, role, invited_by)
    values (p_org, v_email, p_role, (select auth.uid()))
    on conflict (org_id, email) where answered_at is null do update
        set role = excluded.role, invited_by = excluded.invited_by, created_at = now(),
            expires_at = now() + interval '7 days',
            token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
    returning id into v_id;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (p_org, (select auth.uid()), 'org_invited', v_id,
            jsonb_build_object('email', v_email, 'role', p_role, 'system', is_system_admin() and not is_org_member(p_org, 'admin')));
    return v_id;
end $$;

create or replace function public.invite_to_org(p_org uuid, p_email text, p_role text default 'member')
returns uuid language plpgsql security definer set search_path = public as $$
begin
    if not is_org_member(p_org, 'admin')
       or not exists (select 1 from organizations where id = p_org and org_type = 'business') then
        raise exception 'forbidden';
    end if;
    return create_org_invitation(p_org, p_email, p_role);
end $$;

create function public.sys_invite_admin(p_org uuid, p_email text)
returns uuid language plpgsql security definer set search_path = public as $$
begin
    perform check_system_admin();
    if not exists (select 1 from organizations where id = p_org and org_type = 'business') then
        raise exception 'not_found';
    end if;
    return create_org_invitation(p_org, p_email, 'admin');
end $$;

-- The link of an open invitation, for the organization's admins and the system admin.
create function public.org_invitation_token(p_id uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare
    v org_invitations%rowtype;
begin
    select * into v from org_invitations where id = p_id and answered_at is null;
    if not found or not (is_org_member(v.org_id, 'admin') or is_system_admin()) then
        raise exception 'not_found';
    end if;
    return v.token;
end $$;

-- Open invitations of all companies, for the system admin's page.
create function public.sys_open_invitations()
returns table (id uuid, org_id uuid, email text, role text, created_at timestamptz, expired boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_system_admin();
    return query
    select v.id, v.org_id, v.email, v.role, v.created_at, v.expires_at < now()
      from org_invitations v
     where v.answered_at is null
     order by v.created_at;
end $$;

-- The system admin withdraws an invitation (cancel_org_invitation is for the company's admins).
create function public.sys_cancel_invitation(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_org uuid;
begin
    perform check_system_admin();
    delete from org_invitations where id = p_id and answered_at is null returning org_id into v_org;
    if v_org is null then
        raise exception 'not_found';
    end if;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_org, (select auth.uid()), 'org_invitation_cancelled', p_id, jsonb_build_object('system', true));
end $$;

-- 0051, plus: expired invitations are marked, so the admin can invite again.
drop function public.org_people(uuid);
create function public.org_people(p_org uuid)
returns table (user_id uuid, display_name text, avatar_path text, role text, is_own boolean, address text,
               invitation_id uuid, invited_email text, invited_at timestamptz, expired boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    if not is_org_member(p_org, 'admin') then
        raise exception 'forbidden';
    end if;
    return query
    select m.user_id, pr.display_name, pr.avatar_path, m.role, own_org(m.user_id) = p_org,
           (select i.email from user_identities i where i.user_id = m.user_id and i.org_id = p_org and i.is_verified),
           null::uuid, null::text, null::timestamptz, null::boolean
      from organization_members m
      left join user_preferences pr on pr.user_id = m.user_id
     where m.org_id = p_org
    union all
    select null, null, null, v.role, null, null, v.id, v.email, v.created_at, v.expires_at < now()
      from org_invitations v
     where v.org_id = p_org and v.answered_at is null;
end $$;

-- ----------------------------------------------------------------------------
-- Answering (in the app by a known address, or by the link)
-- ----------------------------------------------------------------------------
create function public.apply_org_answer(p_id uuid, p_accept boolean, p_by_link boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
    v org_invitations%rowtype;
    v_me uuid := (select auth.uid());
    v_own uuid;
    v_org_name text;
begin
    select * into v from org_invitations where id = p_id for update;
    if p_accept then
        v_own := own_org(v_me);
        if v_own is distinct from v.org_id
           and exists (select 1 from organizations where id = v_own and org_type = 'business') then
            raise exception 'already_employed';
        end if;
        if p_by_link then
            -- The link is the proof: the address becomes mine, unless someone else has verified it.
            if find_user_by_email(v.email) is distinct from v_me and find_user_by_email(v.email) is not null then
                raise exception 'address_taken';
            end if;
            select name into v_org_name from organizations where id = v.org_id;
            insert into user_identities (user_id, email, label, identity_type, is_verified)
            values (v_me, v.email, coalesce(v_org_name, v.email), 'business', true)
            on conflict (user_id, email) do update set is_verified = true;
        end if;
        -- The organization becomes one's own first, so the admin rule (0040) accepts an admin role.
        insert into user_preferences (user_id, home_org_id) values (v_me, v.org_id)
            on conflict (user_id) do update set home_org_id = excluded.home_org_id;
        insert into organization_members (org_id, user_id, role) values (v.org_id, v_me, v.role)
            on conflict (org_id, user_id) do update set role = excluded.role;
        update user_identities set org_id = v.org_id, identity_type = 'business'
         where user_id = v_me and email = v.email and is_verified
           and not exists (select 1 from user_identities x where x.user_id = v_me and x.org_id = v.org_id);
    end if;
    update org_invitations set answered_at = now(), accepted = p_accept, answered_by = v_me where id = p_id;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v.org_id, v_me, case when p_accept then 'org_joined' else 'org_invitation_declined' end, p_id,
            jsonb_build_object('role', v.role, 'email', v.email, 'by_link', p_by_link));
end $$;

create or replace function public.my_org_invitations()
returns table (id uuid, org_name text, role text, email text, invited_by_name text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
    select v.id, o.name, v.role, v.email, pr.display_name, v.created_at
      from org_invitations v
      join organizations o on o.id = v.org_id
      left join user_preferences pr on pr.user_id = v.invited_by
     where v.answered_at is null and v.expires_at >= now() and v.email in (select my_emails())
     order by v.created_at;
$$;

create or replace function public.answer_org_invitation(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not exists (select 1 from org_invitations
                    where id = p_id and answered_at is null and expires_at >= now()
                      and email in (select my_emails())) then
        raise exception 'not_found';
    end if;
    perform apply_org_answer(p_id, p_accept, false);
end $$;

-- What the link leads to. Counted against a limit, so links cannot be guessed by trying.
create function public.org_invitation_by_link(p_token text)
returns table (org_name text, role text, email text, invited_by_name text, state text, mine boolean)
language plpgsql security definer set search_path = public as $$
begin
    perform hit_rate_limit('org_invite_link', 30, interval '1 hour');
    return query
    select o.name, v.role, v.email, pr.display_name,
           case when v.answered_at is not null then 'answered'
                when v.expires_at < now() then 'expired' else 'open' end,
           v.email in (select my_emails())
      from org_invitations v
      join organizations o on o.id = v.org_id
      left join user_preferences pr on pr.user_id = v.invited_by
     where v.token = p_token;
end $$;

create function public.answer_org_invitation_by_link(p_token text, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_id uuid;
begin
    perform hit_rate_limit('org_invite_link', 30, interval '1 hour');
    select id into v_id from org_invitations where token = p_token and answered_at is null and expires_at >= now();
    if v_id is null then
        raise exception 'not_found';
    end if;
    perform apply_org_answer(v_id, p_accept, true);
end $$;

-- ----------------------------------------------------------------------------
-- Roles
-- ----------------------------------------------------------------------------
create function public.set_member_role(p_org uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_old text;
begin
    if not is_org_member(p_org, 'admin')
       or not exists (select 1 from organizations where id = p_org and org_type = 'business') then
        raise exception 'forbidden';
    end if;
    if p_role not in ('member', 'admin') then
        raise exception 'invalid';
    end if;
    select role into v_old from organization_members where org_id = p_org and user_id = p_user for update;
    if v_old is null then
        raise exception 'not_found';
    end if;
    if v_old = 'owner' then
        raise exception 'forbidden';
    end if;
    if v_old = p_role then
        return;
    end if;
    if p_role = 'member' and not exists (select 1 from organization_members
                                          where org_id = p_org and user_id <> p_user and role in ('owner', 'admin')) then
        raise exception 'last_admin';
    end if;
    update organization_members set role = p_role where org_id = p_org and user_id = p_user;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (p_org, (select auth.uid()), case when p_role = 'admin' then 'admin_granted' else 'admin_revoked' end, p_user,
            jsonb_build_object('user_id', p_user));
end $$;

revoke all on function public.create_org_invitation(uuid, text, text), public.apply_org_answer(uuid, boolean, boolean),
    public.sys_invite_admin(uuid, text), public.org_invitation_token(uuid), public.sys_open_invitations(),
    public.sys_cancel_invitation(uuid), public.org_people(uuid), public.org_invitation_by_link(text),
    public.answer_org_invitation_by_link(text, boolean), public.set_member_role(uuid, uuid, text) from public, anon;
revoke all on function public.create_org_invitation(uuid, text, text), public.apply_org_answer(uuid, boolean, boolean)
    from authenticated;
grant execute on function public.sys_invite_admin(uuid, text), public.org_invitation_token(uuid),
    public.sys_open_invitations(), public.sys_cancel_invitation(uuid), public.org_people(uuid),
    public.org_invitation_by_link(text), public.answer_org_invitation_by_link(text, boolean),
    public.set_member_role(uuid, uuid, text) to authenticated;
