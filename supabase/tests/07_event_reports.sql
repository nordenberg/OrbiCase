-- Anmäl inlägg (3.B, beslut 2026-12-21): administratören ser bara anmälda inlägg.

select plan(21);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;

-- admin = administratör i Firma, INTE med i ärendet; kalle och lisa = deltagare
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

-- Utan anmälan når administratören ingenting
select pg_temp.login('00000000-0000-0000-0000-0000000003a1');
select is((select count(*)::int from case_events where case_id = '00000000-0000-0000-0000-0000000c0f01'), 0,
          'Administratören ser inte ärendets inlägg');
select is(open_report_count(), 0, 'Inga anmälningar');
select throws_ok($$ select delete_event('00000000-0000-0000-0000-0000000ef001') $$,
    'P0001', 'Inlägget finns inte', 'Administratören kan inte ta bort utan anmälan');

-- Anmäl
select pg_temp.login('00000000-0000-0000-0000-0000000003b1');
select throws_ok($$ select report_event('00000000-0000-0000-0000-0000000ef001', 'test') $$,
    'P0001', 'Ditt eget inlägg kan du ta bort själv', 'Man anmäler inte sitt eget inlägg');
select pg_temp.login('00000000-0000-0000-0000-0000000003c1');
select throws_ok($$ select report_event('00000000-0000-0000-0000-0000000ef001', '  ') $$,
    'P0001', 'Skriv varför du anmäler inlägget', 'Orsak krävs');
select lives_ok($$ select report_event('00000000-0000-0000-0000-0000000ef001', 'Kränkande') $$, 'Deltagare anmäler');
select lives_ok($$ select report_event('00000000-0000-0000-0000-0000000ef001', 'Igen') $$, 'Dubbelanmälan ignoreras');
select lives_ok($$ select report_event('00000000-0000-0000-0000-0000000ef002', 'Fel tråd') $$, 'Anmäl ett till');
select lives_ok($$ select report_event('00000000-0000-0000-0000-0000000ef003', 'Personnummer') $$, 'Anmäl ett tredje');
select is((select count(*)::int from event_reports), 3, 'Den som anmäler ser sina anmälningar');
select pg_temp.login('00000000-0000-0000-0000-0000000003b1');
select is((select count(*)::int from event_reports), 0, 'Andra deltagare ser inte vem som anmält');

-- Administratören ser bara de anmälda inläggen
select pg_temp.login('00000000-0000-0000-0000-0000000003a1');
select is(open_report_count(), 3, 'Administratören ser tre anmälda inlägg');
select is((select content_text from open_reports() where event_id = '00000000-0000-0000-0000-0000000ef001'),
          'Olämpligt inlägg', 'Administratören ser texten i det anmälda inlägget');
select is((select count(*)::int from case_events where case_id = '00000000-0000-0000-0000-0000000c0f01'), 0,
          'Men fortfarande inte ärendet');

select lives_ok($$ select delete_event('00000000-0000-0000-0000-0000000ef001') $$, 'Administratören tar bort det anmälda inlägget');
select lives_ok($$ select dismiss_reports('00000000-0000-0000-0000-0000000ef002') $$, 'Administratören avvisar en anmälan');
select lives_ok($$ select purge_event('00000000-0000-0000-0000-0000000ef003', 'Personnummer') $$, 'Administratören raderar permanent');
select pg_temp.logout();

select results_eq(
    $$ select status from event_reports order by event_id $$,
    $$ values ('removed'::text), ('dismissed'), ('purged') $$,
    'Anmälningarna är hanterade');
select results_eq(
    $$ select action from audit_log where target_id in ('00000000-0000-0000-0000-0000000ef001',
       '00000000-0000-0000-0000-0000000ef002', '00000000-0000-0000-0000-0000000ef003') order by target_id $$,
    $$ values ('event_removed'::text), ('report_dismissed'), ('event_purged') $$,
    'Allt administratören gjort är loggat');
select ok((select content_text = 'Vanligt inlägg' and deleted_at is null from case_events
           where id = '00000000-0000-0000-0000-0000000ef002'), 'Avvisat inlägg står kvar');

-- När anmälan är hanterad är administratören ute igen
select pg_temp.login('00000000-0000-0000-0000-0000000003a1');
select throws_ok($$ select purge_event('00000000-0000-0000-0000-0000000ef001') $$,
    'P0001', 'Bara en administratör kan radera permanent', 'Ingen åtkomst efter hanterad anmälan');
select pg_temp.logout();

select * from finish();
