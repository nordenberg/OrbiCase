-- 0016_case_assignee.sql – assignee rules and defaults (decision 2026-12-21)
--
-- * When a case gets an assignee it becomes someone's task: deadline defaults to today
--   + 2 working days and remaining time to 2 hours, unless already set. Cases without an
--   assignee keep empty fields, so quick notes do not fill anyone's capacity with made-up
--   work. Projects get no defaults (their time is the sum of their subcases).
-- * The assignee must already have access to the case (or be a colleague chosen by an owner).
--   The assignee becomes a participant
--   automatically (cases_after_*), so without this rule anyone allowed to edit a case could
--   give access to any person – around "only owners invite" (0014).

-- Working days: Monday–Friday for now. Public holidays (holidays + organizations.holiday_calendar,
-- section 3.H) are taken into account once that table exists.
create or replace function public.add_working_days(p_from date, p_days int)
returns date language plpgsql immutable as $$
declare
    d date := p_from;
    n int := 0;
begin
    while n < p_days loop
        d := d + 1;
        if extract(isodow from d) < 6 then
            n := n + 1;
        end if;
    end loop;
    return d;
end $$;

-- The user's "today" (Europe/Stockholm, as the weekly capacity in 3.E).
create or replace function public.local_today()
returns date language sql stable as $$
    select (now() at time zone 'Europe/Stockholm')::date;
$$;

create or replace function public.cases_assignee_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    v_member boolean;
    v_ok boolean;
begin
    if new.assignee_id is null
       or (tg_op = 'UPDATE' and new.assignee_id is not distinct from old.assignee_id) then
        return new;
    end if;

    -- Server code (no signed-in user) may assign anyone. Otherwise the assignee must already
    -- have access – or be a colleague in the case's organization, chosen by an owner
    -- (owners may invite anyway).
    if v_me is not null and new.assignee_id <> v_me then
        v_member := exists (select 1 from organization_members
                            where org_id = new.owner_org_id and user_id = new.assignee_id);
        if tg_op = 'UPDATE' then
            v_ok := exists (select 1 from case_access where case_id = new.id and user_id = new.assignee_id)
                    or (v_member and is_case_owner(new.id));
        elsif new.parent_case_id is not null then
            v_ok := exists (select 1 from case_access where case_id = new.parent_case_id and user_id = new.assignee_id)
                    or (v_member and is_case_owner(new.parent_case_id));
        else
            v_ok := v_member;  -- the creator becomes the owner of a new top-level case
        end if;
        if not v_ok then
            raise exception 'assignee_needs_access';
        end if;
    end if;

    -- Becoming someone's task for the first time: fill in what is missing.
    if new.kind = 'case' and (tg_op = 'INSERT' or old.assignee_id is null) then
        new.due_date := coalesce(new.due_date, add_working_days(local_today(), 2));
        new.remaining_minutes := coalesce(new.remaining_minutes, 120);
        if new.start_date is not null and new.start_date > new.due_date then
            new.start_date := null;
        end if;
    end if;
    return new;
end $$;

-- Named to run after trg_cases_before_* (alphabetical order), when owner_org_id is settled.
create trigger trg_cases_zz_assignee before insert or update of assignee_id on public.cases
    for each row execute function public.cases_assignee_rules();

revoke execute on function public.cases_assignee_rules() from public, anon, authenticated;
