-- Engagements never ask for more than the schedule on a day (0069).

select plan(5);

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

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000048a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss@f48.se', now(), '{"full_name":"Boss"}'),
  ('00000000-0000-0000-0000-0000000048a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kim@f48.se', now(), '{"full_name":"Kim"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000048f1', 'Konsult48', 'konsult48', 'growth'),
  ('00000000-0000-0000-0000-0000000048f2', 'KundA48', 'kunda48', 'growth'),
  ('00000000-0000-0000-0000-0000000048f3', 'KundB48', 'kundb48', 'growth');
insert into organization_members (org_id, user_id, role, is_employee) values
  ('00000000-0000-0000-0000-0000000048f1', '00000000-0000-0000-0000-0000000048a1', 'admin', true),
  ('00000000-0000-0000-0000-0000000048f1', '00000000-0000-0000-0000-0000000048a2', 'member', true),
  ('00000000-0000-0000-0000-0000000048f2', '00000000-0000-0000-0000-0000000048a2', 'member', false),
  ('00000000-0000-0000-0000-0000000048f3', '00000000-0000-0000-0000-0000000048a2', 'member', false);
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000048f1' where user_id = '00000000-0000-0000-0000-0000000048a2';

-- Kim's schedule: the default, Monday–Friday 8 h. 5 h a day for customer A.
select pg_temp.login('00000000-0000-0000-0000-0000000048a1');
select is(pg_temp.try($$ select save_engagement(null, '00000000-0000-0000-0000-0000000048a2', '00000000-0000-0000-0000-0000000048f2',
    current_date, null, 1, date_trunc('week', current_date)::date, array[300,300,300,300,300,0,0]) $$), 'ok', '5 h a day for one customer fits');
select is(pg_temp.try($$ select save_engagement(null, '00000000-0000-0000-0000-0000000048a2', '00000000-0000-0000-0000-0000000048f3',
    current_date, null, 1, date_trunc('week', current_date)::date, array[240,0,0,0,0,0,0]) $$), 'engagement_exceeds_schedule',
    '5 + 4 h on Mondays is more than the 8 h schedule');
select is(pg_temp.try($$ select save_engagement(null, '00000000-0000-0000-0000-0000000048a2', '00000000-0000-0000-0000-0000000048f3',
    current_date, current_date + 300, 1, date_trunc('week', current_date)::date, array[180,180,180,180,180,0,0]) $$), 'ok', '5 + 3 h fits exactly');
select is(pg_temp.try($$ select save_engagement(null, '00000000-0000-0000-0000-0000000048a2', '00000000-0000-0000-0000-0000000048f3',
    current_date + 400, null, 1, date_trunc('week', current_date)::date, array[0,0,0,0,0,60,0]) $$), 'engagement_exceeds_schedule',
    'Saturday is 0 h in the schedule');
reset role;
select is((select count(*)::int from engagements where user_id = '00000000-0000-0000-0000-0000000048a2'), 2, 'Only the engagements that fit were saved');

select * from finish();
