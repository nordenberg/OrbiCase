-- Live updates (0027): who may listen on which channel, and which nudges each change sends.

select plan(17);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;

-- Record nudges instead of sending them (rolled back with the rest of the file).
create table public.live_log_test (topic text, part text);
alter table public.live_log_test disable row level security; -- a test-only table (ensure_rls turns it on)
create or replace function public.live_send(p_topic text, p_part text)
returns void language sql security definer set search_path = public as $$
    insert into public.live_log_test values (p_topic, p_part);
$$;
-- What was sent since the last call, as one sorted line; starts a new transaction-local round.
create function pg_temp.sent() returns text language plpgsql as $$
declare r text;
begin
    select coalesce(string_agg(topic || ' ' || part, ', ' order by topic, part), '') into r
      from (select distinct topic, part from public.live_log_test) s;
    delete from public.live_log_test;
    perform set_config('orbicase.live_sent', '', true);
    return r;
end $$;
grant execute on function pg_temp.sent() to authenticated;
grant select, delete on public.live_log_test to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000019a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@firma19.se', now(), '{"full_name":"A"}'),
  ('00000000-0000-0000-0000-0000000019b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@firma19.se', now(), '{"full_name":"B"}'),
  ('00000000-0000-0000-0000-0000000019c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c@firma19.se', now(), '{"full_name":"C"}');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000019f1', 'Firma19', 'firma19-live');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000019f1', '00000000-0000-0000-0000-0000000019a1', 'admin');

-- A owns K with subcase S; B participates; C is an outsider.
select pg_temp.login('00000000-0000-0000-0000-0000000019a1');
insert into cases (id, owner_org_id, title, access_mode)
  values ('00000000-0000-0000-0000-0000000c1901', '00000000-0000-0000-0000-0000000019f1', 'K', 'owners');
insert into cases (id, owner_org_id, parent_case_id, title)
  values ('00000000-0000-0000-0000-0000000c1902', '00000000-0000-0000-0000-0000000019f1', '00000000-0000-0000-0000-0000000c1901', 'S');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c1901', '00000000-0000-0000-0000-0000000019b1', 'participant');
select pg_temp.sent();

-- ---------------------------------------------------------------------------
-- Listening
-- ---------------------------------------------------------------------------
select is(can_listen('user:00000000-0000-0000-0000-0000000019a1'), true, 'One may listen on one''s own inbox channel');
select is(can_listen('user:00000000-0000-0000-0000-0000000019b1'), false, 'Not on someone else''s');
select is(can_listen('case:00000000-0000-0000-0000-0000000c1901'), true, 'On a case one has access to');

select pg_temp.login('00000000-0000-0000-0000-0000000019c1');
select is(can_listen('case:00000000-0000-0000-0000-0000000c1901'), false, 'An outsider may not listen on the case');
select is(can_listen('case:not-a-uuid'), false, 'A malformed channel is refused, not an error');
select is(can_listen('room:00000000-0000-0000-0000-0000000c1901'), false, 'Unknown channel kinds are refused');

select pg_temp.logout();
select is(can_listen('user:00000000-0000-0000-0000-0000000019a1'), false, 'Nobody signed in: no channels');

select results_eq(
    $$ select cmd::text collate "default", roles::text collate "default" from pg_policies
       where schemaname = 'realtime' and tablename = 'messages' order by 1 $$,
    $$ values ('SELECT', '{authenticated}') $$,
    'Realtime: one read policy, no write policy – clients cannot send on these channels');
select ok((select qual like '%can_listen%' from pg_policies
           where schemaname = 'realtime' and policyname = 'Listen on own channels'),
    'The read policy goes through can_listen');
select is(has_function_privilege('authenticated', 'public.live_notify(text, text)', 'execute'), false,
    'Clients cannot send nudges themselves');

-- ---------------------------------------------------------------------------
-- What each change sends
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-0000000019a1');
select post_message('00000000-0000-0000-0000-0000000e1901', '00000000-0000-0000-0000-0000000c1901', 'Hej', null);
select is(pg_temp.sent(),
    'case:00000000-0000-0000-0000-0000000c1901 thread, user:00000000-0000-0000-0000-0000000019a1 inbox, user:00000000-0000-0000-0000-0000000019b1 inbox',
    'A post: the thread, and the inbox of each person in the case');

select post_message('00000000-0000-0000-0000-0000000e1902', '00000000-0000-0000-0000-0000000c1901', 'Bara B',
                    array['00000000-0000-0000-0000-0000000019b1'::uuid]);
select ok(pg_temp.sent() not like '%019c1%', 'Nothing goes to someone outside the case');

update cases set title = 'S2' where id = '00000000-0000-0000-0000-0000000c1902';
select ok(pg_temp.sent() like '%case:00000000-0000-0000-0000-0000000c1901 subcases%case:00000000-0000-0000-0000-0000000c1902 case%',
    'A subcase change: the case itself and the subcase list above it');

insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c1902', '00000000-0000-0000-0000-0000000019c1', 'guest');
select ok(pg_temp.sent() like '%case:00000000-0000-0000-0000-0000000c1902 people%', 'A new person: the people list');

select set_topic_resolved('00000000-0000-0000-0000-0000000e1901', true);
select ok(pg_temp.sent() like '%case:00000000-0000-0000-0000-0000000c1901 thread%', 'A topic marked resolved: the thread');

-- One nudge per channel and part, however many rows a statement touches.
update user_inbox_items set is_unread = true where user_id = '00000000-0000-0000-0000-0000000019a1';
select is((select count(*)::int from public.live_log_test), 1, 'Many rows, one nudge');
select pg_temp.sent();

-- Sends nothing for others' channels when nothing of theirs changed
update cases set remaining_minutes = 30 where id = '00000000-0000-0000-0000-0000000c1901';
select ok(pg_temp.sent() not like '%subcases%', 'A top-level case has no list above it to nudge');

select * from finish();
