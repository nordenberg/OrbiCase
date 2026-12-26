-- System administration (decision 2026-12-26).
--
-- * System admin: whoever runs the system – in practice one person. A role of its own, apart from
--   the organizations' roles; granted only directly in the database (scripts/system-admin.mjs),
--   never from the app. A system admin creates organizations and sets their plan, an agreed price
--   per user when it differs from the list price, and who is the organization's admin. Every
--   action is in the organization's audit log. Support access to customers' organizations comes
--   later, with the customer's consent – a system admin does not see cases.
-- * Admin only in the own organization: in a business organization one can be owner or admin only
--   if it is one's own organization (where one's time is planned). Becoming admin makes it one's own
--   organization when one has none yet (or only the personal workspace); with another own
--   organization it is refused, and one cannot move one's own organization away while admin.
--   Demo organizations (is_demo, set by a system admin) are exempt: the system admin administers
--   them without belonging to them. Existing memberships are left as they are; the rule applies
--   to every change from now on.

create table public.system_admins (
    user_id     uuid primary key references auth.users(id) on delete cascade,
    granted_at  timestamptz not null default now()
);
alter table public.system_admins enable row level security;
revoke all on public.system_admins from anon, authenticated;

create function public.is_system_admin()
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from system_admins where user_id = (select auth.uid()));
$$;

alter table public.organizations add column is_demo boolean not null default false;

-- Agreed prices: only system admins read and write them (no grants).
create table public.org_billing (
    org_id              uuid primary key references public.organizations(id) on delete cascade,
    price_per_user_ore  int check (price_per_user_ore between 0 and 10000000),  -- per user and month; null = list price
    updated_at          timestamptz not null default now(),
    updated_by          uuid
);
alter table public.org_billing enable row level security;
revoke all on public.org_billing from anon, authenticated;

-- ----------------------------------------------------------------------------
-- Admin only in the own organization
-- ----------------------------------------------------------------------------
create function public.org_admin_rule()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    o organizations%rowtype;
    v_home uuid;
    v_home_type text;
begin
    if new.role not in ('owner', 'admin')
       or (tg_op = 'UPDATE' and old.role in ('owner', 'admin')) then
        return new;
    end if;
    select * into o from organizations where id = new.org_id;
    if o.org_type <> 'business' or o.is_demo then
        return new;
    end if;
    select p.home_org_id, h.org_type into v_home, v_home_type
      from user_preferences p left join organizations h on h.id = p.home_org_id
     where p.user_id = new.user_id;
    if v_home is null or v_home = new.org_id or v_home_type = 'personal' then
        insert into user_preferences (user_id, home_org_id) values (new.user_id, new.org_id)
            on conflict (user_id) do update set home_org_id = excluded.home_org_id;
        return new;
    end if;
    raise exception 'admin_only_in_own_org';
end $$;
create trigger trg_org_admin_rule before insert or update of role on public.organization_members
    for each row execute function public.org_admin_rule();
revoke execute on function public.org_admin_rule() from public, anon, authenticated;

-- The organizations (business, not demo) where the user is owner or admin.
create function public.admin_orgs_of(p_user uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
    select m.org_id from organization_members m join organizations o on o.id = m.org_id
     where m.user_id = p_user and m.role in ('owner', 'admin') and o.org_type = 'business' and not o.is_demo;
$$;

-- 0031, plus: not away from an organization one administers.
create or replace function public.set_home_org(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
begin
    if p_org is not null and not exists (select 1 from organization_members where org_id = p_org and user_id = v_me) then
        raise exception 'forbidden';
    end if;
    if exists (select 1 from admin_orgs_of(v_me) a where a is distinct from p_org) then
        raise exception 'admin_only_in_own_org';
    end if;
    update user_preferences set home_org_id = p_org where user_id = v_me;
end $$;

-- ----------------------------------------------------------------------------
-- The system admin's tools
-- ----------------------------------------------------------------------------
create function public.check_system_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
    if not is_system_admin() then
        raise exception 'forbidden';
    end if;
end $$;

-- All business organizations with their plan, members, admins and agreed price.
create function public.sys_orgs()
returns table (id uuid, name text, plan_tier text, is_demo boolean, members int, admins jsonb,
               price_per_user_ore int, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_system_admin();
    return query
    select o.id, o.name, o.plan_tier, o.is_demo,
           (select count(*)::int from organization_members m where m.org_id = o.id),
           coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role,
                                                         'name', coalesce(p.display_name, split_part(u.email, '@', 1)),
                                                         'email', u.email) order by m.role, p.display_name)
                       from organization_members m
                       left join user_preferences p on p.user_id = m.user_id
                       left join auth.users u on u.id = m.user_id
                      where m.org_id = o.id and m.role in ('owner', 'admin')), '[]'::jsonb),
           b.price_per_user_ore, o.created_at
      from organizations o
      left join org_billing b on b.org_id = o.id
     where o.org_type = 'business'
     order by o.is_demo, o.name, o.id;
end $$;

create function public.sys_create_org(p_name text, p_plan text, p_is_demo boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_name text := btrim(coalesce(p_name, ''));
    v_id uuid := gen_random_uuid();
    v_slug text;
begin
    perform check_system_admin();
    if length(v_name) not between 1 and 200 then
        raise exception 'invalid';
    end if;
    v_slug := coalesce(nullif(trim(both '-' from regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g')), ''), 'org')
              || '-' || substr(replace(v_id::text, '-', ''), 1, 6);
    insert into organizations (id, name, slug, org_type, plan_tier, is_demo)
    values (v_id, v_name, v_slug, 'business', p_plan, coalesce(p_is_demo, false));
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_id, (select auth.uid()), 'org_created', v_id, jsonb_build_object('plan', p_plan, 'demo', coalesce(p_is_demo, false), 'system', true));
    return v_id;
end $$;

-- Plan and agreed price (null = list price).
create function public.sys_update_org(p_org uuid, p_plan text, p_price_per_user_ore int)
returns void language plpgsql security definer set search_path = public as $$
declare
    o organizations%rowtype;
    v_old int;
begin
    perform check_system_admin();
    select * into o from organizations where id = p_org and org_type = 'business' for update;
    if not found then
        raise exception 'not_found';
    end if;
    select price_per_user_ore into v_old from org_billing where org_id = p_org;
    if o.plan_tier is distinct from p_plan then
        update organizations set plan_tier = p_plan where id = p_org;
        insert into audit_log (org_id, actor_id, action, target_id, details)
        values (p_org, (select auth.uid()), 'plan_changed', p_org, jsonb_build_object('from', o.plan_tier, 'to', p_plan, 'system', true));
    end if;
    if v_old is distinct from p_price_per_user_ore then
        insert into org_billing (org_id, price_per_user_ore, updated_by) values (p_org, p_price_per_user_ore, (select auth.uid()))
            on conflict (org_id) do update set price_per_user_ore = excluded.price_per_user_ore,
                                               updated_at = now(), updated_by = excluded.updated_by;
        insert into audit_log (org_id, actor_id, action, target_id, details)
        values (p_org, (select auth.uid()), 'price_changed', p_org,
                jsonb_build_object('from', v_old, 'to', p_price_per_user_ore, 'system', true));
    end if;
end $$;

-- Make someone (by email, with an account) the organization's admin, or take the role back.
create function public.sys_set_admin(p_org uuid, p_email text, p_admin boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_user uuid;
    v_role text;
begin
    perform check_system_admin();
    if not exists (select 1 from organizations where id = p_org and org_type = 'business') then
        raise exception 'not_found';
    end if;
    v_user := find_user_by_email(p_email);
    if v_user is null then
        raise exception 'invitee_has_no_account';
    end if;
    select role into v_role from organization_members where org_id = p_org and user_id = v_user;
    if p_admin then
        if v_role in ('owner', 'admin') then
            return;
        end if;
        insert into organization_members (org_id, user_id, role) values (p_org, v_user, 'admin')
            on conflict (org_id, user_id) do update set role = 'admin';
    else
        if v_role is null or v_role = 'member' then
            return;
        end if;
        update organization_members set role = 'member' where org_id = p_org and user_id = v_user;
    end if;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (p_org, (select auth.uid()), case when p_admin then 'admin_granted' else 'admin_revoked' end, v_user,
            jsonb_build_object('user_id', v_user, 'system', true));
end $$;

revoke all on function public.is_system_admin(), public.check_system_admin(), public.admin_orgs_of(uuid),
    public.sys_orgs(), public.sys_create_org(text, text, boolean), public.sys_update_org(uuid, text, int),
    public.sys_set_admin(uuid, text, boolean) from public, anon;
revoke all on function public.check_system_admin(), public.admin_orgs_of(uuid) from authenticated;
grant execute on function public.is_system_admin(), public.sys_orgs(), public.sys_create_org(text, text, boolean),
    public.sys_update_org(uuid, text, int), public.sys_set_admin(uuid, text, boolean) to authenticated;

-- The demo organizations of scripts/demo.mjs, if they exist.
update public.organizations set is_demo = true where slug in ('demo-konsult-ab', 'demo-kund-ab');
