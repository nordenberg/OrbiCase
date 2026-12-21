-- Ämnen och svar i tråden: en nivå, ärvd synlighet, löst, gör till underärende.

select plan(18);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'agge@x.se',  now(), '{"full_name":"Agge"}'),
  ('00000000-0000-0000-0000-0000000001b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'britt@x.se', now(), '{"full_name":"Britt"}'),
  ('00000000-0000-0000-0000-0000000001c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gast@x.se',  now(), '{"full_name":"Gäst"}');

select pg_temp.login('00000000-0000-0000-0000-0000000001a1');
insert into cases (id, title) values ('00000000-0000-0000-0000-0000000c0a01', 'Husbygge');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c0a01', '00000000-0000-0000-0000-0000000001b1', 'participant'),
  ('00000000-0000-0000-0000-0000000c0a01', '00000000-0000-0000-0000-0000000001c1', 'guest');

-- Ett ämne och ett privat ämne till Britt
insert into case_events (id, case_id, content_text)
    values ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000c0a01', 'Vilken färg på fasaden?');
insert into case_events (id, case_id, content_text, visible_to_user_ids)
    values ('00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-0000000c0a01', 'Britt, budgeten?',
            array['00000000-0000-0000-0000-0000000001b1']::uuid[]);
select is((select count(*)::int from case_topics where case_id = '00000000-0000-0000-0000-0000000c0a01'), 2,
          'Inlägg på toppnivå blir ämnen');

-- Britt svarar
select pg_temp.login('00000000-0000-0000-0000-0000000001b1');
select lives_ok($$ insert into case_events (id, case_id, parent_event_id, content_text)
    values ('00000000-0000-0000-0000-00000000e003', '00000000-0000-0000-0000-0000000c0a01',
            '00000000-0000-0000-0000-00000000e001', 'Grå!') $$, 'Svar på ämne');
select throws_ok($$ insert into case_events (case_id, parent_event_id, content_text)
    values ('00000000-0000-0000-0000-0000000c0a01', '00000000-0000-0000-0000-00000000e003', 'Svar på svar') $$,
    'P0001', 'Det går bara att svara på ett ämne (en nivå)', 'En nivå: inga svar på svar');
select lives_ok($$ insert into case_events (id, case_id, parent_event_id, content_text, visible_to_user_ids)
    values ('00000000-0000-0000-0000-00000000e004', '00000000-0000-0000-0000-0000000c0a01',
            '00000000-0000-0000-0000-00000000e002', '200 000', null) $$, 'Svar på privat ämne');
select pg_temp.logout();

select is((select reply_count from case_topics where topic_event_id = '00000000-0000-0000-0000-00000000e001'), 1,
          'Antal svar räknas');
select ok((select last_activity_at from case_topics where topic_event_id = '00000000-0000-0000-0000-00000000e001')
          >= (select created_at from case_events where id = '00000000-0000-0000-0000-00000000e003'),
          'Svaret flyttar upp ämnet');
select is((select array_agg(x order by x) from case_events, unnest(visible_to_user_ids) x where id = '00000000-0000-0000-0000-00000000e004'),
          array['00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000001b1']::uuid[],
          'Svar ärver ämnets synlighet + ämnets författare');

select pg_temp.login('00000000-0000-0000-0000-0000000001c1');
select is((select count(*)::int from case_topics where case_id = '00000000-0000-0000-0000-0000000c0a01'), 1,
          'Gästen ser inte det privata ämnet');
select throws_ok($$ insert into case_events (case_id, parent_event_id, content_text)
    values ('00000000-0000-0000-0000-0000000c0a01', '00000000-0000-0000-0000-00000000e002', 'Smyg') $$,
    'P0001', 'Ämnet finns inte i det här ärendet', 'Kan inte svara på ett ämne man inte ser');
select throws_ok($$ select set_topic_resolved('00000000-0000-0000-0000-00000000e001', true) $$,
    'P0001', null, 'Gäst som inte skrivit ämnet kan inte markera som löst');

-- Löst och öppnat igen
select pg_temp.login('00000000-0000-0000-0000-0000000001b1');
select lives_ok($$ select set_topic_resolved('00000000-0000-0000-0000-00000000e001', true) $$, 'Deltagare markerar som löst');
select pg_temp.logout();
select ok((select resolved_at is not null from case_topics where topic_event_id = '00000000-0000-0000-0000-00000000e001'),
          'Ämnet är löst');
select pg_temp.login('00000000-0000-0000-0000-0000000001a1');
insert into case_events (case_id, parent_event_id, content_text)
    values ('00000000-0000-0000-0000-0000000c0a01', '00000000-0000-0000-0000-00000000e001', 'Eller vit?');
select pg_temp.logout();
select ok((select resolved_at is null from case_topics where topic_event_id = '00000000-0000-0000-0000-00000000e001'),
          'Nytt svar öppnar ämnet igen');

-- Gör till underärende
select pg_temp.login('00000000-0000-0000-0000-0000000001a1');
select throws_ok($$ select topic_to_subcase('00000000-0000-0000-0000-00000000e002', 'Budget') $$,
    'P0001', 'Privata ämnen kan inte göras om till underärenden', 'Privat ämne kan inte göras om');
select lives_ok($$ select topic_to_subcase('00000000-0000-0000-0000-00000000e001', 'Välj fasadfärg') $$,
    'Ämne blir underärende');
select pg_temp.logout();

select is((select c.title from case_topics t join cases c on c.id = t.converted_case_id
           where t.topic_event_id = '00000000-0000-0000-0000-00000000e001'),
          'Välj fasadfärg', 'Ämnet länkar till underärendet');
select is((select c.parent_case_id from case_topics t join cases c on c.id = t.converted_case_id
           where t.topic_event_id = '00000000-0000-0000-0000-00000000e001'),
          '00000000-0000-0000-0000-0000000c0a01'::uuid, 'Underärendet ligger under ärendet');
select is((select e.content_text from case_topics t join case_events e
             on e.case_id = t.converted_case_id and e.event_type = 'topic_origin'
           where t.topic_event_id = '00000000-0000-0000-0000-00000000e001'),
          'Vilken färg på fasaden?', 'Underärendet börjar med ämnets text');

select * from finish();
