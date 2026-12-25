-- Availability for resource planning (3.H.1, decision 2026-12-25).
--
--   Schedule:  a cycle of 1–12 weeks that repeats, minutes per weekday per week (part time,
--              every other Friday off, rotations). No cycle = Monday–Friday 8 h.
--   Days off:  public holidays from the organization's calendar (SE; Christmas, Midsummer and
--              New Year's Eve count as off), the organization's own days (closed, half day, or open
--              as usual on a holiday), and the person's own (vacation, sick, half day…).
--   Paid:      only for paid plans (Personal Plus, Growth, Scale, Enterprise) or during a 30-day
--              trial per organization. Checked here, never only in the app (section 1).
--   Whose:     the person's home organization – the paying one they are a member of; with several
--              they choose. Its calendar and days apply.
--   Who edits: the person, and admins of their home organization.
--
-- A day: the cycle's minutes → 0 on a holiday unless the organization says otherwise → at most
-- the organization's day off → at most the person's day off. Effective = × focus factor (3.H.2).

-- ---------------------------------------------------------------------------
-- Public holidays (reference data, the same in every region)
-- ---------------------------------------------------------------------------
create table public.holidays (
    calendar_code  text not null,
    day            date not null,
    code           text not null,              -- the app translates it (holidays.*)
    is_eve         boolean not null default false,
    primary key (calendar_code, day)
);
alter table public.holidays enable row level security;
create policy "Everyone signed in reads holidays" on public.holidays for select to authenticated using (true);
grant select on public.holidays to authenticated;

-- Swedish public holidays and the eves that are days off in practice.
create function public.se_holidays(p_year int)
returns table (day date, code text, is_eve boolean)
language plpgsql immutable set search_path = public as $$
declare
    -- Easter Sunday (anonymous Gregorian algorithm)
    a int := p_year % 19; b int := p_year / 100; c int := p_year % 100;
    d int := b / 4; e int := b % 4; f int := (b + 8) / 25; g int := (b - f + 1) / 3;
    h int := (19 * a + b - d - g + 15) % 30; i int := c / 4; k int := c % 4;
    l int := (32 + 2 * e + 2 * i - h - k) % 7; m int := (a + 11 * h + 22 * l) / 451;
    easter date := make_date(p_year, (h + l - 7 * m + 114) / 31, ((h + l - 7 * m + 114) % 31) + 1);
    -- The Saturday in a seven-day window
    midsummer date := make_date(p_year, 6, 20) + ((6 - extract(isodow from make_date(p_year, 6, 20))::int + 7) % 7);
    all_saints date := make_date(p_year, 10, 31) + ((6 - extract(isodow from make_date(p_year, 10, 31))::int + 7) % 7);
begin
    return query values
        (make_date(p_year, 1, 1), 'new_year', false),
        (make_date(p_year, 1, 6), 'epiphany', false),
        (easter - 2, 'good_friday', false),
        (easter, 'easter_sunday', false),
        (easter + 1, 'easter_monday', false),
        (make_date(p_year, 5, 1), 'may_day', false),
        (easter + 39, 'ascension', false),
        (easter + 49, 'whitsun', false),
        (make_date(p_year, 6, 6), 'national_day', false),
        (midsummer - 1, 'midsummer_eve', true),
        (midsummer, 'midsummer', false),
        (all_saints, 'all_saints', false),
        (make_date(p_year, 12, 24), 'christmas_eve', true),
        (make_date(p_year, 12, 25), 'christmas', false),
        (make_date(p_year, 12, 26), 'boxing_day', false),
        (make_date(p_year, 12, 31), 'new_years_eve', true);
end $$;

insert into public.holidays (calendar_code, day, code, is_eve)
select 'SE', h.day, h.code, h.is_eve from generate_series(2020, 2050) y, public.se_holidays(y) h
on conflict do nothing;  -- National Day can fall on Whitsun (it does not before 2050, but be safe)

-- Default deadlines skip public holidays too (todo since 0016). Organizations' own days are not
-- considered here: a default deadline is a suggestion that applies to everyone the same way.
create or replace function public.add_working_days(p_from date, p_days int)
returns date language plpgsql stable set search_path = public as $$
declare
    d date := p_from;
    n int := 0;
begin
    while n < p_days loop
        d := d + 1;
        if extract(isodow from d) < 6
           and not exists (select 1 from holidays where calendar_code = 'SE' and day = d) then
            n := n + 1;
        end if;
    end loop;
    return d;
end $$;

-- ---------------------------------------------------------------------------
-- Who has planning
-- ---------------------------------------------------------------------------
alter table public.organizations add column planning_trial_ends_at timestamptz;
alter table public.user_preferences add column home_org_id uuid references public.organizations(id) on delete set null;

create function public.org_has_planning(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from organizations o where o.id = p_org
                     and (o.plan_tier in ('personal_plus', 'growth', 'scale', 'enterprise')
                          or o.planning_trial_ends_at > now()));
$$;

-- The organization whose planning applies to a person: their chosen home organization if it has
-- planning, else a paying (or trialling) organization they are in – businesses before the
-- personal workspace. Null = no planning.
create function public.planning_org(p_user uuid)
returns uuid language sql stable security definer set search_path = public as $$
    select o.id
      from organization_members m
      join organizations o on o.id = m.org_id
      left join user_preferences p on p.user_id = p_user
     where m.user_id = p_user and org_has_planning(o.id)
     order by (o.id = p.home_org_id) desc nulls last, (o.org_type = 'business') desc, o.created_at, o.id
     limit 1;
$$;

-- May the signed-in user change this person's schedule and days off? Themselves, or an admin of
-- the person's home organization – and only when planning is included.
create function public.can_manage_availability(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select planning_org(p_user) is not null
       and (p_user = (select auth.uid())
            or exists (select 1 from organization_members m
                        where m.org_id = planning_org(p_user) and m.user_id = (select auth.uid())
                          and m.role in ('owner', 'admin')));
$$;

-- My organizations as the planning page needs them.
create function public.my_planning_orgs()
returns table (id uuid, name text, org_type text, plan_tier text, has_planning boolean,
               trial_ends_at timestamptz, can_start_trial boolean, is_admin boolean, is_home boolean,
               holiday_calendar text)
language sql stable security definer set search_path = public as $$
    select o.id, o.name, o.org_type, o.plan_tier, org_has_planning(o.id), o.planning_trial_ends_at,
           m.role in ('owner', 'admin') and o.planning_trial_ends_at is null and not org_has_planning(o.id),
           m.role in ('owner', 'admin'),
           o.id = planning_org((select auth.uid())),
           o.holiday_calendar
      from organization_members m
      join organizations o on o.id = m.org_id
     where m.user_id = (select auth.uid())
     order by (o.org_type = 'business') desc, o.name, o.id;
$$;

-- A 30-day trial, once per organization, started by one of its admins.
create function public.start_planning_trial(p_org uuid)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare v_end timestamptz;
begin
    if not is_org_member(p_org, 'admin') then
        raise exception 'forbidden';
    end if;
    update organizations set planning_trial_ends_at = now() + interval '30 days'
     where id = p_org and planning_trial_ends_at is null and not org_has_planning(id)
    returning planning_trial_ends_at into v_end;
    if v_end is null then
        raise exception 'trial_not_available';
    end if;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (p_org, (select auth.uid()), 'planning_trial_started', p_org, jsonb_build_object('ends_at', v_end));
    return v_end;
end $$;

-- Choose which of my paying organizations is my home (null = the default order).
create function public.set_home_org(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    if p_org is not null and not (is_org_member(p_org) and org_has_planning(p_org)) then
        raise exception 'forbidden';
    end if;
    update user_preferences set home_org_id = p_org where user_id = (select auth.uid());
end $$;

-- ---------------------------------------------------------------------------
-- Schedule and days off
-- ---------------------------------------------------------------------------
create table public.work_cycles (
    user_id      uuid primary key references auth.users(id) on delete cascade,
    weeks        smallint not null default 1 check (weeks between 1 and 12),
    week1_start  date not null check (extract(isodow from week1_start) = 1),  -- a Monday
    updated_at   timestamptz not null default now(),
    updated_by   uuid
);
create table public.work_cycle_days (
    user_id  uuid not null references public.work_cycles(user_id) on delete cascade,
    week_no  smallint not null check (week_no between 1 and 12),
    weekday  smallint not null check (weekday between 1 and 7),               -- ISO: 1 = Monday
    minutes  smallint not null check (minutes between 0 and 1440),
    primary key (user_id, week_no, weekday)
);
create table public.user_days_off (
    user_id     uuid not null references auth.users(id) on delete cascade,
    day         date not null,
    minutes     smallint not null default 0 check (minutes between 0 and 1440),  -- what is left that day
    kind        text not null default 'vacation' check (kind in ('vacation', 'sick', 'parental', 'leave', 'other')),
    note        text check (length(note) <= 200),
    created_by  uuid,
    created_at  timestamptz not null default now(),
    primary key (user_id, day)
);
create table public.org_days_off (
    org_id      uuid not null references public.organizations(id) on delete cascade,
    day         date not null,
    minutes     smallint not null default 0 check (minutes between 0 and 1440),  -- 1440 = open as usual
    label       text check (length(label) <= 100),
    created_by  uuid,
    created_at  timestamptz not null default now(),
    primary key (org_id, day)
);

alter table public.work_cycles enable row level security;
alter table public.work_cycle_days enable row level security;
alter table public.user_days_off enable row level security;
alter table public.org_days_off enable row level security;

-- Read: the person and those who may change it. Written only through the functions below.
create policy "Own or managed cycle" on public.work_cycles for select to authenticated
    using (user_id = (select auth.uid()) or can_manage_availability(user_id));
create policy "Own or managed cycle days" on public.work_cycle_days for select to authenticated
    using (user_id = (select auth.uid()) or can_manage_availability(user_id));
create policy "Own or managed days off" on public.user_days_off for select to authenticated
    using (user_id = (select auth.uid()) or can_manage_availability(user_id));
create policy "Members read their organization's days off" on public.org_days_off for select to authenticated
    using (is_org_member(org_id));
grant select on public.work_cycles, public.work_cycle_days, public.user_days_off, public.org_days_off to authenticated;

-- A person's schedule: p_minutes has weeks × 7 values, week 1 Monday first.
create function public.set_work_cycle(p_user uuid, p_weeks int, p_week1_start date, p_minutes int[])
returns void language plpgsql security definer set search_path = public as $$
begin
    if not can_manage_availability(p_user) then
        raise exception 'forbidden';
    end if;
    if p_weeks not between 1 and 12 or coalesce(cardinality(p_minutes), 0) <> p_weeks * 7
       or extract(isodow from p_week1_start) <> 1
       or exists (select 1 from unnest(p_minutes) v where v is null or v not between 0 and 1440) then
        raise exception 'invalid';
    end if;
    insert into work_cycles (user_id, weeks, week1_start, updated_at, updated_by)
    values (p_user, p_weeks, p_week1_start, now(), (select auth.uid()))
    on conflict (user_id) do update
        set weeks = excluded.weeks, week1_start = excluded.week1_start,
            updated_at = now(), updated_by = excluded.updated_by;
    delete from work_cycle_days where user_id = p_user;
    insert into work_cycle_days (user_id, week_no, weekday, minutes)
    select p_user, (i - 1) / 7 + 1, (i - 1) % 7 + 1, p_minutes[i]
      from generate_series(1, p_weeks * 7) i;
end $$;

-- Days off for a person, a date range at a time (at most a year).
create function public.set_days_off(p_user uuid, p_from date, p_to date, p_minutes int, p_kind text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not can_manage_availability(p_user) then
        raise exception 'forbidden';
    end if;
    if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
        raise exception 'invalid';
    end if;
    insert into user_days_off (user_id, day, minutes, kind, note, created_by)
    select p_user, d::date, coalesce(p_minutes, 0), coalesce(p_kind, 'vacation'), nullif(btrim(p_note), ''), (select auth.uid())
      from generate_series(p_from, p_to, interval '1 day') d
    on conflict (user_id, day) do update
        set minutes = excluded.minutes, kind = excluded.kind, note = excluded.note,
            created_by = excluded.created_by, created_at = now();
end $$;

create function public.remove_days_off(p_user uuid, p_from date, p_to date)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not can_manage_availability(p_user) then
        raise exception 'forbidden';
    end if;
    delete from user_days_off where user_id = p_user and day between p_from and p_to;
end $$;

-- The organization's own days: closed (0), shorter, or open as usual on a holiday (1440).
create function public.set_org_days_off(p_org uuid, p_from date, p_to date, p_minutes int, p_label text)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not (is_org_member(p_org, 'admin') and org_has_planning(p_org)) then
        raise exception 'forbidden';
    end if;
    if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
        raise exception 'invalid';
    end if;
    insert into org_days_off (org_id, day, minutes, label, created_by)
    select p_org, d::date, coalesce(p_minutes, 0), nullif(btrim(p_label), ''), (select auth.uid())
      from generate_series(p_from, p_to, interval '1 day') d
    on conflict (org_id, day) do update
        set minutes = excluded.minutes, label = excluded.label, created_by = excluded.created_by, created_at = now();
end $$;

create function public.remove_org_days_off(p_org uuid, p_from date, p_to date)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not (is_org_member(p_org, 'admin') and org_has_planning(p_org)) then
        raise exception 'forbidden';
    end if;
    delete from org_days_off where org_id = p_org and day between p_from and p_to;
end $$;

-- ---------------------------------------------------------------------------
-- A person's time, day by day
-- ---------------------------------------------------------------------------
-- scheduled: the cycle's minutes; minutes: what is left after holidays and days off;
-- effective: minutes × focus factor. reason: why a day has less ('holiday', 'org', 'off').
create function public.availability(p_user uuid, p_from date, p_to date)
returns table (day date, scheduled int, minutes int, effective int, reason text,
               holiday_code text, org_label text, off_kind text, off_note text)
language plpgsql stable security definer set search_path = public as $$
declare
    v_org uuid := planning_org(p_user);
begin
    if not (p_user = (select auth.uid()) or can_manage_availability(p_user)) then
        raise exception 'forbidden';
    end if;
    if v_org is null then
        raise exception 'planning_not_included';
    end if;
    if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
        raise exception 'invalid';
    end if;
    return query
    with days as (select d::date as day from generate_series(p_from, p_to, interval '1 day') d),
    cyc as (select weeks, week1_start from work_cycles where user_id = p_user),
    base as (
        select ds.day,
               case
                   -- with a cycle: its week (counting back too, for days before week 1) and weekday
                   when exists (select 1 from cyc) then coalesce((
                       select wd.minutes::int from work_cycle_days wd, cyc
                        where wd.user_id = p_user
                          and wd.week_no = ((floor((ds.day - cyc.week1_start) / 7.0)::int % cyc.weeks) + cyc.weeks) % cyc.weeks + 1
                          and wd.weekday = extract(isodow from ds.day)::int), 0)
                   -- without: Monday–Friday 8 h
                   when extract(isodow from ds.day) < 6 then 480
                   else 0
               end as scheduled
          from days ds
    ),
    r as (
        select b.day, b.scheduled,
               least(case when od.day is not null then least(b.scheduled, od.minutes::int)
                          when h.day is not null then 0
                          else b.scheduled end,
                     coalesce(uo.minutes::int, 1440)) as minutes,
               case when uo.day is not null and uo.minutes < b.scheduled then 'off'
                    when od.day is not null and od.minutes < b.scheduled then 'org'
                    when od.day is null and h.day is not null and b.scheduled > 0 then 'holiday' end as reason,
               h.code, od.label, uo.kind, uo.note
          from base b
          left join organizations o on o.id = v_org
          left join holidays h on h.calendar_code = o.holiday_calendar and h.day = b.day
          left join org_days_off od on od.org_id = v_org and od.day = b.day
          left join user_days_off uo on uo.user_id = p_user and uo.day = b.day
    )
    select r.day, r.scheduled, r.minutes,
           round(r.minutes * coalesce((select p.focus_factor from user_preferences p where p.user_id = p_user), 0.70))::int,
           r.reason, r.code, r.label, r.kind, r.note
      from r
     order by r.day;
end $$;

revoke all on function public.se_holidays(int), public.org_has_planning(uuid), public.planning_org(uuid),
    public.can_manage_availability(uuid), public.my_planning_orgs(), public.start_planning_trial(uuid),
    public.set_home_org(uuid), public.set_work_cycle(uuid, int, date, int[]),
    public.set_days_off(uuid, date, date, int, text, text), public.remove_days_off(uuid, date, date),
    public.set_org_days_off(uuid, date, date, int, text), public.remove_org_days_off(uuid, date, date),
    public.availability(uuid, date, date)
    from public, anon;
grant execute on function public.can_manage_availability(uuid), public.my_planning_orgs(),
    public.start_planning_trial(uuid), public.set_home_org(uuid), public.set_work_cycle(uuid, int, date, int[]),
    public.set_days_off(uuid, date, date, int, text, text), public.remove_days_off(uuid, date, date),
    public.set_org_days_off(uuid, date, date, int, text), public.remove_org_days_off(uuid, date, date),
    public.availability(uuid, date, date)
    to authenticated;
