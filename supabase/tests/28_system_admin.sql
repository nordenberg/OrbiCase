-- System administration (0040): only system admins create organizations and set plan, agreed
-- price and admins; an admin only in the own organization (demo organizations exempt).

select plan(18);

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
  ('00000000-0000-0000-0000-0000000028a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sys@s28.se', now(), '{"full_name":"Sys"}'),
  ('00000000-0000-0000-0000-0000000028b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bo@s28.se', now(), '{"full_name":"Bo"}'),
  ('00000000-0000-0000-0000-0000000028c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ada@s28.se', now(), '{"full_name":"Ada"}');
insert into system_admins (user_id) values ('00000000-0000-0000-0000-0000000028a1');

select pg_temp.login('00000000-0000-0000-0000-0000000028c1');
select is(pg_temp.try($$ select * from sys_orgs() $$) || ' ' || is_system_admin(), 'forbidden false',
    'Others are not system admins and see nothing');
select is(pg_temp.try($$ select * from org_billing $$), 'permission denied for table org_billing', 'nor the agreed prices');
select is(pg_temp.try($$ select * from sys_org_members(gen_random_uuid()) $$), 'forbidden', 'nor the members of organizations');

select pg_temp.login('00000000-0000-0000-0000-0000000028a1');
select is(pg_temp.try($$ insert into ids select 'org', sys_create_org('Nya Bolaget AB', 'growth') $$) || ' ' || is_system_admin(), 'ok true',
    'The system admin creates an organization');
select is(pg_temp.try($$ select sys_update_org((select id from ids where name = 'org'), 'scale', 9900) $$), 'ok',
    'and sets its plan and an agreed price');
select is((select plan_tier || ' ' || price_per_user_ore || ' ' || members from sys_orgs() where id = (select id from ids where name = 'org')),
    'scale 9900 0', 'The organization with plan and price');
select is(pg_temp.try($$ select sys_set_admin((select id from ids where name = 'org'), 'BO@s28.se', true) $$), 'ok', 'Bo becomes its admin');
select is(pg_temp.try($$ select sys_set_admin((select id from ids where name = 'org'), 'ingen@s28.se', true) $$), 'invitee_has_no_account',
    'Only someone with an account');
select is(pg_temp.try($$ insert into ids select 'other', sys_create_org('Annat AB', 'growth') $$), 'ok', 'Another organization');
select is(pg_temp.try($$ select sys_set_admin((select id from ids where name = 'other'), 'bo@s28.se', true) $$), 'admin_only_in_own_org',
    'Bo cannot be admin of a second organization');
select is(pg_temp.try($$ insert into ids select 'demo', sys_create_org('Demo AB', 'growth', true) $$) || ' ' ||
          pg_temp.try($$ select sys_set_admin((select id from ids where name = 'demo'), 'bo@s28.se', true) $$), 'ok ok',
    'but of a demo organization');

select pg_temp.logout();
select is((select string_agg(action, ' ' order by id) from audit_log where org_id = (select id from ids where name = 'org')),
    'org_created plan_changed price_changed admin_granted', 'Every step in the organization''s audit log');
select is((select p.home_org_id = i.id from user_preferences p, ids i where p.user_id = '00000000-0000-0000-0000-0000000028b1' and i.name = 'org'),
    true, 'Becoming admin made it Bo''s own organization');

insert into user_identities (user_id, email, label, identity_type, is_verified, org_id)
select '00000000-0000-0000-0000-0000000028b1', 'bo@nya28.se', 'bo@nya28.se', 'business', true, id from ids where name = 'org';
select pg_temp.login('00000000-0000-0000-0000-0000000028a1');
select is((select string_agg(display_name || ':' || role || ':' || email, ' ') from sys_org_members((select id from ids where name = 'org'))),
    'Bo:admin:bo@nya28.se', 'The system admin sees the members (0059)');
select is((select a->>'email' from sys_orgs() o, jsonb_array_elements(o.admins) a where o.id = (select id from ids where name = 'org')),
    'bo@nya28.se', 'The system admin sees the admin''s address at the company (0058)');
select pg_temp.login('00000000-0000-0000-0000-0000000028b1');
select is(pg_temp.try($$ select set_home_org(null) $$), 'permission denied for function set_home_org', 'A person does not move their own organization away (0051)');
select pg_temp.login('00000000-0000-0000-0000-0000000028a1');
select sys_set_admin((select id from ids where name = 'org'), 'bo@s28.se', false);
select pg_temp.login('00000000-0000-0000-0000-0000000028b1');
select is((select p.home_org_id = i.id from user_preferences p, ids i where p.user_id = '00000000-0000-0000-0000-0000000028b1' and i.name = 'org'),
    true, 'No longer admin, the organization stays their own');

select pg_temp.logout();
select is(pg_temp.try($$ insert into organization_members (org_id, user_id, role)
                         select id, '00000000-0000-0000-0000-0000000028c1', 'admin' from ids where name in ('org', 'other') $$),
    'admin_only_in_own_org', 'The rule holds whoever writes the membership');

select * from finish();
