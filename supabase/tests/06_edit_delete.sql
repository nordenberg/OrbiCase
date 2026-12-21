-- Edit, delete and purge (3.B, decision 2026-12-21).

select plan(19);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;

-- admin = admin of Firma; kalle = participant in Firma; kund = external participant
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000002a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@firma.se', now(), '{"full_name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000002b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kalle@firma.se', now(), '{"full_name":"Kalle"}'),
  ('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kund@kund.se',   now(), '{"full_name":"Kund"}');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000002f1', 'Firma', 'firma-ed');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000002f1', '00000000-0000-0000-0000-0000000002a1', 'admin'),
  ('00000000-0000-0000-0000-0000000002f1', '00000000-0000-0000-0000-0000000002b1', 'member');

select pg_temp.login('00000000-0000-0000-0000-0000000002b1');
insert into cases (id, owner_org_id, title) values ('00000000-0000-0000-0000-0000000c0e01', '00000000-0000-0000-0000-0000000002f1', 'Offert');
-- The admin only handles posts in cases they themselves have access to.
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c0e01', '00000000-0000-0000-0000-0000000002c1', 'participant'),
  ('00000000-0000-0000-0000-0000000c0e01', '00000000-0000-0000-0000-0000000002a1', 'participant');
insert into case_events (id, case_id, content_text)
  values ('00000000-0000-0000-0000-0000000ed001', '00000000-0000-0000-0000-0000000c0e01', 'Priset är 40 000');
select pg_temp.logout();
update user_inbox_items set is_unread = false where case_id = '00000000-0000-0000-0000-0000000c0e01';

-- Edit within the grace period
select pg_temp.login('00000000-0000-0000-0000-0000000002b1');
select lives_ok($$ select edit_event('00000000-0000-0000-0000-0000000ed001', 'Priset är 40 000 kr') $$, 'The author edits');
select throws_ok($$ update case_events set content_text = 'x' where id = '00000000-0000-0000-0000-0000000ed001' $$,
    '42501', null, 'Direct UPDATE is still denied');
select pg_temp.logout();
select is((select content_text from case_events where id = '00000000-0000-0000-0000-0000000ed001'), 'Priset är 40 000 kr', 'The text is changed');
select ok((select edited_at is not null from case_events where id = '00000000-0000-0000-0000-0000000ed001'), 'Marked as edited');
select ok((select not is_unread from user_inbox_items where case_id = '00000000-0000-0000-0000-0000000c0e01'
           and user_id = '00000000-0000-0000-0000-0000000002c1'), 'Editing does not lift the inbox');

select pg_temp.login('00000000-0000-0000-0000-0000000002c1');
select throws_ok($$ select edit_event('00000000-0000-0000-0000-0000000ed001', 'Gratis!') $$,
    'P0001', 'event_edit_forbidden', 'Others cannot edit');
select is((select count(*)::int from case_event_revisions where event_id = '00000000-0000-0000-0000-0000000ed001'), 0, 'Change within 15 min: history hidden from others');
select pg_temp.login('00000000-0000-0000-0000-0000000002b1');
select is((select count(*)::int from case_event_revisions where event_id = '00000000-0000-0000-0000-0000000ed001'), 1, 'The author sees the history');
select pg_temp.login('00000000-0000-0000-0000-0000000002a1');
select is((select count(*)::int from case_event_revisions where event_id = '00000000-0000-0000-0000-0000000ed001'), 1, 'The admin sees the history');
select pg_temp.logout();

-- Edit after the grace period
update case_events set created_at = now() - interval '1 hour' where id = '00000000-0000-0000-0000-0000000ed001';
select pg_temp.login('00000000-0000-0000-0000-0000000002b1');
select edit_event('00000000-0000-0000-0000-0000000ed001', 'Priset är 45 000 kr');
select pg_temp.login('00000000-0000-0000-0000-0000000002c1');
select is((select content_text from case_event_revisions where is_public and event_id = '00000000-0000-0000-0000-0000000ed001'), 'Priset är 40 000 kr',
          'Change after 15 min: the earlier version is visible to everyone');

-- Delete
select throws_ok($$ select delete_event('00000000-0000-0000-0000-0000000ed001') $$,
    'P0001', null, 'Other participants cannot delete');
select pg_temp.login('00000000-0000-0000-0000-0000000002b1');
select lives_ok($$ select delete_event('00000000-0000-0000-0000-0000000ed001') $$, 'The author deletes');
select pg_temp.logout();
select ok((select deleted_at is not null and content_text is null from case_events where id = '00000000-0000-0000-0000-0000000ed001'),
          'The post is deleted');
select is((select content_text from case_event_revisions where change = 'delete' and event_id = '00000000-0000-0000-0000-0000000ed001'), 'Priset är 45 000 kr',
          'The text remains in the history');

-- The admin deletes someone else's post
select pg_temp.login('00000000-0000-0000-0000-0000000002c1');
insert into case_events (id, case_id, content_text)
  values ('00000000-0000-0000-0000-0000000ed002', '00000000-0000-0000-0000-0000000c0e01', 'Mitt personnummer är 19800101-1234');
select pg_temp.login('00000000-0000-0000-0000-0000000002a1');
select lives_ok($$ select delete_event('00000000-0000-0000-0000-0000000ed002') $$, 'The admin deletes others'' posts');

-- Purge
select pg_temp.login('00000000-0000-0000-0000-0000000002b1');
select throws_ok($$ select purge_event('00000000-0000-0000-0000-0000000ed002') $$,
    'P0001', 'purge_forbidden', 'Only an admin can purge');
select pg_temp.login('00000000-0000-0000-0000-0000000002a1');
select lives_ok($$ select purge_event('00000000-0000-0000-0000-0000000ed002', 'Personnummer') $$, 'The admin purges');
select pg_temp.logout();
select is((select count(*)::int from case_event_revisions where event_id = '00000000-0000-0000-0000-0000000ed002'), 0,
          'Nothing left in the history');
select results_eq(
    $$ select action from audit_log where target_id = '00000000-0000-0000-0000-0000000ed002' order by id $$,
    $$ values ('event_removed'::text), ('event_purged') $$,
    'The deletion and the purge are logged');

select * from finish();
