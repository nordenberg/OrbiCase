-- 0062_customer_domain_employees.sql – case 3 of 0061 also counts addresses of employees
--
-- The domain rule counted only addresses tied to an organization. Most people sign in with their
-- work address without tying it, so an address now also counts for the company its owner is an
-- employee of (own_org). Consultants (members who are not employees) never count for a customer.
-- The lookup reads auth.users by domain without an index; it is rate limited (30 an hour) and
-- the table is small. An index on the domain comes with the mail bridge, if needed.

create or replace function public.customer_by_email(p_user uuid, p_email text)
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
        -- An address counts for the organization it is tied to, or else for the company its owner
        -- is employed at (a sign-in address at work is rarely tied explicitly).
        select array_agg(distinct x.org) into v_orgs
          from (select i.org_id as org from user_identities i
                 where i.is_verified and i.org_id is not null and split_part(i.email, '@', 2) = v_domain
                union
                select m.org_id from user_identities i
                  join organization_members m on m.user_id = i.user_id and m.org_id = own_org(i.user_id) and m.is_employee
                 where i.is_verified and i.org_id is null and split_part(i.email, '@', 2) = v_domain
                union
                select m.org_id from auth.users u
                  join organization_members m on m.user_id = u.id and m.org_id = own_org(u.id) and m.is_employee
                 where split_part(lower(u.email), '@', 2) = v_domain) x
          join organizations o on o.id = x.org
         where o.org_type = 'business' and o.managed_by_org_id is null;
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
revoke all on function public.customer_by_email(uuid, text) from public, anon, authenticated;
