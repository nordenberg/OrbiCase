-- Employed by several companies (0053): the primary employer has the time; the person chooses
-- the primary and who pays the license; a secondary employer has no planning or own time on top;
-- admin only where employed.

select plan(17);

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
  ('00000000-0000-0000-0000-0000000038a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ulf@s38.se', now(), '{"full_name":"Ulf"}'),
  ('00000000-0000-0000-0000-0000000038b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss@s38.se', now(), '{"full_name":"Boss"}'),
  ('00000000-0000-0000-0000-0000000038c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kund@s38.se', now(), '{"full_name":"Kund"}');
-- Jobb38 is Ulf's job, Firma38 his own firm, Kund38 a customer he works for.
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000038f1', 'Jobb38', 'jobb38', 'enterprise'),
  ('00000000-0000-0000-0000-0000000038f2', 'Firma38', 'firma38', 'growth'),
  ('00000000-0000-0000-0000-0000000038f3', 'Kund38', 'kund38', 'growth');
insert into organization_members (org_id, user_id, role, is_employee) values
  ('00000000-0000-0000-0000-0000000038f1', '00000000-0000-0000-0000-0000000038b1', 'admin', true),
  ('00000000-0000-0000-0000-0000000038f1', '00000000-0000-0000-0000-0000000038a1', 'member', true),
  ('00000000-0000-0000-0000-0000000038f2', '00000000-0000-0000-0000-0000000038a1', 'member', true),
  ('00000000-0000-0000-0000-0000000038f3', '00000000-0000-0000-0000-0000000038c1', 'admin', true),
  ('00000000-0000-0000-0000-0000000038f3', '00000000-0000-0000-0000-0000000038a1', 'member', false);
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000038f1' where user_id = '00000000-0000-0000-0000-0000000038a1';
insert into cases (id, owner_org_id, title, access_mode, assignee_id, due_date, remaining_minutes, created_by) values
  ('00000000-0000-0000-0000-0000000c3801', '00000000-0000-0000-0000-0000000038f2', 'Firmans bokslut', 'owners',
   '00000000-0000-0000-0000-0000000038a1', '2027-03-05', 240, '00000000-0000-0000-0000-0000000038a1'),
  ('00000000-0000-0000-0000-0000000c3802', '00000000-0000-0000-0000-0000000038f1', 'Jobbets rapport', 'owners',
   '00000000-0000-0000-0000-0000000038a1', '2027-03-05', 300, '00000000-0000-0000-0000-0000000038a1');

select pg_temp.login('00000000-0000-0000-0000-0000000038a1');
select is((select string_agg(name || ':' || is_primary || ':' || pays_license, ' ') from my_employers()),
    'Jobb38:true:true Firma38:false:false', 'Two employers, the job is primary and pays; the customer is not an employer');
select is(pg_temp.try($$ select set_my_employment('00000000-0000-0000-0000-0000000038f1', '00000000-0000-0000-0000-0000000038f3') $$),
    'forbidden', 'A customer cannot pay the license');
select is(pg_temp.try($$ select set_my_employment('00000000-0000-0000-0000-0000000038f1', '00000000-0000-0000-0000-0000000038f2') $$),
    'ok', 'He chooses the firm to pay the license');
select is((select name from my_employers() where pays_license), 'Firma38', 'and it does');

-- No planning at the firm: its case is not planned at all.
select is((select string_agg(title, ' ') from planning_load('00000000-0000-0000-0000-0000000038a1')), 'Jobbets rapport',
    'Without own time the firm''s cases are not planned');
select is(pg_temp.try($$ select set_employer_time('00000000-0000-0000-0000-0000000038a1', '00000000-0000-0000-0000-0000000038f1', 1, '2027-03-01', array[120,120,120,120,120,0,0]) $$),
    'employer_time_primary', 'The primary employer has the time itself');
select is(pg_temp.try($$ select set_employer_time('00000000-0000-0000-0000-0000000038a1', '00000000-0000-0000-0000-0000000038f2', 1, '2027-03-01', array[120,120,120,120,120,0,0]) $$),
    'ok', '2 h a day of own time in the firm');
select is((select string_agg(coalesce(o.name, 'free') || ':' || t.minutes, ' ' order by o.name nulls first)
             from planning_time('00000000-0000-0000-0000-0000000038a1', '2027-03-01', '2027-03-01') t
             left join organizations o on o.id = t.org_id),
    'free:480 Firma38:120', 'The own time comes on top of the job''s full day');
select is((select string_agg(title || ':' || coalesce(pool_org::text, 'free'), ' ' order by title)
             from planning_load('00000000-0000-0000-0000-0000000038a1')),
    'Firmans bokslut:00000000-0000-0000-0000-0000000038f2 Jobbets rapport:free', 'and the firm''s case is planned in it');

-- The employer sees the job, not the firm.
select pg_temp.login('00000000-0000-0000-0000-0000000038b1');
select is((select count(*)::int from team_time('00000000-0000-0000-0000-0000000038f1', '2027-03-01', '2027-03-01')
            where user_id = '00000000-0000-0000-0000-0000000038a1' and org_id is not null), 0,
    'The primary employer does not see the own time elsewhere');
select is((select string_agg(title, ' ') from team_load('00000000-0000-0000-0000-0000000038f1')
            where user_id = '00000000-0000-0000-0000-0000000038a1'), 'Jobbets rapport', 'nor its cases');

-- Admin only where employed.
select pg_temp.login('00000000-0000-0000-0000-0000000038c1');
select is(pg_temp.try($$ select set_member_role('00000000-0000-0000-0000-0000000038f3', '00000000-0000-0000-0000-0000000038a1', 'admin') $$),
    'admin_only_in_own_org', 'A customer cannot make him admin');
reset role;
select is(pg_temp.try($$ update organization_members set role = 'admin'
                          where org_id = '00000000-0000-0000-0000-0000000038f2' and user_id = '00000000-0000-0000-0000-0000000038a1' $$),
    'ok', 'but his own firm, a secondary employer, can');

-- Changing the primary; leaving an employer.
select pg_temp.login('00000000-0000-0000-0000-0000000038a1');
select is(pg_temp.try($$ select set_my_employment('00000000-0000-0000-0000-0000000038f2', '00000000-0000-0000-0000-0000000038f2') $$),
    'ok', 'He makes the firm his primary employer');
select is((select count(*)::int from my_employers() where time_minutes is not null), 0, 'and its own time is gone (it has all the time)');
reset role;
delete from organization_members where org_id = '00000000-0000-0000-0000-0000000038f2' and user_id = '00000000-0000-0000-0000-0000000038a1';
select is((select own_org('00000000-0000-0000-0000-0000000038a1')), '00000000-0000-0000-0000-0000000038f1'::uuid,
    'Leaving the primary, the other employer takes over');
select is((select license_org('00000000-0000-0000-0000-0000000038a1')), '00000000-0000-0000-0000-0000000038f1'::uuid,
    'and pays the license');

select * from finish();
