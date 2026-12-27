-- Own organization and engagements (0031): who proposes and accepts, what each side sees, how the
-- time is split between engagements and free time, and the load per pool.

select plan(36);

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
-- One day of planning time as "free:480 f2:240/480" (pool:minutes/wanted when it does not fit).
create function pg_temp.pt(p_user uuid, p_day date, p_org uuid default null) returns text language sql as $$
    select coalesce(string_agg(coalesce(right(org_id::text, 2), 'free') || ':' || minutes
                               || case when wanted > minutes then '/' || wanted else '' end,
                               ' ' order by org_id nulls first), '')
      from planning_time(p_user, p_day, p_day, p_org);
$$;
grant execute on function pg_temp.try(text), pg_temp.pt(uuid, date, uuid) to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000023a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kim@konsult23.se', now(), '{"full_name":"Kim"}'),
  ('00000000-0000-0000-0000-0000000023b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ola@konsult23.se', now(), '{"full_name":"Ola"}'),
  ('00000000-0000-0000-0000-0000000023c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ada@kunda23.se', now(), '{"full_name":"Ada"}'),
  ('00000000-0000-0000-0000-0000000023d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bea@kundb23.se', now(), '{"full_name":"Bea"}'),
  ('00000000-0000-0000-0000-0000000023e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'xena@annan23.se', now(), '{"full_name":"Xena"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000023f1', 'Konsult23', 'konsult23', 'growth'),
  ('00000000-0000-0000-0000-0000000023f2', 'KundA23', 'kunda23', 'growth'),
  ('00000000-0000-0000-0000-0000000023f3', 'KundB23', 'kundb23', 'team_starter');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000023f1', '00000000-0000-0000-0000-0000000023a1', 'member'),
  ('00000000-0000-0000-0000-0000000023f1', '00000000-0000-0000-0000-0000000023b1', 'admin'),
  ('00000000-0000-0000-0000-0000000023f2', '00000000-0000-0000-0000-0000000023a1', 'member'),
  ('00000000-0000-0000-0000-0000000023f2', '00000000-0000-0000-0000-0000000023c1', 'admin'),
  ('00000000-0000-0000-0000-0000000023f3', '00000000-0000-0000-0000-0000000023a1', 'member'),
  ('00000000-0000-0000-0000-0000000023f3', '00000000-0000-0000-0000-0000000023d1', 'admin');

-- Kim's work: one case at customer A, one at the own firm. Only Kim (the creator) takes part in them.
insert into cases (id, owner_org_id, title, access_mode, assignee_id, due_date, remaining_minutes, created_by) values
  ('00000000-0000-0000-0000-0000000c2301', '00000000-0000-0000-0000-0000000023f2', 'Integration hos A', 'owners',
   '00000000-0000-0000-0000-0000000023a1', '2026-04-10', 300, '00000000-0000-0000-0000-0000000023a1'),
  ('00000000-0000-0000-0000-0000000c2302', '00000000-0000-0000-0000-0000000023f1', 'Intern utbildning', 'owners',
   '00000000-0000-0000-0000-0000000023a1', '2026-04-10', 120, '00000000-0000-0000-0000-0000000023a1');

-- ---------------------------------------------------------------------------
-- Own organization
-- ---------------------------------------------------------------------------
select is(own_org('00000000-0000-0000-0000-0000000023a1'), '00000000-0000-0000-0000-0000000023f1'::uuid,
    'By default the paying business is one''s own organization');
select is(own_org('00000000-0000-0000-0000-0000000023d1'), '00000000-0000-0000-0000-0000000023f3'::uuid,
    'a business before the personal workspace, also without planning');

reset role;
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000023f3' where user_id = '00000000-0000-0000-0000-0000000023a1';
select pg_temp.login('00000000-0000-0000-0000-0000000023a1');
select is(pg_temp.try($$ select pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-03-30') $$), 'planning_not_included',
    'Choosing an own organization without planning: no planning of my own');
reset role;
update user_preferences set home_org_id = null where user_id = '00000000-0000-0000-0000-0000000023a1';
select pg_temp.login('00000000-0000-0000-0000-0000000023a1');
select is(pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-03-30'), 'free:480', 'Without engagements: all time is free');

-- ---------------------------------------------------------------------------
-- A customer proposes, the person accepts
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-0000000023c1');
select is(pg_temp.try($$ select save_engagement(null, '00000000-0000-0000-0000-0000000023e1', '00000000-0000-0000-0000-0000000023f2',
    '2026-03-30', '2026-04-30', 1, '2026-03-30', array[240,480,0,0,0,0,0]) $$), 'ok',
    'A customer may propose to someone not yet a member (0056: the engagement is the way in)');
reset role;
delete from engagements where user_id = '00000000-0000-0000-0000-0000000023e1';
select pg_temp.login('00000000-0000-0000-0000-0000000023c1');
select lives_ok($$ select save_engagement(null, '00000000-0000-0000-0000-0000000023a1', '00000000-0000-0000-0000-0000000023f2',
    '2026-03-30', '2026-04-30', 1, '2026-03-30', array[240,480,0,0,0,0,0]) $$,
    'Customer A''s admin proposes: Monday 4 h, Tuesday 8 h');
select is(pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-03-30', '00000000-0000-0000-0000-0000000023f2'), '',
    'Not accepted yet: the customer sees no time');
select is(pg_temp.try($$ select save_engagement(null, '00000000-0000-0000-0000-0000000023a1', '00000000-0000-0000-0000-0000000023f2',
    '2026-04-20', null, 1, '2026-03-30', array[60,0,0,0,0,0,0]) $$), 'engagement_overlap',
    'Two engagements with the same customer cannot overlap');
select is(pg_temp.try($$ select accept_engagement((select id from engagements_for())) $$), 'forbidden',
    'The proposing side cannot accept its own proposal');

select pg_temp.login('00000000-0000-0000-0000-0000000023a1');
select is(pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-03-30'), 'free:480',
    'Nobody books my time without my yes');
select is((select can_accept::text || ' ' || proposed_side from engagements_for()), 'true org', 'Kim can accept the proposal');
select accept_engagement((select id from engagements_for()));
select is(pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-03-30'), 'free:240 f2:240',
    'Accepted: Monday 4 h for customer A, 4 h free');
select is(pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-04-03'), 'free:0 f2:0',
    'A holiday in my calendar has no time for anyone');

select pg_temp.login('00000000-0000-0000-0000-0000000023c1');
select is(pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-03-30', '00000000-0000-0000-0000-0000000023f2'), 'f2:240',
    'The customer sees its own time only, not the free time');
select is(pg_temp.try($$ select pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-03-30') $$), 'forbidden',
    'and not the whole planning');
select is(pg_temp.try($$ select * from availability('00000000-0000-0000-0000-0000000023a1', '2026-03-30', '2026-03-30') $$), 'forbidden',
    'nor the schedule and days off');

-- The customer's closed day frees the time; the person's sick day takes it from the customer.
select set_org_days_off('00000000-0000-0000-0000-0000000023f2', '2026-03-31', '2026-03-31', 0, 'Stängt');
select pg_temp.logout();
insert into user_days_off (user_id, day, minutes, kind) values ('00000000-0000-0000-0000-0000000023a1', '2026-04-13', 0, 'sick');
select pg_temp.login('00000000-0000-0000-0000-0000000023a1');
select is(pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-03-31'), 'free:480 f2:0',
    'The customer is closed on Tuesday: the time is free for other work');
select pg_temp.login('00000000-0000-0000-0000-0000000023c1');
select is(pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-04-13', '00000000-0000-0000-0000-0000000023f2'), 'f2:0/240',
    'Kim is sick: the customer sees no time that day, not why');

-- ---------------------------------------------------------------------------
-- The person proposes to a second customer; a full day
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-0000000023a1');
select is(pg_temp.try($$ select save_engagement(null, '00000000-0000-0000-0000-0000000023a1', '00000000-0000-0000-0000-0000000023f1',
    '2026-03-30', null, 1, '2026-03-30', array[60,0,0,0,0,0,0]) $$), 'engagement_own_org',
    'No engagement with one''s own organization');
select lives_ok($$ select save_engagement(null, '00000000-0000-0000-0000-0000000023a1', '00000000-0000-0000-0000-0000000023f3',
    '2026-03-30', null, 1, '2026-03-30', array[360,0,0,0,0,0,0]) $$,
    'Kim proposes 6 h on Mondays to customer B (without planning: Kim''s own planning pays)');
select is(pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-03-30'), 'free:0 f2:240 f3:240/360',
    'My own proposal counts for me at once; the day is overcommitted by 2 h');

select pg_temp.login('00000000-0000-0000-0000-0000000023c1');
select is((select string_agg(org_name, ',') from engagements_for()), 'KundA23', 'Customer A does not see customer B');
select is(pg_temp.try($$ select remove_engagement(null) $$), 'not_found',
    'Removing nothing');

select pg_temp.login('00000000-0000-0000-0000-0000000023d1');
select is(pg_temp.try($$ select pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-03-30', '00000000-0000-0000-0000-0000000023f3') $$),
    'planning_not_included', 'Customer B has no planning: it sees nothing');
select lives_ok($$ select accept_engagement((select id from engagements_for())) $$, 'but its admin can accept');

-- ---------------------------------------------------------------------------
-- The own organization's admin plans the whole
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-0000000023b1');
select is((select count(*)::int from engagements_for('00000000-0000-0000-0000-0000000023a1')), 2,
    'The own organization''s admin sees all of Kim''s engagements');
select lives_ok($$ select save_engagement((select id from engagements_for() where org_name = 'KundA23'), null, null,
    '2026-03-30', '2026-04-30', 1, '2026-03-30', array[120,480,0,0,0,0,0]) $$,
    'and changes one: Monday 2 h');
select is(pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-03-30'), 'free:0 f2:120 f3:360',
    'The change counts for Kim''s side at once');
select pg_temp.login('00000000-0000-0000-0000-0000000023c1');
select is(pg_temp.pt('00000000-0000-0000-0000-0000000023a1', '2026-03-30', '00000000-0000-0000-0000-0000000023f2'), '',
    'and the customer sees it again only after accepting');
select accept_engagement((select id from engagements_for()));

-- ---------------------------------------------------------------------------
-- Load per pool, and titles only for those who may read the case
-- ---------------------------------------------------------------------------
select is((select string_agg(coalesce(title, '-') || ':' || coalesce(right(pool_org::text, 2), 'free'), ' ' order by title)
             from planning_load('00000000-0000-0000-0000-0000000023a1', '00000000-0000-0000-0000-0000000023f2')),
    '-:f2', 'The customer sees its own case in Kim''s load, without the title it cannot read');
select pg_temp.login('00000000-0000-0000-0000-0000000023a1');
select is((select string_agg(title || ':' || coalesce(right(pool_org::text, 2), 'free'), ' ' order by title)
             from planning_load('00000000-0000-0000-0000-0000000023a1')),
    'Integration hos A:f2 Intern utbildning:free', 'Kim: the customer''s case in its time, the rest in free time');

-- ---------------------------------------------------------------------------
-- People, outsiders
-- ---------------------------------------------------------------------------
select is(pg_temp.try($$ select * from planning_people('00000000-0000-0000-0000-0000000023f2') $$), 'forbidden',
    'Only admins list an organization''s people');
select pg_temp.login('00000000-0000-0000-0000-0000000023c1');
select is((select string_agg(display_name || ':' || is_own, ' ' order by display_name) from planning_people('00000000-0000-0000-0000-0000000023f2')),
    'Ada:true Kim:false', 'Customer A''s admin sees that Kim''s own organization is another');

select pg_temp.login('00000000-0000-0000-0000-0000000023e1');
select is(pg_temp.try($$ select * from planning_load('00000000-0000-0000-0000-0000000023a1') $$), 'forbidden',
    'An outsider sees nothing of Kim''s load');
select is((select count(*)::int from engagements_for()), 0, 'nor any engagement');
select is(pg_temp.try($$ select * from engagements $$), 'permission denied for table engagements',
    'Engagements are read only through the functions');

select * from finish();
