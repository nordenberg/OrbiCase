-- Field defaults and order (0044): a default is checked like a value, new cases below get the
-- defaults, existing cases are left alone, and the order is the order saved.

select plan(9);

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

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000030b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kim@p30.se', now(), '{"full_name":"Kim"}'),
  ('00000000-0000-0000-0000-0000000030d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'x@x30.se', now(), '{"full_name":"X"}');
insert into organizations (id, name, slug, plan_tier) values ('00000000-0000-0000-0000-0000000030f1', 'P30', 'p30', 'growth');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000030f1', '00000000-0000-0000-0000-0000000030b1', 'member');
-- Kim's main case P with an existing case C.
insert into cases (id, owner_org_id, title, access_mode, created_by) values
  ('00000000-0000-0000-0000-0000000c3001', '00000000-0000-0000-0000-0000000030f1', 'P', 'owners', '00000000-0000-0000-0000-0000000030b1');
insert into cases (id, owner_org_id, parent_case_id, title, access_mode, created_by) values
  ('00000000-0000-0000-0000-0000000c3002', '00000000-0000-0000-0000-0000000030f1', '00000000-0000-0000-0000-0000000c3001', 'C', 'inherit', '00000000-0000-0000-0000-0000000030b1');

select pg_temp.login('00000000-0000-0000-0000-0000000030b1');
select is(pg_temp.try($$ select set_project_fields('00000000-0000-0000-0000-0000000c3001',
    '[{"label":"Miljö","type":"choice","options":["Test","Prod"],"default":"Kanske"}]') $$),
    'invalid', 'A default must be a valid value');
select is(pg_temp.try($$ select set_project_fields('00000000-0000-0000-0000-0000000c3001',
    '[{"label":"Granskare","type":"person","default":"00000000-0000-0000-0000-0000000030d1"}]') $$),
    'invalid', 'A person default must have access to the case');
select is(pg_temp.try($$ select set_project_fields('00000000-0000-0000-0000-0000000c3001',
    '[{"label":"Miljö","type":"choice","options":["Test","Prod"],"default":"Test"},{"label":"Klar","type":"boolean","default":false},{"label":"Kund","type":"text"}]') $$),
    'ok', 'Fields with defaults');
select is((select string_agg(x ->> 'label', ' ' order by n) from jsonb_array_elements(project_fields('00000000-0000-0000-0000-0000000c3001') -> 'own') with ordinality as y(x, n)),
    'Miljö Klar Kund', 'Saved in the given order');
select is((select custom_fields from cases where id = '00000000-0000-0000-0000-0000000c3002'), '{}'::jsonb,
    'An existing case is left alone');

select lives_ok($$ insert into cases (id, parent_case_id, title) values ('00000000-0000-0000-0000-0000000c3003', '00000000-0000-0000-0000-0000000c3001', 'Ny') $$,
    'A new subcase');
select is((select (select count(*) from jsonb_object_keys(custom_fields))::text || ' '
                  || string_agg(v::text, ' ' order by v::text)
             from cases, jsonb_each(custom_fields) as e(k, v) where id = '00000000-0000-0000-0000-0000000c3003' group by custom_fields),
    '2 "Test" false', 'gets the defaults');

-- Reordering keeps the keys (and so the values).
create temp table keys as select x ->> 'key' as key, x ->> 'label' as label
  from jsonb_array_elements(project_fields('00000000-0000-0000-0000-0000000c3001') -> 'own') x;
grant all on keys to authenticated;
select is(pg_temp.try(format($$ select set_project_fields('00000000-0000-0000-0000-0000000c3001', %L) $$,
    (select jsonb_agg(x order by x ->> 'label' desc) from jsonb_array_elements(project_fields('00000000-0000-0000-0000-0000000c3001') -> 'own') x))),
    'ok', 'Reordering');
select is((select string_agg(x ->> 'label', ' ' order by n) from jsonb_array_elements(project_fields('00000000-0000-0000-0000-0000000c3001') -> 'own') with ordinality as y(x, n))
    || ' ' || (select count(*)::text from keys k where (project_fields('00000000-0000-0000-0000-0000000c3001') -> 'own') @> jsonb_build_array(jsonb_build_object('key', k.key))),
    'Miljö Kund Klar 3', 'keeps the keys');

select * from finish();
