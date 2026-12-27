-- A case in the right organization (0054): created in the one I pick, the last one used is the
-- default; a whole tree can be moved; out of a company only by its admin.

select plan(13);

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

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000039a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ann@s39.se', now(), '{"full_name":"Ann"}');
insert into organizations (id, name, slug) values
  ('00000000-0000-0000-0000-0000000039f1', 'Firma39', 'firma39'),
  ('00000000-0000-0000-0000-0000000039f2', 'Kund39', 'kund39'),
  ('00000000-0000-0000-0000-0000000039f3', 'Annan39', 'annan39');
insert into organization_members (org_id, user_id, role, is_employee) values
  ('00000000-0000-0000-0000-0000000039f1', '00000000-0000-0000-0000-0000000039a1', 'member', true),
  ('00000000-0000-0000-0000-0000000039f2', '00000000-0000-0000-0000-0000000039a1', 'member', false);

select pg_temp.login('00000000-0000-0000-0000-0000000039a1');
select is((select name from my_case_orgs() where is_default), 'Firma39', 'At first the own organization is the default');
select is((select count(*)::int from my_case_orgs()), 3, 'Every organization I belong to, the private one too');

insert into cases (id, owner_org_id, title) values ('00000000-0000-0000-0000-0000000c3901', '00000000-0000-0000-0000-0000000039f2', 'Hos kunden');
select is((select name from my_case_orgs() where is_default), 'Kund39', 'The last one used becomes the default');
select is(pg_temp.try($$ select move_case_org('00000000-0000-0000-0000-0000000c3901', my_personal_org_id()) $$), 'ok',
    'An owner may move a case out of an organization (0067: it is recorded for its admins)');

insert into cases (id, title) values ('00000000-0000-0000-0000-0000000c3902', 'Fel ställe');
insert into cases (id, parent_case_id, title) values ('00000000-0000-0000-0000-0000000c3903', '00000000-0000-0000-0000-0000000c3902', 'Under');
select is(pg_temp.try($$ select move_case_org('00000000-0000-0000-0000-0000000c3903', '00000000-0000-0000-0000-0000000039f1') $$), 'move_only_main_case',
    'Only a main case moves (with its tree)');
select is(pg_temp.try($$ select move_case_org('00000000-0000-0000-0000-0000000c3902', '00000000-0000-0000-0000-0000000039f3') $$), 'forbidden',
    'Not to an organization I am not in');
select is(pg_temp.try($$ update cases set owner_org_id = '00000000-0000-0000-0000-0000000039f1' where id = '00000000-0000-0000-0000-0000000c3902' $$),
    'permission denied for table cases', 'Never by changing the column');
select is(pg_temp.try($$ select move_case_org('00000000-0000-0000-0000-0000000c3902', '00000000-0000-0000-0000-0000000039f1') $$), 'ok',
    'From the private workspace to my company');
select is((select string_agg(distinct owner_org_id::text, ' ') from cases where root_case_id = '00000000-0000-0000-0000-0000000c3902'),
    '00000000-0000-0000-0000-0000000039f1', 'The whole tree moved');
select is((select org_name from user_inbox_items where case_id = '00000000-0000-0000-0000-0000000c3902'), 'Firma39',
    'and the inbox shows the new organization');
select is(pg_temp.try($$ update cases set title = 'Rätt ställe' where id = '00000000-0000-0000-0000-0000000c3902' $$)
          || ' ' || (select owner_org_id::text from cases where id = '00000000-0000-0000-0000-0000000c3902'),
    'ok 00000000-0000-0000-0000-0000000039f1', 'Ordinary edits leave the organization alone');

select is(pg_temp.try($$ select move_case_org('00000000-0000-0000-0000-0000000c3902', my_personal_org_id()) $$), 'ok',
    'Back out of the company needs no admin (0067)');
reset role;
update organization_members set role = 'admin' where org_id = '00000000-0000-0000-0000-0000000039f1' and user_id = '00000000-0000-0000-0000-0000000039a1';
select pg_temp.login('00000000-0000-0000-0000-0000000039a1');
select is(pg_temp.try($$ select move_case_org('00000000-0000-0000-0000-0000000c3902', '00000000-0000-0000-0000-0000000039f2') $$), 'ok',
    'which, as an owner of the case, may move it');

select * from finish();
