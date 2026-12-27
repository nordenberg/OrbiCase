-- Moving a case freely (0067): an owner moves it out of the company, the company's admin gets a
-- notice and can take it back; a mistake put right within a day leaves no notice.

select plan(11);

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
  ('00000000-0000-0000-0000-0000000046a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss@f46.se', now(), '{"full_name":"Boss"}'),
  ('00000000-0000-0000-0000-0000000046a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'anna@f46.se', now(), '{"full_name":"Anna"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000046f1', 'Firma46', 'firma46', 'growth');
insert into organization_members (org_id, user_id, role, is_employee) values
  ('00000000-0000-0000-0000-0000000046f1', '00000000-0000-0000-0000-0000000046a1', 'admin', true),
  ('00000000-0000-0000-0000-0000000046f1', '00000000-0000-0000-0000-0000000046a2', 'member', true);

select pg_temp.login('00000000-0000-0000-0000-0000000046a2');
insert into cases (id, owner_org_id, title) values ('00000000-0000-0000-0000-0000000c4601', '00000000-0000-0000-0000-0000000046f1', 'Offert');
insert into cases (id, parent_case_id, title) values ('00000000-0000-0000-0000-0000000c4602', '00000000-0000-0000-0000-0000000c4601', 'Kalkyl');
select is(pg_temp.try($$ select move_case_org('00000000-0000-0000-0000-0000000c4601', my_personal_org_id(), 'fel organisation') $$), 'ok',
    'An employee who owns the case moves it out of the company');
select is(pg_temp.try($$ select * from case_moves_out('00000000-0000-0000-0000-0000000046f1') $$), 'forbidden',
    'Only the company''s admins read its moves');

select pg_temp.login('00000000-0000-0000-0000-0000000046a1');
select is((select case_title || ':' || to_private || ':' || moved_by_name || ':' || cases || ':' || comment || ':' || can_return from case_moves_out()),
    'Offert:true:Anna:2:fel organisation:true', 'The admin gets a notice: what, where to, by whom, why');
select is(pg_temp.try($$ select return_case_move((select id from case_moves_out() limit 1)) $$), 'ok', 'and takes the case back');
reset role;
select is((select string_agg(distinct owner_org_id::text, ' ') from cases where root_case_id = '00000000-0000-0000-0000-0000000c4601'),
    '00000000-0000-0000-0000-0000000046f1', 'The whole tree is back in the company');
select pg_temp.login('00000000-0000-0000-0000-0000000046a1');
select is((select count(*)::int from case_moves_out()), 0, 'The notice is gone');
select is((select returned_by_name from case_moves_out('00000000-0000-0000-0000-0000000046f1')), 'Boss', 'and the log says who took it back');

-- A mistake put right within a day: no notice.
select pg_temp.login('00000000-0000-0000-0000-0000000046a2');
select move_case_org('00000000-0000-0000-0000-0000000c4601', my_personal_org_id());
select move_case_org('00000000-0000-0000-0000-0000000c4601', '00000000-0000-0000-0000-0000000046f1');
reset role;
create temp table mv as select id from case_moves limit 1;
grant select on mv to authenticated;
select pg_temp.login('00000000-0000-0000-0000-0000000046a2');
select is(pg_temp.try($$ select return_case_move((select id from mv)) $$), 'not_found', 'An employee cannot use the return');
select pg_temp.login('00000000-0000-0000-0000-0000000046a1');
select is((select count(*)::int from case_moves_out()), 0, 'Moved back by the mover within a day: no notice');

select pg_temp.login('00000000-0000-0000-0000-0000000046a2');
select move_case_org('00000000-0000-0000-0000-0000000c4601', my_personal_org_id());
select pg_temp.login('00000000-0000-0000-0000-0000000046a1');
select is(pg_temp.try($$ select dismiss_case_move((select id from case_moves_out() limit 1)) $$), 'ok', 'The admin may just dismiss the notice');
select is((select count(*)::int from case_moves_out('00000000-0000-0000-0000-0000000046f1')), 3, 'Every move stays in the log');

select * from finish();
