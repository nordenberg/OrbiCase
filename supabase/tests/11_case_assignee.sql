-- Assignee rules and defaults (decision 2026-12-21).

select plan(12);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;

select is(add_working_days('2026-12-18', 2), '2026-12-22'::date, 'Friday + 2 working days = Tuesday');
select is(add_working_days('2026-12-21', 2), '2026-12-23'::date, 'Monday + 2 working days = Wednesday');

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000007a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'agare@firma7.se',   now(), '{"full_name":"Ägare"}'),
  ('00000000-0000-0000-0000-0000000007b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kollega@firma7.se', now(), '{"full_name":"Kollega"}'),
  ('00000000-0000-0000-0000-0000000007c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'okand@annan.se',    now(), '{"full_name":"Okänd"}');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000007f1', 'Firma7', 'firma7-ass');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000007f1', '00000000-0000-0000-0000-0000000007a1', 'admin'),
  ('00000000-0000-0000-0000-0000000007f1', '00000000-0000-0000-0000-0000000007b1', 'member');

select pg_temp.login('00000000-0000-0000-0000-0000000007a1');
insert into cases (id, owner_org_id, title) values
  ('00000000-0000-0000-0000-0000000c0701', '00000000-0000-0000-0000-0000000007f1', 'Anteckning'),
  ('00000000-0000-0000-0000-0000000c0702', '00000000-0000-0000-0000-0000000007f1', 'Uppgift');
insert into cases (id, owner_org_id, title, kind) values
  ('00000000-0000-0000-0000-0000000c0703', '00000000-0000-0000-0000-0000000007f1', 'Projekt', 'case');

select results_eq($$ select due_date, remaining_minutes from cases where id = '00000000-0000-0000-0000-0000000c0701' $$,
    $$ values (null::date, null::int) $$, 'Without an assignee the fields stay empty');

update cases set assignee_id = '00000000-0000-0000-0000-0000000007b1' where id = '00000000-0000-0000-0000-0000000c0702';
select results_eq($$ select due_date, remaining_minutes from cases where id = '00000000-0000-0000-0000-0000000c0702' $$,
    $$ values (add_working_days(local_today(), 2), 120) $$, 'An assignee brings today + 2 working days and 2 hours');
select is((select role from case_participants
           where case_id = '00000000-0000-0000-0000-0000000c0702' and user_id = '00000000-0000-0000-0000-0000000007b1'),
          'participant', 'The assignee becomes a participant');

-- Own values are kept; reassigning does not reset them
update cases set due_date = '2027-03-01', remaining_minutes = 600 where id = '00000000-0000-0000-0000-0000000c0702';
update cases set assignee_id = '00000000-0000-0000-0000-0000000007a1' where id = '00000000-0000-0000-0000-0000000c0702';
select results_eq($$ select due_date, remaining_minutes from cases where id = '00000000-0000-0000-0000-0000000c0702' $$,
    $$ values ('2027-03-01'::date, 600) $$, 'Reassigning keeps the values');

-- Cleared and assigned again: defaults fill only what is empty
update cases set assignee_id = null, remaining_minutes = null where id = '00000000-0000-0000-0000-0000000c0702';
update cases set assignee_id = '00000000-0000-0000-0000-0000000007a1' where id = '00000000-0000-0000-0000-0000000c0702';
select results_eq($$ select due_date, remaining_minutes from cases where id = '00000000-0000-0000-0000-0000000c0702' $$,
    $$ values ('2027-03-01'::date, 120) $$, 'Only empty fields are filled');

update cases set assignee_id = '00000000-0000-0000-0000-0000000007a1' where id = '00000000-0000-0000-0000-0000000c0703';
select results_eq($$ select due_date is not null, remaining_minutes from cases where id = '00000000-0000-0000-0000-0000000c0703' $$,
    $$ values (true, 120) $$, 'A main case gets the defaults like any case (0043)');

-- The assignee must already have access
select throws_ok($$ update cases set assignee_id = '00000000-0000-0000-0000-0000000007c1'
                    where id = '00000000-0000-0000-0000-0000000c0701' $$,
    'P0001', 'assignee_needs_access', 'Someone without access cannot be made assignee');
select throws_ok($$ insert into cases (owner_org_id, title, assignee_id)
                    values ('00000000-0000-0000-0000-0000000007f1', 'X', '00000000-0000-0000-0000-0000000007c1') $$,
    'P0001', 'assignee_needs_access', 'Not on a new case either');
select lives_ok($$ insert into cases (parent_case_id, title, assignee_id)
                   values ('00000000-0000-0000-0000-0000000c0701', 'Del', '00000000-0000-0000-0000-0000000007b1') $$,
    'A colleague with access to the parent can be assignee of a new subcase');

-- A participant who is not an owner cannot pull in a colleague without access
insert into cases (id, owner_org_id, title, access_mode) values
  ('00000000-0000-0000-0000-0000000c0704', '00000000-0000-0000-0000-0000000007f1', 'Privat', 'owners');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c0704', '00000000-0000-0000-0000-0000000007c1', 'participant');
select pg_temp.login('00000000-0000-0000-0000-0000000007c1');
select throws_ok($$ update cases set assignee_id = '00000000-0000-0000-0000-0000000007b1'
                    where id = '00000000-0000-0000-0000-0000000c0704' $$,
    'P0001', 'assignee_needs_access', 'A non-owner cannot give a colleague access through assignment');

select * from finish();
