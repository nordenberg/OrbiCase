-- A person's card (0060): name, photo, the address tied to the organization, company – only for
-- people I can see. And the defaults a new case gets.

select plan(7);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000042a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'anna@privat42.se', now(), '{"full_name":"Anna"}'),
  ('00000000-0000-0000-0000-0000000042b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bo@privat42.se', now(), '{"full_name":"Bo"}'),
  ('00000000-0000-0000-0000-0000000042c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cia@annan42.se', now(), '{"full_name":"Cia"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000042f1', 'Bolag42', 'bolag42', 'growth');
insert into organization_members (org_id, user_id, role, is_employee) values
  ('00000000-0000-0000-0000-0000000042f1', '00000000-0000-0000-0000-0000000042a1', 'admin', true),
  ('00000000-0000-0000-0000-0000000042f1', '00000000-0000-0000-0000-0000000042b1', 'member', true);
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000042f1'
 where user_id in ('00000000-0000-0000-0000-0000000042a1', '00000000-0000-0000-0000-0000000042b1');
insert into user_identities (user_id, email, label, identity_type, is_verified, org_id) values
  ('00000000-0000-0000-0000-0000000042b1', 'bo@bolag42.se', 'bo@bolag42.se', 'business', true, '00000000-0000-0000-0000-0000000042f1');

select pg_temp.login('00000000-0000-0000-0000-0000000042a1');
select is((select email from person_card('00000000-0000-0000-0000-0000000042b1', '00000000-0000-0000-0000-0000000042f1')),
    'bo@bolag42.se', 'A colleague''s card shows the address tied to the company');
select is((select email from person_card('00000000-0000-0000-0000-0000000042b1', null)),
    'bo@bolag42.se', 'Without an organization: the address at their own company');
select is((select own_org_name || ':' || display_name from person_card('00000000-0000-0000-0000-0000000042b1', null)),
    'Bolag42:Bo', 'and the company and name');
select is((select email from person_card('00000000-0000-0000-0000-0000000042a1', null)),
    'anna@privat42.se', 'With no address tied to a company: the sign-in address');
select is((select count(*)::int from person_card('00000000-0000-0000-0000-0000000042c1', null)), 0,
    'Someone I share nothing with has no card');
select is((select remaining_minutes from new_case_defaults()), 120, 'A new case gets 2 hours');
select is((select due_date from new_case_defaults()), add_working_days(local_today(), 2), 'and a deadline 2 working days ahead');

select * from finish();
