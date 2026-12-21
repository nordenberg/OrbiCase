-- Tråden: inlägg, privata inlägg, lyft i inkorgen, oföränderlighet och radering.

select plan(17);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'anna@x.se',   now(), '{"full_name":"Anna"}'),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bo@x.se',     now(), '{"full_name":"Bo"}'),
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cilla@x.se',  now(), '{"full_name":"Cilla"}'),
  ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'utanfor@x.se', now(), '{"full_name":"Utanför"}');

-- Anna skapar ett ärende och bjuder in Bo (deltagare) och Cilla (gäst)
select pg_temp.login('00000000-0000-0000-0000-0000000000f1');
insert into cases (id, title) values ('00000000-0000-0000-0000-00000000ee01', 'Renovering');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-00000000ee01', '00000000-0000-0000-0000-0000000000f2', 'participant'),
  ('00000000-0000-0000-0000-00000000ee01', '00000000-0000-0000-0000-0000000000f3', 'guest');
select pg_temp.logout();
update user_inbox_items set is_unread = false, inbox_state = 'done'
where case_id = '00000000-0000-0000-0000-00000000ee01';

-- Bo skriver
select pg_temp.login('00000000-0000-0000-0000-0000000000f2');
select lives_ok($$ insert into case_events (case_id, content_text)
    values ('00000000-0000-0000-0000-00000000ee01', 'Hej! Jag kan komma på måndag.') $$, 'Deltagare skriver inlägg');
select throws_ok($$ insert into case_events (case_id, content_text) values ('00000000-0000-0000-0000-00000000ee01', '   ') $$,
    '23514', null, 'Tomt inlägg nekas');
select throws_ok($$ insert into case_events (case_id, actor_id, content_text)
    values ('00000000-0000-0000-0000-00000000ee01', '00000000-0000-0000-0000-0000000000f1', 'Låtsas vara Anna') $$,
    '42501', null, 'Kan inte skriva i någon annans namn');
select pg_temp.logout();

select ok((select is_unread and inbox_state = 'inbox' from user_inbox_items
           where case_id = '00000000-0000-0000-0000-00000000ee01' and user_id = '00000000-0000-0000-0000-0000000000f1'),
          'Annas rad lyfts och blir oläst');
select ok((select not is_unread and inbox_state = 'done' from user_inbox_items
           where case_id = '00000000-0000-0000-0000-00000000ee01' and user_id = '00000000-0000-0000-0000-0000000000f2'),
          'Skribentens egen rad lyfts inte');
select is((select last_message_preview from user_inbox_items
           where case_id = '00000000-0000-0000-0000-00000000ee01' and user_id = '00000000-0000-0000-0000-0000000000f1'),
          'Hej! Jag kan komma på måndag.', 'Förhandsvisning på raden');

-- Privat inlägg från Anna till Bo
update user_inbox_items set is_unread = false where case_id = '00000000-0000-0000-0000-00000000ee01';
select pg_temp.login('00000000-0000-0000-0000-0000000000f1');
select lives_ok($$ insert into case_events (case_id, content_text, visible_to_user_ids)
    values ('00000000-0000-0000-0000-00000000ee01', 'Bo, priset är 40 000.', array['00000000-0000-0000-0000-0000000000f2']::uuid[]) $$,
    'Privat inlägg');
select throws_ok($$ insert into case_events (case_id, content_text, visible_to_user_ids)
    values ('00000000-0000-0000-0000-00000000ee01', 'x', array['00000000-0000-0000-0000-0000000000f4']::uuid[]) $$,
    '42501', null, 'Privat inlägg bara till personer med åtkomst');
select pg_temp.logout();

select pg_temp.login('00000000-0000-0000-0000-0000000000f3');
select is((select count(*)::int from case_events where case_id = '00000000-0000-0000-0000-00000000ee01'), 1,
          'Gästen ser inte det privata inlägget');
select pg_temp.login('00000000-0000-0000-0000-0000000000f2');
select is((select count(*)::int from case_events where case_id = '00000000-0000-0000-0000-00000000ee01'), 2,
          'Mottagaren ser det privata inlägget');
select pg_temp.login('00000000-0000-0000-0000-0000000000f4');
select is((select count(*)::int from case_events where case_id = '00000000-0000-0000-0000-00000000ee01'), 0,
          'Den utan åtkomst ser ingenting');
select pg_temp.logout();

select ok((select not is_unread from user_inbox_items
           where case_id = '00000000-0000-0000-0000-00000000ee01' and user_id = '00000000-0000-0000-0000-0000000000f3'),
          'Privat inlägg lyfter inte den som inte får se det');
select ok((select is_unread from user_inbox_items
           where case_id = '00000000-0000-0000-0000-00000000ee01' and user_id = '00000000-0000-0000-0000-0000000000f2'),
          'Privat inlägg lyfter mottagaren');

-- Oföränderligt
select pg_temp.login('00000000-0000-0000-0000-0000000000f2');
select throws_ok($$ update case_events set content_text = 'ändrat' where case_id = '00000000-0000-0000-0000-00000000ee01' $$,
    '42501', null, 'Inlägg kan inte ändras');
select throws_ok($$ delete from case_events where case_id = '00000000-0000-0000-0000-00000000ee01' $$,
    '42501', null, 'Inlägg kan inte raderas');

-- Statusändring blir en händelse
select pg_temp.login('00000000-0000-0000-0000-0000000000f1');
update cases set status = 'resolved' where id = '00000000-0000-0000-0000-00000000ee01';
select is((select metadata ->> 'to' from case_events
           where case_id = '00000000-0000-0000-0000-00000000ee01' and event_type = 'status_change'),
          'resolved', 'Statusändring syns i tråden');
select pg_temp.logout();

-- Radering: innehållet sparas, personen anonymiseras
select erase_user('00000000-0000-0000-0000-0000000000f2');
delete from auth.users where id = '00000000-0000-0000-0000-0000000000f2';
select pg_temp.login('00000000-0000-0000-0000-0000000000f1');
select ok((select is_erased and display_name is null from case_people('00000000-0000-0000-0000-00000000ee01')
           where user_id = '00000000-0000-0000-0000-0000000000f2')
          and (select count(*) from case_events where actor_id = '00000000-0000-0000-0000-0000000000f2') = 1,
          'Raderad användare: inlägget finns kvar, namnet är borta');
select pg_temp.logout();

select * from finish();
