-- Åtkomstreglerna i avsnitt 3.D, trädreglerna i 3.C och inkorgsraderna i 3.A.
-- Körs av `pnpm db:test` i en transaktion som rullas tillbaka.

select plan(41);

-- ----------------------------------------------------------------------------
-- Hjälpare: logga in som en användare (eller tillbaka till server/postgres)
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
-- Användare och en företagsorganisation
--   anna  – ägare i Firma
--   bertil – medlem i Firma
--   cecilia – extern, gäst i projektet
--   david – extern, medägare av projektet
-- ----------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'anna@firma.se',    now(), '{"full_name":"Anna"}'),
  ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bertil@firma.se',  now(), '{"full_name":"Bertil"}'),
  ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cecilia@kund.se',  now(), '{"full_name":"Cecilia"}'),
  ('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'david@partner.se', now(), '{"full_name":"David"}');

select is((select count(*)::int from organizations where org_type = 'personal'
           and id in (select org_id from organization_members where user_id::text like '00000000-0000-0000-0000-00000000000%')),
          4, 'Varje ny användare får en personlig arbetsyta');
select ok((select is_verified from user_identities where email = 'anna@firma.se'),
          'Bekräftad e-post blir verifierad identitet');

insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000000f1', 'Firma AB', 'firma');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000000a', 'owner'),
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000000b', 'member');

-- ----------------------------------------------------------------------------
-- Anna skapar ett projekt med underärenden
--   P (projekt)
--   ├── C1 inherit
--   ├── C2 org
--   │   └── C2a
--   └── C3 owners
--       └── G inherit
-- ----------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-00000000000a');

select lives_ok($$ insert into cases (id, owner_org_id, kind, title)
    values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000f1', 'project', 'Webbplats') $$,
    'Medlem skapar projekt på toppnivå');
select lives_ok($$ insert into cases (id, parent_case_id, title)
    values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a1', 'Design') $$,
    'Underärende med standardläge');
select lives_ok($$ insert into cases (id, parent_case_id, title, access_mode)
    values ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000a1', 'Budget', 'org') $$,
    'Underärende med läge org');
select lives_ok($$ insert into cases (id, parent_case_id, title)
    values ('00000000-0000-0000-0000-0000000000ca', '00000000-0000-0000-0000-0000000000c2', 'Offert') $$,
    'Underärende i två nivåer');
select lives_ok($$ insert into cases (id, parent_case_id, title, access_mode, child_access_default)
    values ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a1', 'Lönesättning', 'owners', 'inherit') $$,
    'Underärende med läge owners');
select lives_ok($$ insert into cases (id, parent_case_id, title)
    values ('00000000-0000-0000-0000-0000000000a9', '00000000-0000-0000-0000-0000000000c3', 'Anteckningar') $$,
    'Underärende under owners-ärende');

select pg_temp.logout();

select is((select owner_org_id from cases where id = '00000000-0000-0000-0000-0000000000c1'),
          '00000000-0000-0000-0000-0000000000f1'::uuid, 'Underärende ärver ägarorganisation');
select is((select ancestor_ids from cases where id = '00000000-0000-0000-0000-0000000000ca'),
          array['00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c2']::uuid[],
          'ancestor_ids: roten först, föräldern sist');
select is((select depth from cases where id = '00000000-0000-0000-0000-0000000000ca'), 2, 'depth räknas');
select is((select root_case_id from cases where id = '00000000-0000-0000-0000-0000000000ca'),
          '00000000-0000-0000-0000-0000000000a1'::uuid, 'root_case_id räknas');

-- Bara Anna är inblandad än så länge
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000a1'),
          'Medlem i organisationen ser inte ett projekt hen inte är med i');

-- Anna bjuder in Bertil (deltagare), Cecilia (gäst) och David (ägare)
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000b', 'participant'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000c', 'guest'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000d', 'owner');
select pg_temp.logout();

-- Regel 1 och 3: inherit
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000c1'), 'inherit: medlem ärver');
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000c1'), 'inherit: extern ärver');
-- org
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000c2'), 'org: medlem ärver');
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000c2'), 'org: extern ärver inte');
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000ca'), 'org: gäller hela underträdet');
-- owners
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000c3'), 'owners: inget arv');
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000a9'), 'owners: inget arv längre ned');
-- Regel 2: ägare ovanför ser alltid
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-0000000000c3'), 'Ägare ovanför ser owners-ärende');
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-0000000000a9'), 'Ägare ovanför ser hela underträdet');

-- Klicka ur
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
insert into case_access_exclusions (case_id, user_id) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000000b'),
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000000d');
select pg_temp.logout();
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000c1'), 'Urklickad förlorar åtkomst');
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000c1'), 'Andra behåller åtkomst');
select ok(pg_temp.sees('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-0000000000c1'), 'Ägare ovanför kan inte klickas ur');

-- RLS i praktiken
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
select is((select count(*)::int from cases), 3, 'Bertil ser via RLS: projektet, Budget och Offert');
select throws_ok($$ update cases set access_mode = 'owners' where id = '00000000-0000-0000-0000-0000000000c2' $$,
    'P0001', 'Bara ägare får ändra synlighet eller flytta ärendet', 'Deltagare får inte ändra synlighet');
select throws_ok($$ update cases set depth = 0 where id = '00000000-0000-0000-0000-0000000000c2' $$,
    '42501', null, 'Trädfälten kan inte skrivas av klienten');
select lives_ok($$ insert into cases (id, parent_case_id, title)
    values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000c2', 'Bertils ärende') $$,
    'Medlem skapar underärende');
select throws_ok($$ insert into cases (owner_org_id, title) values (
        (select o.id from organizations o join organization_members m on m.org_id = o.id
         where m.user_id = '00000000-0000-0000-0000-00000000000a' and o.org_type = 'personal'), 'x') $$,
    '42501', null, 'Kan inte skapa ärende i någon annans personliga arbetsyta');
select pg_temp.logout();

select pg_temp.login('00000000-0000-0000-0000-00000000000c');
select throws_ok($$ insert into cases (parent_case_id, title) values ('00000000-0000-0000-0000-0000000000c1', 'Gästens ärende') $$,
    '42501', null, 'Gäst får inte skapa ärenden i ägarorganisationen');
select throws_ok($$ insert into cases (owner_org_id, title) values ('00000000-0000-0000-0000-0000000000f1', 'x') $$,
    '42501', null, 'Extern får inte skapa ärende på toppnivå i organisationen');
select is((select count(*)::int from user_inbox_items), 1, 'Gästen har en inkorgsrad: bara projektet hen är direkt inblandad i');
select ok((select is_unread from user_inbox_items limit 1), 'Raden är oläst när någon annan bjöd in');
select pg_temp.logout();

-- Projektregler och flytt
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select throws_ok($$ insert into cases (parent_case_id, kind, title) values ('00000000-0000-0000-0000-0000000000c1', 'project', 'x') $$,
    'P0001', 'Ett projekt får bara ligga på toppnivå eller under ett annat projekt', 'Projekt får inte ligga under vanligt ärende');
select lives_ok($$ update cases set parent_case_id = '00000000-0000-0000-0000-0000000000c3' where id = '00000000-0000-0000-0000-0000000000c2' $$,
    'Ägare flyttar Budget in under Lönesättning');
select throws_ok($$ update cases set parent_case_id = '00000000-0000-0000-0000-0000000000ca' where id = '00000000-0000-0000-0000-0000000000c3' $$,
    'P0001', 'Ett ärende kan inte flyttas in under sig självt', 'Ingen cirkel i trädet');
select pg_temp.logout();

select is((select ancestor_ids from cases where id = '00000000-0000-0000-0000-0000000000ca'),
          array['00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c2']::uuid[],
          'Flytt räknar om underträdet');
select ok(not pg_temp.sees('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000ca'),
          'Efter flytt in under owners-ärende förlorar Bertil åtkomst');

-- Inkorg: projektsökväg följer rubrikbyte
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
update cases set title = 'Ny webbplats' where id = '00000000-0000-0000-0000-0000000000a1';
select is((select project_path from user_inbox_items where case_id = '00000000-0000-0000-0000-0000000000c1'),
          array['Ny webbplats'], 'project_path följer projektets nya rubrik');
select ok(not (select is_unread from user_inbox_items where case_id = '00000000-0000-0000-0000-0000000000a1'),
          'Egen rad är läst');
select pg_temp.logout();

select * from finish();
