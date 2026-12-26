-- Start date (0045): the created date by default, never after the deadline.

select plan(5);

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000031a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ann@s31.se', now(), '{"full_name":"Ann"}');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000031f1', 'S31', 's31');
insert into cases (id, owner_org_id, title, created_by) values ('00000000-0000-0000-0000-0000000c3101', '00000000-0000-0000-0000-0000000031f1', 'A', '00000000-0000-0000-0000-0000000031a1');
insert into cases (id, owner_org_id, title, due_date, created_by) values ('00000000-0000-0000-0000-0000000c3102', '00000000-0000-0000-0000-0000000031f1', 'B', current_date - 3, '00000000-0000-0000-0000-0000000031a1');
insert into cases (id, owner_org_id, title, start_date, created_by) values ('00000000-0000-0000-0000-0000000c3103', '00000000-0000-0000-0000-0000000031f1', 'C', current_date + 5, '00000000-0000-0000-0000-0000000031a1');

select is((select start_date from cases where id = '00000000-0000-0000-0000-0000000c3101'), current_date, 'A new case starts today');
select is((select start_date from cases where id = '00000000-0000-0000-0000-0000000c3102'), current_date - 3, 'but not after its deadline');
select is((select start_date from cases where id = '00000000-0000-0000-0000-0000000c3103'), current_date + 5, 'A given start date is kept');

update cases set due_date = current_date + 2 where id = '00000000-0000-0000-0000-0000000c3103';
select is((select start_date from cases where id = '00000000-0000-0000-0000-0000000c3103'), current_date + 2,
    'Moving the deadline before the start moves the start along');
select throws_ok($$ update cases set start_date = current_date + 9, due_date = current_date + 4 where id = '00000000-0000-0000-0000-0000000c3103' $$,
    '23514', null, 'Setting a start after the deadline is refused');

select * from finish();
