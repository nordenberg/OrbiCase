-- Engagements never ask for more than the schedule (decision 2026-12-28, 3.H.1). Summed over all
-- the person's engagements that count in their planning (accepted, or proposed by their own
-- side), a day may not get more than the schedule's minutes for that day – the cycle, before
-- holidays and days off (those shorten every pool alike). Checked whenever an engagement starts
-- to count or its time changes: when saved, proposed and accepted. From today, two years ahead.
-- The error names the first day that does not fit (detail).

-- The engagement's minutes on a day of its cycle (0 outside its period).
create function public.engagement_minutes_on(e public.engagements, p_day date)
returns int language sql immutable set search_path = public as $$
    select case when p_day < e.starts_on or (e.ends_on is not null and p_day > e.ends_on) then 0
                else e.minutes[(((floor((p_day - e.week1_start) / 7.0)::int % e.weeks) + e.weeks) % e.weeks) * 7
                               + extract(isodow from p_day)::int]::int end;
$$;
revoke all on function public.engagement_minutes_on(public.engagements, date) from public, anon, authenticated;

create function public.engagement_fits_schedule()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_from date := greatest(new.starts_on, current_date);
    v_to date;
    v_day date;
begin
    if not engagement_counts(new, null) then
        return new;
    end if;
    if tg_op = 'UPDATE' and engagement_counts(old, null)
       and new.starts_on = old.starts_on and new.ends_on is not distinct from old.ends_on
       and new.weeks = old.weeks and new.week1_start = old.week1_start and new.minutes = old.minutes then
        return new;  -- e.g. only the name changed
    end if;
    v_to := least(coalesce(new.ends_on, v_from + 730), v_from + 730);
    if v_to < v_from then
        return new;
    end if;
    select a.day into v_day
      from availability_days(new.user_id, v_from, v_to) a
     where engagement_minutes_on(new, a.day) > 0
       and engagement_minutes_on(new, a.day)
           + coalesce((select sum(engagement_minutes_on(e, a.day)) from engagements e
                        where e.user_id = new.user_id and e.id <> new.id and engagement_counts(e, null)
                          and e.starts_on <= a.day and (e.ends_on is null or e.ends_on >= a.day)), 0)
           > a.scheduled
     order by a.day
     limit 1;
    if v_day is not null then
        raise exception 'engagement_exceeds_schedule' using detail = v_day::text;
    end if;
    return new;
end $$;
revoke all on function public.engagement_fits_schedule() from public, anon, authenticated;

create trigger engagements_fit_schedule
    before insert or update on public.engagements
    for each row execute function public.engagement_fits_schedule();
