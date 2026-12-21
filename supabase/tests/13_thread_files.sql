-- Files in the thread (decision 2026-12-21).

select plan(20);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;
-- Upload a file for the thread as the signed-in user; returns its id.
create function pg_temp.upload(p_case uuid, p_name text) returns uuid language plpgsql as $$
declare r record;
begin
    select * into r from begin_upload(p_case, p_name, 'image/webp', 100, 'thread');
    insert into storage.objects (bucket_id, name, metadata) values ('files', r.storage_path, '{"size": 100}');
    perform finish_upload(r.file_id);
    return r.file_id;
end $$;
grant execute on function pg_temp.upload(uuid, text) to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000009a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@firma9.se', now(), '{"full_name":"A"}'),
  ('00000000-0000-0000-0000-0000000009b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@firma9.se', now(), '{"full_name":"B"}'),
  ('00000000-0000-0000-0000-0000000009c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c@firma9.se', now(), '{"full_name":"C"}');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000009f1', 'Firma9', 'firma9-tf');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000009f1', '00000000-0000-0000-0000-0000000009a1', 'admin');

select pg_temp.login('00000000-0000-0000-0000-0000000009a1');
insert into cases (id, owner_org_id, title, access_mode)
  values ('00000000-0000-0000-0000-0000000c0901', '00000000-0000-0000-0000-0000000009f1', 'Bugg', 'owners');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c0901', '00000000-0000-0000-0000-0000000009b1', 'participant'),
  ('00000000-0000-0000-0000-0000000c0901', '00000000-0000-0000-0000-0000000009c1', 'participant');

-- B pastes a screenshot while writing
select pg_temp.login('00000000-0000-0000-0000-0000000009b1');
create temp table f1 as select pg_temp.upload('00000000-0000-0000-0000-0000000c0901', 'skarm.webp') as id;
grant select on f1 to authenticated;
select is((select count(*)::int from case_files('00000000-0000-0000-0000-0000000c0901', true)), 0,
    'Before sending, the file is not in the case');
select is((select count(*)::int from storage.objects o join f1 on true
           where o.bucket_id = 'files' and o.name like '%' || f1.id || '%'), 1,
    'The writer sees their own pasted image before sending');
select pg_temp.login('00000000-0000-0000-0000-0000000009c1');
select is((select count(*)::int from storage.objects o join f1 on true
           where o.bucket_id = 'files' and o.name like '%' || f1.id || '%'), 0,
    'Others do not see it before it is sent');
select pg_temp.login('00000000-0000-0000-0000-0000000009b1');

select throws_ok($$ select post_message('00000000-0000-0000-0000-0000000ef901', '00000000-0000-0000-0000-0000000c0901', '  ', null) $$,
    'P0001', 'event_empty', 'An empty post without files is refused');
select lives_ok($$ select post_message('00000000-0000-0000-0000-0000000ef901', '00000000-0000-0000-0000-0000000c0901', '',
                                       null, null, array[(select id from f1)]) $$,
    'A post with only a screenshot is sent');
select is((select (metadata ->> 'files')::int from case_events where id = '00000000-0000-0000-0000-0000000ef901'), 1,
    'The post knows it has a file');
select results_eq($$ select (select count(*)::int from case_files('00000000-0000-0000-0000-0000000c0901')),
                            (select count(*)::int from case_files('00000000-0000-0000-0000-0000000c0901', true)) $$,
    $$ values (0, 1) $$, 'The thread file shows only with the checkbox');
select throws_ok($$ select post_message('00000000-0000-0000-0000-0000000ef902', '00000000-0000-0000-0000-0000000c0901', 'igen',
                                        null, null, array[(select id from f1)]) $$,
    'P0001', 'file_not_found', 'An attached file cannot be attached again');

-- Someone else's upload cannot be used
select pg_temp.login('00000000-0000-0000-0000-0000000009c1');
create temp table f2 as select pg_temp.upload('00000000-0000-0000-0000-0000000c0901', 'c.webp') as id;
grant select on f2 to authenticated;
select pg_temp.login('00000000-0000-0000-0000-0000000009b1');
select throws_ok($$ select post_message('00000000-0000-0000-0000-0000000ef903', '00000000-0000-0000-0000-0000000c0901', 'x',
                                        null, null, array[(select id from f2)]) $$,
    'P0001', 'file_not_found', 'Someone else''s upload cannot be attached');

-- A private post: its file is private too
create temp table f3 as select pg_temp.upload('00000000-0000-0000-0000-0000000c0901', 'privat.webp') as id;
grant select on f3 to authenticated;
select lives_ok($$ select post_message('00000000-0000-0000-0000-0000000ef904', '00000000-0000-0000-0000-0000000c0901', 'bara till A',
                                       array['00000000-0000-0000-0000-0000000009a1'::uuid], null, array[(select id from f3)]) $$,
    'A private post with a file');
select pg_temp.login('00000000-0000-0000-0000-0000000009c1');
select is((select count(*)::int from case_files('00000000-0000-0000-0000-0000000c0901', true) where file_name = 'privat.webp'), 0,
    'Someone outside the private post does not see its file');
select is((select count(*)::int from storage.objects o join f3 on true
           where o.bucket_id = 'files' and o.name like '%' || f3.id || '%'), 0,
    'Nor can they read it in Storage');
select pg_temp.login('00000000-0000-0000-0000-0000000009a1');
select is((select count(*)::int from case_files('00000000-0000-0000-0000-0000000c0901', true) where file_name = 'privat.webp'), 1,
    'The recipient sees it');

-- Deleting the post takes the file with it
select pg_temp.login('00000000-0000-0000-0000-0000000009b1');
select lives_ok($$ select delete_event('00000000-0000-0000-0000-0000000ef901') $$, 'The author deletes the post');
select pg_temp.logout();
select isnt((select marked_for_deletion_at from stored_files where id = (select id from f1)), null,
    'Its file is marked for deletion');

-- Rich text: the document is kept, editing adds an inline image (0019)
select pg_temp.login('00000000-0000-0000-0000-0000000009b1');
select lives_ok($$ select post_message('00000000-0000-0000-0000-0000000ef905', '00000000-0000-0000-0000-0000000c0901', 'Se här',
                                       null, null, '{}', '{"type":"doc","content":[]}'::jsonb) $$,
    'A rich-text post is sent');
select isnt((select content_json from case_events where id = '00000000-0000-0000-0000-0000000ef905'), null,
    'The document is stored');
create temp table f4 as select pg_temp.upload('00000000-0000-0000-0000-0000000c0901', 'inline.webp') as id;
grant select on f4 to authenticated;
select lives_ok($$ select edit_event('00000000-0000-0000-0000-0000000ef905', 'Se här (bild)',
                                     '{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb, array[(select id from f4)]) $$,
    'Editing adds an image');
select is((select count(*)::int from case_files('00000000-0000-0000-0000-0000000c0901', true) where event_id = '00000000-0000-0000-0000-0000000ef905'), 1,
    'The image belongs to the post');
select pg_temp.login('00000000-0000-0000-0000-0000000009c1');
select throws_ok($$ select edit_event('00000000-0000-0000-0000-0000000ef905', 'kapat') $$,
    'P0001', 'event_edit_forbidden', 'Others cannot edit it');

select * from finish();
