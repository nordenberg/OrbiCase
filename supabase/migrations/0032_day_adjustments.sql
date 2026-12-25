-- Adjusting one day (3.H.1, decision 2026-12-25): the person decides to work 12 h on a day, or
-- only 2. The adjustment sets the day's hours exactly – up or down – and wins over the schedule,
-- holidays, the organization's days and days off. It stays when the schedule changes and can be
-- removed. Who: the person and admins of their own organization, as for days off.

create table public.user_day_adjustments (
    user_id     uuid not null references auth.users(id) on delete cascade,
    day         date not null,
    minutes     smallint not null check (minutes between 0 and 1440),
    created_by  uuid,
    created_at  timestamptz not null default now(),
    primary key (user_id, day)
);
alter table public.user_day_adjustments enable row level security;
create policy "Own or managed adjustments" on public.user_day_adjustments for select to authenticated
    using (user_id = (select auth.uid()) or can_manage_availability(user_id));
grant select on public.user_day_adjustments to authenticated;

create function public.set_day_adjustment(p_user uuid, p_day date, p_minutes int)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not can_manage_availability(p_user) then
        raise exception 'forbidden';
    end if;
    if p_day is null or p_minutes is null or p_minutes not between 0 and 1440 then
        raise exception 'invalid';
    end if;
    insert into user_day_adjustments (user_id, day, minutes, created_by)
    values (p_user, p_day, p_minutes, (select auth.uid()))
    on conflict (user_id, day) do update
        set minutes = excluded.minutes, created_by = excluded.created_by, created_at = now();
end $$;

create function public.remove_day_adjustment(p_user uuid, p_day date)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not can_manage_availability(p_user) then
        raise exception 'forbidden';
    end if;
    delete from user_day_adjustments where user_id = p_user and day = p_day;
end $$;

-- The day by day calculation: an adjustment replaces the result (reason 'adjusted').
create or replace function public.availability_days(p_user uuid, p_from date, p_to date)
returns table (day date, scheduled int, minutes int, effective int, reason text,
               holiday_code text, org_label text, off_kind text, off_note text)
language sql stable security definer set search_path = public as $$
    with days as (select d::date as day from generate_series(p_from, p_to, interval '1 day') d),
    cyc as (select weeks, week1_start from work_cycles where user_id = p_user),
    base as (
        select ds.day,
               case
                   when exists (select 1 from cyc) then coalesce((
                       select wd.minutes::int from work_cycle_days wd, cyc
                        where wd.user_id = p_user
                          and wd.week_no = ((floor((ds.day - cyc.week1_start) / 7.0)::int % cyc.weeks) + cyc.weeks) % cyc.weeks + 1
                          and wd.weekday = extract(isodow from ds.day)::int), 0)
                   when extract(isodow from ds.day) < 6 then 480
                   else 0
               end as scheduled
          from days ds
    ),
    r as (
        select b.day, b.scheduled,
               coalesce(ad.minutes::int,
                        least(case when od.day is not null then least(b.scheduled, od.minutes::int)
                                   when h.day is not null then 0
                                   else b.scheduled end,
                              coalesce(uo.minutes::int, 1440))) as minutes,
               case when ad.day is not null then 'adjusted'
                    when uo.day is not null and uo.minutes < b.scheduled then 'off'
                    when od.day is not null and od.minutes < b.scheduled then 'org'
                    when od.day is null and h.day is not null and b.scheduled > 0 then 'holiday' end as reason,
               h.code, od.label, uo.kind, uo.note
          from base b
          left join organizations o on o.id = own_org(p_user)
          left join holidays h on h.calendar_code = coalesce(o.holiday_calendar, 'SE') and h.day = b.day
          left join org_days_off od on od.org_id = o.id and od.day = b.day
          left join user_days_off uo on uo.user_id = p_user and uo.day = b.day
          left join user_day_adjustments ad on ad.user_id = p_user and ad.day = b.day
    )
    select r.day, r.scheduled, r.minutes,
           round(r.minutes * coalesce((select p.focus_factor from user_preferences p where p.user_id = p_user), 0.70))::int,
           r.reason, r.code, r.label, r.kind, r.note
      from r
     order by r.day;
$$;

revoke all on function public.set_day_adjustment(uuid, date, int), public.remove_day_adjustment(uuid, date) from public, anon;
grant execute on function public.set_day_adjustment(uuid, date, int), public.remove_day_adjustment(uuid, date) to authenticated;
