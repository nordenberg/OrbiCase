-- 0053_employments.sql – employed by more than one company (decision 2026-12-27, 3.I)
--
-- A membership says whether one is an employee (is_employee) or not (a customer one works for).
-- One can be employed by several companies – unusual but it happens (a job and one's own firm).
--
--   Primary employer: one of them, chosen by the person (user_preferences.home_org_id, as
--              before). It always has the time: schedule, holidays and days off come from it.
--   License:   paid by the employer the person chooses (license_org_id), normally the primary.
--   Secondary employer: no planning by default – its cases are not planned at all. Or own time
--              (employer_time): a small schedule of its own *on top of* the primary time, e.g.
--              10 h a week in one's own firm, with that company's holidays and days off. Shared
--              time out of the primary's (an engagement agreed by both) comes in step 4b.
--   Admin:     only where one is an employee (before: only in the own organization).
--
-- Accepting an employer's invitation no longer fails for someone employed elsewhere: they become
-- a secondary employee, and the primary stays until the person chooses otherwise.

alter table public.organization_members add column is_employee boolean not null default false;
alter table public.user_preferences add column license_org_id uuid references public.organizations(id) on delete set null;

-- Today's own organization of each person is their employer (businesses only).
update public.organization_members m set is_employee = true
  from public.organizations o
 where o.id = m.org_id and o.org_type = 'business' and own_org(m.user_id) = m.org_id;

-- ----------------------------------------------------------------------------
-- Own organization = the primary employer
-- ----------------------------------------------------------------------------
-- The chosen primary if still a member, else an employer, else as before (0031): a paying
-- company, a company, the personal workspace.
create or replace function public.own_org(p_user uuid)
returns uuid language sql stable security definer set search_path = public as $$
    select o.id
      from organization_members m
      join organizations o on o.id = m.org_id
      left join user_preferences p on p.user_id = p_user
     where m.user_id = p_user
     order by (o.id = p.home_org_id) desc nulls last, m.is_employee desc, org_has_planning(o.id) desc,
              (o.org_type = 'business') desc, o.created_at, o.id
     limit 1;
$$;

-- The employer that pays the person's license: the chosen one while still an employer there,
-- else the primary.
create function public.license_org(p_user uuid)
returns uuid language sql stable security definer set search_path = public as $$
    select coalesce(
        (select p.license_org_id from user_preferences p
           join organization_members m on m.org_id = p.license_org_id and m.user_id = p_user and m.is_employee
          where p.user_id = p_user),
        own_org(p_user));
$$;

-- ----------------------------------------------------------------------------
-- Admin only where employed (0040, changed)
-- ----------------------------------------------------------------------------
create or replace function public.org_admin_rule()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    o organizations%rowtype;
    v_own uuid;
begin
    if new.role not in ('owner', 'admin')
       or (tg_op = 'UPDATE' and old.role in ('owner', 'admin')) then
        return new;
    end if;
    select * into o from organizations where id = new.org_id;
    if o.org_type <> 'business' or o.is_demo or new.is_employee then
        return new;
    end if;
    -- Without an employer, becoming admin makes this one's employer (as before).
    v_own := own_org(new.user_id);
    if v_own is null or v_own = new.org_id
       or exists (select 1 from organizations where id = v_own and org_type = 'personal') then
        new.is_employee := true;
        insert into user_preferences (user_id, home_org_id) values (new.user_id, new.org_id)
            on conflict (user_id) do update set home_org_id = excluded.home_org_id;
        return new;
    end if;
    raise exception 'admin_only_in_own_org';
end $$;

-- Leaving the primary employer (or the paying one): the choice falls back to another employer.
create function public.org_member_gone_employment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    update user_preferences
       set home_org_id = case when home_org_id = old.org_id then null else home_org_id end,
           license_org_id = case when license_org_id = old.org_id then null else license_org_id end
     where user_id = old.user_id and old.org_id in (home_org_id, license_org_id);
    delete from employer_time where user_id = old.user_id and org_id = old.org_id;
    return null;
end $$;

-- ----------------------------------------------------------------------------
-- Own time at a secondary employer (on top of the primary time)
-- ----------------------------------------------------------------------------
create table public.employer_time (
    user_id      uuid not null references auth.users(id) on delete cascade,
    org_id       uuid not null references public.organizations(id) on delete cascade,
    weeks        smallint not null default 1 check (weeks between 1 and 12),
    week1_start  date not null check (extract(isodow from week1_start) = 1),
    minutes      smallint[] not null,         -- weeks × 7, week 1 Monday first
    updated_at   timestamptz not null default now(),
    updated_by   uuid,
    primary key (user_id, org_id),
    check (cardinality(minutes) = weeks * 7)
);
alter table public.employer_time enable row level security;
-- No policies and no grants: read and written only through the functions below.

create trigger trg_org_member_gone_employment after delete on public.organization_members
    for each row execute function public.org_member_gone_employment();

-- The own time's minutes per day: the cycle, then that company's holidays and days off, then
-- the person's own days off (a sick day is a sick day everywhere).
create function public.employer_time_days(p_user uuid, p_org uuid, p_from date, p_to date)
returns table (day date, minutes int)
language sql stable security definer set search_path = public as $$
    select d::date,
           least(case when od.day is not null then least(c.v, od.minutes::int)
                      when h.day is not null then 0 else c.v end,
                 coalesce(uo.minutes::int, 1440))
      from employer_time t
      join organizations o on o.id = t.org_id
      cross join generate_series(p_from, p_to, interval '1 day') d
      cross join lateral (select t.minutes[(((floor((d::date - t.week1_start) / 7.0)::int % t.weeks) + t.weeks) % t.weeks) * 7
                                           + extract(isodow from d)::int]::int as v) c
      left join holidays h on h.calendar_code = coalesce(o.holiday_calendar, 'SE') and h.day = d::date
      left join org_days_off od on od.org_id = t.org_id and od.day = d::date
      left join user_days_off uo on uo.user_id = p_user and uo.day = d::date
     where t.user_id = p_user and t.org_id = p_org;
$$;

-- Set (p_minutes given) or turn off (p_minutes null) the own time. The person, or an admin of
-- that company; only at a secondary employer, and only with planning included.
create function public.set_employer_time(p_user uuid, p_org uuid, p_weeks int, p_week1_start date, p_minutes int[])
returns void language plpgsql security definer set search_path = public as $$
begin
    if not (p_user = (select auth.uid()) or is_org_member(p_org, 'admin'))
       or not exists (select 1 from organization_members where org_id = p_org and user_id = p_user and is_employee) then
        raise exception 'forbidden';
    end if;
    if p_org = own_org(p_user) then
        raise exception 'employer_time_primary';
    end if;
    if p_minutes is null then
        delete from employer_time where user_id = p_user and org_id = p_org;
    else
        if not (org_has_planning(p_org) or planning_org(p_user) is not null) then
            raise exception 'planning_not_included';
        end if;
        if p_weeks not between 1 and 12 or cardinality(p_minutes) <> p_weeks * 7
           or p_week1_start is null or extract(isodow from p_week1_start) <> 1
           or exists (select 1 from unnest(p_minutes) v where v is null or v not between 0 and 1440) then
            raise exception 'invalid';
        end if;
        insert into employer_time (user_id, org_id, weeks, week1_start, minutes, updated_at, updated_by)
        values (p_user, p_org, p_weeks, p_week1_start, p_minutes::smallint[], now(), (select auth.uid()))
        on conflict (user_id, org_id) do update
            set weeks = excluded.weeks, week1_start = excluded.week1_start, minutes = excluded.minutes,
                updated_at = now(), updated_by = excluded.updated_by;
    end if;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (p_org, (select auth.uid()), 'employer_time_set', p_user,
            jsonb_build_object('user_id', p_user, 'off', p_minutes is null));
end $$;

-- ----------------------------------------------------------------------------
-- The person's employers and their choice
-- ----------------------------------------------------------------------------
create function public.my_employers()
returns table (org_id uuid, name text, is_primary boolean, pays_license boolean, is_admin boolean,
               has_planning boolean, time_weeks int, time_week1_start date, time_minutes int[])
language sql stable security definer set search_path = public as $$
    select o.id, o.name, o.id = own_org((select auth.uid())), o.id = license_org((select auth.uid())),
           m.role in ('owner', 'admin'), org_has_planning(o.id) or planning_org((select auth.uid())) is not null,
           t.weeks, t.week1_start, t.minutes::int[]
      from organization_members m
      join organizations o on o.id = m.org_id
      left join employer_time t on t.user_id = m.user_id and t.org_id = m.org_id
     where m.user_id = (select auth.uid()) and m.is_employee
     order by o.id = own_org((select auth.uid())) desc, o.name, o.id;
$$;

create function public.set_my_employment(p_primary uuid, p_license uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    v_old uuid := own_org(v_me);
begin
    if not exists (select 1 from organization_members where user_id = v_me and org_id = p_primary and is_employee)
       or not exists (select 1 from organization_members where user_id = v_me and org_id = p_license and is_employee) then
        raise exception 'forbidden';
    end if;
    insert into user_preferences (user_id, home_org_id, license_org_id) values (v_me, p_primary, p_license)
        on conflict (user_id) do update set home_org_id = excluded.home_org_id, license_org_id = excluded.license_org_id;
    -- The primary has the time itself; own time there makes no sense.
    delete from employer_time where user_id = v_me and org_id = p_primary;
    if v_old is distinct from p_primary then
        insert into audit_log (org_id, actor_id, action, target_id, details)
        select x, v_me, 'primary_employer_changed', v_me, jsonb_build_object('from', v_old, 'to', p_primary)
          from unnest(array[v_old, p_primary]) x where x is not null;
    end if;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (p_license, v_me, 'license_org_chosen', v_me, '{}');
end $$;

-- ----------------------------------------------------------------------------
-- Accepting an employer's invitation (0052, changed): employed elsewhere = secondary employee
-- ----------------------------------------------------------------------------
create or replace function public.apply_org_answer(p_id uuid, p_accept boolean, p_by_link boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
    v org_invitations%rowtype;
    v_me uuid := (select auth.uid());
    v_employed boolean;
    v_org_name text;
begin
    select * into v from org_invitations where id = p_id for update;
    if p_accept then
        if p_by_link then
            -- The link is the proof: the address becomes mine, unless someone else has verified it.
            if find_user_by_email(v.email) is distinct from v_me and find_user_by_email(v.email) is not null then
                raise exception 'address_taken';
            end if;
            select name into v_org_name from organizations where id = v.org_id;
            insert into user_identities (user_id, email, label, identity_type, is_verified)
            values (v_me, v.email, coalesce(v_org_name, v.email), 'business', true)
            on conflict (user_id, email) do update set is_verified = true;
        end if;
        v_employed := exists (select 1 from organization_members m join organizations o on o.id = m.org_id
                               where m.user_id = v_me and m.is_employee and o.org_type = 'business' and m.org_id <> v.org_id)
                      or exists (select 1 from organizations o where o.id = own_org(v_me) and o.org_type = 'business' and o.id <> v.org_id);
        -- The first employer becomes the primary; with one already, this one is secondary.
        if not v_employed then
            insert into user_preferences (user_id, home_org_id) values (v_me, v.org_id)
                on conflict (user_id) do update set home_org_id = excluded.home_org_id;
        end if;
        insert into organization_members (org_id, user_id, role, is_employee) values (v.org_id, v_me, v.role, true)
            on conflict (org_id, user_id) do update set role = excluded.role, is_employee = true;
        update user_identities set org_id = v.org_id, identity_type = 'business'
         where user_id = v_me and email = v.email and is_verified
           and not exists (select 1 from user_identities x where x.user_id = v_me and x.org_id = v.org_id);
    end if;
    update org_invitations set answered_at = now(), accepted = p_accept, answered_by = v_me where id = p_id;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v.org_id, v_me, case when p_accept then 'org_joined' else 'org_invitation_declined' end, p_id,
            jsonb_build_object('role', v.role, 'email', v.email, 'by_link', p_by_link));
end $$;

-- 0052, plus: employment – 'primary', 'secondary' or null (a customer member).
drop function public.org_people(uuid);
create function public.org_people(p_org uuid)
returns table (user_id uuid, display_name text, avatar_path text, role text, employment text, address text,
               invitation_id uuid, invited_email text, invited_at timestamptz, expired boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    if not is_org_member(p_org, 'admin') then
        raise exception 'forbidden';
    end if;
    return query
    select m.user_id, pr.display_name, pr.avatar_path, m.role,
           case when own_org(m.user_id) = p_org then 'primary' when m.is_employee then 'secondary' end,
           (select i.email from user_identities i where i.user_id = m.user_id and i.org_id = p_org and i.is_verified),
           null::uuid, null::text, null::timestamptz, null::boolean
      from organization_members m
      left join user_preferences pr on pr.user_id = m.user_id
     where m.org_id = p_org
    union all
    select null, null, null, v.role, null, null, v.id, v.email, v.created_at, v.expires_at < now()
      from org_invitations v
     where v.org_id = p_org and v.answered_at is null;
end $$;

-- ----------------------------------------------------------------------------
-- Planning: the own time is a pool of its own (engagement_id null, org_id the company)
-- ----------------------------------------------------------------------------
create or replace function public.planning_time(p_user uuid, p_from date, p_to date, p_org uuid default null)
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
    union all
    select x.day, t.org_id, null::uuid, x.minutes, round(x.minutes * v_factor)::int, null::int
      from employer_time t
      cross join lateral employer_time_days(p_user, t.org_id, p_from, p_to) x
     where t.user_id = p_user and (p_org is null or t.org_id = p_org)
       and t.org_id is distinct from own_org(p_user)
     order by 1, 2 nulls first;
end $$;

-- A case's pool: an engagement's or the own time's company; free time for the rest – except a
-- secondary employer without own time, whose cases are not planned at all.
create or replace function public.planning_load(p_user uuid, p_org uuid default null)
returns table (case_id uuid, title text, owner_org_id uuid, pool_org uuid, due_date date, start_date date,
               remaining_minutes int, priority int)
language plpgsql stable security definer set search_path = public as $$
declare
    v_own uuid := own_org(p_user);
begin
    perform check_planning_access(p_user, p_org);
    return query
    select c.id,
           case when exists (select 1 from case_access ca where ca.case_id = c.id and ca.user_id = (select auth.uid()))
                then c.title end,
           c.owner_org_id, x.pool, c.due_date, c.start_date, m.minutes, c.priority::int
      from cases c
      cross join lateral (select my_case_minutes(c.id, p_user) as minutes) m
      cross join lateral (
          select case when exists (select 1 from engagements e
                                    where e.user_id = p_user and e.org_id = c.owner_org_id and engagement_counts(e, p_org))
                        or (c.owner_org_id is distinct from v_own
                            and exists (select 1 from employer_time t where t.user_id = p_user and t.org_id = c.owner_org_id))
                      then c.owner_org_id end as pool) x
     where (c.assignee_id = p_user
            or c.id in (select h.case_id from case_helpers h where h.user_id = p_user))
       and c.status in ('open', 'waiting') and c.kind = 'case'
       and m.minutes > 0
       and (p_org is null or x.pool = p_org)
       and not (x.pool is null and c.owner_org_id is distinct from v_own
                and exists (select 1 from organization_members om
                             where om.user_id = p_user and om.org_id = c.owner_org_id and om.is_employee))
     order by c.due_date nulls last, c.id;
end $$;

-- The team: own people, consultants with an accepted engagement, and secondary employees with
-- own time here (planned in that time only).
create or replace function public.team_members(p_org uuid)
returns table (user_id uuid, is_own boolean)
language sql stable security definer set search_path = public as $$
    select m.user_id, true
      from organization_members m
     where m.org_id = p_org and own_org(m.user_id) = p_org
    union
    select m.user_id, false
      from organization_members m
     where m.org_id = p_org and own_org(m.user_id) is distinct from p_org
       and (exists (select 1 from engagements e
                     where e.user_id = m.user_id and e.org_id = p_org and e.accepted_at is not null)
            or exists (select 1 from employer_time t where t.user_id = m.user_id and t.org_id = p_org));
$$;

-- Seen from the primary employer, the own time elsewhere is on top: neither its hours nor its
-- cases show there.
create or replace function public.team_time(p_org uuid, p_from date, p_to date)
returns table (user_id uuid, day date, org_id uuid, org_name text, minutes int, effective int, wanted int)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_team_access(p_org);
    return query
    select tm.user_id, t.day, t.org_id, o.name, t.minutes, t.effective, t.wanted
      from team_members(p_org) tm
      cross join lateral planning_time(tm.user_id, p_from, p_to, case when tm.is_own then null else p_org end) t
      left join organizations o on o.id = t.org_id
     where not (tm.is_own and t.org_id is not null and t.engagement_id is null);
end $$;

create or replace function public.team_load(p_org uuid)
returns table (user_id uuid, is_own boolean, case_id uuid, title text, owner_org_id uuid, owner_org_name text,
               pool_org uuid, project_id uuid, project_title text, due_date date, start_date date,
               remaining_minutes int, priority int)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_team_access(p_org);
    return query
    select tm.user_id, tm.is_own, l.case_id,
           coalesce(l.title, case when c.owner_org_id = p_org or (tm.is_own and l.pool_org is not null) then c.title end),
           l.owner_org_id, o.name, l.pool_org,
           case when g.is_tree then r.id end,
           case when g.is_tree
                     and (c.owner_org_id = p_org
                          or exists (select 1 from case_access ca where ca.case_id = r.id and ca.user_id = (select auth.uid())))
                then r.title end,
           l.due_date, l.start_date, l.remaining_minutes, l.priority
      from team_members(p_org) tm
      cross join lateral planning_load(tm.user_id, case when tm.is_own then null else p_org end) l
      join cases c on c.id = l.case_id
      left join cases r on r.id = c.root_case_id
      left join organizations o on o.id = c.owner_org_id
      cross join lateral (
          select r.id is not null
                 and (r.id <> c.id or exists (select 1 from cases ch where ch.parent_case_id = r.id)) as is_tree
      ) g
     where not (tm.is_own and l.pool_org is not null
                and not exists (select 1 from engagements e where e.user_id = tm.user_id and e.org_id = l.pool_org));
end $$;

-- ----------------------------------------------------------------------------
-- The system admin sees how many licenses each company pays for
-- ----------------------------------------------------------------------------
drop function public.sys_orgs();
create function public.sys_orgs()
returns table (id uuid, name text, plan_tier text, is_demo boolean, members int, licenses int, admins jsonb,
               price_per_user_ore int, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_system_admin();
    return query
    select o.id, o.name, o.plan_tier, o.is_demo,
           (select count(*)::int from organization_members m where m.org_id = o.id),
           (select count(*)::int from organization_members m where m.org_id = o.id and license_org(m.user_id) = o.id),
           coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role,
                                                         'name', coalesce(p.display_name, split_part(u.email, '@', 1)),
                                                         'email', u.email) order by m.role, p.display_name)
                       from organization_members m
                       left join user_preferences p on p.user_id = m.user_id
                       left join auth.users u on u.id = m.user_id
                      where m.org_id = o.id and m.role in ('owner', 'admin')), '[]'::jsonb),
           b.price_per_user_ore, o.created_at
      from organizations o
      left join org_billing b on b.org_id = o.id
     where o.org_type = 'business'
     order by o.is_demo, o.name, o.id;
end $$;

revoke all on function public.license_org(uuid), public.org_member_gone_employment(),
    public.employer_time_days(uuid, uuid, date, date), public.set_employer_time(uuid, uuid, int, date, int[]),
    public.my_employers(), public.set_my_employment(uuid, uuid), public.org_people(uuid), public.sys_orgs()
    from public, anon;
revoke all on function public.license_org(uuid), public.org_member_gone_employment(),
    public.employer_time_days(uuid, uuid, date, date) from authenticated;
grant execute on function public.set_employer_time(uuid, uuid, int, date, int[]), public.my_employers(),
    public.set_my_employment(uuid, uuid), public.org_people(uuid), public.sys_orgs() to authenticated;
