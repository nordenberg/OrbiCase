-- One way into other users' inboxes (decision 2026-12-21): deliver_inbox() is the seam
-- for region sync and the worker. This guards that no new code writes around it.

select plan(4);

select results_eq(
    $$ select p.proname::text collate "default" from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.prosrc ~* '(insert\s+into|update|delete\s+from)\s+(public\.)?user_inbox_items'
       order by 1 $$,
    $$ values ('apply_inbox'::text), ('erase_user'::text), ('sync_inbox_rows'::text) $$,
    'Only apply_inbox (via deliver_inbox), sync_inbox_rows and erase_user (own data) write inbox rows');

select throws_ok($$ select apply_inbox(array[gen_random_uuid()], array[gen_random_uuid()], 'nonsense', '{}') $$,
    'P0001', 'unknown_inbox_delivery', 'Unknown delivery kinds are refused');

-- A participant whose account is in another region is skipped, not an error.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values ('00000000-0000-0000-0000-0000000006a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'agare@firma6.se', now(), '{"full_name":"Ägare"}');
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000006a1', 'role', 'authenticated')::text, true);
select set_config('role', 'authenticated', true);
insert into cases (id, title) values ('00000000-0000-0000-0000-0000000c0601', 'Leverans');
select set_config('role', 'postgres', true);

select lives_ok($$ insert into case_participants (case_id, user_id, role)
                   values ('00000000-0000-0000-0000-0000000c0601', '00000000-0000-0000-0000-0000000006ff', 'participant') $$,
    'A participant from another region does not break anything');
select is((select count(*)::int from user_inbox_items where user_id = '00000000-0000-0000-0000-0000000006ff'), 0,
    'No local inbox row is made for them (their home region gets it)');

select * from finish();
