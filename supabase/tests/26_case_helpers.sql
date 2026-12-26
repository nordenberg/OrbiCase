-- Resources on a case (0037): hours taken from the assignee's share, never more than the time
-- left, the helper gets access and sees the hours; changes are logged in the thread.

select plan(17);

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
grant execute on function pg_temp.try(text) to authenticated;
create function pg_temp.share(p_user uuid) returns int language sql as $$
    select my_remaining_minutes from user_inbox_items
     where user_id = p_user and case_id = '00000000-0000-0000-0000-0000000c2601';
$$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000026a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ann@h26.se', now(), '{"full_name":"Ann"}'),
  ('00000000-0000-0000-0000-0000000026b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bo@h26.se', now(), '{"full_name":"Bo"}'),
  ('00000000-0000-0000-0000-0000000026c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cy@h26.se', now(), '{"full_name":"Cy"}'),
  ('00000000-0000-0000-0000-0000000026d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'di@x26.se', now(), '{"full_name":"Di"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000026f1', 'H26', 'h26', 'growth');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000026f1', '00000000-0000-0000-0000-0000000026a1', 'admin'),
  ('00000000-0000-0000-0000-0000000026f1', '00000000-0000-0000-0000-0000000026b1', 'member'),
  ('00000000-0000-0000-0000-0000000026f1', '00000000-0000-0000-0000-0000000026c1', 'member');
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000026f1'
 where user_id in ('00000000-0000-0000-0000-0000000026b1', '00000000-0000-0000-0000-0000000026c1');

-- Bo's case: 10 hours left.
insert into cases (id, owner_org_id, title, assignee_id, due_date, remaining_minutes, created_by) values
  ('00000000-0000-0000-0000-0000000c2601', '00000000-0000-0000-0000-0000000026f1', 'Rapport', '00000000-0000-0000-0000-0000000026b1',
   '2026-04-10', 600, '00000000-0000-0000-0000-0000000026b1');
select pg_temp.login('00000000-0000-0000-0000-0000000026b1');

select is(pg_temp.try($$ select set_case_helper('00000000-0000-0000-0000-0000000c2601', '00000000-0000-0000-0000-0000000026c1', 240) $$), 'ok',
    'The assignee adds a colleague as a resource with 4 hours');
select is((select string_agg(remaining_minutes::text, ' ') from planning_load('00000000-0000-0000-0000-0000000026b1')), '360',
    'The assignee plans the time left minus the resource''s hours');
select is((select remaining_minutes from cases where id = '00000000-0000-0000-0000-0000000c2601'), 600, 'The case''s time left is unchanged');
select is(pg_temp.try($$ select set_case_helper('00000000-0000-0000-0000-0000000c2601', '00000000-0000-0000-0000-0000000026c1', 700) $$),
    'helper_exceeds_remaining', 'Never more than the time left');
select is(pg_temp.try($$ select set_case_helper('00000000-0000-0000-0000-0000000c2601', '00000000-0000-0000-0000-0000000026b1', 60) $$),
    'helper_is_assignee', 'The assignee is not a resource');
select is(pg_temp.try($$ select set_case_helper('00000000-0000-0000-0000-0000000c2601', '00000000-0000-0000-0000-0000000026d1', 60) $$),
    'assignee_needs_access', 'Not someone outside the organization without access');

select pg_temp.login('00000000-0000-0000-0000-0000000026c1');
select is((select title || ' ' || remaining_minutes from planning_load('00000000-0000-0000-0000-0000000026c1')), 'Rapport 240',
    'The resource has access and plans their hours');

select pg_temp.logout();
select is(pg_temp.share('00000000-0000-0000-0000-0000000026b1') || ' ' || pg_temp.share('00000000-0000-0000-0000-0000000026c1'), '360 240',
    'Each one''s share in their inbox');

select pg_temp.login('00000000-0000-0000-0000-0000000026d1');
select is(pg_temp.try($$ select set_case_helper('00000000-0000-0000-0000-0000000c2601', '00000000-0000-0000-0000-0000000026d1', 60) $$),
    'forbidden', 'An outsider cannot add resources');

-- Time left goes down to 2 hours: the resource gives way.
select pg_temp.login('00000000-0000-0000-0000-0000000026b1');
update cases set remaining_minutes = 120 where id = '00000000-0000-0000-0000-0000000c2601';
select pg_temp.logout();
select is((select minutes from case_helpers where case_id = '00000000-0000-0000-0000-0000000c2601'), 120,
    'The resource''s hours shrink to fit the time left');
-- Cy becomes the assignee: no longer a resource.
select pg_temp.login('00000000-0000-0000-0000-0000000026b1');
update cases set assignee_id = '00000000-0000-0000-0000-0000000026c1' where id = '00000000-0000-0000-0000-0000000c2601';
select pg_temp.logout();
select is((select count(*)::int from case_helpers where case_id = '00000000-0000-0000-0000-0000000c2601'), 0,
    'The new assignee is no longer a resource');

-- From team planning: the admin adds Bo for 1 hour, then lowers the time left to 30 minutes.
select pg_temp.login('00000000-0000-0000-0000-0000000026a1');
select is(pg_temp.try($$ select set_case_helper('00000000-0000-0000-0000-0000000c2601', '00000000-0000-0000-0000-0000000026b1', 60) $$),
    'forbidden', 'Without access the admin changes resources only from team planning');
select is(pg_temp.try($$ select set_case_helper('00000000-0000-0000-0000-0000000c2601', '00000000-0000-0000-0000-0000000026b1', 60,
                                                '00000000-0000-0000-0000-0000000026f1') $$), 'ok', 'The admin adds a resource from team planning');
select is(pg_temp.try($$ select team_update_case('00000000-0000-0000-0000-0000000026f1', '00000000-0000-0000-0000-0000000c2601', '2026-04-10',
                                                 '00000000-0000-0000-0000-0000000026c1', 30) $$), 'ok', 'The admin changes the time left');
select is((select remaining_minutes || ' ' || (helpers -> 0 ->> 'minutes')
             from team_case('00000000-0000-0000-0000-0000000026f1', '00000000-0000-0000-0000-0000000c2601')), '30 30',
    'Team planning sees the time left and the resource, shrunk to fit');

select pg_temp.logout();
select is((select string_agg(event_type || ':' || coalesce(metadata ->> 'to', metadata -> 'remaining' ->> 'to') || ':' || coalesce(metadata ->> 'team', '-'), ' ' order by created_at)
             from case_events where case_id = '00000000-0000-0000-0000-0000000c2601'
              and event_type in ('helper_changed', 'planning_update')),
    'helper_changed:240:false helper_changed:60:true planning_update:30:-', 'Every change written in the thread');

delete from case_participants where case_id = '00000000-0000-0000-0000-0000000c2601' and user_id = '00000000-0000-0000-0000-0000000026c1';
select is((select count(*)::int from case_helpers where case_id = '00000000-0000-0000-0000-0000000c2601' and user_id = '00000000-0000-0000-0000-0000000026c1'), 0,
    'Removed from the case, the hours go too (0046)');

select * from finish();
