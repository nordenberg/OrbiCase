-- Redigera, ta bort och radera permanent (3.B, beslut 2026-12-21).

select plan(19);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;

-- admin = administratör i Firma; kalle = deltagare i Firma; kund = extern deltagare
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
-- Administratören hanterar bara inlägg i ärenden hen själv har åtkomst till.
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c0e01', '00000000-0000-0000-0000-0000000002c1', 'participant'),
  ('00000000-0000-0000-0000-0000000c0e01', '00000000-0000-0000-0000-0000000002a1', 'participant');
insert into case_events (id, case_id, content_text)
  values ('00000000-0000-0000-0000-0000000ed001', '00000000-0000-0000-0000-0000000c0e01', 'Priset är 40 000');
select pg_temp.logout();
update user_inbox_items set is_unread = false where case_id = '00000000-0000-0000-0000-0000000c0e01';

-- Redigera inom den fria perioden
select pg_temp.login('00000000-0000-0000-0000-0000000002b1');
select lives_ok($$ select edit_event('00000000-0000-0000-0000-0000000ed001', 'Priset är 40 000 kr') $$, 'Författaren redigerar');
select throws_ok($$ update case_events set content_text = 'x' where id = '00000000-0000-0000-0000-0000000ed001' $$,
    '42501', null, 'Direkt UPDATE är fortfarande nekad');
select pg_temp.logout();
select is((select content_text from case_events where id = '00000000-0000-0000-0000-0000000ed001'), 'Priset är 40 000 kr', 'Texten är ändrad');
select ok((select edited_at is not null from case_events where id = '00000000-0000-0000-0000-0000000ed001'), 'Markerad som redigerad');
select ok((select not is_unread from user_inbox_items where case_id = '00000000-0000-0000-0000-0000000c0e01'
           and user_id = '00000000-0000-0000-0000-0000000002c1'), 'Redigering lyfter inte inkorgen');

select pg_temp.login('00000000-0000-0000-0000-0000000002c1');
select throws_ok($$ select edit_event('00000000-0000-0000-0000-0000000ed001', 'Gratis!') $$,
    'P0001', 'Bara den som skrev inlägget kan redigera det', 'Andra kan inte redigera');
select is((select count(*)::int from case_event_revisions), 0, 'Ändring inom 15 min: historiken dold för andra');
select pg_temp.login('00000000-0000-0000-0000-0000000002b1');
select is((select count(*)::int from case_event_revisions), 1, 'Författaren ser historiken');
select pg_temp.login('00000000-0000-0000-0000-0000000002a1');
select is((select count(*)::int from case_event_revisions), 1, 'Administratören ser historiken');
select pg_temp.logout();

-- Redigera efter den fria perioden
update case_events set created_at = now() - interval '1 hour' where id = '00000000-0000-0000-0000-0000000ed001';
select pg_temp.login('00000000-0000-0000-0000-0000000002b1');
select edit_event('00000000-0000-0000-0000-0000000ed001', 'Priset är 45 000 kr');
select pg_temp.login('00000000-0000-0000-0000-0000000002c1');
select is((select content_text from case_event_revisions where is_public), 'Priset är 40 000 kr',
          'Ändring efter 15 min: tidigare version syns för alla');

-- Ta bort
select throws_ok($$ select delete_event('00000000-0000-0000-0000-0000000ed001') $$,
    'P0001', null, 'Andra deltagare kan inte ta bort');
select pg_temp.login('00000000-0000-0000-0000-0000000002b1');
select lives_ok($$ select delete_event('00000000-0000-0000-0000-0000000ed001') $$, 'Författaren tar bort');
select pg_temp.logout();
select ok((select deleted_at is not null and content_text is null from case_events where id = '00000000-0000-0000-0000-0000000ed001'),
          'Inlägget är borttaget');
select is((select content_text from case_event_revisions where change = 'delete'), 'Priset är 45 000 kr',
          'Texten finns kvar i historiken');

-- Administratören tar bort någon annans inlägg
select pg_temp.login('00000000-0000-0000-0000-0000000002c1');
insert into case_events (id, case_id, content_text)
  values ('00000000-0000-0000-0000-0000000ed002', '00000000-0000-0000-0000-0000000c0e01', 'Mitt personnummer är 19800101-1234');
select pg_temp.login('00000000-0000-0000-0000-0000000002a1');
select lives_ok($$ select delete_event('00000000-0000-0000-0000-0000000ed002') $$, 'Administratören tar bort andras inlägg');

-- Radera permanent
select pg_temp.login('00000000-0000-0000-0000-0000000002b1');
select throws_ok($$ select purge_event('00000000-0000-0000-0000-0000000ed002') $$,
    'P0001', 'Bara en administratör kan radera permanent', 'Bara administratör kan radera permanent');
select pg_temp.login('00000000-0000-0000-0000-0000000002a1');
select lives_ok($$ select purge_event('00000000-0000-0000-0000-0000000ed002', 'Personnummer') $$, 'Administratören raderar permanent');
select pg_temp.logout();
select is((select count(*)::int from case_event_revisions where event_id = '00000000-0000-0000-0000-0000000ed002'), 0,
          'Ingenting kvar i historiken');
select results_eq(
    $$ select action from audit_log where target_id = '00000000-0000-0000-0000-0000000ed002' order by id $$,
    $$ values ('event_removed'::text), ('event_purged') $$,
    'Borttagningen och den permanenta raderingen är loggade');

select * from finish();
