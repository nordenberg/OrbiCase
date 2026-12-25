-- Notifications (0028): what is queued, who receives it, when it is due, and that reading cancels it.

select plan(22);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin
    execute p_sql;
    return 'ok';
exception when others then
    return sqlerrm;
end $$;
grant execute on function pg_temp.try(text) to authenticated;
-- Recipients of the latest outbox row of a kind, as one sorted line of names.
create function pg_temp.recipients(p_kind text) returns text language sql security definer as $$
    select coalesce(string_agg(up.display_name, ',' order by up.display_name), '')
      from notification_recipients((select max(id) from notify_outbox where kind = p_kind
                                     and case_id = '00000000-0000-0000-0000-0000000c2001')) r
      join user_preferences up on up.user_id = r;
$$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000020a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@firma20.se', now(), '{"full_name":"A"}'),
  ('00000000-0000-0000-0000-0000000020b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@firma20.se', now(), '{"full_name":"B"}'),
  ('00000000-0000-0000-0000-0000000020c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c@firma20.se', now(), '{"full_name":"C"}'),
  ('00000000-0000-0000-0000-0000000020d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'd@firma20.se', now(), '{"full_name":"D"}');
insert into organizations (id, name, slug, locale) values ('00000000-0000-0000-0000-0000000020f1', 'Firma20', 'firma20-notify', 'en');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000020f1', '00000000-0000-0000-0000-0000000020a1', 'admin'),
  ('00000000-0000-0000-0000-0000000020f1', '00000000-0000-0000-0000-0000000020b1', 'member');

-- A owns K; B and D participate; C is an outsider.
select pg_temp.login('00000000-0000-0000-0000-0000000020a1');
insert into cases (id, owner_org_id, title, access_mode)
  values ('00000000-0000-0000-0000-0000000c2001', '00000000-0000-0000-0000-0000000020f1', 'K', 'owners');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c2001', '00000000-0000-0000-0000-0000000020b1', 'participant'),
  ('00000000-0000-0000-0000-0000000c2001', '00000000-0000-0000-0000-0000000020d1', 'participant');

-- ---------------------------------------------------------------------------
-- Queued, and to whom
-- ---------------------------------------------------------------------------
select pg_temp.logout();
select is((select count(*)::int from notify_outbox where kind = 'invited' and case_id = '00000000-0000-0000-0000-0000000c2001'), 2,
    'Adding B and D queues an invitation each – not one for A, who created the case');
select is(pg_temp.recipients('invited'), 'D', 'An invitation goes only to the person added');

select pg_temp.login('00000000-0000-0000-0000-0000000020a1');
select post_message('00000000-0000-0000-0000-0000000e2001', '00000000-0000-0000-0000-0000000c2001', 'Hej alla', null);
select pg_temp.logout();
select is((select count(*)::int from notify_outbox where kind = 'message' and event_id = '00000000-0000-0000-0000-0000000e2001'), 1,
    'A post queues one outbox row (the worker expands it)');
select pg_temp.login('00000000-0000-0000-0000-0000000020a1');
select is(pg_temp.recipients('message'), 'B,D', 'A post: everyone in the case except the writer; not the outsider');

select post_message('00000000-0000-0000-0000-0000000e2002', '00000000-0000-0000-0000-0000000c2001', 'Bara till B',
                    array['00000000-0000-0000-0000-0000000020b1'::uuid]);
select is(pg_temp.recipients('message'), 'B', 'A private post: only those it is sent to');

select pg_temp.login('00000000-0000-0000-0000-0000000020d1');
update user_preferences set notify_mode = 'off' where user_id = '00000000-0000-0000-0000-0000000020d1';
select is((select notify_mode from user_preferences where user_id = '00000000-0000-0000-0000-0000000020d1'), 'off',
    'Each person can change their own setting');
select pg_temp.login('00000000-0000-0000-0000-0000000020a1');
select post_message('00000000-0000-0000-0000-0000000e2003', '00000000-0000-0000-0000-0000000c2001', 'Igen', null);
select is(pg_temp.recipients('message'), 'B', 'Turned off: nothing to D');

update cases set assignee_id = '00000000-0000-0000-0000-0000000020b1' where id = '00000000-0000-0000-0000-0000000c2001';
select is(pg_temp.recipients('assigned'), 'B', 'Made assignee: B is told');
select pg_temp.logout();
select is((select actor_id from notify_outbox where kind = 'assigned' order by id desc limit 1),
    '00000000-0000-0000-0000-0000000020a1'::uuid, 'By whom');

select pg_temp.login('00000000-0000-0000-0000-0000000020b1');
select is(pg_temp.try($$ select count(*) from notify_outbox $$), 'permission denied for table notify_outbox', 'Clients cannot read the outbox');
select pg_temp.login('00000000-0000-0000-0000-0000000020a1');
update cases set assignee_id = '00000000-0000-0000-0000-0000000020a1' where id = '00000000-0000-0000-0000-0000000c2001';
select pg_temp.logout();
select is((select count(*)::int from notify_outbox where kind = 'assigned' and target_id = '00000000-0000-0000-0000-0000000020a1'), 0,
    'Making oneself the assignee is not news');

-- ---------------------------------------------------------------------------
-- Pending, due, cancelled by reading
-- ---------------------------------------------------------------------------
insert into notifications (user_id, case_id, kind, event_id, actor_id, created_at) values
  ('00000000-0000-0000-0000-0000000020b1', '00000000-0000-0000-0000-0000000c2001', 'message',
   '00000000-0000-0000-0000-0000000e2001', '00000000-0000-0000-0000-0000000020a1', now() - interval '11 minutes');
select ok('00000000-0000-0000-0000-0000000020b1'::uuid in (select notifications_due()), 'Batched: due 10 minutes after the oldest');
select ok('00000000-0000-0000-0000-0000000020b1'::uuid not in (select notifications_due(now() - interval '2 minutes')),
    'Not before');

select is(notification_due_at('daily', '2026-12-25 08:00 Europe/Stockholm'), '2026-12-26 07:00 Europe/Stockholm'::timestamptz,
    'Daily: after 07:00 waits for the next morning');
select is(notification_due_at('daily', '2026-12-25 06:30 Europe/Stockholm'), '2026-12-25 07:00 Europe/Stockholm'::timestamptz,
    'Daily: before 07:00 goes the same morning');
select is(notification_due_at('off', now()), null, 'Off: never');

update notifications set attempts = 1, last_attempt_at = now() where user_id = '00000000-0000-0000-0000-0000000020b1';
select ok('00000000-0000-0000-0000-0000000020b1'::uuid not in (select notifications_due()), 'A failed send waits before retrying');
update notifications set attempts = 0, last_attempt_at = null where user_id = '00000000-0000-0000-0000-0000000020b1';

select results_eq(
    $$ select kind, actor_name, preview, address from notification_digest('00000000-0000-0000-0000-0000000020b1') $$,
    $$ values ('message', 'A', 'Hej alla', 'b@firma20.se') $$,
    'The digest: what happened, by whom, the text and where to send it');
select is(user_locale('00000000-0000-0000-0000-0000000020b1'), 'en', 'Language: the organization''s default when no own choice');

select pg_temp.login('00000000-0000-0000-0000-0000000020b1');
update user_inbox_items set is_unread = false where case_id = '00000000-0000-0000-0000-0000000c2001';
select pg_temp.logout();
select is((select count(*)::int from notifications where user_id = '00000000-0000-0000-0000-0000000020b1'
             and skipped_at is not null), 1, 'Read in the app: the pending email is cancelled');

select pg_temp.login('00000000-0000-0000-0000-0000000020b1');
select isnt(pg_temp.try($$ select * from notification_digest('00000000-0000-0000-0000-0000000020a1') $$), 'ok',
    'Clients cannot call the worker''s functions');
select is(pg_temp.try($$ select count(*) from notifications $$), 'permission denied for table notifications',
    'Clients cannot read notifications');

select * from finish();
