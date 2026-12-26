-- Adjusting one day (0032): up and down, over the schedule, holidays and days off; stays when the
-- schedule changes; removable; only the person and their own organization's admins.
-- Turning planning off (0033): only one's own choice.

select plan(12);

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
create function pg_temp.day(p_user uuid, p_day date) returns text language sql as $$
    select scheduled || '/' || minutes || coalesce('/' || reason, '') from availability(p_user, p_day, p_day);
$$;
grant execute on function pg_temp.try(text), pg_temp.day(uuid, date) to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000024a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'anna@firma24.se', now(), '{"full_name":"Anna"}'),
  ('00000000-0000-0000-0000-0000000024b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bo@firma24.se', now(), '{"full_name":"Bo"}'),
  ('00000000-0000-0000-0000-0000000024c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'chef@firma24.se', now(), '{"full_name":"Chef"}');
insert into organizations (id, name, slug, plan_tier) values ('00000000-0000-0000-0000-0000000024f1', 'Firma24', 'firma24-adj', 'growth');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000024f1', '00000000-0000-0000-0000-0000000024a1', 'member'),
  ('00000000-0000-0000-0000-0000000024f1', '00000000-0000-0000-0000-0000000024b1', 'member'),
  ('00000000-0000-0000-0000-0000000024f1', '00000000-0000-0000-0000-0000000024c1', 'admin');

select pg_temp.login('00000000-0000-0000-0000-0000000024a1');
select set_day_adjustment('00000000-0000-0000-0000-0000000024a1', '2026-03-30', 720);
select is(pg_temp.day('00000000-0000-0000-0000-0000000024a1', '2026-03-30'), '480/720/adjusted', 'Working late: 12 h instead of 8');
select set_day_adjustment('00000000-0000-0000-0000-0000000024a1', '2026-03-31', 120);
select is(pg_temp.day('00000000-0000-0000-0000-0000000024a1', '2026-03-31'), '480/120/adjusted', 'and down: 2 h');
select set_day_adjustment('00000000-0000-0000-0000-0000000024a1', '2026-04-03', 240);
select is(pg_temp.day('00000000-0000-0000-0000-0000000024a1', '2026-04-03'), '480/240/adjusted', 'Over a holiday (Good Friday)');
select set_days_off('00000000-0000-0000-0000-0000000024a1', '2026-03-30', '2026-03-30', 0, 'vacation', null);
select is(pg_temp.day('00000000-0000-0000-0000-0000000024a1', '2026-03-30'), '480/720/adjusted', 'and over a day off');

select set_work_cycle('00000000-0000-0000-0000-0000000024a1', 1, '2026-03-30', array[360,360,360,360,360,0,0]);
select is(pg_temp.day('00000000-0000-0000-0000-0000000024a1', '2026-03-31'), '360/120/adjusted', 'A new schedule keeps the adjustment');
select is((select effective from availability('00000000-0000-0000-0000-0000000024a1', '2026-03-31', '2026-03-31')), 84,
    'Effective time: × focus factor');

select remove_day_adjustment('00000000-0000-0000-0000-0000000024a1', '2026-03-31');
select is(pg_temp.day('00000000-0000-0000-0000-0000000024a1', '2026-03-31'), '360/360', 'Removed: the schedule again');

select pg_temp.login('00000000-0000-0000-0000-0000000024b1');
select is(pg_temp.try($$ select set_day_adjustment('00000000-0000-0000-0000-0000000024a1', '2026-04-01', 60) $$), 'forbidden',
    'A colleague cannot adjust my day');
select is((select count(*)::int from user_day_adjustments where user_id = '00000000-0000-0000-0000-0000000024a1'), 0,
    'nor read my adjustments');

update user_preferences set planning_enabled = false where user_id = '00000000-0000-0000-0000-0000000024a1';
select pg_temp.login('00000000-0000-0000-0000-0000000024a1');
select is((select planning_enabled from user_preferences where user_id = '00000000-0000-0000-0000-0000000024a1'), true,
    'Nobody else turns my planning off');
update user_preferences set planning_enabled = false where user_id = '00000000-0000-0000-0000-0000000024a1';
select is((select planning_enabled from user_preferences where user_id = '00000000-0000-0000-0000-0000000024a1'), false,
    'I turn it off myself');

select pg_temp.login('00000000-0000-0000-0000-0000000024c1');
select lives_ok($$ select set_day_adjustment('00000000-0000-0000-0000-0000000024a1', '2026-04-01', 600) $$,
    'The own organization''s admin can');

select * from finish();
