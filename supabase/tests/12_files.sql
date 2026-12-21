-- Files on a case (3.F, decision 2026-12-21).

select plan(20);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;

-- agare owns the case, gast is a guest, utomstaende has no access
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'agare@firma8.se', now(), '{"full_name":"Ägare"}'),
  ('00000000-0000-0000-0000-0000000008b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gast@annan.se',   now(), '{"full_name":"Gäst"}'),
  ('00000000-0000-0000-0000-0000000008c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ute@annan.se',    now(), '{"full_name":"Ute"}');
insert into organizations (id, name, slug, storage_quota_gb) values ('00000000-0000-0000-0000-0000000008f1', 'Firma8', 'firma8-files', 1);
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000008f1', '00000000-0000-0000-0000-0000000008a1', 'admin');

select pg_temp.login('00000000-0000-0000-0000-0000000008a1');
insert into cases (id, owner_org_id, title, access_mode)
  values ('00000000-0000-0000-0000-0000000c0801', '00000000-0000-0000-0000-0000000008f1', 'Avtal', 'owners');
insert into case_participants (case_id, user_id, role)
  values ('00000000-0000-0000-0000-0000000c0801', '00000000-0000-0000-0000-0000000008b1', 'guest');

-- Validation and access
select pg_temp.login('00000000-0000-0000-0000-0000000008c1');
select throws_ok($$ select * from begin_upload('00000000-0000-0000-0000-0000000c0801', 'a.pdf', 'application/pdf', 100) $$,
    'P0001', 'case_not_found', 'Someone without access cannot upload');
select pg_temp.login('00000000-0000-0000-0000-0000000008b1');
select throws_ok($$ select * from begin_upload('00000000-0000-0000-0000-0000000c0801', 'stor.zip', 'application/zip', 26214401) $$,
    'P0001', 'file_too_large', 'Over 25 MB is refused');

-- The guest uploads
create temp table up as
  select * from begin_upload('00000000-0000-0000-0000-0000000c0801', 'Offert v2.PDF', 'application/pdf', 1234);
grant select on up to authenticated;
select matches((select storage_path from up), '^00000000-0000-0000-0000-0000000008f1/files/[0-9a-f-]{36}\.pdf$',
    'The path is under the organization, with a safe name');
select is((select count(*)::int from case_files('00000000-0000-0000-0000-0000000c0801')), 0,
    'Not listed before the upload is finished');
select throws_ok($$ select finish_upload((select file_id from up)) $$,
    'P0001', 'upload_missing', 'Finishing without an uploaded object is refused');

-- Storage: only the reserved path can be written
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('files', '00000000-0000-0000-0000-0000000008f1/files/annan.pdf', '{"size": 1}') $$,
    '42501', null, 'Writing anywhere else in the bucket is refused');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('files', (select storage_path from up), '{"size": 1200}') $$,
    'The reserved path can be written');
select lives_ok($$ select finish_upload((select file_id from up)) $$, 'The upload is finished');
select throws_ok($$ select finish_upload((select file_id from up)) $$,
    'P0001', 'upload_not_pending', 'Finishing twice is refused');
select is((select size_bytes from case_files('00000000-0000-0000-0000-0000000c0801')), 1200::bigint,
    'The size comes from the stored object');

-- Who sees it
select pg_temp.login('00000000-0000-0000-0000-0000000008a1');
select is((select file_name from case_files('00000000-0000-0000-0000-0000000c0801')), 'Offert v2.PDF',
    'The owner sees the file in the list');
select is((select count(*)::int from storage.objects where bucket_id = 'files' and name = (select storage_path from up)), 1,
    'The owner can read the stored object');
select is((select count(*)::int from case_events
           where case_id = '00000000-0000-0000-0000-0000000c0801' and event_type = 'file_added'), 1,
    'The thread says a file was added');
select is((select is_unread from user_inbox_items where case_id = '00000000-0000-0000-0000-0000000c0801'), true,
    'The owner''s inbox is lifted');
select throws_ok($$ select * from stored_files $$, '42501', null, 'The tables are not read directly');

select pg_temp.login('00000000-0000-0000-0000-0000000008c1');
select is((select count(*)::int from storage.objects where bucket_id = 'files'), 0,
    'Someone without access cannot read the object');

-- Thread files are hidden by default
select pg_temp.logout();
insert into case_events (id, case_id, actor_id, content_text)
  values ('00000000-0000-0000-0000-0000000ef801', '00000000-0000-0000-0000-0000000c0801', '00000000-0000-0000-0000-0000000008a1', 'Se bilaga');
insert into stored_files (id, org_id, storage_path, file_name, size_bytes, uploaded_by, status)
  values ('00000000-0000-0000-0000-0000000f0802', '00000000-0000-0000-0000-0000000008f1', 'x/files/t.png', 't.png', 10,
          '00000000-0000-0000-0000-0000000008a1', 'ready');
insert into case_attachments (case_id, file_id, source, event_id, added_by)
  values ('00000000-0000-0000-0000-0000000c0801', '00000000-0000-0000-0000-0000000f0802', 'thread',
          '00000000-0000-0000-0000-0000000ef801', '00000000-0000-0000-0000-0000000008a1');
select pg_temp.login('00000000-0000-0000-0000-0000000008b1');
select results_eq($$ select (select count(*)::int from case_files('00000000-0000-0000-0000-0000000c0801')),
                            (select count(*)::int from case_files('00000000-0000-0000-0000-0000000c0801', true)) $$,
    $$ values (1, 2) $$, 'The thread''s files show only when asked for');

-- Remove
select throws_ok($$ select remove_attachment('00000000-0000-0000-0000-0000000c0801', '00000000-0000-0000-0000-0000000f0802') $$,
    'P0001', 'file_remove_forbidden', 'Others'' files cannot be removed by a guest');
select lives_ok($$ select remove_attachment('00000000-0000-0000-0000-0000000c0801', (select file_id from up)) $$,
    'The uploader removes their file');
select pg_temp.logout();
select isnt((select marked_for_deletion_at from stored_files where id = (select file_id from up)), null,
    'The file is marked for deletion when no case points to it');

select * from finish();
