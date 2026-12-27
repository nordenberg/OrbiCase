-- 0065_engagement_rows.sql – one round, each consultant with their own period and schedule
--
-- (Decision 2026-12-27.) The same engagement (name, customer, contact) for several consultants,
-- but each with their own from/to and hours. propose_engagements now takes the rows as JSON:
-- [{"user": uuid, "starts": date, "ends": date|null, "weeks": int, "week1_start": date,
--   "minutes": [int, …]}]. Everything else is as in 0063/0064.

drop function public.propose_engagements(uuid, uuid[], uuid, text, boolean, text, date, date, int, date, int[]);

create function public.propose_engagements(p_lender uuid, p_org uuid, p_email text, p_admin_contact boolean,
                                           p_name text, p_rows jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
    v_name text := nullif(btrim(coalesce(p_name, '')), '');
    v_org uuid := p_org;
    v_batch uuid := gen_random_uuid();
    v_users uuid[];
    r jsonb;
    v_id uuid;
begin
    if jsonb_typeof(p_rows) is distinct from 'array' or length(v_name) > 200 then
        raise exception 'invalid';
    end if;
    begin
        select array_agg((x ->> 'user')::uuid) into v_users from jsonb_array_elements(p_rows) x;
    exception when others then
        raise exception 'invalid';
    end;
    if v_users is null or cardinality(v_users) <> (select count(distinct u) from unnest(v_users) u) then
        raise exception 'invalid';  -- no one twice in a round
    end if;
    perform check_lender(p_lender, v_users);
    if v_email is not null and not valid_email(v_email) then
        raise exception 'invalid';
    end if;
    if v_org is null then
        if v_email is null then
            raise exception 'invalid';
        end if;
        perform hit_rate_limit('customer_lookup', 30, interval '1 hour');
        select k.org_id into v_org from customer_by_email(v_users[1], v_email) k;
        if v_org is null then
            raise exception 'customer_unknown';
        end if;
    elsif not exists (select 1 from lending_customers(p_lender) c where c.id = v_org) then
        raise exception 'forbidden';
    end if;
    perform set_config('orbicase.customer_proposal', v_org::text, true);
    for r in select * from jsonb_array_elements(p_rows) loop
        begin
            v_id := save_engagement(null, (r ->> 'user')::uuid, v_org, (r ->> 'starts')::date, (r ->> 'ends')::date,
                                    (r ->> 'weeks')::int, (r ->> 'week1_start')::date,
                                    (select array_agg(m::int) from jsonb_array_elements_text(r -> 'minutes') m));
        exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
            raise exception 'invalid';
        end;
        update engagements set batch_id = v_batch, name = v_name,
               contact_email = case when coalesce(p_admin_contact, false) then null else v_email end
         where id = v_id;
    end loop;
    perform set_config('orbicase.customer_proposal', '', true);
    return v_batch;
end $$;
revoke all on function public.propose_engagements(uuid, uuid, text, boolean, text, jsonb) from public, anon;
grant execute on function public.propose_engagements(uuid, uuid, text, boolean, text, jsonb) to authenticated;
