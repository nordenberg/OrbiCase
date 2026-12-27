-- 0061_customer_by_contact.sql – a new customer from the consultant's side; my organizations
--
-- (Decision 2026-12-27.) An engagement with a new customer can start from the person's side by the
-- e-mail address of the contact person at the customer – never by searching the organizations
-- in the system, which would show who uses it. Four cases:
--   1. the address belongs to an admin of an organization: the proposal goes there;
--   2. it belongs to a member who is not admin: the proposal goes to the organization's admins;
--   3. the address is unknown, but every verified address on its domain belongs to one
--      organization (not a public mail service): that organization is suggested;
--   4. otherwise the customer is unknown: the employer's admin may create a managed customer org.
-- A customer organization managed by someone else's employer is never found (it is theirs).
-- Lookups are rate limited, so nobody can try domain after domain.
--
-- My organizations (Settings): every organization I belong to, what it is to me and my role,
-- with the engagement there, and engagements proposed with organizations I am not in yet.
-- What a member sees of an organization depends on the role: employees see their colleagues,
-- a consultant at a customer only the customer's admins (the contact persons).

alter table public.engagements add column contact_email text;

-- ----------------------------------------------------------------------------
-- Finding the customer
-- ----------------------------------------------------------------------------
-- Domains of public mail services: an address there says nothing about an organization.
create function public.is_public_mail_domain(p_domain text)
returns boolean language sql immutable set search_path = public as $$
    select lower(p_domain) = any (array[
        'gmail.com', 'googlemail.com', 'outlook.com', 'outlook.se', 'hotmail.com', 'hotmail.se', 'live.com', 'live.se',
        'msn.com', 'icloud.com', 'me.com', 'mac.com', 'yahoo.com', 'yahoo.se', 'aol.com', 'proton.me', 'protonmail.com',
        'gmx.com', 'gmx.net', 'mail.com', 'telia.com', 'spray.se', 'bredband.net', 'comhem.se', 'tele2.se']);
$$;

-- An organization the person may propose an engagement to: a company in the system, or a customer
-- organization managed by the person's own employer.
create function public.customer_candidate(p_user uuid, p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from organizations o
                    where o.id = p_org and o.org_type = 'business'
                      and (o.managed_by_org_id is null or o.managed_by_org_id = own_org(p_user)));
$$;

-- Internal: which customer an address points to. kind = admin | member | domain | unknown.
create function public.customer_by_email(p_user uuid, p_email text)
returns table (kind text, org_id uuid, contact_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare
    v_email text := lower(btrim(coalesce(p_email, '')));
    v_domain text := split_part(lower(btrim(coalesce(p_email, ''))), '@', 2);
    v_contact uuid := find_user_by_email(p_email);
    v_org uuid;
    v_orgs uuid[];
begin
    if v_contact is not null then
        -- The organization the address is tied to, else the contact's own company.
        select i.org_id into v_org from user_identities i
         where i.email = v_email and i.is_verified and i.org_id is not null and customer_candidate(p_user, i.org_id);
        if v_org is null and customer_candidate(p_user, own_org(v_contact)) then
            v_org := own_org(v_contact);
        end if;
        if v_org is not null then
            return query select case when exists (select 1 from organization_members m where m.org_id = v_org and m.user_id = v_contact
                                                      and m.role in ('owner', 'admin')) then 'admin' else 'member' end,
                                v_org, v_contact;
            return;
        end if;
    end if;
    if v_domain <> '' and not is_public_mail_domain(v_domain) then
        select array_agg(distinct i.org_id) into v_orgs
          from user_identities i
          join organizations o on o.id = i.org_id
         where i.is_verified and split_part(i.email, '@', 2) = v_domain
           and o.org_type = 'business' and o.managed_by_org_id is null;
        if cardinality(v_orgs) = 1 then
            return query select 'domain', v_orgs[1], null::uuid;
            return;
        end if;
        if coalesce(cardinality(v_orgs), 0) = 0 then
            -- A customer my own employer manages, with an address on the domain (e.g. mine there).
            select array_agg(distinct i.org_id) into v_orgs
              from user_identities i
              join organizations o on o.id = i.org_id
             where i.is_verified and split_part(i.email, '@', 2) = v_domain
               and o.managed_by_org_id = own_org(p_user);
            if cardinality(v_orgs) = 1 then
                return query select 'domain', v_orgs[1], null::uuid;
                return;
            end if;
        end if;
    end if;
    return query select 'unknown', null::uuid, null::uuid;
end $$;
revoke all on function public.is_public_mail_domain(text) from public, anon, authenticated;
revoke all on function public.customer_candidate(uuid, uuid) from public, anon, authenticated;
revoke all on function public.customer_by_email(uuid, text) from public, anon, authenticated;

-- For the form: who the address leads to. kind as above, plus own_org (the person's own employer).
-- can_create: the customer is unknown and I am admin of the person's employer (case 4).
create function public.find_customer(p_user uuid, p_email text)
returns table (kind text, org_id uuid, org_name text, contact_name text, employer_id uuid, can_create boolean)
language plpgsql security definer set search_path = public as $$
declare
    r record;
    v_own uuid := own_org(p_user);
begin
    if not is_person_side(p_user) then
        raise exception 'forbidden';
    end if;
    if not valid_email(p_email) then
        raise exception 'invalid';
    end if;
    perform hit_rate_limit('customer_lookup', 30, interval '1 hour');
    select * into r from customer_by_email(p_user, p_email);
    if r.org_id is not null and r.org_id = v_own then
        return query select 'own_org', r.org_id, null::text, null::text, v_own, false;
        return;
    end if;
    return query
    select r.kind, r.org_id, (select o.name from organizations o where o.id = r.org_id),
           (select coalesce(p.display_name, split_part(lower(btrim(p_email)), '@', 1)) from user_preferences p where p.user_id = r.contact_id),
           v_own,
           r.kind = 'unknown' and v_own is not null
             and exists (select 1 from organizations o where o.id = v_own and o.org_type = 'business')
             and is_org_member(v_own, 'admin');
end $$;
revoke all on function public.find_customer(uuid, text) from public, anon;
grant execute on function public.find_customer(uuid, text) to authenticated;

-- ----------------------------------------------------------------------------
-- Proposing to the customer
-- ----------------------------------------------------------------------------
-- save_engagement (0056), plus: the person's side may propose to an organization it is not in
-- yet when propose_engagement_to_customer has found it by the contact's address.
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
       or (not v_org and not exists (select 1 from organization_members where org_id = p_org and user_id = p_user)
           and coalesce(current_setting('orbicase.customer_proposal', true), '') <> p_org::text) then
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
-- The person's side proposes an engagement to the customer found by the contact's address. The
-- customer is found again here: the person cannot name any organization by id.
create function public.propose_engagement_to_customer(p_user uuid, p_email text, p_starts date, p_ends date,
                                                      p_weeks int, p_week1_start date, p_minutes int[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
    r record;
    v_id uuid;
begin
    if not is_person_side(p_user) then
        raise exception 'forbidden';
    end if;
    if not valid_email(p_email) then
        raise exception 'invalid';
    end if;
    perform hit_rate_limit('customer_lookup', 30, interval '1 hour');
    select * into r from customer_by_email(p_user, p_email);
    if r.org_id is null then
        raise exception 'customer_unknown';
    end if;
    perform set_config('orbicase.customer_proposal', r.org_id::text, true);
    v_id := save_engagement(null, p_user, r.org_id, p_starts, p_ends, p_weeks, p_week1_start, p_minutes);
    perform set_config('orbicase.customer_proposal', '', true);
    update engagements set contact_email = lower(btrim(p_email)) where id = v_id;
    return v_id;
end $$;
revoke all on function public.propose_engagement_to_customer(uuid, text, date, date, int, date, int[]) from public, anon;
grant execute on function public.propose_engagement_to_customer(uuid, text, date, date, int, date, int[]) to authenticated;

-- The customer's admins: proposals from a person's side waiting for their answer (the notice).
create function public.engagement_requests()
returns table (id uuid, org_id uuid, org_name text, user_name text, user_org_name text, starts_on date, ends_on date,
               minutes int[], weeks int, contact_email text)
language sql stable security definer set search_path = public as $$
    select e.id, e.org_id, o.name, coalesce(p.display_name, split_part(u.email, '@', 1)),
           (select x.name from organizations x where x.id = own_org(e.user_id) and x.org_type = 'business'),
           e.starts_on, e.ends_on, e.minutes::int[], e.weeks, e.contact_email
      from engagements e
      join organizations o on o.id = e.org_id
      left join user_preferences p on p.user_id = e.user_id
      left join auth.users u on u.id = e.user_id
     where e.accepted_at is null and e.proposed_side = 'person'
       and is_org_member(e.org_id, 'admin') and not is_person_side(e.user_id)
       and (e.ends_on is null or e.ends_on >= local_today())
     order by e.created_at, e.id;
$$;
revoke all on function public.engagement_requests() from public, anon;
grant execute on function public.engagement_requests() to authenticated;

-- ----------------------------------------------------------------------------
-- My organizations
-- ----------------------------------------------------------------------------
-- kind: primary | secondary (employer) | customer | managed (a customer organization outside the
-- system) | proposal (an engagement proposed, not a member yet). The engagement shown is the
-- current or next accepted one; for a proposal the proposal itself. waiting: me | them.
create function public.my_orgs()
returns table (id uuid, name text, kind text, role text, managed_by_name text,
               starts_on date, ends_on date, waiting text)
language sql stable security definer set search_path = public as $$
    with me as (select (select auth.uid()) as id), rows as (
    select o.id, o.name,
           case when m.is_employee then case when o.id = own_org(me.id) then 'primary' else 'secondary' end
                when o.managed_by_org_id is not null then 'managed' else 'customer' end as kind,
           m.role,
           (select x.name from organizations x where x.id = o.managed_by_org_id) as managed_by_name,
           e.starts_on, e.ends_on, null::text as waiting
      from me
      join organization_members m on m.user_id = me.id
      join organizations o on o.id = m.org_id and o.org_type = 'business'
      left join lateral (select g.starts_on, g.ends_on from engagements g
                          where g.user_id = me.id and g.org_id = o.id and g.accepted_at is not null
                            and (g.ends_on is null or g.ends_on >= local_today())
                          order by g.starts_on limit 1) e on true
    union all
    select o.id, o.name, 'proposal', null, null, g.starts_on, g.ends_on,
           case when g.proposed_side = 'org' then 'me' else 'them' end
      from me
      join engagements g on g.user_id = me.id and g.accepted_at is null
      join organizations o on o.id = g.org_id
     where not exists (select 1 from organization_members m where m.org_id = g.org_id and m.user_id = me.id)
       and (g.ends_on is null or g.ends_on >= local_today()))
    select * from rows r order by r.kind = 'proposal', r.name, r.id;
$$;
revoke all on function public.my_orgs() from public, anon;
grant execute on function public.my_orgs() to authenticated;

-- The people of an organization, for a member who is not its admin: employees (and admins) see
-- their colleagues; anyone else – a consultant at a customer – sees the admins, the contacts.
create function public.org_directory(p_org uuid)
returns table (user_id uuid, display_name text, avatar_path text, role text, is_employee boolean)
language plpgsql stable security definer set search_path = public as $$
declare
    v_all boolean;
begin
    if not is_org_member(p_org) then
        raise exception 'forbidden';
    end if;
    v_all := exists (select 1 from organization_members m where m.org_id = p_org and m.user_id = (select auth.uid())
                       and (m.is_employee or m.role in ('owner', 'admin')));
    return query
    select m.user_id, coalesce(p.display_name, split_part(u.email, '@', 1)), p.avatar_path, m.role, m.is_employee
      from organization_members m
      left join user_preferences p on p.user_id = m.user_id
      left join auth.users u on u.id = m.user_id
     where m.org_id = p_org and (v_all or m.role in ('owner', 'admin'))
     order by m.role <> 'owner', m.role <> 'admin', 2, 1;
end $$;
revoke all on function public.org_directory(uuid) from public, anon;
grant execute on function public.org_directory(uuid) to authenticated;
