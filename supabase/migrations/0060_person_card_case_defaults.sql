-- 0060_person_card_case_defaults.sql – a person's card, and the defaults for a new case
--
-- A click on a name shows who the person is: name, photo, e-mail address and company (decision
-- 2026-12-27). Only for people I can already see (can_see_person). The address shown is the one
-- tied to the organization the name was clicked in (the case's or the team's), else the one tied
-- to their own company, else the sign-in address. Never which other customers someone works for.
create function public.person_card(p_user uuid, p_org uuid)
returns table (user_id uuid, display_name text, avatar_path text, email text, own_org_name text)
language plpgsql stable security definer set search_path = public as $$
declare
    v_own uuid;
begin
    if not can_see_person(p_user) then
        return;
    end if;
    v_own := own_org(p_user);
    return query
    select u.id, coalesce(pr.display_name, split_part(u.email, '@', 1)), pr.avatar_path,
           coalesce((select i.email from user_identities i where i.user_id = u.id and i.org_id = p_org and i.is_verified),
                    (select i.email from user_identities i where i.user_id = u.id and i.org_id = v_own and i.is_verified),
                    u.email::text),
           (select o.name from organizations o where o.id = v_own and o.org_type = 'business')
      from auth.users u
      left join user_preferences pr on pr.user_id = u.id
     where u.id = p_user;
end $$;
revoke all on function public.person_card(uuid, uuid) from public, anon;
grant execute on function public.person_card(uuid, uuid) to authenticated;

-- The deadline and time left a new case gets when none is given (the same rule as the trigger in
-- 0047): today + 2 working days, 2 hours. Shown in the new-case row so the person sees and can
-- change them before the case is created.
create function public.new_case_defaults()
returns table (due_date date, remaining_minutes int)
language sql stable security definer set search_path = public as $$
    select add_working_days(local_today(), 2), 120;
$$;
revoke all on function public.new_case_defaults() from public, anon;
grant execute on function public.new_case_defaults() to authenticated;
