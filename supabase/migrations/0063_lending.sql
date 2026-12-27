-- 0063_lending.sql – engagements start from the lending side: an organization (or oneself)
--
-- (Decision 2026-12-27.) An engagement is made from the organization the consultants belong to –
-- "lending from Ecrucial AB" – for one or more of its consultants at once, with the same period
-- and hours. The customer is one already known to the lending side, or found by the contact
-- person's address (0061/0062). The contact person is the address given, or – the person's
-- choice – the customer's admin (contact_email null). Whoever is contact, the customer's admin
-- always accepts. The proposals of one round share a batch_id, so the customer sees them together.

alter table public.engagements add column batch_id uuid;

-- The lending side: p_lender = an organization I am admin of (its employees), or null = myself.
create function public.check_lender(p_lender uuid, p_users uuid[])
returns void language plpgsql stable security definer set search_path = public as $$
begin
    if coalesce(cardinality(p_users), 0) = 0 or cardinality(p_users) > 50 then
        raise exception 'invalid';
    end if;
    if p_lender is null then
        if p_users <> array[(select auth.uid())] then
            raise exception 'forbidden';
        end if;
    elsif not is_org_member(p_lender, 'admin')
          or exists (select 1 from unnest(p_users) u where own_org(u) is distinct from p_lender) then
        raise exception 'forbidden';
    end if;
end $$;
revoke all on function public.check_lender(uuid, uuid[]) from public, anon, authenticated;

-- Customers known to the lending side: organizations one of its employees is a member of (not as
-- an employee), and the customer organizations it manages. For myself: as engagement_customers.
create function public.lending_customers(p_lender uuid)
returns table (id uuid, name text, managed boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    if p_lender is null then
        return query select * from engagement_customers((select auth.uid()));
        return;
    end if;
    if not is_org_member(p_lender, 'admin') then
        raise exception 'forbidden';
    end if;
    return query
    select o.id, o.name, o.managed_by_org_id is not null
      from organizations o
     where o.org_type = 'business' and o.id <> p_lender
       and (o.managed_by_org_id = p_lender
            or exists (select 1 from organization_members m
                        where m.org_id = o.id and not m.is_employee and own_org(m.user_id) = p_lender))
     order by o.name, o.id;
end $$;
revoke all on function public.lending_customers(uuid) from public, anon;
grant execute on function public.lending_customers(uuid) to authenticated;

-- Propose one engagement per consultant. p_org = a known customer, or null to find the customer
-- by p_email (the contact person). p_admin_contact: the customer's admin is the contact.
create function public.propose_engagements(p_lender uuid, p_users uuid[], p_org uuid, p_email text, p_admin_contact boolean,
                                           p_starts date, p_ends date, p_weeks int, p_week1_start date, p_minutes int[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
    v_org uuid := p_org;
    v_batch uuid := gen_random_uuid();
    v_user uuid;
    v_id uuid;
begin
    perform check_lender(p_lender, p_users);
    if v_email is not null and not valid_email(v_email) then
        raise exception 'invalid';
    end if;
    if v_org is null then
        if v_email is null then
            raise exception 'invalid';
        end if;
        perform hit_rate_limit('customer_lookup', 30, interval '1 hour');
        select k.org_id into v_org from customer_by_email(p_users[1], v_email) k;
        if v_org is null then
            raise exception 'customer_unknown';
        end if;
    elsif not exists (select 1 from lending_customers(p_lender) c where c.id = v_org) then
        raise exception 'forbidden';
    end if;
    perform set_config('orbicase.customer_proposal', v_org::text, true);
    foreach v_user in array p_users loop
        v_id := save_engagement(null, v_user, v_org, p_starts, p_ends, p_weeks, p_week1_start, p_minutes);
        update engagements set batch_id = v_batch, contact_email = case when coalesce(p_admin_contact, false) then null else v_email end
         where id = v_id;
    end loop;
    perform set_config('orbicase.customer_proposal', '', true);
    return v_batch;
end $$;
revoke all on function public.propose_engagements(uuid, uuid[], uuid, text, boolean, date, date, int, date, int[]) from public, anon;
grant execute on function public.propose_engagements(uuid, uuid[], uuid, text, boolean, date, date, int, date, int[]) to authenticated;

-- Replaced by propose_engagements.
drop function public.propose_engagement_to_customer(uuid, text, date, date, int, date, int[]);

-- engagement_requests (0061), plus the batch, so a round's proposals show together.
drop function public.engagement_requests();
create function public.engagement_requests()
returns table (id uuid, batch_id uuid, org_id uuid, org_name text, user_name text, user_org_name text, starts_on date, ends_on date,
               minutes int[], weeks int, contact_email text)
language sql stable security definer set search_path = public as $$
    select e.id, coalesce(e.batch_id, e.id), e.org_id, o.name, coalesce(p.display_name, split_part(u.email, '@', 1)),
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
