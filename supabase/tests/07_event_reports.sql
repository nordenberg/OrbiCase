-- Report a post (3.B, decision 2026-12-21): the admin sees reported posts only.

select plan(21);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;

-- admin = admin of Firma, NOT part of the case; kalle and lisa = participants
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000003a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@firma2.se', now(), '{"full_name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000003b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kalle@firma2.se', now(), '{"full_name":"Kalle"}'),
  ('00000000-0000-0000-0000-0000000003c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'lisa@firma2.se',  now(), '{"full_name":"Lisa"}');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000003f1', 'Firma2', 'firma2-rep');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000003f1', '00000000-0000-0000-0000-0000000003a1', 'admin'),
  ('00000000-0000-0000-0000-0000000003f1', '00000000-0000-0000-0000-0000000003b1', 'member'),
  ('00000000-0000-0000-0000-0000000003f1', '00000000-0000-0000-0000-0000000003c1', 'member');

select pg_temp.login('00000000-0000-0000-0000-0000000003b1');
insert into cases (id, owner_org_id, title, access_mode)
  values ('00000000-0000-0000-0000-0000000c0f01', '00000000-0000-0000-0000-0000000003f1', 'Personalärende', 'owners');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c0f01', '00000000-0000-0000-0000-0000000003c1', 'participant');
insert into case_events (id, case_id, content_text) values
  ('00000000-0000-0000-0000-0000000ef001', '00000000-0000-0000-0000-0000000c0f01', 'Olämpligt inlägg'),
  ('00000000-0000-0000-0000-0000000ef002', '00000000-0000-0000-0000-0000000c0f01', 'Vanligt inlägg'),
  ('00000000-0000-0000-0000-0000000ef003', '00000000-0000-0000-0000-0000000c0f01', 'Personnummer 19800101-1234');

-- Without a report the admin reaches nothing
select pg_temp.login('00000000-0000-0000-0000-0000000003a1');
select is((select count(*)::int from case_events where case_id = '00000000-0000-0000-0000-0000000c0f01'), 0,
          'The admin does not see the case''s posts');
select is(open_report_count(), 0, 'No reports');
select throws_ok($$ select delete_event('00000000-0000-0000-0000-0000000ef001') $$,
    'P0001', 'event_not_found', 'The admin cannot delete without a report');

-- Report
select pg_temp.login('00000000-0000-0000-0000-0000000003b1');
select throws_ok($$ select report_event('00000000-0000-0000-0000-0000000ef001', 'test') $$,
    'P0001', 'report_own_event', 'One does not report one''s own post');
select pg_temp.login('00000000-0000-0000-0000-0000000003c1');
select throws_ok($$ select report_event('00000000-0000-0000-0000-0000000ef001', '  ') $$,
    'P0001', 'report_reason_required', 'A reason is required');
select lives_ok($$ select report_event('00000000-0000-0000-0000-0000000ef001', 'Kränkande') $$, 'A participant reports');
select lives_ok($$ select report_event('00000000-0000-0000-0000-0000000ef001', 'Igen') $$, 'A duplicate report is ignored');
select lives_ok($$ select report_event('00000000-0000-0000-0000-0000000ef002', 'Fel tråd') $$, 'Report another');
select lives_ok($$ select report_event('00000000-0000-0000-0000-0000000ef003', 'Personnummer') $$, 'Report a third');
select is((select count(*)::int from event_reports), 3, 'The reporter sees their reports');
select pg_temp.login('00000000-0000-0000-0000-0000000003b1');
select is((select count(*)::int from event_reports), 0, 'Other participants do not see who reported');

-- The admin sees only the reported posts
select pg_temp.login('00000000-0000-0000-0000-0000000003a1');
select is(open_report_count(), 3, 'The admin sees three reported posts');
select is((select content_text from open_reports() where event_id = '00000000-0000-0000-0000-0000000ef001'),
          'Olämpligt inlägg', 'The admin sees the text of the reported post');
select is((select count(*)::int from case_events where case_id = '00000000-0000-0000-0000-0000000c0f01'), 0,
          'But still not the case');

select lives_ok($$ select delete_event('00000000-0000-0000-0000-0000000ef001') $$, 'The admin deletes the reported post');
select lives_ok($$ select dismiss_reports('00000000-0000-0000-0000-0000000ef002') $$, 'The admin dismisses a report');
select lives_ok($$ select purge_event('00000000-0000-0000-0000-0000000ef003', 'Personnummer') $$, 'The admin purges');
select pg_temp.logout();

select results_eq(
    $$ select status from event_reports order by event_id $$,
    $$ values ('removed'::text), ('dismissed'), ('purged') $$,
    'The reports are handled');
select results_eq(
    $$ select action from audit_log where target_id in ('00000000-0000-0000-0000-0000000ef001',
       '00000000-0000-0000-0000-0000000ef002', '00000000-0000-0000-0000-0000000ef003') order by target_id $$,
    $$ values ('event_removed'::text), ('report_dismissed'), ('event_purged') $$,
    'Everything the admin did is logged');
select ok((select content_text = 'Vanligt inlägg' and deleted_at is null from case_events
           where id = '00000000-0000-0000-0000-0000000ef002'), 'A dismissed post stays');

-- Once the report is handled the admin is out again
select pg_temp.login('00000000-0000-0000-0000-0000000003a1');
select throws_ok($$ select purge_event('00000000-0000-0000-0000-0000000ef001') $$,
    'P0001', 'purge_forbidden', 'No access after the report is handled');
select pg_temp.logout();

select * from finish();
