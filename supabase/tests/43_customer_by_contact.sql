-- A new customer from the consultant's side by the contact's address (0061): the four cases, the
-- proposal and the customer admin's notice; my organizations; who sees whom in an organization.

select plan(22);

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
create function pg_temp.kind(p_user uuid, p_email text) returns text language sql as $$
    select kind || coalesce(':' || org_name, '') from find_customer(p_user, p_email);
$$;
grant execute on function pg_temp.kind(uuid, text) to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000043a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss@privat43.se', now(), '{"full_name":"Boss"}'),
  ('00000000-0000-0000-0000-0000000043a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'erik@privat43.se', now(), '{"full_name":"Erik"}'),
  ('00000000-0000-0000-0000-0000000043b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kadm@privat43.se', now(), '{"full_name":"Kadm"}'),
  ('00000000-0000-0000-0000-0000000043b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kmem@kund43.se', now(), '{"full_name":"Kmem"}'),
  ('00000000-0000-0000-0000-0000000043c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'x@privat43.se', now(), '{"full_name":"X"}'),
  ('00000000-0000-0000-0000-0000000043c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'oboss@privat43.se', now(), '{"full_name":"Oboss"}'),
  ('00000000-0000-0000-0000-0000000043c3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pia@solo43.se', now(), '{"full_name":"Pia"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000043f1', 'Konsult43', 'konsult43', 'growth'),
  ('00000000-0000-0000-0000-0000000043f2', 'Kund43', 'kund43', 'growth'),
  ('00000000-0000-0000-0000-0000000043f3', 'Annan43', 'annan43', 'growth'),
  ('00000000-0000-0000-0000-0000000043f4', 'Other43', 'other43', 'growth');
insert into organization_members (org_id, user_id, role, is_employee) values
  ('00000000-0000-0000-0000-0000000043f1', '00000000-0000-0000-0000-0000000043a1', 'admin', true),
  ('00000000-0000-0000-0000-0000000043f1', '00000000-0000-0000-0000-0000000043a2', 'member', true),
  ('00000000-0000-0000-0000-0000000043f2', '00000000-0000-0000-0000-0000000043b1', 'admin', true),
  ('00000000-0000-0000-0000-0000000043f2', '00000000-0000-0000-0000-0000000043b2', 'member', true),
  ('00000000-0000-0000-0000-0000000043f3', '00000000-0000-0000-0000-0000000043c1', 'admin', true),
  ('00000000-0000-0000-0000-0000000043f4', '00000000-0000-0000-0000-0000000043c2', 'admin', true),
  ('00000000-0000-0000-0000-0000000043f3', '00000000-0000-0000-0000-0000000043c3', 'member', true);
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000043f1' where user_id in ('00000000-0000-0000-0000-0000000043a1', '00000000-0000-0000-0000-0000000043a2');
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000043f2' where user_id in ('00000000-0000-0000-0000-0000000043b1', '00000000-0000-0000-0000-0000000043b2');
insert into user_identities (user_id, email, label, identity_type, is_verified, org_id) values
  ('00000000-0000-0000-0000-0000000043a1', 'boss@konsult43.se', 'boss@konsult43.se', 'business', true, '00000000-0000-0000-0000-0000000043f1'),
  ('00000000-0000-0000-0000-0000000043b1', 'kadm@kund43.se', 'kadm@kund43.se', 'business', true, '00000000-0000-0000-0000-0000000043f2'),
  ('00000000-0000-0000-0000-0000000043b2', 'kmem@delad43.se', 'kmem@delad43.se', 'business', true, '00000000-0000-0000-0000-0000000043f2'),
  ('00000000-0000-0000-0000-0000000043c1', 'x@delad43.se', 'x@delad43.se', 'business', true, '00000000-0000-0000-0000-0000000043f3');

-- Customer organizations managed by employers: Peab43 by Konsult43, Skanska43 by Other43.
select pg_temp.login('00000000-0000-0000-0000-0000000043a1');
create temp table ids (name text primary key, id uuid);
grant all on ids to authenticated;
insert into ids select 'peab', create_managed_org('00000000-0000-0000-0000-0000000043f1', 'Peab43');
select pg_temp.login('00000000-0000-0000-0000-0000000043c2');
insert into ids select 'skanska', create_managed_org('00000000-0000-0000-0000-0000000043f4', 'Skanska43');
reset role;
insert into user_identities (user_id, email, label, identity_type, is_verified, org_id) values
  ('00000000-0000-0000-0000-0000000043a2', 'erik@peab43.se', 'erik@peab43.se', 'business', true, (select id from ids where name = 'peab')),
  ('00000000-0000-0000-0000-0000000043c2', 'o@skanska43.se', 'o@skanska43.se', 'business', true, (select id from ids where name = 'skanska'));

-- The four cases, from the consultant's side.
select pg_temp.login('00000000-0000-0000-0000-0000000043a2');
select is(pg_temp.kind('00000000-0000-0000-0000-0000000043a2', 'kadm@kund43.se'), 'admin:Kund43', '1. The contact is an admin of the customer');
select is(pg_temp.kind('00000000-0000-0000-0000-0000000043a2', 'kmem@kund43.se'), 'member:Kund43', '2. The contact is a member, not admin');
select is(pg_temp.kind('00000000-0000-0000-0000-0000000043a2', 'ny@kund43.se'), 'domain:Kund43', '3. Unknown address, the domain belongs to one organization');
select is(pg_temp.kind('00000000-0000-0000-0000-0000000043a2', 'ny@delad43.se'), 'unknown', 'A domain shared by two organizations suggests none');
select is(pg_temp.kind('00000000-0000-0000-0000-0000000043a2', 'ny@gmail.com'), 'unknown', 'A public mail service says nothing');
select is(pg_temp.kind('00000000-0000-0000-0000-0000000043a2', 'ny@solo43.se'), 'domain:Annan43',
    'An employee''s sign-in address counts for the company, without being tied to it');
select is(pg_temp.kind('00000000-0000-0000-0000-0000000043a2', 'ny@privat43.se'), 'unknown',
    'Sign-in addresses of employees at different companies: no suggestion');
select is((select can_create from find_customer('00000000-0000-0000-0000-0000000043a2', 'ny@gmail.com')), false,
    '4. Unknown: the consultant cannot create the customer organization');
select is(pg_temp.kind('00000000-0000-0000-0000-0000000043a2', 'ny@peab43.se'), 'domain:Peab43', 'The employer''s own customer organization is found by domain');
select is(pg_temp.kind('00000000-0000-0000-0000-0000000043a2', 'ny@skanska43.se'), 'unknown', 'Another employer''s customer organization is never found');
select is(pg_temp.kind('00000000-0000-0000-0000-0000000043a2', 'boss@konsult43.se'), 'own_org', 'The own employer is not a customer');
select is(pg_temp.try($$ select save_engagement(null, '00000000-0000-0000-0000-0000000043a2', '00000000-0000-0000-0000-0000000043f3',
                          '2027-03-01', null, 1, '2027-03-01', array[0,480,0,0,0,0,0]) $$), 'forbidden',
    'An organization cannot be named directly by id');
select is(pg_temp.try($$ select propose_engagements(null, null, 'ny@gmail.com', false, null, (select jsonb_agg(jsonb_build_object('user', u, 'starts', '2027-03-01'::date, 'ends', null::date, 'weeks', 1, 'week1_start', '2027-03-01'::date, 'minutes', to_jsonb(array[0,480,0,0,0,0,0]))) from unnest(array['00000000-0000-0000-0000-0000000043a2'::uuid]::uuid[]) u)) $$), 'customer_unknown',
    'Nothing to propose to for an unknown customer');
select is(pg_temp.try($$ insert into ids select 'e', propose_engagements(null, null, 'kadm@kund43.se', false, null, (select jsonb_agg(jsonb_build_object('user', u, 'starts', '2027-03-01'::date, 'ends', null::date, 'weeks', 1, 'week1_start', '2027-03-01'::date, 'minutes', to_jsonb(array[0,480,0,0,0,0,0]))) from unnest(array['00000000-0000-0000-0000-0000000043a2'::uuid]::uuid[]) u)) $$), 'ok',
    'The consultant proposes to the customer by the contact''s address');
select is((select string_agg(name || ':' || kind || ':' || coalesce(waiting, '-'), ',') from my_orgs()),
    'Konsult43:primary:-,Kund43:proposal:them', 'My organizations: the employer and the proposal waiting for the customer');

select pg_temp.login('00000000-0000-0000-0000-0000000043b1');
select is((select user_name || '@' || user_org_name || ' via ' || contact_email from engagement_requests()),
    'Erik@Konsult43 via kadm@kund43.se', 'The customer''s admin gets the request');
select is(pg_temp.try($$ select accept_engagement((select id from engagement_requests() limit 1)) $$), 'ok', 'and accepts it');

select pg_temp.login('00000000-0000-0000-0000-0000000043a2');
select is((select string_agg(name || ':' || kind || ':' || role, ',') from my_orgs()),
    'Konsult43:primary:member,Kund43:customer:member', 'Now a member of the customer');
select is((select string_agg(display_name, ',') from org_directory('00000000-0000-0000-0000-0000000043f2')),
    'Kadm', 'A consultant at the customer sees the admins, the contacts');
select pg_temp.login('00000000-0000-0000-0000-0000000043b2');
select is((select count(*)::int from org_directory('00000000-0000-0000-0000-0000000043f2')), 3,
    'An employee sees every colleague, the consultant too');
select is(pg_temp.try($$ select * from find_customer('00000000-0000-0000-0000-0000000043a2', 'kadm@kund43.se') $$), 'forbidden',
    'Only the person''s side looks up customers for the person');
select is(pg_temp.try($$ select * from org_directory('00000000-0000-0000-0000-0000000043f1') $$), 'forbidden',
    'Not a member: no directory');

select * from finish();
