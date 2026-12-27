-- Person cards (0049): only people I can see; their own company; how they belong to the org.

select plan(5);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000034a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ann@k34.se', now(), '{"full_name":"Ann"}'),
  ('00000000-0000-0000-0000-0000000034b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bo@k34.se', now(), '{"full_name":"Bo"}'),
  ('00000000-0000-0000-0000-0000000034c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cia@c34.se', now(), '{"full_name":"Cia"}'),
  ('00000000-0000-0000-0000-0000000034d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gast@g34.se', now(), '{"full_name":"Gäst"}'),
  ('00000000-0000-0000-0000-0000000034e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'x@x34.se', now(), '{"full_name":"X"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000034f1', 'Kund34', 'kund34', 'growth'),
  ('00000000-0000-0000-0000-0000000034f2', 'Konsult34', 'konsult34', 'growth');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000034f1', '00000000-0000-0000-0000-0000000034a1', 'admin'),
  ('00000000-0000-0000-0000-0000000034f1', '00000000-0000-0000-0000-0000000034b1', 'member'),
  ('00000000-0000-0000-0000-0000000034f2', '00000000-0000-0000-0000-0000000034c1', 'member'),
  ('00000000-0000-0000-0000-0000000034f1', '00000000-0000-0000-0000-0000000034c1', 'member');
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000034f2' where user_id = '00000000-0000-0000-0000-0000000034c1';
insert into engagements (user_id, org_id, starts_on, week1_start, minutes, proposed_side, accepted_at)
values ('00000000-0000-0000-0000-0000000034c1', '00000000-0000-0000-0000-0000000034f1', '2026-01-05', '2026-01-05',
        array[240,240,0,0,0,0,0], 'org', now());
-- A guest in Ann's case.
insert into cases (id, owner_org_id, title, access_mode, created_by) values
  ('00000000-0000-0000-0000-0000000c3401', '00000000-0000-0000-0000-0000000034f1', 'C', 'owners', '00000000-0000-0000-0000-0000000034a1');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c3401', '00000000-0000-0000-0000-0000000034d1', 'guest');

select pg_temp.login('00000000-0000-0000-0000-0000000034a1');
select is((select string_agg(display_name || ':' || relation, ' ' order by display_name)
             from person_cards('00000000-0000-0000-0000-0000000034f1',
                  array['00000000-0000-0000-0000-0000000034b1', '00000000-0000-0000-0000-0000000034c1', '00000000-0000-0000-0000-0000000034d1']::uuid[])),
    'Bo:member Cia:lent Gäst:external', 'Member, lent and external');
select is((select own_org_name from person_cards('00000000-0000-0000-0000-0000000034f1', array['00000000-0000-0000-0000-0000000034c1']::uuid[])),
    'Konsult34', 'A lent person shows their own company');
select is((select own_org_name from person_cards('00000000-0000-0000-0000-0000000034f1', array['00000000-0000-0000-0000-0000000034d1']::uuid[])),
    null, 'A private workspace is never shown');
select is((select count(*)::int from person_cards('00000000-0000-0000-0000-0000000034f1', array['00000000-0000-0000-0000-0000000034e1']::uuid[])),
    0, 'Someone I share nothing with is not shown');

select pg_temp.login('00000000-0000-0000-0000-0000000034d1');
select is((select relation from person_cards('00000000-0000-0000-0000-0000000034f1', array['00000000-0000-0000-0000-0000000034a1']::uuid[])),
    null, 'A guest sees the person but not how they belong to the organization');

select * from finish();
