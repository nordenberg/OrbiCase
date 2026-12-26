-- Team planning (0034): who is in the team, what the admin sees of projects and cases, and that
-- consultants show only with the engagement.

select plan(26);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin
    execute p_sql;
    return 'ok';
exception when others then
    return sqlerrm;
end $$;
grant execute on function pg_temp.try(text) to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000025a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ada@team25.se', now(), '{"full_name":"Ada"}'),
  ('00000000-0000-0000-0000-0000000025b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kim@team25.se', now(), '{"full_name":"Kim"}'),
  ('00000000-0000-0000-0000-0000000025c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'lo@lan25.se', now(), '{"full_name":"Lo"}'),
  ('00000000-0000-0000-0000-0000000025d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mo@annan25.se', now(), '{"full_name":"Mo"}'),
  ('00000000-0000-0000-0000-0000000025e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'x@x25.se', now(), '{"full_name":"X"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000025f1', 'Team25', 'team25', 'growth'),
  ('00000000-0000-0000-0000-0000000025f2', 'Lan25', 'lan25', 'growth'),
  ('00000000-0000-0000-0000-0000000025f3', 'Annan25', 'annan25', 'growth'),
  ('00000000-0000-0000-0000-0000000025f4', 'Gratis25', 'gratis25', 'free');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000025a1', 'admin'),
  ('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000025b1', 'member'),
  ('00000000-0000-0000-0000-0000000025f2', '00000000-0000-0000-0000-0000000025c1', 'member'),
  ('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000025c1', 'member'),
  ('00000000-0000-0000-0000-0000000025f3', '00000000-0000-0000-0000-0000000025d1', 'member'),
  ('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000025d1', 'member'),
  ('00000000-0000-0000-0000-0000000025f4', '00000000-0000-0000-0000-0000000025e1', 'admin');  -- one admin per own organization (0040)
-- Lo's and Mo's own organizations are their employers.
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000025f2' where user_id = '00000000-0000-0000-0000-0000000025c1';
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000025f3' where user_id = '00000000-0000-0000-0000-0000000025d1';
-- Lo is lent to Team25 on Mondays, accepted.
insert into engagements (user_id, org_id, starts_on, weeks, week1_start, minutes, proposed_side, accepted_at)
values ('00000000-0000-0000-0000-0000000025c1', '00000000-0000-0000-0000-0000000025f1', '2026-03-30', 1, '2026-03-30',
        array[480,0,0,0,0,0,0], 'org', now());

-- A project at Team25 that only Kim is in, with a case for Kim; Lo's case here and at Lan25.
insert into cases (id, owner_org_id, title, kind, access_mode, created_by) values
  ('00000000-0000-0000-0000-0000000c2501', '00000000-0000-0000-0000-0000000025f1', 'Projekt Hemlig', 'case', 'owners', '00000000-0000-0000-0000-0000000025b1');
insert into cases (id, owner_org_id, parent_case_id, title, access_mode, assignee_id, due_date, remaining_minutes, created_by) values
  ('00000000-0000-0000-0000-0000000c2502', '00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000c2501', 'Delrapport', 'inherit',
   '00000000-0000-0000-0000-0000000025b1', '2026-04-10', 300, '00000000-0000-0000-0000-0000000025b1');
insert into cases (id, owner_org_id, title, access_mode, assignee_id, due_date, remaining_minutes, created_by) values
  ('00000000-0000-0000-0000-0000000c2503', '00000000-0000-0000-0000-0000000025f1', 'Los ärende här', 'owners',
   '00000000-0000-0000-0000-0000000025c1', '2026-04-10', 120, '00000000-0000-0000-0000-0000000025c1'),
  ('00000000-0000-0000-0000-0000000c2504', '00000000-0000-0000-0000-0000000025f2', 'Los ärende hemma', 'owners',
   '00000000-0000-0000-0000-0000000025c1', '2026-04-10', 120, '00000000-0000-0000-0000-0000000025c1');

select pg_temp.login('00000000-0000-0000-0000-0000000025b1');
select is(pg_temp.try($$ select * from team_load('00000000-0000-0000-0000-0000000025f1') $$), 'forbidden', 'Only admins see the team');

select pg_temp.login('00000000-0000-0000-0000-0000000025a1');
select is((select string_agg(distinct right(t.user_id::text, 2) || ':' || t.is_own, ' ')
             from team_load('00000000-0000-0000-0000-0000000025f1') t),
    'b1:true c1:false', 'The team: own members and consultants with an engagement, not other members');
select is((select coalesce(title, '-') || ' / ' || project_title from team_load('00000000-0000-0000-0000-0000000025f1')
            where case_id = '00000000-0000-0000-0000-0000000c2502'),
    'Delrapport / Projekt Hemlig', 'The admin sees the project''s name and the titles of the organization''s cases (0036)');
select is((select coalesce(project_id::text, 'none') from team_load('00000000-0000-0000-0000-0000000025f1')
            where case_id = '00000000-0000-0000-0000-0000000c2503'),
    'none', 'A lone case without subcases is not grouped under a project (0043)');
select is((select count(*)::int from team_load('00000000-0000-0000-0000-0000000025f1') where user_id = '00000000-0000-0000-0000-0000000025c1'), 1,
    'The consultant: only the case here, not the one at home');
select is((select right(pool_org::text, 2) from team_load('00000000-0000-0000-0000-0000000025f1') where user_id = '00000000-0000-0000-0000-0000000025c1'),
    'f1', 'planned in the engagement''s time');
select is((select string_agg(coalesce(right(org_id::text, 2), 'free') || ':' || minutes, ' ' order by org_id nulls first)
             from team_time('00000000-0000-0000-0000-0000000025f1', '2026-03-30', '2026-03-30') where user_id = '00000000-0000-0000-0000-0000000025c1'),
    'f1:480', 'The consultant''s time: only the engagement, not the free time');
select is((select string_agg(coalesce(right(org_id::text, 2), 'free') || ':' || minutes, ' ')
             from team_time('00000000-0000-0000-0000-0000000025f1', '2026-03-30', '2026-03-30') where user_id = '00000000-0000-0000-0000-0000000025b1'),
    'free:480', 'An own member''s whole time');
select is((select distinct org_name from team_time('00000000-0000-0000-0000-0000000025f1', '2026-03-30', '2026-03-30')
            where user_id = '00000000-0000-0000-0000-0000000025c1'), 'Team25', 'Time rows carry the engagement''s organization');
select is(pg_temp.try($$ select * from team_time('00000000-0000-0000-0000-0000000025f1', '2026-01-01', '2027-06-01') $$), 'invalid',
    'At most 400 days');

-- Opening and changing a case from team planning (0036).
select is((select title || ' / ' || project_title || ' / ' || has_access from team_case('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000c2502')),
    'Delrapport / Projekt Hemlig / false', 'The admin sees the case''s metadata without access to it');
select is(pg_temp.try($$ select * from team_case('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000c2504') $$), 'not_found',
    'Not a case owned by another organization');
select is(pg_temp.try($$ select team_update_case('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000c2502', '2026-04-15', '00000000-0000-0000-0000-0000000025e1', 300) $$),
    'assignee_not_in_team', 'The new assignee must be in the organization''s team (0039)');
select is(pg_temp.try($$ select team_update_case('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000c2502', '2026-04-15', '00000000-0000-0000-0000-0000000025c1', 300) $$),
    'ok', 'The admin changes deadline and assignee');
select is((select due_date || ' ' || right(assignee_id::text, 2) from team_case('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000c2502')),
    '2026-04-15 c1', 'The change is made');
select is(pg_temp.try($$ select team_update_case('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000c2502', '2026-04-15', '00000000-0000-0000-0000-0000000025c1', 300) $$),
    'ok', 'Saving without a change');
select is(pg_temp.try($$ update cases set assignee_id = '00000000-0000-0000-0000-0000000025a1' where id = '00000000-0000-0000-0000-0000000c2502' $$) || ' ' ||
          (select right(assignee_id::text, 2) from team_case('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000c2502')),
    'ok c1', 'Outside team planning the admin still cannot change the case');

-- Only the team gets work from team planning (0039): Mo is a member but planned at Annan25.
select is((select string_agg(right(user_id::text, 2), ' ' order by user_id) from team_people('00000000-0000-0000-0000-0000000025f1')),
    'a1 b1 c1', 'The people who can be given work: own members (the admin too) and consultants with an engagement');
select is(pg_temp.try($$ select team_update_case('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000c2502', '2026-04-15', '00000000-0000-0000-0000-0000000025d1', 300) $$),
    'assignee_not_in_team', 'Not an assignee outside the team');
select is(pg_temp.try($$ select team_add_subcase('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000c2501', 'Steg', '00000000-0000-0000-0000-0000000025d1') $$),
    'assignee_not_in_team', 'Not a new subcase for someone outside the team');
select is(pg_temp.try($$ select set_case_helper('00000000-0000-0000-0000-0000000c2502', '00000000-0000-0000-0000-0000000025d1', 30, '00000000-0000-0000-0000-0000000025f1') $$),
    'assignee_not_in_team', 'Not a resource outside the team');

select pg_temp.login('00000000-0000-0000-0000-0000000025b1');
select is(pg_temp.try($$ select * from team_case('00000000-0000-0000-0000-0000000025f1', '00000000-0000-0000-0000-0000000c2502') $$), 'forbidden',
    'Only admins open cases from team planning');

reset role;
select is((select string_agg(e.metadata::text, ' ') || ' ' || count(*) || ' ' ||
                  bool_and(exists (select 1 from case_access a where a.case_id = e.case_id and a.user_id = '00000000-0000-0000-0000-0000000025c1'))
             from case_events e where e.case_id = '00000000-0000-0000-0000-0000000c2502' and e.event_type = 'planning_update'
              and e.actor_id = '00000000-0000-0000-0000-0000000025a1'),
    '{"assignee": {"to": "00000000-0000-0000-0000-0000000025c1", "from": "00000000-0000-0000-0000-0000000025b1"}, "due_date": {"to": "2026-04-15", "from": "2026-04-10"}} 1 true',
    'One event in the thread with who and what changed; the new assignee gets access');

select pg_temp.login('00000000-0000-0000-0000-0000000025e1');
select is(pg_temp.try($$ select * from team_load('00000000-0000-0000-0000-0000000025f4') $$), 'planning_not_included',
    'An organization without planning has no team planning');
select is(pg_temp.try($$ select * from team_time('00000000-0000-0000-0000-0000000025f1', '2026-03-30', '2026-03-30') $$), 'forbidden',
    'An outsider sees nothing');

-- Lan25's admin sees Lo's work at Team25, planned in the lent time, with its title (0041).
reset role;
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values ('00000000-0000-0000-0000-0000000025a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'li@lan25.se', now(), '{"full_name":"Li"}');
insert into organization_members (org_id, user_id, role) values ('00000000-0000-0000-0000-0000000025f2', '00000000-0000-0000-0000-0000000025a2', 'admin');
select pg_temp.login('00000000-0000-0000-0000-0000000025a2');
select is((select string_agg(title || '@' || right(pool_org::text, 2), ' ') from team_load('00000000-0000-0000-0000-0000000025f2')
            where case_id = '00000000-0000-0000-0000-0000000c2503'),
    'Los ärende här@f1', 'The own organization sees the title of a case planned in lent time');

select * from finish();
