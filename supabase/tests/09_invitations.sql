-- Invitations (decision 2026-12-21): only owners invite, role suggested by organization,
-- the email lookup ignores unverified identities.

select plan(22);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;

-- agare and kollega in Firma4; extern has only a personal workspace
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'agare@firma4.se',   now(), '{"full_name":"Ägare"}'),
  ('00000000-0000-0000-0000-0000000005b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kollega@firma4.se', now(), '{"full_name":"Kollega"}'),
  ('00000000-0000-0000-0000-0000000005c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'extern@annan.se',   now(), '{"full_name":"Extern"}');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000005f1', 'Firma4', 'firma4-inv');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000005f1', '00000000-0000-0000-0000-0000000005a1', 'admin'),
  ('00000000-0000-0000-0000-0000000005f1', '00000000-0000-0000-0000-0000000005b1', 'member');

select pg_temp.login('00000000-0000-0000-0000-0000000005a1');
insert into cases (id, owner_org_id, title, access_mode)
  values ('00000000-0000-0000-0000-0000000c0501', '00000000-0000-0000-0000-0000000005f1', 'Offert', 'owners');

-- Suggested role
select is(suggest_invite_role('00000000-0000-0000-0000-0000000c0501', 'Kollega@Firma4.se '), 'participant',
          'A colleague in the organization is suggested as participant');
select is(suggest_invite_role('00000000-0000-0000-0000-0000000c0501', 'extern@annan.se'), 'guest',
          'Someone outside is suggested as guest');
select is(suggest_invite_role('00000000-0000-0000-0000-0000000c0501', 'ny@nowhere.se'), 'guest',
          'An unknown address is suggested as guest');

-- Validation
select throws_ok($$ select invite_to_case('00000000-0000-0000-0000-0000000c0501', 'inte-en-adress', 'guest') $$,
    'P0001', 'invalid_email', 'An invalid address is rejected');
select throws_ok($$ select invite_to_case('00000000-0000-0000-0000-0000000c0501', 'extern@annan.se', 'owner') $$,
    'P0001', 'invalid_role', 'Invitations cannot make owners');
select throws_ok($$ select invite_to_case('00000000-0000-0000-0000-0000000c0501', 'ny@nowhere.se', 'guest') $$,
    'P0001', 'invitee_has_no_account', 'No account: the server must create a dormant one first');

-- Invite
select is(invite_to_case('00000000-0000-0000-0000-0000000c0501', ' Extern@Annan.se', 'guest'),
          '00000000-0000-0000-0000-0000000005c1'::uuid, 'The owner invites an external person');
select is((select role from case_participants
           where case_id = '00000000-0000-0000-0000-0000000c0501' and user_id = '00000000-0000-0000-0000-0000000005c1'),
          'guest', 'They are a guest');
select throws_ok($$ select invite_to_case('00000000-0000-0000-0000-0000000c0501', 'extern@annan.se', 'guest') $$,
    'P0001', 'already_participant', 'Inviting twice is refused');
select is((select count(*)::int from case_events
           where case_id = '00000000-0000-0000-0000-0000000c0501' and event_type = 'participant_added'),
          1, 'The thread shows that someone was added');

-- The invited person
select pg_temp.login('00000000-0000-0000-0000-0000000005c1');
select is((select count(*)::int from cases where id = '00000000-0000-0000-0000-0000000c0501'), 1,
          'The invited person sees the case');
select is((select is_unread from user_inbox_items where case_id = '00000000-0000-0000-0000-0000000c0501'), true,
          'It is unread in their inbox');
select throws_ok($$ select invite_to_case('00000000-0000-0000-0000-0000000c0501', 'kollega@firma4.se', 'participant') $$,
    'P0001', 'invite_forbidden', 'A guest cannot invite');
select throws_ok($$ select suggest_invite_role('00000000-0000-0000-0000-0000000c0501', 'kollega@firma4.se') $$,
    'P0001', 'invite_forbidden', 'A guest cannot probe addresses');

-- An unverified identity does not capture invitations
select pg_temp.login('00000000-0000-0000-0000-0000000005b1');
insert into user_identities (user_id, email, label) values ('00000000-0000-0000-0000-0000000005b1', 'vd@firma4.se', 'Fake');
select pg_temp.login('00000000-0000-0000-0000-0000000005a1');
select throws_ok($$ select invite_to_case('00000000-0000-0000-0000-0000000c0501', 'vd@firma4.se', 'participant') $$,
    'P0001', 'invitee_has_no_account', 'An unverified identity is not used for invitations');
select throws_ok($$ select find_user_by_email('extern@annan.se') $$,
    '42501', null, 'The lookup is not callable from the app');

-- Remove
select throws_ok($$ select remove_participant('00000000-0000-0000-0000-0000000c0501', '00000000-0000-0000-0000-0000000005a1') $$,
    'P0001', 'cannot_remove_owner', 'Owners are not removed this way');
select lives_ok($$ select remove_participant('00000000-0000-0000-0000-0000000c0501', '00000000-0000-0000-0000-0000000005c1') $$,
    'The owner removes the guest');
select is((select display_name from case_people('00000000-0000-0000-0000-0000000c0501')
           where user_id = '00000000-0000-0000-0000-0000000005c1'),
          'Extern', 'A removed person is still named in the thread');

select pg_temp.login('00000000-0000-0000-0000-0000000005c1');
select is((select count(*)::int from cases where id = '00000000-0000-0000-0000-0000000c0501'), 0,
          'The removed person no longer sees the case');
select is((select count(*)::int from user_inbox_items where case_id = '00000000-0000-0000-0000-0000000c0501'), 0,
          'And it left their inbox');

select pg_temp.logout();
select results_eq($$ select action from audit_log where target_id = '00000000-0000-0000-0000-0000000c0501' order by id $$,
    $$ values ('participant_added'::text), ('participant_removed'::text) $$, 'Both are logged');

select * from finish();
