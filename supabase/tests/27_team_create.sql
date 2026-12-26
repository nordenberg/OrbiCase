-- Creating from team planning (0038): a project with owner and members, subcases also without
-- access, comments without access – all marked as made from team planning.

select plan(13);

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
create temp table ids (name text primary key, id uuid);
grant all on ids to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000027a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ada@t27.se', now(), '{"full_name":"Ada"}'),
  ('00000000-0000-0000-0000-0000000027b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kim@t27.se', now(), '{"full_name":"Kim"}'),
  ('00000000-0000-0000-0000-0000000027c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'lo@t27.se', now(), '{"full_name":"Lo"}'),
  ('00000000-0000-0000-0000-0000000027d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'x@x27.se', now(), '{"full_name":"X"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000027f1', 'T27', 't27', 'growth'),
  ('00000000-0000-0000-0000-0000000027f2', 'Annan27', 'annan27', 'growth');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000027f1', '00000000-0000-0000-0000-0000000027a1', 'admin'),
  ('00000000-0000-0000-0000-0000000027f1', '00000000-0000-0000-0000-0000000027b1', 'member'),
  ('00000000-0000-0000-0000-0000000027f1', '00000000-0000-0000-0000-0000000027c1', 'member'),
  ('00000000-0000-0000-0000-0000000027f2', '00000000-0000-0000-0000-0000000027d1', 'admin');
-- Kim's project, which only Kim sees; a case at another organization.
insert into cases (id, owner_org_id, title, kind, access_mode, created_by) values
  ('00000000-0000-0000-0000-0000000c2701', '00000000-0000-0000-0000-0000000027f1', 'Kims projekt', 'project', 'owners', '00000000-0000-0000-0000-0000000027b1'),
  ('00000000-0000-0000-0000-0000000c2702', '00000000-0000-0000-0000-0000000027f2', 'Annans', 'case', 'owners', '00000000-0000-0000-0000-0000000027d1');

select pg_temp.login('00000000-0000-0000-0000-0000000027b1');
select is(pg_temp.try($$ select team_create_project('00000000-0000-0000-0000-0000000027f1', 'X', '00000000-0000-0000-0000-0000000027b1', '{}') $$),
    'forbidden', 'Only the admin creates from team planning');

select pg_temp.login('00000000-0000-0000-0000-0000000027a1');
select is(pg_temp.try($$ insert into ids select 'new', team_create_project('00000000-0000-0000-0000-0000000027f1', ' Nytt projekt ',
          '00000000-0000-0000-0000-0000000027b1', array['00000000-0000-0000-0000-0000000027c1']::uuid[]) $$), 'ok',
    'The admin creates a project with an owner and a member');
select is(pg_temp.try($$ insert into ids select 'sub', team_add_subcase('00000000-0000-0000-0000-0000000027f1', (select id from ids where name = 'new'),
          'Första steget', '00000000-0000-0000-0000-0000000027c1', '2026-04-10', 300) $$), 'ok', 'and a subcase in it');
select is(pg_temp.try($$ insert into ids select 'old', team_add_subcase('00000000-0000-0000-0000-0000000027f1', '00000000-0000-0000-0000-0000000c2701',
          'Nytt steg', '00000000-0000-0000-0000-0000000027b1') $$), 'ok', 'A subcase in an existing project without access to it');
select is(pg_temp.try($$ select team_add_subcase('00000000-0000-0000-0000-0000000027f1', '00000000-0000-0000-0000-0000000c2701',
          'Fel', '00000000-0000-0000-0000-0000000027d1') $$), 'assignee_not_in_team', 'The assignee must be in the organization''s team');
select is(pg_temp.try($$ select team_post_message('00000000-0000-0000-0000-0000000027f1', '00000000-0000-0000-0000-0000000c2701', '  Hur går det?  ') $$),
    'ok', 'A comment without access');
select is(pg_temp.try($$ select team_post_message('00000000-0000-0000-0000-0000000027f1', '00000000-0000-0000-0000-0000000c2701', '  ') $$),
    'event_empty', 'Not an empty comment');
select is(pg_temp.try($$ select team_post_message('00000000-0000-0000-0000-0000000027f1', '00000000-0000-0000-0000-0000000c2702', 'Hej') $$),
    'not_found', 'Not in another organization''s case');
select is((select count(*)::int from case_events where case_id = '00000000-0000-0000-0000-0000000c2701'), 0,
    'The admin still cannot read the thread');
select is(has_case_access((select id from ids where name = 'old')), false, 'nor the subcase they added');

select pg_temp.logout();
select is((select string_agg(right(user_id::text, 2) || ':' || role, ' ' order by user_id) from case_participants
            where case_id = (select id from ids where name = 'new')), 'b1:owner c1:participant',
    'The project''s owner and member; the admin is not in it');

select pg_temp.login('00000000-0000-0000-0000-0000000027b1');
select is((select content_text || ' ' || (metadata ->> 'team') || ' ' || right(actor_id::text, 2) from case_events
            where case_id = '00000000-0000-0000-0000-0000000c2701' and event_type = 'message'),
    'Hur går det? true a1', 'Kim sees the comment, marked as from team planning');

select pg_temp.logout();
select is((select count(*)::int from case_events where event_type = 'team_created'
            and case_id in (select id from ids)), 3, 'What was created is marked as made from team planning');

select * from finish();
