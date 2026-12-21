-- Assignee names in the subcase table (decision 2026-12-21).

select plan(4);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000014a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'agare@firma14.se', now(), '{"full_name":"Ägare"}'),
  ('00000000-0000-0000-0000-0000000014b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bo@firma14.se',    now(), '{"full_name":"Bo"}'),
  ('00000000-0000-0000-0000-0000000014c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gast@annan.se',    now(), '{"full_name":"Gäst"}');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000014f1', 'Firma14', 'firma14-sa');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000014f1', '00000000-0000-0000-0000-0000000014a1', 'admin'),
  ('00000000-0000-0000-0000-0000000014f1', '00000000-0000-0000-0000-0000000014b1', 'member');
insert into user_preferences (user_id, display_name) values ('00000000-0000-0000-0000-0000000014b1', 'Bo Berg')
  on conflict (user_id) do update set display_name = excluded.display_name;

select pg_temp.login('00000000-0000-0000-0000-0000000014a1');
insert into cases (id, owner_org_id, title) values
  ('00000000-0000-0000-0000-0000000c1401', '00000000-0000-0000-0000-0000000014f1', 'Projekt');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c1401', '00000000-0000-0000-0000-0000000014c1', 'guest');
-- An open subcase and one only for the owners of the case
insert into cases (id, owner_org_id, parent_case_id, title, assignee_id) values
  ('00000000-0000-0000-0000-0000000c1402', '00000000-0000-0000-0000-0000000014f1', '00000000-0000-0000-0000-0000000c1401', 'Öppet', '00000000-0000-0000-0000-0000000014b1');
insert into cases (id, owner_org_id, parent_case_id, title, assignee_id, access_mode) values
  ('00000000-0000-0000-0000-0000000c1403', '00000000-0000-0000-0000-0000000014f1', '00000000-0000-0000-0000-0000000c1401', 'Hemligt', '00000000-0000-0000-0000-0000000014b1', 'owners');

select results_eq($$ select case_id, display_name from subcase_assignees('00000000-0000-0000-0000-0000000c1401') order by case_id $$,
    $$ values ('00000000-0000-0000-0000-0000000c1402'::uuid, 'Bo Berg'), ('00000000-0000-0000-0000-0000000c1403'::uuid, 'Bo Berg') $$,
    'The owner sees the assignee of every subcase');

select pg_temp.login('00000000-0000-0000-0000-0000000014c1');
select results_eq($$ select case_id from subcase_assignees('00000000-0000-0000-0000-0000000c1401') $$,
    $$ values ('00000000-0000-0000-0000-0000000c1402'::uuid) $$,
    'A guest sees only the subcase they have access to');

select pg_temp.login('00000000-0000-0000-0000-0000000014a1');
select remove_participant('00000000-0000-0000-0000-0000000c1401', '00000000-0000-0000-0000-0000000014c1');
select pg_temp.login('00000000-0000-0000-0000-0000000014c1');
select is((select count(*)::int from subcase_assignees('00000000-0000-0000-0000-0000000c1401')), 0,
    'Removed from the case: no names at all');

select pg_temp.login('00000000-0000-0000-0000-0000000014a1');
update cases set assignee_id = null where id = '00000000-0000-0000-0000-0000000c1402';
select is((select count(*)::int from subcase_assignees('00000000-0000-0000-0000-0000000c1401')), 1,
    'A subcase without an assignee gives no row');

select * from finish();
