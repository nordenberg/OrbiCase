-- Default UI language per organization; the user's own choice wins (decision 2026-12-21).

select plan(9);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;

-- admin and member in Firma3; solo has only a personal workspace
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000004a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@firma3.se', now(), '{"full_name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000004b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kalle@firma3.se', now(), '{"full_name":"Kalle"}'),
  ('00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'solo@privat.se',  now(), '{"full_name":"Solo"}');
insert into organizations (id, name, slug, locale) values ('00000000-0000-0000-0000-0000000004f1', 'Firma3', 'firma3-loc', 'en');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000004f1', '00000000-0000-0000-0000-0000000004a1', 'admin'),
  ('00000000-0000-0000-0000-0000000004f1', '00000000-0000-0000-0000-0000000004b1', 'member');

select pg_temp.login('00000000-0000-0000-0000-0000000004c1');
select results_eq($$ select chosen, org_default from my_locale() $$,
    $$ values (null::text, null::text) $$, 'Only a personal workspace: no default (browser decides)');

select pg_temp.login('00000000-0000-0000-0000-0000000004b1');
select results_eq($$ select chosen, org_default from my_locale() $$,
    $$ values (null::text, 'en'::text) $$, 'A member gets the organization''s default');

-- A member cannot change the organization's language (RLS: no rows updated)
update organizations set locale = 'sv' where id = '00000000-0000-0000-0000-0000000004f1';
select is((select locale from organizations where id = '00000000-0000-0000-0000-0000000004f1'), 'en',
          'A member cannot change the default');

-- The user's own choice is remembered and wins
update user_preferences set locale = 'sv' where user_id = '00000000-0000-0000-0000-0000000004b1';
select results_eq($$ select chosen, org_default from my_locale() $$,
    $$ values ('sv'::text, 'en'::text) $$, 'The user''s own choice is kept next to the default');
select throws_ok($$ update user_preferences set locale = 'xx' where user_id = '00000000-0000-0000-0000-0000000004b1' $$,
    '23514', null, 'Unknown language is rejected');

-- The admin changes the default
select pg_temp.login('00000000-0000-0000-0000-0000000004a1');
select lives_ok($$ update organizations set locale = 'sv' where id = '00000000-0000-0000-0000-0000000004f1' $$,
    'The admin changes the default');
select results_eq($$ select org_default from my_locale() $$, $$ values ('sv'::text) $$, 'The new default applies');
select throws_ok($$ update organizations set locale = 'xx' where id = '00000000-0000-0000-0000-0000000004f1' $$,
    '23514', null, 'Unknown language is rejected for the organization');

-- Back to the organization's default
select pg_temp.login('00000000-0000-0000-0000-0000000004b1');
update user_preferences set locale = null where user_id = '00000000-0000-0000-0000-0000000004b1';
select results_eq($$ select chosen from my_locale() $$, $$ values (null::text) $$,
    'The user can go back to the organization''s default');

select * from finish();
