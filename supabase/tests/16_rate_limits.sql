-- Rate limits for invitations (hardening 2026-12-21).

select plan(6);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
values
  ('00000000-0000-0000-0000-0000000016a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@firma16.se', now()),
  ('00000000-0000-0000-0000-0000000016b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@firma16.se', now());

select pg_temp.login('00000000-0000-0000-0000-0000000016a1');
select lives_ok($$ select note_invite_attempt() from generate_series(1, 30) $$, '30 attempts in an hour are fine');
select throws_ok($$ select note_invite_attempt() $$, 'P0001', 'rate_limited', 'The 31st is stopped');

select pg_temp.login('00000000-0000-0000-0000-0000000016b1');
select lives_ok($$ select note_invite_attempt() $$, 'The limit is per person');

select throws_ok($$ select hit_rate_limit('invite', 1000, interval '1 hour') $$, '42501', null,
    'The counter itself cannot be called from the app');
select throws_ok($$ select * from rate_limit_hits $$, '42501', null, 'Nor can the hits be read');

-- Older hits do not count
reset role;
update rate_limit_hits set at = now() - interval '2 hours' where user_id = '00000000-0000-0000-0000-0000000016a1';
select pg_temp.login('00000000-0000-0000-0000-0000000016a1');
select lives_ok($$ select note_invite_attempt() $$, 'After an hour one may invite again');

select * from finish();
