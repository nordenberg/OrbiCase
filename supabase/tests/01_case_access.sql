-- The access rules in section 3.D, the tree rules in 3.C and the inbox rows in 3.A.
-- Run by `pnpm db:test` in a transaction that is rolled back.
-- Sample data (titles, names) is Swedish on purpose: it is user content.

select plan(41);

-- ----------------------------------------------------------------------------
-- Helpers: sign in as a user (or back to server/postgres)
-- ----------------------------------------------------------------------------
create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true),
           set_config('request.jwt.claims', '', true);
$$;
create function pg_temp.sees(p_user uuid, p_case uuid) returns boolean language sql as $$
    select exists (select 1 from case_access where user_id = p_user and case_id = p_case);
$$;

-- ----------------------------------------------------------------------------
-- Users and a business organization
--   anna  – owner in Firma
--   bertil – member of Firma
--   cecilia – external, guest in the project
--   david – external, co-owner of the project
-- ----------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'anna@firma.se',    now(), '{"full_name":"Anna"}'),
  ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bertil@firma.se',  now(), '{"full_name":"Bertil"}'),
  ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cecilia@kund.se',  now(), '{"full_name":"Cecilia"}'),
  ('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'david@partner.se', now(), '{"full_name":"David"}');

select is((select count(*)::int from organizations where org_type = 'personal'
           and id in (select org_id from organization_members where user_id::text like '00000000-0000-0000-0000-00000000000%')),
          4, 'Every new user gets a personal workspace');
select ok((select is_verified from user_identities where email = 'anna@firma.se'),
          'A confirmed email becomes a verified identity');

insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000000f1', 'Firma AB', 'firma');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000000b', 'member');

-- ----------------------------------------------------------------------------
-- Anna creates a project with subcases
--   P (project)
--   ├── C1 inherit
--   ├── C2 org
--   │   └── C2a
--   └── C3 owners
--       └── G inherit
-- ----------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-00000000000a');

select lives_ok($$ insert into cases (id, owner_org_id, kind, title)
    values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000f1', 'project', 'Webbplats') $$,
    'A member creates a top-level project');
select lives_ok($$ insert into cases (id, parent_case_id, title)
    values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a1', 'Design') $$,
    'Subcase with default mode');
select lives_ok($$ insert into cases (id, parent_case_id, title, access_mode)
    values ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000a1', 'Budget', 'org') $$,
    'Subcase with mode org');
select lives_ok($$ insert into cases (id, parent_case_id, title)
    values ('00000000-0000-0000-0000-0000000000ca', '00000000-0000-0000-0000-0000000000c2', 'Offert') $$,
    'Subcase two levels down');
select lives_ok($$ insert into cases (id, parent_case_id, title, access_mode, child_access_default)
    values ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1', 'Lönesättning', 'owners', 'inherit') $$,
    'Subcase with mode owners');
select lives_ok($$ insert into cases (id, parent_case_id, title)
    values ('00000000-0000-0000-0000-0000000000a9', '00000000-0000-0000-0000-0000000000c3', 'Anteckningar') $$,
    'Subcase under an owners case');

select pg_temp.logout();

select is((select owner_org_id from cases where id = '00000000-0000-0000-0000-0000000000c1'),
          '00000000-0000-0000-0000-0000000000f1'::uuid, 'A subcase inherits the owner organization');
select is((select ancestor_ids from cases where id = '00000000-0000-0000-0000-0000000000ca'),
          array['00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c2']::uuid[],
          'ancestor_ids: root first, parent last');
select is((select depth from cases where id = '00000000-0000-0000-0000-0000000000ca'), 2, 'depth is computed');
select is((select root_case_id from cases where id = '00000000-0000-0000-0000-0000000000ca'),
          '00000000-0000-0000-0000-0000000000a1'::uuid, 'root_case_id is computed');

-- Only Anna is involved so far
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000a1'),
          'An org member does not see a project they are not part of');

-- Anna invites Bertil (participant), Cecilia (guest) and David (owner)
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000b', 'participant'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000c', 'guest'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000d', 'owner');
select pg_temp.logout();

-- Rules 1 and 3: inherit
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000c1'), 'inherit: member inherits');
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000c1'), 'inherit: external inherits');
-- org
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000c2'), 'org: member inherits');
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000c2'), 'org: external does not inherit');
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000ca'), 'org: applies to the whole subtree');
-- owners
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000c3'), 'owners: no inheritance');
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000a9'), 'owners: no inheritance further down');
-- Rule 2: owners above always see
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-0000000000c3'), 'An owner above sees an owners case');
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-0000000000a9'), 'An owner above sees the whole subtree');

-- Click out
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
insert into case_access_exclusions (case_id, user_id) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000000b'),
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000000d');
select pg_temp.logout();
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000c1'), 'A clicked-out user loses access');
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000c1'), 'Others keep access');
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-0000000000c1'), 'An owner above cannot be clicked out');

-- RLS in practice
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
select is((select count(*)::int from cases), 3, 'Bertil sees through RLS: the project, Budget and Offert');
select throws_ok($$ update cases set access_mode = 'owners' where id = '00000000-0000-0000-0000-0000000000c2' $$,
    'P0001', 'owner_only_visibility_or_move', 'A participant may not change visibility');
select throws_ok($$ update cases set depth = 0 where id = '00000000-0000-0000-0000-0000000000c2' $$,
    '42501', null, 'Tree fields cannot be written by the client');
select lives_ok($$ insert into cases (id, parent_case_id, title)
    values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000c2', 'Bertils ärende') $$,
    'A member creates a subcase');
select throws_ok($$ insert into cases (owner_org_id, title) values (
        (select o.id from organizations o join organization_members m on m.org_id = o.id
         where m.user_id = '00000000-0000-0000-0000-00000000000a' and o.org_type = 'personal'), 'x') $$,
    '42501', null, 'Cannot create a case in someone else''s personal workspace');
select pg_temp.logout();

select pg_temp.login('00000000-0000-0000-0000-00000000000c');
select throws_ok($$ insert into cases (parent_case_id, title) values ('00000000-0000-0000-0000-0000000000c1', 'Gästens ärende') $$,
    '42501', null, 'A guest may not create cases in the owner organization');
select throws_ok($$ insert into cases (owner_org_id, title) values ('00000000-0000-0000-0000-0000000000f1', 'x') $$,
    '42501', null, 'An external may not create a top-level case in the organization');
select is((select count(*)::int from user_inbox_items), 1, 'The guest has one inbox row: only the project they are directly involved in');
select ok((select is_unread from user_inbox_items limit 1), 'The row is unread when someone else invited');
select pg_temp.logout();

-- Project rules and moves
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select throws_ok($$ insert into cases (parent_case_id, kind, title) values ('00000000-0000-0000-0000-0000000000c1', 'project', 'x') $$,
    'P0001', 'project_must_be_top_or_under_project', 'A project may not sit under a plain case');
select lives_ok($$ update cases set parent_case_id = '00000000-0000-0000-0000-0000000000c3' where id = '00000000-0000-0000-0000-0000000000c2' $$,
    'An owner moves Budget under Lönesättning');
select throws_ok($$ update cases set parent_case_id = '00000000-0000-0000-0000-0000000000ca' where id = '00000000-0000-0000-0000-0000000000c3' $$,
    'P0001', 'case_move_into_itself', 'No cycle in the tree');
select pg_temp.logout();

select is((select ancestor_ids from cases where id = '00000000-0000-0000-0000-0000000000ca'),
          array['00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c2']::uuid[],
          'A move recomputes the subtree');
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000ca'),
          'After a move under an owners case Bertil loses access');

-- Inbox: the project path follows a title change
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
update cases set title = 'Ny webbplats' where id = '00000000-0000-0000-0000-0000000000a1';
select is((select project_path from user_inbox_items where case_id = '00000000-0000-0000-0000-0000000000c1'),
          array['Ny webbplats'], 'project_path follows the project''s new title');
select ok(not (select is_unread from user_inbox_items where case_id = '00000000-0000-0000-0000-0000000000a1'),
          'Own row is read');
select pg_temp.logout();

select * from finish();
