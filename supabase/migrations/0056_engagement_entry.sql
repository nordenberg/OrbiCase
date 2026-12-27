-- 0056_engagement_entry.sql – the engagement is the way in at a customer; managed customer
-- organizations (decision 2026-12-27, 3.I, step 4b)
--
-- Engagement as the way in: a consultant does not need to be a member of the customer first. The
--   customer's admin proposes by the consultant's email address, or the consultant's side proposes
--   to a customer it can reach. When the engagement is accepted the consultant becomes a member of
--   the customer – not an employee ("lent"). The engagement may carry the consultant's address at
--   the customer; when that address is verified on the account it is tied to the customer.
--   Ending the membership with the period (and handing cases over) is step 5.
-- Notice: proposals waiting for the person and engagements started on their behalf show at the top
--   of the inbox until seen (an email comes with Postmark).
-- Managed customer organizations: for a customer that does not use the system (yet), an employer's
--   admin creates an organization of its own – a placeholder that every part of the system treats
--   as a customer. Its admins are the creator and the employer's admins (members, not employees –
--   exempt from the admin rule like demo organizations); it has no employees and pays no license.
--   Several employers can each have their own "Peab". Moving work to the real organization once
--   the customer joins comes later.

alter table public.organizations
    add column managed_by_org_id uuid references public.organizations(id) on delete cascade;
create index idx_organizations_managed_by on public.organizations (managed_by_org_id) where managed_by_org_id is not null;

alter table public.engagements
    add column customer_email text check (customer_email = lower(btrim(customer_email)) and customer_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    add column person_seen_at timestamptz;

-- ----------------------------------------------------------------------------
-- Managed customer organizations
-- ----------------------------------------------------------------------------
create function public.create_managed_org(p_manager uuid, p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_name text := btrim(coalesce(p_name, ''));
    v_id uuid := gen_random_uuid();
    v_slug text;
begin
    if not is_org_member(p_manager, 'admin')
       or not exists (select 1 from organizations where id = p_manager and org_type = 'business' and managed_by_org_id is null) then
        raise exception 'forbidden';
    end if;
    if length(v_name) not between 1 and 200 then
        raise exception 'invalid';
    end if;
    perform hit_rate_limit('managed_org', 50, interval '1 hour');
    v_slug := coalesce(nullif(trim(both '-' from regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g')), ''), 'org')
              || '-' || substr(replace(v_id::text, '-', ''), 1, 6);
    insert into organizations (id, name, slug, org_type, plan_tier, managed_by_org_id, holiday_calendar)
    select v_id, v_name, v_slug, 'business', 'free', p_manager, m.holiday_calendar from organizations m where m.id = p_manager;
    insert into organization_members (org_id, user_id, role, is_employee)
    select v_id, m.user_id, 'admin', false
      from organization_members m where m.org_id = p_manager and m.role in ('owner', 'admin');
    insert into audit_log (org_id, actor_id, action, target_id, details)
    select x, (select auth.uid()), 'managed_org_created', v_id, jsonb_build_object('name', v_name, 'manager', p_manager)
      from unnest(array[p_manager, v_id]) x;
    return v_id;
end $$;

-- The customer organizations a company manages, for its admins.
create function public.managed_orgs(p_manager uuid)
returns table (id uuid, name text, members int, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
    if not is_org_member(p_manager, 'admin') then
        raise exception 'forbidden';
    end if;
    return query
    select o.id, o.name, (select count(*)::int from organization_members m where m.org_id = o.id), o.created_at
      from organizations o
     where o.managed_by_org_id = p_manager
     order by o.name, o.id;
end $$;

-- Admin rule (0053), plus: managed organizations are exempt (their admins are the manager's).
create or replace function public.org_admin_rule()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    o organizations%rowtype;
    v_own uuid;
begin
    if new.role not in ('owner', 'admin')
       or (tg_op = 'UPDATE' and old.role in ('owner', 'admin')) then
        return new;
    end if;
    select * into o from organizations where id = new.org_id;
    if o.org_type <> 'business' or o.is_demo or o.managed_by_org_id is not null or new.is_employee then
        return new;
    end if;
    v_own := own_org(new.user_id);
    if v_own is null or v_own = new.org_id
       or exists (select 1 from organizations where id = v_own and org_type = 'personal') then
        new.is_employee := true;
        insert into user_preferences (user_id, home_org_id) values (new.user_id, new.org_id)
            on conflict (user_id) do update set home_org_id = excluded.home_org_id;
        return new;
    end if;
    raise exception 'admin_only_in_own_org';
end $$;

-- A managed organization has no employees: no invitations to it (0052, plus that check).
create or replace function public.create_org_invitation(p_org uuid, p_email text, p_role text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_email text := lower(btrim(coalesce(p_email, '')));
    v_id uuid;
begin
    if exists (select 1 from organizations where id = p_org and managed_by_org_id is not null) then
        raise exception 'managed_org_no_employees';
    end if;
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or p_role not in ('member', 'admin') then
        raise exception 'invalid';
    end if;
    if exists (select 1 from organization_members
                where org_id = p_org and user_id = find_user_by_email(v_email)) then
        raise exception 'already_member';
    end if;
    perform hit_rate_limit('org_invite', 100, interval '1 hour');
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

-- ----------------------------------------------------------------------------
-- The engagement as the way in
-- ----------------------------------------------------------------------------
-- 0031, changed: the person need not be a member of the customer yet. The customer's admin may
-- propose to anyone; the person's side only to a customer it belongs to or administers.
create or replace function public.save_engagement(p_id uuid, p_user uuid, p_org uuid, p_starts date, p_ends date,
                                                  p_weeks int, p_week1_start date, p_minutes int[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_row engagements;
    v_person boolean;
    v_org boolean;
    v_id uuid;
begin
    if p_id is not null then
        select * into v_row from engagements where id = p_id for update;
        if not found then
            raise exception 'not_found';
        end if;
        p_user := v_row.user_id;
        p_org := v_row.org_id;
    end if;
    v_person := is_person_side(p_user);
    v_org := is_org_member(p_org, 'admin');
    if not (v_person or v_org)
       or not exists (select 1 from organizations where id = p_org and org_type = 'business')
       or (not v_org and not exists (select 1 from organization_members where org_id = p_org and user_id = p_user)) then
        raise exception 'forbidden';
    end if;
    if p_org = own_org(p_user) then
        raise exception 'engagement_own_org';
    end if;
    if not (org_has_planning(p_org) or planning_org(p_user) is not null) then
        raise exception 'planning_not_included';
    end if;
    if p_starts is null or (p_ends is not null and p_ends < p_starts)
       or p_weeks not between 1 and 12 or coalesce(cardinality(p_minutes), 0) <> p_weeks * 7
       or p_week1_start is null or extract(isodow from p_week1_start) <> 1
       or exists (select 1 from unnest(p_minutes) v where v is null or v not between 0 and 1440) then
        raise exception 'invalid';
    end if;
    if exists (select 1 from engagements e
                where e.user_id = p_user and e.org_id = p_org and e.id is distinct from p_id
                  and daterange(e.starts_on, e.ends_on, '[]') && daterange(p_starts, p_ends, '[]')) then
        raise exception 'engagement_overlap';
    end if;

    if p_id is null then
        insert into engagements (user_id, org_id, starts_on, ends_on, weeks, week1_start, minutes,
                                 proposed_side, proposed_by, accepted_at, accepted_by, person_seen_at)
        values (p_user, p_org, p_starts, p_ends, p_weeks, p_week1_start, p_minutes::smallint[],
                case when v_person then 'person' else 'org' end, (select auth.uid()),
                case when v_person and v_org then now() end,
                case when v_person and v_org then (select auth.uid()) end,
                case when p_user = (select auth.uid()) then now() end)
        returning id into v_id;
    else
        update engagements
           set starts_on = p_starts, ends_on = p_ends, weeks = p_weeks, week1_start = p_week1_start,
               minutes = p_minutes::smallint[], updated_at = now(),
               proposed_side = case when v_person then 'person' else 'org' end,
               proposed_by = (select auth.uid()),
               accepted_at = case when v_person and v_org then now() end,
               accepted_by = case when v_person and v_org then (select auth.uid()) end,
               person_seen_at = case when p_user = (select auth.uid()) then now() end
         where id = p_id
        returning id into v_id;
    end if;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (p_org, (select auth.uid()), 'engagement_saved', v_id, jsonb_build_object('user_id', p_user));
    return v_id;
end $$;

-- The customer's admin proposes to a consultant by email address (who need not be a member yet).
-- That address is also taken as the consultant's address at the customer.
create function public.propose_engagement_by_email(p_org uuid, p_email text, p_starts date, p_ends date,
                                                   p_weeks int, p_week1_start date, p_minutes int[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_email text := lower(btrim(coalesce(p_email, '')));
    v_user uuid;
    v_id uuid;
begin
    if not is_org_member(p_org, 'admin') then
        raise exception 'forbidden';
    end if;
    perform note_invite_attempt();
    v_user := find_user_by_email(v_email);
    if v_user is null then
        raise exception 'invitee_has_no_account';
    end if;
    if exists (select 1 from organization_members where org_id = p_org and user_id = v_user and is_employee) then
        raise exception 'engagement_own_org';
    end if;
    v_id := save_engagement(null, v_user, p_org, p_starts, p_ends, p_weeks, p_week1_start, p_minutes);
    update engagements set customer_email = v_email where id = v_id;
    perform engagement_tie_address(v_id);
    return v_id;
end $$;

-- The consultant's address at the customer, set or cleared by either side.
create function public.set_engagement_address(p_id uuid, p_email text)
returns void language plpgsql security definer set search_path = public as $$
declare
    v engagements%rowtype;
    v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
begin
    select * into v from engagements where id = p_id for update;
    if not found or not (is_person_side(v.user_id) or is_org_member(v.org_id, 'admin')) then
        raise exception 'not_found';
    end if;
    if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
        raise exception 'invalid';
    end if;
    update engagements set customer_email = v_email where id = p_id;
    perform engagement_tie_address(p_id);
end $$;

-- An accepted engagement makes the person a member of the customer (not an employee), and ties
-- the address at the customer when it is verified on the account.
create function public.engagement_tie_address(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v engagements%rowtype;
begin
    select * into v from engagements where id = p_id;
    if v.accepted_at is null or v.customer_email is null then
        return;
    end if;
    update user_identities set org_id = v.org_id, identity_type = 'business'
     where user_id = v.user_id and email = v.customer_email and is_verified and org_id is null
       and not exists (select 1 from user_identities x where x.user_id = v.user_id and x.org_id = v.org_id);
end $$;

create function public.engagements_membership()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.accepted_at is not null and (tg_op = 'INSERT' or old.accepted_at is null) then
        insert into organization_members (org_id, user_id, role, is_employee)
        values (new.org_id, new.user_id, 'member', false)
        on conflict (org_id, user_id) do nothing;
        perform engagement_tie_address(new.id);
    end if;
    return null;
end $$;
create trigger trg_engagements_membership after insert or update of accepted_at on public.engagements
    for each row execute function public.engagements_membership();

-- 0031, plus: the person accepting has seen it.
create or replace function public.accept_engagement(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_row engagements;
begin
    select * into v_row from engagements where id = p_id for update;
    if not found then
        raise exception 'not_found';
    end if;
    if v_row.accepted_at is not null then
        return;
    end if;
    if not ((v_row.proposed_side = 'org' and is_person_side(v_row.user_id))
            or (v_row.proposed_side = 'person' and is_org_member(v_row.org_id, 'admin'))) then
        raise exception 'forbidden';
    end if;
    update engagements set accepted_at = now(), accepted_by = (select auth.uid()),
           person_seen_at = case when v_row.user_id = (select auth.uid()) then now() else person_seen_at end
     where id = p_id;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_row.org_id, (select auth.uid()), 'engagement_accepted', p_id, jsonb_build_object('user_id', v_row.user_id));
end $$;

-- The customers an engagement for this person can be with, for the person's side: organizations
-- the person belongs to (not the own one), and those managed by the person's own organization.
create function public.engagement_customers(p_user uuid)
returns table (id uuid, name text, managed boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    if not is_person_side(p_user) then
        raise exception 'forbidden';
    end if;
    return query
    select o.id, o.name, o.managed_by_org_id is not null
      from organizations o
     where o.org_type = 'business' and o.id is distinct from own_org(p_user)
       and (exists (select 1 from organization_members m where m.org_id = o.id and m.user_id = p_user)
            or (o.managed_by_org_id = own_org(p_user) and is_org_member(o.id, 'admin')))
     order by o.name, o.id;
end $$;

-- ----------------------------------------------------------------------------
-- Notice to the person: proposals waiting for them, engagements started on their behalf
-- ----------------------------------------------------------------------------
create function public.my_engagement_news()
returns table (id uuid, org_name text, starts_on date, ends_on date, minutes int[], weeks int,
               state text, by_name text)
language sql stable security definer set search_path = public as $$
    select e.id, o.name, e.starts_on, e.ends_on, e.minutes::int[], e.weeks,
           case when e.accepted_at is null then 'proposal' else 'started' end,
           p.display_name
      from engagements e
      join organizations o on o.id = e.org_id
      left join user_preferences p on p.user_id = e.proposed_by
     where e.user_id = (select auth.uid())
       and ((e.accepted_at is null and e.proposed_side = 'org')
            or (e.accepted_at is not null and e.person_seen_at is null))
       and (e.ends_on is null or e.ends_on >= local_today())
     order by e.starts_on, e.id;
$$;

create function public.mark_engagement_seen(p_id uuid)
returns void language sql security definer set search_path = public as $$
    update engagements set person_seen_at = now() where id = p_id and user_id = (select auth.uid());
$$;

-- The system admin's list shows companies, not every employer's managed customers.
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
                                                         'email', u.email) order by m.role, p.display_name)
                       from organization_members m
                       left join user_preferences p on p.user_id = m.user_id
                       left join auth.users u on u.id = m.user_id
                      where m.org_id = o.id and m.role in ('owner', 'admin')), '[]'::jsonb),
           b.price_per_user_ore, o.created_at
      from organizations o
      left join org_billing b on b.org_id = o.id
     where o.org_type = 'business' and o.managed_by_org_id is null
     order by o.is_demo, o.name, o.id;
end $$;

revoke all on function public.create_managed_org(uuid, text), public.managed_orgs(uuid),
    public.propose_engagement_by_email(uuid, text, date, date, int, date, int[]),
    public.set_engagement_address(uuid, text), public.engagement_tie_address(uuid), public.engagements_membership(),
    public.engagement_customers(uuid), public.my_engagement_news(), public.mark_engagement_seen(uuid)
    from public, anon;
revoke all on function public.engagement_tie_address(uuid), public.engagements_membership() from authenticated;
grant execute on function public.create_managed_org(uuid, text), public.managed_orgs(uuid),
    public.propose_engagement_by_email(uuid, text, date, date, int, date, int[]),
    public.set_engagement_address(uuid, text), public.engagement_customers(uuid), public.my_engagement_news(),
    public.mark_engagement_seen(uuid) to authenticated;
