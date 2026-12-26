-- Subcase deadlines (0047): never after the main case's; the main case cannot be moved before
-- a subcase; the default deadline for a new assignee is capped at the parent's.

select plan(8);

create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin
    execute p_sql;
    return 'ok';
exception when others then
    return sqlerrm;
end $$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000032a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ann@d32.se', now(), '{"full_name":"Ann"}');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000032f1', 'D32', 'd32');
insert into organization_members (org_id, user_id, role) values ('00000000-0000-0000-0000-0000000032f1', '00000000-0000-0000-0000-0000000032a1', 'member');
insert into cases (id, owner_org_id, title, due_date, created_by) values
  ('00000000-0000-0000-0000-0000000c3201', '00000000-0000-0000-0000-0000000032f1', 'Huvud', current_date + 10, '00000000-0000-0000-0000-0000000032a1'),
  ('00000000-0000-0000-0000-0000000c3209', '00000000-0000-0000-0000-0000000032f1', 'Snart', current_date + 1, '00000000-0000-0000-0000-0000000032a1');

select is(pg_temp.try($$ insert into cases (id, parent_case_id, title, due_date, created_by) values
    ('00000000-0000-0000-0000-0000000c3202', '00000000-0000-0000-0000-0000000c3201', 'Sen', current_date + 11, '00000000-0000-0000-0000-0000000032a1') $$),
    'due_after_parent', 'A subcase may not be due after its main case');
select is(pg_temp.try($$ insert into cases (id, parent_case_id, title, due_date, created_by) values
    ('00000000-0000-0000-0000-0000000c3203', '00000000-0000-0000-0000-0000000c3201', 'Del', current_date + 8, '00000000-0000-0000-0000-0000000032a1') $$),
    'ok', 'but on or before it');
select is(pg_temp.try($$ update cases set due_date = current_date + 12 where id = '00000000-0000-0000-0000-0000000c3203' $$),
    'due_after_parent', 'Nor be moved after it');
select is(pg_temp.try($$ update cases set due_date = current_date + 5 where id = '00000000-0000-0000-0000-0000000c3201' $$),
    'subcase_due_later', 'The main case cannot be moved before a subcase');
select is(pg_temp.try($$ update cases set due_date = current_date + 9 where id = '00000000-0000-0000-0000-0000000c3201' $$),
    'ok', 'but to a date after all subcases');
select is(pg_temp.try($$ update cases set parent_case_id = '00000000-0000-0000-0000-0000000c3209' where id = '00000000-0000-0000-0000-0000000c3203' $$),
    'due_after_parent', 'Nor moved under a case due earlier');

-- A subcase of "Snart" (due tomorrow) gets a new assignee: the default deadline is capped.
insert into cases (id, parent_case_id, title, created_by) values
  ('00000000-0000-0000-0000-0000000c3204', '00000000-0000-0000-0000-0000000c3209', 'Ny', '00000000-0000-0000-0000-0000000032a1');
select is(pg_temp.try($$ update cases set assignee_id = '00000000-0000-0000-0000-0000000032a1' where id = '00000000-0000-0000-0000-0000000c3204' $$),
    'ok', 'Assigning a subcase');
select is((select due_date from cases where id = '00000000-0000-0000-0000-0000000c3204'), current_date + 1,
    'gets at most the main case''s deadline as default');

select * from finish();
