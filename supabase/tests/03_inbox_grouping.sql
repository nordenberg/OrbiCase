-- Inkorgen grupperas per huvudärende (3.A): raden bär huvudärende och sökväg.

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
          '00000000-0000-0000-0000-000000000d01'::uuid, 'Raden pekar på huvudärendet');
select is((select root_title from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d03'),
          'Handla till helgen', 'Raden bär huvudärendets rubrik');
select is((select path_titles from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d03'),
          array['Handla till helgen', 'Mat'], 'Sökväg från huvudärendet till föräldern');
select is((select path_titles from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d01'),
          '{}'::text[], 'Huvudärendet har tom sökväg');
select is((select root_case_id from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d01'),
          '00000000-0000-0000-0000-000000000d01'::uuid, 'Huvudärendet är sitt eget huvudärende');

select is((select path_ids from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d03'),
          array['00000000-0000-0000-0000-000000000d01', '00000000-0000-0000-0000-000000000d02']::uuid[], 'path_ids i samma ordning som path_titles');

update cases set title = 'Helgen' where id = '00000000-0000-0000-0000-000000000d01';
select is((select root_title from user_inbox_items where case_id = '00000000-0000-0000-0000-000000000d03'),
          'Helgen', 'Nytt namn på huvudärendet följer med till underärendenas rader');

select * from finish();
