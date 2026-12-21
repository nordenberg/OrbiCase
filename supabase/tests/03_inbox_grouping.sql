-- The inbox is grouped per root case (3.A): the row carries the root case and the path.

select plan(7);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'erik@exempel.se', now());

select pg_temp.login('00000000-0000-0000-0000-0000000000e1');
insert into cases (id, title) values ('00000000-0000-0000-0000-000000000d01', 'Handla till helgen');
insert into cases (id, parent_case_id, title)
    values ('00000000-0000-0000-0000-000000000d02', '00000000-0000-0000-0000-000000000d01', 'Mat');
insert into cases (id, parent_case_id, title)
    values ('00000000-0000-0000-0000-000000000d03', '00000000-0000-0000-0000-000000000d02', 'Mjölk');

select is((select root_case_id from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d03'),
          '00000000-0000-0000-0000-000000000d01'::uuid, 'The row points to the root case');
select is((select root_title from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d03'),
          'Handla till helgen', 'The row carries the root case title');
select is((select path_titles from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d03'),
          array['Handla till helgen', 'Mat'], 'Path from the root case to the parent');
select is((select path_titles from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d01'),
          '{}'::text[], 'The root case has an empty path');
select is((select root_case_id from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d01'),
          '00000000-0000-0000-0000-000000000d01'::uuid, 'The root case is its own root');

select is((select path_ids from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d03'),
          array['00000000-0000-0000-0000-000000000d01', '00000000-0000-0000-0000-000000000d02']::uuid[], 'path_ids in the same order as path_titles');

update cases set title = 'Helgen' where id = '00000000-0000-0000-0000-000000000d01';
select is((select root_title from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d03'),
          'Helgen', 'A new root title follows to the subcases'' rows');

select * from finish();
