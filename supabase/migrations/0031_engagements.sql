-- Own organization and engagements (3.H.1, decision 2026-12-25).
--
--   Own organization: each person has exactly one – the employer or their own firm (the personal
--              workspace for a freelancer). They choose it; by default a paying business, else the
--              personal workspace. The person and its admins see and change the whole planning.
--              Every other organization the person belongs to is a customer.
--   Engagement: reserves part of a person's time for a customer organization during a period –
--              minutes per weekday in a repeating cycle like the schedule, so 4 h for one customer
--              and 4 h for another on the same day works. Proposed by one side (the person or
--              their own organization's admin – or the customer's admin) and accepted by the other.
--   Who counts it: the person's own planning counts accepted engagements and those the person's
--              side proposed. The customer sees only accepted engagements with them, and only the
--              time: never other customers, the whole schedule or why a day has no time.
--   Load:      cases in a customer organization with an engagement are planned in its time; all
--              other cases in the time that is left (as late as possible, 3.H.3, in the app).

-- ---------------------------------------------------------------------------
-- Own organization
-- ---------------------------------------------------------------------------
create function public.own_org(p_user uuid)
returns uuid language sql stable security definer set search_path = public as $$
    select o.id
      from organization_members m
      join organizations o on o.id = m.org_id
      left join user_preferences p on p.user_id = p_user
     where m.user_id = p_user
     order by (o.id = p.home_org_id) desc nulls last, org_has_planning(o.id) desc,
              (o.org_type = 'business') desc, o.created_at, o.id
     limit 1;
$$;

-- Planning applies when the own organization has it (before: any paying organization).
create or replace function public.planning_org(p_user uuid)
returns uuid language sql stable security definer set search_path = public as $$
    select x.id from (select own_org(p_user) as id) x where org_has_planning(x.id);
$$;

-- Any organization I am a member of can be my own; without planning there, I have none.
create or replace function public.set_home_org(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    if p_org is not null and not is_org_member(p_org) then
        raise exception 'forbidden';
    end if;
    update user_preferences set home_org_id = p_org where user_id = (select auth.uid());
end $$;

-- is_home now means "my own organization", whether or not it has planning.
create or replace function public.my_planning_orgs()
returns table (id uuid, name text, org_type text, plan_tier text, has_planning boolean,
               trial_ends_at timestamptz, can_start_trial boolean, is_admin boolean, is_home boolean,
               holiday_calendar text)
language sql stable security definer set search_path = public as $$
    select o.id, o.name, o.org_type, o.plan_tier, org_has_planning(o.id), o.planning_trial_ends_at,
           m.role in ('owner', 'admin') and o.planning_trial_ends_at is null and not org_has_planning(o.id),
           m.role in ('owner', 'admin'),
           o.id = own_org((select auth.uid())),
           o.holiday_calendar
      from organization_members m
      join organizations o on o.id = m.org_id
     where m.user_id = (select auth.uid())
     order by (o.org_type = 'business') desc, o.name, o.id;
$$;

-- The person's side: themselves or an admin of their own organization (with or without planning).
create function public.is_person_side(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select p_user = (select auth.uid())
        or exists (select 1 from organization_members m
                    where m.org_id = own_org(p_user) and m.user_id = (select auth.uid())
                      and m.role in ('owner', 'admin'));
$$;

-- ---------------------------------------------------------------------------
-- Engagements
-- ---------------------------------------------------------------------------
create table public.engagements (
    id             uuid primary key default gen_random_uuid(),
    user_id        uuid not null references auth.users(id) on delete cascade,
    org_id         uuid not null references public.organizations(id) on delete cascade,
    starts_on      date not null,
    ends_on        date,                        -- null = until further notice
    weeks          smallint not null default 1 check (weeks between 1 and 12),
    week1_start    date not null check (extract(isodow from week1_start) = 1),
    minutes        smallint[] not null,         -- weeks × 7, week 1 Monday first
    proposed_side  text not null check (proposed_side in ('person', 'org')),
    proposed_by    uuid,
    accepted_at    timestamptz,
    accepted_by    uuid,
    created_at     timestamptz not null default clock_timestamp(),  -- orders engagements made in one transaction
    updated_at     timestamptz not null default now(),
    check (ends_on is null or ends_on >= starts_on),
    check (cardinality(minutes) = weeks * 7)
);
create index idx_engagements_user on public.engagements (user_id);
create index idx_engagements_org on public.engagements (org_id);
-- No policies and no grants: read and written only through the functions below.
alter table public.engagements enable row level security;

-- Create (p_id null) or change an engagement. A change by one side waits for the other again.
create function public.save_engagement(p_id uuid, p_user uuid, p_org uuid, p_starts date, p_ends date,
                                       p_weeks int, p_week1_start date, p_minutes int[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_row engagements;
    v_person boolean;
    v_org boolean;
    v_id uuid;
begin
    if p_id is not null then
        select * into v_row from engagements where id = p_id for update;
        if not found then
            raise exception 'not_found';
        end if;
        p_user := v_row.user_id;
        p_org := v_row.org_id;
    end if;
    v_person := is_person_side(p_user);
    v_org := is_org_member(p_org, 'admin');
    if not (v_person or v_org)
       or not exists (select 1 from organization_members where org_id = p_org and user_id = p_user)
       or not exists (select 1 from organizations where id = p_org and org_type = 'business') then
        raise exception 'forbidden';
    end if;
    if p_org = own_org(p_user) then
        raise exception 'engagement_own_org';
    end if;
    if not (org_has_planning(p_org) or planning_org(p_user) is not null) then
        raise exception 'planning_not_included';
    end if;
    if p_starts is null or (p_ends is not null and p_ends < p_starts)
       or p_weeks not between 1 and 12 or coalesce(cardinality(p_minutes), 0) <> p_weeks * 7
       or p_week1_start is null or extract(isodow from p_week1_start) <> 1
       or exists (select 1 from unnest(p_minutes) v where v is null or v not between 0 and 1440) then
        raise exception 'invalid';
    end if;
    if exists (select 1 from engagements e
                where e.user_id = p_user and e.org_id = p_org and e.id is distinct from p_id
                  and daterange(e.starts_on, e.ends_on, '[]') && daterange(p_starts, p_ends, '[]')) then
        raise exception 'engagement_overlap';
    end if;

    if p_id is null then
        insert into engagements (user_id, org_id, starts_on, ends_on, weeks, week1_start, minutes,
                                 proposed_side, proposed_by, accepted_at, accepted_by)
        values (p_user, p_org, p_starts, p_ends, p_weeks, p_week1_start, p_minutes::smallint[],
                case when v_person then 'person' else 'org' end, (select auth.uid()),
                case when v_person and v_org then now() end,
                case when v_person and v_org then (select auth.uid()) end)
        returning id into v_id;
    else
        update engagements
           set starts_on = p_starts, ends_on = p_ends, weeks = p_weeks, week1_start = p_week1_start,
               minutes = p_minutes::smallint[], updated_at = now(),
               proposed_side = case when v_person then 'person' else 'org' end,
               proposed_by = (select auth.uid()),
               accepted_at = case when v_person and v_org then now() end,
               accepted_by = case when v_person and v_org then (select auth.uid()) end
         where id = p_id
        returning id into v_id;
    end if;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (p_org, (select auth.uid()), 'engagement_saved', v_id, jsonb_build_object('user_id', p_user));
    return v_id;
end $$;

-- The other side accepts.
create function public.accept_engagement(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_row engagements;
begin
    select * into v_row from engagements where id = p_id for update;
    if not found then
        raise exception 'not_found';
    end if;
    if v_row.accepted_at is not null then
        return;
    end if;
    if not ((v_row.proposed_side = 'org' and is_person_side(v_row.user_id))
            or (v_row.proposed_side = 'person' and is_org_member(v_row.org_id, 'admin'))) then
        raise exception 'forbidden';
    end if;
    update engagements set accepted_at = now(), accepted_by = (select auth.uid()) where id = p_id;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_row.org_id, (select auth.uid()), 'engagement_accepted', p_id, jsonb_build_object('user_id', v_row.user_id));
end $$;

-- Either side can end an engagement (or decline a proposal) without asking.
create function public.remove_engagement(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_row engagements;
begin
    select * into v_row from engagements where id = p_id;
    if not found then
        raise exception 'not_found';
    end if;
    if not (is_person_side(v_row.user_id) or is_org_member(v_row.org_id, 'admin')) then
        raise exception 'forbidden';
    end if;
    delete from engagements where id = p_id;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_row.org_id, (select auth.uid()), 'engagement_removed', p_id, jsonb_build_object('user_id', v_row.user_id));
end $$;

-- Engagements I can see: my own (and those of people whose own organization I administer), and
-- those with organizations I administer. Optionally for one person or one organization.
create function public.engagements_for(p_user uuid default null, p_org uuid default null)
returns table (id uuid, user_id uuid, user_name text, org_id uuid, org_name text, starts_on date, ends_on date,
               weeks int, week1_start date, minutes int[], proposed_side text, accepted_at timestamptz,
               my_side text, can_accept boolean)
language sql stable security definer set search_path = public as $$
    select e.id, e.user_id, p.display_name, e.org_id, o.name, e.starts_on, e.ends_on, e.weeks, e.week1_start,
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

-- ---------------------------------------------------------------------------
-- A person's time per pool: free time and each engagement
-- ---------------------------------------------------------------------------
-- The day by day calculation of 0030 without the access check, for use inside other functions.
-- The calendar is the own organization's, also when it has no planning (a customer may plan).
create function public.availability_days(p_user uuid, p_from date, p_to date)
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
               least(case when od.day is not null then least(b.scheduled, od.minutes::int)
                          when h.day is not null then 0
                          else b.scheduled end,
                     coalesce(uo.minutes::int, 1440)) as minutes,
               case when uo.day is not null and uo.minutes < b.scheduled then 'off'
                    when od.day is not null and od.minutes < b.scheduled then 'org'
                    when od.day is null and h.day is not null and b.scheduled > 0 then 'holiday' end as reason,
               h.code, od.label, uo.kind, uo.note
          from base b
          left join organizations o on o.id = own_org(p_user)
          left join holidays h on h.calendar_code = coalesce(o.holiday_calendar, 'SE') and h.day = b.day
          left join org_days_off od on od.org_id = o.id and od.day = b.day
          left join user_days_off uo on uo.user_id = p_user and uo.day = b.day
    )
    select r.day, r.scheduled, r.minutes,
           round(r.minutes * coalesce((select p.focus_factor from user_preferences p where p.user_id = p_user), 0.70))::int,
           r.reason, r.code, r.label, r.kind, r.note
      from r
     order by r.day;
$$;

create or replace function public.availability(p_user uuid, p_from date, p_to date)
returns table (day date, scheduled int, minutes int, effective int, reason text,
               holiday_code text, org_label text, off_kind text, off_note text)
language plpgsql stable security definer set search_path = public as $$
begin
    if not (p_user = (select auth.uid()) or can_manage_availability(p_user)) then
        raise exception 'forbidden';
    end if;
    if planning_org(p_user) is null then
        raise exception 'planning_not_included';
    end if;
    if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
        raise exception 'invalid';
    end if;
    return query select * from availability_days(p_user, p_from, p_to);
end $$;

-- Who may plan this person, and how: null org = the person's side (all pools), an org = that
-- customer's admin (only its accepted engagements).
create function public.check_planning_access(p_user uuid, p_org uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
    if p_org is null then
        if not is_person_side(p_user) then
            raise exception 'forbidden';
        end if;
        if planning_org(p_user) is null then
            raise exception 'planning_not_included';
        end if;
    else
        if not is_org_member(p_org, 'admin') then
            raise exception 'forbidden';
        end if;
        if not org_has_planning(p_org) then
            raise exception 'planning_not_included';
        end if;
    end if;
end $$;

-- Does this engagement count in the view? The person's side: accepted or proposed by them.
-- A customer: accepted and with them. Never the own organization.
create function public.engagement_counts(e public.engagements, p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select e.org_id is distinct from own_org(e.user_id)
       and case when p_org is null then e.accepted_at is not null or e.proposed_side = 'person'
                else e.org_id = p_org and e.accepted_at is not null end;
$$;

-- Day by day: one row for each engagement covering the day (org_id set) and, for the person's
-- side, one for the free time (org_id null). minutes = what the pool gets; wanted = what the
-- engagement asks for that day (more than minutes = the day is overcommitted). Engagements take
-- their time in the order they were made; a customer's closed day or holiday leaves the time free.
create function public.planning_time(p_user uuid, p_from date, p_to date, p_org uuid default null)
returns table (day date, org_id uuid, engagement_id uuid, minutes int, effective int, wanted int)
language plpgsql stable security definer set search_path = public as $$
declare
    v_factor numeric := coalesce((select focus_factor from user_preferences where user_id = p_user), 0.70);
begin
    perform check_planning_access(p_user, p_org);
    if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
        raise exception 'invalid';
    end if;
    return query
    with a as (select ad.day, ad.minutes from availability_days(p_user, p_from, p_to) ad),
    e as (select en.* from engagements en where en.user_id = p_user and engagement_counts(en, p_org)),
    want as (
        select a.day, e.id, e.org_id, e.created_at, a.minutes as avail,
               least(e.minutes[(((floor((a.day - e.week1_start) / 7.0)::int % e.weeks) + e.weeks) % e.weeks) * 7
                               + extract(isodow from a.day)::int]::int,
                     case when od.day is not null then od.minutes::int when h.day is not null then 0 else 1440 end) as want
          from a
          join e on a.day >= e.starts_on and (e.ends_on is null or a.day <= e.ends_on)
          join organizations o on o.id = e.org_id
          left join holidays h on h.calendar_code = o.holiday_calendar and h.day = a.day
          left join org_days_off od on od.org_id = e.org_id and od.day = a.day
    ),
    alloc as (
        select w.day, w.id, w.org_id, w.want,
               (least(sum(w.want) over run, w.avail)
                - least(coalesce(sum(w.want) over prev, 0), w.avail))::int as got
          from want w
        window run as (partition by w.day order by w.created_at, w.id rows between unbounded preceding and current row),
               prev as (partition by w.day order by w.created_at, w.id rows between unbounded preceding and 1 preceding)
    )
    select al.day, al.org_id, al.id, al.got, round(al.got * v_factor)::int, al.want from alloc al
    union all
    select a.day, null::uuid, null::uuid, f.free, round(f.free * v_factor)::int, null::int
      from a
      cross join lateral (select a.minutes - coalesce((select sum(al.got) from alloc al where al.day = a.day), 0)::int as free) f
     where p_org is null
     order by 1, 2 nulls first;
end $$;

-- The person's open work: cases they are assignee for (not projects: their estimate is a
-- total, 3.H.5). pool_org = the customer whose engagement time the case is planned in, null =
-- free time. The title only for those who may read the case.
create function public.planning_load(p_user uuid, p_org uuid default null)
returns table (case_id uuid, title text, owner_org_id uuid, pool_org uuid, due_date date, start_date date,
               remaining_minutes int, priority int)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_planning_access(p_user, p_org);
    return query
    select c.id,
           case when exists (select 1 from case_access ca where ca.case_id = c.id and ca.user_id = (select auth.uid()))
                then c.title end,
           c.owner_org_id, x.pool, c.due_date, c.start_date, c.remaining_minutes, c.priority::int
      from cases c
      cross join lateral (
          select case when exists (select 1 from engagements e
                                    where e.user_id = p_user and e.org_id = c.owner_org_id and engagement_counts(e, p_org))
                      then c.owner_org_id end as pool) x
     where c.assignee_id = p_user and c.status in ('open', 'waiting') and c.kind = 'case'
       and coalesce(c.remaining_minutes, 0) > 0
       and (p_org is null or x.pool = p_org)
     order by c.due_date nulls last, c.id;
end $$;

-- An organization's people for its admins: is this their own organization (they plan here), or
-- do they belong to another (then only an engagement gives time here).
create function public.planning_people(p_org uuid)
returns table (user_id uuid, display_name text, role text, is_own boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    if not is_org_member(p_org, 'admin') then
        raise exception 'forbidden';
    end if;
    if not org_has_planning(p_org) then
        raise exception 'planning_not_included';
    end if;
    return query
    select m.user_id, p.display_name, m.role, coalesce(own_org(m.user_id) = p_org, false)
      from organization_members m
      left join user_preferences p on p.user_id = m.user_id
     where m.org_id = p_org
     order by 4 desc, p.display_name, m.user_id;
end $$;

revoke all on function public.own_org(uuid), public.is_person_side(uuid),
    public.save_engagement(uuid, uuid, uuid, date, date, int, date, int[]), public.accept_engagement(uuid),
    public.remove_engagement(uuid), public.engagements_for(uuid, uuid), public.availability_days(uuid, date, date),
    public.check_planning_access(uuid, uuid), public.engagement_counts(public.engagements, uuid),
    public.planning_time(uuid, date, date, uuid), public.planning_load(uuid, uuid), public.planning_people(uuid)
    from public, anon;
grant execute on function public.save_engagement(uuid, uuid, uuid, date, date, int, date, int[]),
    public.accept_engagement(uuid), public.remove_engagement(uuid), public.engagements_for(uuid, uuid),
    public.planning_time(uuid, date, date, uuid), public.planning_load(uuid, uuid), public.planning_people(uuid)
    to authenticated;
