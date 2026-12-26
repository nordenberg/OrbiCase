-- 0045_start_date_default.sql – a case starts on the day it is created (decision 2026-12-26)
--
-- The start date is always shown in the details, and defaults to the created date. It may never
-- be after the deadline (0002): a new case due earlier starts on its deadline, and moving the
-- deadline before the start date moves the start date along (setting both at once is still
-- checked). Existing cases without a start date get their created date the same way.

create function public.cases_start_default()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op = 'INSERT' then
        if new.start_date is null then
            new.start_date := least(coalesce(new.created_at, now())::date, coalesce(new.due_date, 'infinity'::date));
        end if;
    elsif new.due_date is distinct from old.due_date and new.start_date is not distinct from old.start_date
          and new.start_date > new.due_date then
        new.start_date := new.due_date;
    end if;
    return new;
end $$;

revoke all on function public.cases_start_default() from public, anon, authenticated;

create trigger trg_cases_start_default before insert or update of due_date on public.cases
    for each row execute function public.cases_start_default();

update public.cases
   set start_date = least(created_at::date, coalesce(due_date, 'infinity'::date))
 where start_date is null;
