-- Access matrix (hardening 2026-12-21): one realistic case, seven people in different roles,
-- and for each of them exactly what they see – and what they cannot do. Complements the
-- per-feature tests; a change in who sees what shows up here as one changed line.
--
-- Firma F: Adam (admin, not in the case), Maja (member, not in the case), Olle (member, owner of K).
-- Firma G: Ute (admin of another organization – an outsider).
-- K (top level): owner Olle, participant Pia, guest Gus (invited).
--   S – inherits (everyone in K)          H – owners only (Olle)
--   X – inherits, but Gus is clicked out
-- Thread in K: public topic T (Pia), private topic P from Olle to Pia with a file, reply R (Pia) in P.
-- Files: plan.pdf on the case, privat.webp in P. Gus reports T.

select plan(19);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;
-- Run a statement as the signed-in user; 'ok' or the error.
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin
    execute p_sql;
    return 'ok';
exception when others then
    return sqlerrm;
end $$;
-- Upload a file as the signed-in user; returns its id.
create function pg_temp.upload(p_case uuid, p_name text, p_mime text, p_source text) returns uuid language plpgsql as $$
declare r record;
begin
    select * into r from begin_upload(p_case, p_name, p_mime, 100, p_source);
    insert into storage.objects (bucket_id, name, metadata) values ('files', r.storage_path, '{"size": 100}');
    perform finish_upload(r.file_id);
    return r.file_id;
end $$;
create function pg_temp.file_count() returns text language plpgsql as $$
begin
    return (select count(*) from case_files('00000000-0000-0000-0000-0000000c1801', true))::text;
exception when others then
    return sqlerrm;
end $$;
-- What the signed-in user sees of the fixture, as one line.
create function pg_temp.view() returns text language sql as $$
    select format('cases:%s messages:%s topics:%s people:%s files:%s storage:%s others_inbox:%s org_members:%s audit:%s reports:%s live:%s others_live:%s found:%s/%s',
        (select count(*) from cases where title like 'M-%'),
        (select count(*) from case_events where event_type = 'message' and case_id = '00000000-0000-0000-0000-0000000c1801'),
        (select count(*) from case_topics where case_id = '00000000-0000-0000-0000-0000000c1801'),
        (select count(*) from case_participants where case_id = '00000000-0000-0000-0000-0000000c1801'),
        pg_temp.file_count(),
        (select count(*) from storage.objects where bucket_id = 'files' and name like '00000000-0000-0000-0000-0000000018f1/%'),
        (select count(*) from user_inbox_items where user_id <> (select auth.uid())),
        (select count(*) from organization_members where org_id = '00000000-0000-0000-0000-0000000018f1'),
        (select case when exists (select 1 from audit_log where org_id = '00000000-0000-0000-0000-0000000018f1') then 'yes' else 'no' end),
        (select count(*) from event_reports where case_id = '00000000-0000-0000-0000-0000000c1801'),
        -- Live channels: checked against fixed ids, not through the tables (RLS would hide them anyway)
        (select count(*) from (values ('00000000-0000-0000-0000-0000000c1801'::uuid), ('00000000-0000-0000-0000-0000000c1802'),
             ('00000000-0000-0000-0000-0000000c1803'), ('00000000-0000-0000-0000-0000000c1804')) v(id) where can_listen('case:' || v.id)),
        (select count(*) from (values ('00000000-0000-0000-0000-0000000018a1'::uuid), ('00000000-0000-0000-0000-0000000018a2'::uuid), ('00000000-0000-0000-0000-0000000018a3'::uuid), ('00000000-0000-0000-0000-0000000018b1'::uuid), ('00000000-0000-0000-0000-0000000018b2'::uuid), ('00000000-0000-0000-0000-0000000018c1'::uuid)) u(id)
          where u.id <> (select auth.uid()) and can_listen('user:' || u.id)),
        -- Search finds exactly what one can read: the four cases by title, the three posts by a word each
        (select count(*) from unnest(array['M-K', 'M-S', 'M-H', 'M-X']) q, search_cases(q) s where s.title = q),
        (select count(*) from unnest(array['bara', 'offentlig', 'svar']) q, search_posts(q) s
          where s.case_id = '00000000-0000-0000-0000-0000000c1801'));
$$;
grant execute on function pg_temp.try(text), pg_temp.upload(uuid, text, text, text), pg_temp.view(), pg_temp.file_count()
    to authenticated, anon;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000018a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'adam@firmaf.se', now(), '{"full_name":"Adam"}'),
  ('00000000-0000-0000-0000-0000000018a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'maja@firmaf.se', now(), '{"full_name":"Maja"}'),
  ('00000000-0000-0000-0000-0000000018a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'olle@firmaf.se', now(), '{"full_name":"Olle"}'),
  ('00000000-0000-0000-0000-0000000018b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pia@kund.se',    now(), '{"full_name":"Pia"}'),
  ('00000000-0000-0000-0000-0000000018b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gus@gast.se',    now(), '{"full_name":"Gus"}'),
  ('00000000-0000-0000-0000-0000000018c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ute@firmag.se',  now(), '{"full_name":"Ute"}');
insert into organizations (id, name, slug) values
  ('00000000-0000-0000-0000-0000000018f1', 'Firma F', 'firma-f-matrix'),
  ('00000000-0000-0000-0000-0000000018f2', 'Firma G', 'firma-g-matrix');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000018f1', '00000000-0000-0000-0000-0000000018a1', 'admin'),
  ('00000000-0000-0000-0000-0000000018f1', '00000000-0000-0000-0000-0000000018a2', 'member'),
  ('00000000-0000-0000-0000-0000000018f1', '00000000-0000-0000-0000-0000000018a3', 'member'),
  ('00000000-0000-0000-0000-0000000018f2', '00000000-0000-0000-0000-0000000018c1', 'admin');

-- Olle builds the case
select pg_temp.login('00000000-0000-0000-0000-0000000018a3');
insert into cases (id, owner_org_id, title) values
  ('00000000-0000-0000-0000-0000000c1801', '00000000-0000-0000-0000-0000000018f1', 'M-K');
select invite_to_case('00000000-0000-0000-0000-0000000c1801', 'pia@kund.se', 'participant');
select invite_to_case('00000000-0000-0000-0000-0000000c1801', 'gus@gast.se', 'guest');
insert into cases (id, owner_org_id, parent_case_id, title, access_mode) values
  ('00000000-0000-0000-0000-0000000c1802', '00000000-0000-0000-0000-0000000018f1', '00000000-0000-0000-0000-0000000c1801', 'M-S', 'inherit'),
  ('00000000-0000-0000-0000-0000000c1803', '00000000-0000-0000-0000-0000000018f1', '00000000-0000-0000-0000-0000000c1801', 'M-H', 'owners'),
  ('00000000-0000-0000-0000-0000000c1804', '00000000-0000-0000-0000-0000000018f1', '00000000-0000-0000-0000-0000000c1801', 'M-X', 'inherit');
insert into case_access_exclusions (case_id, user_id) values
  ('00000000-0000-0000-0000-0000000c1804', '00000000-0000-0000-0000-0000000018b2');
select pg_temp.upload('00000000-0000-0000-0000-0000000c1801', 'plan.pdf', 'application/pdf', 'case');
create temp table priv_file as
  select pg_temp.upload('00000000-0000-0000-0000-0000000c1801', 'privat.webp', 'image/webp', 'thread') as id;
grant select on priv_file to authenticated;
select post_message('00000000-0000-0000-0000-0000000e1802', '00000000-0000-0000-0000-0000000c1801', 'P: bara till Pia',
                    array['00000000-0000-0000-0000-0000000018b1'::uuid], null, array[(select id from priv_file)]);

select pg_temp.login('00000000-0000-0000-0000-0000000018b1');
select post_message('00000000-0000-0000-0000-0000000e1801', '00000000-0000-0000-0000-0000000c1801', 'T: offentlig', null);
select post_message('00000000-0000-0000-0000-0000000e1803', '00000000-0000-0000-0000-0000000c1801', 'R: svar i P', null,
                    '00000000-0000-0000-0000-0000000e1802');

select pg_temp.login('00000000-0000-0000-0000-0000000018b2');
select report_event('00000000-0000-0000-0000-0000000e1801', 'Olämpligt');

-- ---------------------------------------------------------------------------
-- What each person sees
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-0000000018a3');
select is(pg_temp.view(), 'cases:4 messages:3 topics:2 people:3 files:2 storage:2 others_inbox:0 org_members:3 audit:no reports:0 live:4 others_live:0 found:4/3',
    'Olle (owner): the whole tree, both topics and both files');

select pg_temp.login('00000000-0000-0000-0000-0000000018b1');
select is(pg_temp.view(), 'cases:3 messages:3 topics:2 people:3 files:2 storage:2 others_inbox:0 org_members:0 audit:no reports:0 live:3 others_live:0 found:3/3',
    'Pia (participant): not the owners-only subcase; the private topic sent to her');

select pg_temp.login('00000000-0000-0000-0000-0000000018b2');
select is(pg_temp.view(), 'cases:2 messages:1 topics:1 people:3 files:1 storage:1 others_inbox:0 org_members:0 audit:no reports:1 live:2 others_live:0 found:2/1',
    'Gus (guest): not H, not X where he is clicked out, not the private topic or its file; his own report');

select pg_temp.login('00000000-0000-0000-0000-0000000018a2');
select is(pg_temp.view(), 'cases:0 messages:0 topics:0 people:0 files:0 storage:0 others_inbox:0 org_members:3 audit:no reports:0 live:0 others_live:0 found:0/0',
    'Maja (colleague, not in the case): nothing of the case');

select pg_temp.login('00000000-0000-0000-0000-0000000018a1');
select is(pg_temp.view(), 'cases:0 messages:0 topics:0 people:0 files:0 storage:0 others_inbox:0 org_members:3 audit:yes reports:1 live:0 others_live:0 found:0/0',
    'Adam (org admin, not in the case): no content – only the audit log and the report');

select pg_temp.login('00000000-0000-0000-0000-0000000018c1');
select is(pg_temp.view(), 'cases:0 messages:0 topics:0 people:0 files:0 storage:0 others_inbox:0 org_members:0 audit:no reports:0 live:0 others_live:0 found:0/0',
    'Ute (another organization): nothing at all');

-- ---------------------------------------------------------------------------
-- What they cannot do
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-0000000018b1');
select pg_temp.try($$ update cases set access_mode = 'org' where id = '00000000-0000-0000-0000-0000000c1801' $$);
select pg_temp.try($$ delete from cases where id = '00000000-0000-0000-0000-0000000c1801' $$);
select pg_temp.try($$ update user_inbox_items set is_unread = false where user_id = '00000000-0000-0000-0000-0000000018a3' $$);
select isnt(pg_temp.try($$ insert into user_inbox_items (user_id, case_origin, case_id, my_role, owner_org_id, case_status)
                           values ('00000000-0000-0000-0000-0000000018a3', 'x', gen_random_uuid(), 'owner', gen_random_uuid(), 'open') $$),
    'ok', 'Pia cannot write in someone else''s inbox');
select isnt(pg_temp.try($$ select invite_to_case('00000000-0000-0000-0000-0000000c1801', 'ute@firmag.se', 'guest') $$),
    'ok', 'Pia (not owner) cannot invite');

select pg_temp.login('00000000-0000-0000-0000-0000000018b2');
select pg_temp.try($$ update cases set title = 'M-hijacked' where id = '00000000-0000-0000-0000-0000000c1801' $$);
select isnt(pg_temp.try($$ select post_message(gen_random_uuid(), '00000000-0000-0000-0000-0000000c1803', 'in i H', null) $$),
    'ok', 'Gus cannot post in a subcase he has no access to');
select pg_temp.try($$ delete from case_access_exclusions where case_id = '00000000-0000-0000-0000-0000000c1804' $$);

select pg_temp.login('00000000-0000-0000-0000-0000000018a2');
select pg_temp.try($$ insert into case_participants (case_id, user_id, role)
                      values ('00000000-0000-0000-0000-0000000c1801', '00000000-0000-0000-0000-0000000018a2', 'owner') $$);

select pg_temp.login('00000000-0000-0000-0000-0000000018c1');
select isnt(pg_temp.try($$ select post_message(gen_random_uuid(), '00000000-0000-0000-0000-0000000c1801', 'hej', null) $$),
    'ok', 'Ute cannot post in a case she is not in');
select isnt(pg_temp.try($$ select remove_participant('00000000-0000-0000-0000-0000000c1801', '00000000-0000-0000-0000-0000000018b1') $$),
    'ok', 'Ute cannot remove people from it');

-- Anonymous visitors reach nothing
select pg_temp.logout();
set local role anon;
select isnt(pg_temp.try($$ select 1 from cases limit 1 $$), 'ok', 'anon cannot read cases');
select isnt(pg_temp.try($$ select has_case_access('00000000-0000-0000-0000-0000000c1801') $$), 'ok', 'anon cannot call functions');
reset role;

-- The attempts above changed nothing
select pg_temp.logout();
select results_eq(
    $$ select title collate "default", access_mode collate "default" from cases where id = '00000000-0000-0000-0000-0000000c1801' $$,
    $$ values ('M-K', 'inherit') $$, 'K is unchanged and still exists (Pia, Gus)');
-- Pia's posts made Olle's row unread; her attempt to mark it read must not have touched it.
select is((select count(*)::int from user_inbox_items where user_id = '00000000-0000-0000-0000-0000000018a3' and is_unread), 1,
    'Olle''s inbox is unchanged (Pia)');
select results_eq(
    $$ select (select count(*)::int from case_access_exclusions where case_id = '00000000-0000-0000-0000-0000000c1804'),
              (select count(*)::int from case_participants where case_id = '00000000-0000-0000-0000-0000000c1801'
                                                             and user_id = '00000000-0000-0000-0000-0000000018a2') $$,
    $$ values (1, 0) $$, 'Gus is still clicked out of X, and Maja did not make herself owner of K');

-- Team planning (0036): an admin of an organization with planning sees a case's metadata – never its content.
select pg_temp.login('00000000-0000-0000-0000-0000000018a1');
select is(pg_temp.try($q$ select * from team_case('00000000-0000-0000-0000-0000000018f1', '00000000-0000-0000-0000-0000000c1801') $q$),
    'planning_not_included', 'Adam: no team planning without a paid plan');
select pg_temp.logout();
update organizations set plan_tier = 'growth' where id = '00000000-0000-0000-0000-0000000018f1';
select pg_temp.login('00000000-0000-0000-0000-0000000018a1');
select is((select title || ' ' || has_access from team_case('00000000-0000-0000-0000-0000000018f1', '00000000-0000-0000-0000-0000000c1801'))
          || ' / ' || pg_temp.view(),
    'M-K false / cases:0 messages:0 topics:0 people:0 files:0 storage:0 others_inbox:0 org_members:3 audit:yes reports:1 live:0 others_live:0 found:0/0',
    'Adam with planning: the title and metadata from team planning, still no content');
select pg_temp.login('00000000-0000-0000-0000-0000000018c1');
select is(pg_temp.try($q$ select * from team_case('00000000-0000-0000-0000-0000000018f1', '00000000-0000-0000-0000-0000000c1801') $q$),
    'forbidden', 'Ute: not another organization''s cases');

select * from finish();
