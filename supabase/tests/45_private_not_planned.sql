-- Private cases are not planned against the own organization (0066).

select plan(3);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000045a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'anna@k45.se', now(), '{"full_name":"Anna"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000045f1', 'Bolag45', 'bolag45', 'growth');
insert into organization_members (org_id, user_id, role, is_employee) values
  ('00000000-0000-0000-0000-0000000045f1', '00000000-0000-0000-0000-0000000045a1', 'admin', true);
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000045f1'
 where user_id = '00000000-0000-0000-0000-0000000045a1';

select pg_temp.login('00000000-0000-0000-0000-0000000045a1');
insert into cases (id, title, owner_org_id, assignee_id, remaining_minutes) values
  ('00000000-0000-0000-0000-0000000045c1', 'Jobb', '00000000-0000-0000-0000-0000000045f1', '00000000-0000-0000-0000-0000000045a1', 120),
  ('00000000-0000-0000-0000-0000000045c2', 'Privat', my_personal_org_id(), '00000000-0000-0000-0000-0000000045a1', 180);

select is((select string_agg(title, ',') from planning_load('00000000-0000-0000-0000-0000000045a1')), 'Jobb',
    'Only the company''s case is planned; the private one has no time bank');

-- Without a company the private workspace is the own organization: its cases are planned.
reset role;
delete from organization_members where org_id = '00000000-0000-0000-0000-0000000045f1';
update user_preferences set home_org_id = null where user_id = '00000000-0000-0000-0000-0000000045a1';
update organizations set plan_tier = 'personal_plus' where id = (select org_id from organization_members
    where user_id = '00000000-0000-0000-0000-0000000045a1');
select is((select o.org_type from organizations o where o.id = own_org('00000000-0000-0000-0000-0000000045a1')), 'personal',
    'Without a company the own organization is the private workspace');
select pg_temp.login('00000000-0000-0000-0000-0000000045a1');
select ok((select bool_or(title = 'Privat') from planning_load('00000000-0000-0000-0000-0000000045a1')),
    'and private cases are planned there');

select * from finish();
