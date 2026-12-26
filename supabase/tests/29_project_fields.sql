-- Project fields (0042): defined on a project by its owners or the organization's admin, inherited
-- by everything below, values checked against the type; company plans only.

select plan(23);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin
    execute p_sql;
    return 'ok';
exception when others then
    return sqlerrm;
end $$;
grant execute on function pg_temp.try(text) to authenticated;
create temp table k (label text primary key, key text);
grant all on k to authenticated;
-- The key of a field by its label, as the case sees it.
create function pg_temp.key(p_label text) returns text language sql as $$
    select x ->> 'key' from jsonb_array_elements(case_fields('00000000-0000-0000-0000-0000000c2903')) x where x ->> 'label' = p_label;
$$;
grant execute on function pg_temp.key(text) to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000029a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ann@p29.se', now(), '{"full_name":"Ann"}'),
  ('00000000-0000-0000-0000-0000000029b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kim@p29.se', now(), '{"full_name":"Kim"}'),
  ('00000000-0000-0000-0000-0000000029c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'lo@p29.se', now(), '{"full_name":"Lo"}'),
  ('00000000-0000-0000-0000-0000000029d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'x@x29.se', now(), '{"full_name":"X"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000029f1', 'P29', 'p29', 'growth'),
  ('00000000-0000-0000-0000-0000000029f2', 'Gratis29', 'gratis29', 'free');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000029f1', '00000000-0000-0000-0000-0000000029a1', 'admin'),
  ('00000000-0000-0000-0000-0000000029f1', '00000000-0000-0000-0000-0000000029b1', 'member'),
  ('00000000-0000-0000-0000-0000000029f1', '00000000-0000-0000-0000-0000000029c1', 'member'),
  ('00000000-0000-0000-0000-0000000029f2', '00000000-0000-0000-0000-0000000029b1', 'member');
-- Kim's project P with subproject SP and a case C for Lo; a project in a free organization.
insert into cases (id, owner_org_id, parent_case_id, title, kind, access_mode, assignee_id, created_by) values
  ('00000000-0000-0000-0000-0000000c2901', '00000000-0000-0000-0000-0000000029f1', null, 'P', 'case', 'owners', null, '00000000-0000-0000-0000-0000000029b1');
insert into cases (id, owner_org_id, parent_case_id, title, kind, access_mode, assignee_id, created_by) values
  ('00000000-0000-0000-0000-0000000c2902', '00000000-0000-0000-0000-0000000029f1', '00000000-0000-0000-0000-0000000c2901', 'SP', 'case', 'inherit', null, '00000000-0000-0000-0000-0000000029b1');
insert into cases (id, owner_org_id, parent_case_id, title, kind, access_mode, assignee_id, created_by) values
  ('00000000-0000-0000-0000-0000000c2903', '00000000-0000-0000-0000-0000000029f1', '00000000-0000-0000-0000-0000000c2902', 'C', 'case', 'inherit',
   '00000000-0000-0000-0000-0000000029c1', '00000000-0000-0000-0000-0000000029b1'),
  ('00000000-0000-0000-0000-0000000c2904', '00000000-0000-0000-0000-0000000029f2', null, 'Fri', 'case', 'owners', null, '00000000-0000-0000-0000-0000000029b1');

select pg_temp.login('00000000-0000-0000-0000-0000000029c1');
select is(pg_temp.try($$ select set_project_fields('00000000-0000-0000-0000-0000000c2901', '[{"label":"X","type":"text"}]') $$), 'forbidden',
    'A participant does not define the fields');

select pg_temp.login('00000000-0000-0000-0000-0000000029b1');
select is(pg_temp.try($$ select set_project_fields('00000000-0000-0000-0000-0000000c2901',
    '[{"label":"Kund","type":"text"},{"label":"Belopp","type":"number","unit":"kr"},{"label":"Miljö","type":"choice","options":["Test","Prod"]},{"label":"Start","type":"date"}]') $$),
    'ok', 'The owner defines the project''s fields');
select is(pg_temp.try($$ select set_project_fields('00000000-0000-0000-0000-0000000c2902', '[{"label":"Granskare","type":"person"},{"label":"granskare","type":"text"}]') $$),
    'field_label_taken', 'Not two fields with the same name');
select is(pg_temp.try($$ select set_project_fields('00000000-0000-0000-0000-0000000c2902', '[{"label":"Granskare","type":"person"},{"label":"Klar","type":"boolean"}]') $$),
    'ok', 'A subproject adds its own');
select is(pg_temp.try($$ select set_project_fields('00000000-0000-0000-0000-0000000c2904', '[{"label":"X","type":"text"}]') $$), 'plan_required',
    'Only in the company plans');

select is((select string_agg(x ->> 'label', ' ') from jsonb_array_elements(case_fields('00000000-0000-0000-0000-0000000c2902')) x),
    'Kund Belopp Miljö Start Granskare Klar', 'A case''s own fields apply to itself too (0043)');
select is((select string_agg(x ->> 'label', ' ') from jsonb_array_elements(project_fields('00000000-0000-0000-0000-0000000c2902') -> 'inherited') x),
    'Kund Belopp Miljö Start', 'Inherited are only the fields from above');

select pg_temp.login('00000000-0000-0000-0000-0000000029c1');
select is((select string_agg(x ->> 'label', ' ') from jsonb_array_elements(case_fields('00000000-0000-0000-0000-0000000c2903')) x),
    'Kund Belopp Miljö Start Granskare Klar', 'A case has the fields of every project above it, from the top down');
select is(pg_temp.try(format($$ select set_case_field('00000000-0000-0000-0000-0000000c2903', %L, '1200') $$, pg_temp.key('Belopp'))), 'ok', 'A number');
select is(pg_temp.try(format($$ select set_case_field('00000000-0000-0000-0000-0000000c2903', %L, '"mycket"') $$, pg_temp.key('Belopp'))), 'invalid',
    'Not text in a number');
select is(pg_temp.try(format($$ select set_case_field('00000000-0000-0000-0000-0000000c2903', %L, '"Prod"') $$, pg_temp.key('Miljö')))
          || ' ' || pg_temp.try(format($$ select set_case_field('00000000-0000-0000-0000-0000000c2903', %L, '"Dev"') $$, pg_temp.key('Miljö'))),
    'ok invalid', 'A choice only from the list');
select is(pg_temp.try(format($$ select set_case_field('00000000-0000-0000-0000-0000000c2903', %L, '"2026-02-30"') $$, pg_temp.key('Start'))), 'invalid',
    'A real date');
select is(pg_temp.try(format($$ select set_case_field('00000000-0000-0000-0000-0000000c2903', %L, '"00000000-0000-0000-0000-0000000029b1"') $$, pg_temp.key('Granskare')))
          || ' ' || pg_temp.try(format($$ select set_case_field('00000000-0000-0000-0000-0000000c2903', %L, '"00000000-0000-0000-0000-0000000029d1"') $$, pg_temp.key('Granskare'))),
    'ok invalid', 'A person with access to the case, not anyone');
select is(pg_temp.try(format($$ select set_case_field('00000000-0000-0000-0000-0000000c2903', %L, 'true') $$, pg_temp.key('Klar'))), 'ok', 'Yes/no');
select is(pg_temp.try($$ update cases set custom_fields = '{"x": 1}' where id = '00000000-0000-0000-0000-0000000c2903' $$),
    'permission denied for table cases', 'Values only through the check');

-- Renaming keeps the values; the type is locked.
select pg_temp.login('00000000-0000-0000-0000-0000000029b1');
insert into k select x ->> 'label', x ->> 'key' from jsonb_array_elements((project_fields('00000000-0000-0000-0000-0000000c2901')) -> 'own') x;
select is(pg_temp.try(format($$ select set_project_fields('00000000-0000-0000-0000-0000000c2901', %L) $$,
    jsonb_build_array(jsonb_build_object('key', (select key from k where label = 'Belopp'), 'label', 'Belopp', 'type', 'text')))),
    'field_type_locked', 'A field''s type cannot change');
select is(pg_temp.try(format($$ select set_project_fields('00000000-0000-0000-0000-0000000c2901', %L) $$,
    jsonb_build_array(jsonb_build_object('key', (select key from k where label = 'Belopp'), 'label', 'Pris', 'type', 'number', 'unit', 'kr'),
                      jsonb_build_object('key', (select key from k where label = 'Miljö'), 'label', 'Miljö', 'type', 'choice', 'options', '["Test","Prod"]'::jsonb)))),
    'ok', 'Renaming a field and removing others');
select pg_temp.login('00000000-0000-0000-0000-0000000029c1');
select is((select (custom_fields ->> pg_temp.key('Pris')) || ' ' || (custom_fields ->> pg_temp.key('Miljö')) from cases where id = '00000000-0000-0000-0000-0000000c2903'),
    '1200 Prod', 'The values stay with the renamed field');
select is(pg_temp.try(format($$ select set_case_field('00000000-0000-0000-0000-0000000c2903', %L, null) $$, pg_temp.key('Pris'))), 'ok',
    'Clearing a value');
select is('ok ' || coalesce((select custom_fields ->> pg_temp.key('Miljö') from cases where id = '00000000-0000-0000-0000-0000000c2903'), '-')
          || ' ' || coalesce((select custom_fields ->> pg_temp.key('Pris') from cases where id = '00000000-0000-0000-0000-0000000c2903'), '-'),
    'ok Prod -', 'Only that value is gone');

-- The organization's admin, without access to the project.
select pg_temp.login('00000000-0000-0000-0000-0000000029a1');
select is((select (project_fields('00000000-0000-0000-0000-0000000c2901') ->> 'can_edit') || ' ' || has_case_access('00000000-0000-0000-0000-0000000c2901')),
    'true false', 'The admin may define the fields without access to the project');
select is(pg_temp.try($$ select case_fields('00000000-0000-0000-0000-0000000c2903') $$), 'not_found', 'but does not see the case''s values');

select pg_temp.login('00000000-0000-0000-0000-0000000029d1');
select is(pg_temp.try($$ select project_fields('00000000-0000-0000-0000-0000000c2901') $$), 'not_found', 'An outsider sees nothing');

select * from finish();
