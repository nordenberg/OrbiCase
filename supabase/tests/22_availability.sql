-- Availability (0030): holidays, the repeating cycle, days off, the paid plan and who may see and change it.

select plan(30);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin
    execute p_sql;
    return 'ok';
exception when others then
    return sqlerrm;
end $$;
-- One day of someone's availability as "scheduled/minutes/reason".
create function pg_temp.day(p_user uuid, p_day date) returns text language sql as $$
    select scheduled || '/' || minutes || coalesce('/' || reason, '') from availability(p_user, p_day, p_day);
$$;
grant execute on function pg_temp.try(text), pg_temp.day(uuid, date) to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000022a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'anna@firma22.se', now(), '{"full_name":"Anna"}'),
  ('00000000-0000-0000-0000-0000000022b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bo@firma22.se', now(), '{"full_name":"Bo"}'),
  ('00000000-0000-0000-0000-0000000022c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'chef@firma22.se', now(), '{"full_name":"Chef"}'),
  ('00000000-0000-0000-0000-0000000022d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pelle@privat22.se', now(), '{"full_name":"Pelle"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000022f1', 'Firma22', 'firma22-avail', 'growth'),
  ('00000000-0000-0000-0000-0000000022f2', 'Gratis22', 'gratis22-avail', 'team_starter');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000022f1', '00000000-0000-0000-0000-0000000022a1', 'member'),
  ('00000000-0000-0000-0000-0000000022f1', '00000000-0000-0000-0000-0000000022b1', 'member'),
  ('00000000-0000-0000-0000-0000000022f1', '00000000-0000-0000-0000-0000000022c1', 'admin'),
  ('00000000-0000-0000-0000-0000000022f2', '00000000-0000-0000-0000-0000000022a1', 'member');

-- ---------------------------------------------------------------------------
-- Holidays
-- ---------------------------------------------------------------------------
select results_eq(
    $$ select day, code from holidays where calendar_code = 'SE' and day between '2026-04-01' and '2026-06-30' order by day $$,
    $$ values ('2026-04-03'::date, 'good_friday'), ('2026-04-05', 'easter_sunday'), ('2026-04-06', 'easter_monday'),
              ('2026-05-01', 'may_day'), ('2026-05-14', 'ascension'), ('2026-05-24', 'whitsun'),
              ('2026-06-06', 'national_day'), ('2026-06-19', 'midsummer_eve'), ('2026-06-20', 'midsummer') $$,
    'Swedish holidays 2026: Easter, Ascension, Whitsun and Midsummer move with the year');
select is((select day from holidays where calendar_code = 'SE' and code = 'easter_sunday' and extract(year from day) = 2027),
    '2027-03-28'::date, 'Easter 2027');
select is((select day from holidays where calendar_code = 'SE' and code = 'all_saints' and extract(year from day) = 2027),
    '2027-11-06'::date, 'All Saints'' Day: the Saturday between 31 October and 6 November');
select is(add_working_days('2026-04-02', 2), '2026-04-08'::date, 'Default deadlines skip Good Friday and Easter Monday');

-- ---------------------------------------------------------------------------
-- Paid plans and the trial
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-0000000022d1');
select is(pg_temp.try($$ select * from availability('00000000-0000-0000-0000-0000000022d1', '2026-04-01', '2026-04-01') $$),
    'planning_not_included', 'A free plan: no availability');
select is(pg_temp.try($$ select set_work_cycle('00000000-0000-0000-0000-0000000022d1', 1, '2026-03-30', array[480,480,480,480,480,0,0]) $$),
    'forbidden', 'and no schedule to set');
select ok((select can_start_trial from my_planning_orgs() where org_type = 'personal'), 'A trial can be started for one''s own workspace');
select lives_ok($$ select start_planning_trial((select id from my_planning_orgs() where org_type = 'personal')) $$, 'Starting it');
select is(pg_temp.day('00000000-0000-0000-0000-0000000022d1', '2026-03-30'), '480/480', 'During the trial: availability works');
select is(pg_temp.try($$ select start_planning_trial((select id from my_planning_orgs() where org_type = 'personal')) $$),
    'trial_not_available', 'Only one trial per organization');

select pg_temp.login('00000000-0000-0000-0000-0000000022a1');
select is(pg_temp.try($$ select start_planning_trial('00000000-0000-0000-0000-0000000022f2') $$), 'forbidden',
    'Only an admin can start a trial for an organization');
select is(pg_temp.try($$ select set_home_org('00000000-0000-0000-0000-0000000022f2') $$), 'ok',
    'Any organization I belong to can be my own (0031) – without planning there I have none');
select set_home_org(null);
select is((select name from my_planning_orgs() where is_home), 'Firma22', 'The paying organization is the home');

-- ---------------------------------------------------------------------------
-- The day by day result
-- ---------------------------------------------------------------------------
select is(pg_temp.day('00000000-0000-0000-0000-0000000022a1', '2026-03-30'), '480/480', 'No cycle: Monday 8 h');
select is(pg_temp.day('00000000-0000-0000-0000-0000000022a1', '2026-04-04'), '0/0', 'Saturday: nothing');
select is(pg_temp.day('00000000-0000-0000-0000-0000000022a1', '2026-04-03'), '480/0/holiday', 'Good Friday: a holiday');
select is((select effective from availability('00000000-0000-0000-0000-0000000022a1', '2026-03-30', '2026-03-30')), 336,
    'Effective time: × focus factor 0.70');

-- Two weeks: week 1 Monday–Friday, week 2 Friday off.
select set_work_cycle('00000000-0000-0000-0000-0000000022a1', 2, '2026-03-30',
                      array[480,480,480,480,480,0,0, 480,480,480,480,0,0,0]);
select is(pg_temp.day('00000000-0000-0000-0000-0000000022a1', '2026-04-10'), '0/0', 'Cycle week 2: Friday off');
select is(pg_temp.day('00000000-0000-0000-0000-0000000022a1', '2026-04-17'), '480/480', 'Week 3 is week 1 again');
select is(pg_temp.day('00000000-0000-0000-0000-0000000022a1', '2026-03-27') || ' ' || pg_temp.day('00000000-0000-0000-0000-0000000022a1', '2026-03-20'),
    '0/0 480/480', 'Before the start the cycle runs backwards too');

select set_days_off('00000000-0000-0000-0000-0000000022a1', '2026-04-08', '2026-04-09', 0, 'vacation', 'Fjällen');
select is(pg_temp.day('00000000-0000-0000-0000-0000000022a1', '2026-04-09'), '480/0/off', 'My vacation');
select set_days_off('00000000-0000-0000-0000-0000000022a1', '2026-04-14', '2026-04-14', 240, 'other', null);
select is(pg_temp.day('00000000-0000-0000-0000-0000000022a1', '2026-04-14'), '480/240/off', 'A half day');

-- ---------------------------------------------------------------------------
-- The organization's days, and who may do what
-- ---------------------------------------------------------------------------
select is(pg_temp.try($$ select set_org_days_off('00000000-0000-0000-0000-0000000022f1', '2026-04-07', '2026-04-07', 240, 'Kick-off') $$),
    'forbidden', 'A member cannot set the organization''s days');
select is(pg_temp.try($$ select * from availability('00000000-0000-0000-0000-0000000022b1', '2026-04-01', '2026-04-01') $$),
    'forbidden', 'nor see a colleague''s days');
select is((select count(*)::int from user_days_off where user_id = '00000000-0000-0000-0000-0000000022b1'), 0,
    'nor read their days off');
select is(pg_temp.try($$ insert into work_cycle_days values ('00000000-0000-0000-0000-0000000022a1', 1, 1, 60) $$),
    'permission denied for table work_cycle_days', 'Schedules are written only through the functions');

select pg_temp.login('00000000-0000-0000-0000-0000000022c1');
select set_org_days_off('00000000-0000-0000-0000-0000000022f1', '2026-04-07', '2026-04-07', 240, 'Kick-off');
select set_org_days_off('00000000-0000-0000-0000-0000000022f1', '2026-04-06', '2026-04-06', 1440, 'Öppet');
select is(pg_temp.day('00000000-0000-0000-0000-0000000022a1', '2026-04-07') || ' ' || pg_temp.day('00000000-0000-0000-0000-0000000022a1', '2026-04-06'),
    '480/240/org 480/480', 'The admin: a half day for everyone, and open as usual on Easter Monday');
select lives_ok($$ select set_days_off('00000000-0000-0000-0000-0000000022a1', '2026-05-04', '2026-05-04', 0, 'sick', null) $$,
    'The admin can enter a member''s day off');
select is((select off_note from availability('00000000-0000-0000-0000-0000000022a1', '2026-04-08', '2026-04-08')), 'Fjällen',
    'and sees the member''s days');

select pg_temp.login('00000000-0000-0000-0000-0000000022b1');
select is((select count(*)::int from org_days_off where org_id = '00000000-0000-0000-0000-0000000022f1'), 2,
    'Members see the organization''s days');

select * from finish();
