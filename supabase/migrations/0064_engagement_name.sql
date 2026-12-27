-- 0064_engagement_name.sql – an optional name for an engagement (decision 2026-12-27)
--
-- "Nytt intranät", "Förvaltning 2027": a name helps tell several engagements with the same
-- customer apart. Optional, at most 200 characters. Set when proposing, changed by either side
-- (set_engagement_name); a name change needs no new approval.

alter table public.engagements add column name text check (length(name) <= 200);

drop function public.propose_engagements(uuid, uuid[], uuid, text, boolean, date, date, int, date, int[]);
create function public.propose_engagements(p_lender uuid, p_users uuid[], p_org uuid, p_email text, p_admin_contact boolean, p_name text,
                                           p_starts date, p_ends date, p_weeks int, p_week1_start date, p_minutes int[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
    v_org uuid := p_org;
    v_batch uuid := gen_random_uuid();
    v_user uuid;
    v_id uuid;
    v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
    if length(v_name) > 200 then
        raise exception 'invalid';
    end if;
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
        update engagements set batch_id = v_batch, name = v_name, contact_email = case when coalesce(p_admin_contact, false) then null else v_email end
         where id = v_id;
    end loop;
    perform set_config('orbicase.customer_proposal', '', true);
    return v_batch;
end $$;
revoke all on function public.propose_engagements(uuid, uuid[], uuid, text, boolean, text, date, date, int, date, int[]) from public, anon;
grant execute on function public.propose_engagements(uuid, uuid[], uuid, text, boolean, text, date, date, int, date, int[]) to authenticated;


-- engagements_for (0031) and engagement_requests (0063), plus the name.
drop function public.engagements_for(uuid, uuid);
create function public.engagements_for(p_user uuid default null, p_org uuid default null)
returns table (id uuid, name text, user_id uuid, user_name text, org_id uuid, org_name text, starts_on date, ends_on date,
               weeks int, week1_start date, minutes int[], proposed_side text, accepted_at timestamptz,
               my_side text, can_accept boolean)
language sql stable security definer set search_path = public as $$
    select e.id, e.name, e.user_id, p.display_name, e.org_id, o.name, e.starts_on, e.ends_on, e.weeks, e.week1_start,
           e.minutes::int[], e.proposed_side, e.accepted_at,
           case when s.person and s.org then 'both' when s.person then 'person' else 'org' end,
           e.accepted_at is null and ((e.proposed_side = 'org' and s.person) or (e.proposed_side = 'person' and s.org))
      from engagements e
      join organizations o on o.id = e.org_id
      left join user_preferences p on p.user_id = e.user_id
      cross join lateral (select is_person_side(e.user_id) as person, is_org_member(e.org_id, 'admin') as org) s
     where (s.person or s.org)
       and (p_user is null or e.user_id = p_user)
       and (p_org is null or e.org_id = p_org)
     order by e.starts_on, o.name, e.id;
$$;
revoke all on function public.engagements_for(uuid, uuid) from public, anon;
grant execute on function public.engagements_for(uuid, uuid) to authenticated;

drop function public.engagement_requests();
create function public.engagement_requests()
returns table (id uuid, batch_id uuid, name text, org_id uuid, org_name text, user_name text, user_org_name text, starts_on date, ends_on date,
               minutes int[], weeks int, contact_email text)
language sql stable security definer set search_path = public as $$
    select e.id, coalesce(e.batch_id, e.id), e.name, e.org_id, o.name, coalesce(p.display_name, split_part(u.email, '@', 1)),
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

create function public.set_engagement_name(p_id uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
    v engagements%rowtype;
    v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
    select * into v from engagements where id = p_id;
    if not found or not (is_person_side(v.user_id) or is_org_member(v.org_id, 'admin')) then
        raise exception 'not_found';
    end if;
    if length(v_name) > 200 then
        raise exception 'invalid';
    end if;
    update engagements set name = v_name, updated_at = now() where id = p_id;
end $$;
revoke all on function public.set_engagement_name(uuid, text) from public, anon;
grant execute on function public.set_engagement_name(uuid, text) to authenticated;
