-- The thread one page at a time (hardening 2026-12-21).

select plan(7);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000015a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@firma15.se', now(), '{"full_name":"A"}'),
  ('00000000-0000-0000-0000-0000000015b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@firma15.se', now(), '{"full_name":"B"}'),
  ('00000000-0000-0000-0000-0000000015c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c@firma15.se', now(), '{"full_name":"C"}');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000015f1', 'Firma15', 'firma15-tp');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000015f1', '00000000-0000-0000-0000-0000000015a1', 'admin');

select pg_temp.login('00000000-0000-0000-0000-0000000015a1');
insert into cases (id, owner_org_id, title, access_mode)
  values ('00000000-0000-0000-0000-0000000c1501', '00000000-0000-0000-0000-0000000015f1', 'Tråd', 'owners');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c1501', '00000000-0000-0000-0000-0000000015b1', 'participant'),
  ('00000000-0000-0000-0000-0000000c1501', '00000000-0000-0000-0000-0000000015c1', 'participant');

select post_message('00000000-0000-0000-0000-0000000e1501', '00000000-0000-0000-0000-0000000c1501', 'T1', null);
select post_message('00000000-0000-0000-0000-0000000e1502', '00000000-0000-0000-0000-0000000c1501', 'T2', null);
select post_message('00000000-0000-0000-0000-0000000e1503', '00000000-0000-0000-0000-0000000c1501', 'T3', null);
select post_message('00000000-0000-0000-0000-0000000e1504', '00000000-0000-0000-0000-0000000c1501', 'svar på T1', null,
                    '00000000-0000-0000-0000-0000000e1501');
select post_message('00000000-0000-0000-0000-0000000e1505', '00000000-0000-0000-0000-0000000c1501', 'bara till B',
                    array['00000000-0000-0000-0000-0000000015b1'::uuid]);

-- Fixed times: P 15:00, T3 14:00, T1 13:00 (its reply), status 12:00, T2 11:00
select pg_temp.logout();
insert into case_events (id, case_id, event_type, metadata, created_at)
  values ('00000000-0000-0000-0000-0000000e1506', '00000000-0000-0000-0000-0000000c1501', 'status_change',
          '{"from":"open","to":"waiting"}', '2026-12-01 12:00+00');
update case_events set created_at = '2026-12-01 10:00+00' where id = '00000000-0000-0000-0000-0000000e1501';
update case_events set created_at = '2026-12-01 11:00+00' where id = '00000000-0000-0000-0000-0000000e1502';
update case_events set created_at = '2026-12-01 14:00+00' where id = '00000000-0000-0000-0000-0000000e1503';
update case_events set created_at = '2026-12-01 13:00+00' where id = '00000000-0000-0000-0000-0000000e1504';
update case_events set created_at = '2026-12-01 15:00+00' where id = '00000000-0000-0000-0000-0000000e1505';
update case_topics set last_activity_at = '2026-12-01 13:00+00' where topic_event_id = '00000000-0000-0000-0000-0000000e1501';
update case_topics set last_activity_at = '2026-12-01 11:00+00' where topic_event_id = '00000000-0000-0000-0000-0000000e1502';
update case_topics set last_activity_at = '2026-12-01 14:00+00' where topic_event_id = '00000000-0000-0000-0000-0000000e1503';
update case_topics set last_activity_at = '2026-12-01 15:00+00' where topic_event_id = '00000000-0000-0000-0000-0000000e1505';

-- C is not in the private topic
select pg_temp.login('00000000-0000-0000-0000-0000000015c1');
select results_eq($$ select content_text from thread_page('00000000-0000-0000-0000-0000000c1501', 2) where item_at is not null order by item_at desc $$,
    $$ values ('T3'), ('T1') $$, 'The first page: the two items with the latest activity');
select is((select count(*)::int from thread_page('00000000-0000-0000-0000-0000000c1501', 2) where item_at is null), 1,
    'The page brings the replies of its topics');
select is((select reply_count from thread_page('00000000-0000-0000-0000-0000000c1501', 2)
           where id = '00000000-0000-0000-0000-0000000e1501'), 1, 'And the topic summary');
select results_eq($$ select event_type from thread_page('00000000-0000-0000-0000-0000000c1501', 2,
                        '2026-12-01 13:00+00', '00000000-0000-0000-0000-0000000e1501') where item_at is not null order by item_at desc $$,
    $$ values ('status_change'), ('message') $$, 'The next page continues after the cursor');
select is((select count(*)::int from thread_page('00000000-0000-0000-0000-0000000c1501', 100)
           where id = '00000000-0000-0000-0000-0000000e1505'), 0, 'A private topic stays hidden from others');

select pg_temp.login('00000000-0000-0000-0000-0000000015b1');
select is((select content_text from thread_page('00000000-0000-0000-0000-0000000c1501', 1) where item_at is not null),
    'bara till B', 'The recipient gets it first');

-- Someone outside the case gets nothing
select pg_temp.logout();
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
values ('00000000-0000-0000-0000-0000000015d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'd@annan.se', now());
select pg_temp.login('00000000-0000-0000-0000-0000000015d1');
select is((select count(*)::int from thread_page('00000000-0000-0000-0000-0000000c1501', 100)), 0,
    'Outside the case: an empty thread');

select * from finish();
