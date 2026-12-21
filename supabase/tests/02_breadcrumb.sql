-- The breadcrumb (case_breadcrumb): titles above, without content where access is missing.

select plan(4);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'larare@skola.se', now()),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'elev@skola.se',   now());

-- The teacher: Klass 7B (owners) › Läxa 1 (owners) › Elevens inlämning (the student is a participant)
select pg_temp.login('00000000-0000-0000-0000-0000000000a1');
insert into cases (id, title, access_mode) values ('00000000-0000-0000-0000-000000000c01', 'Klass 7B', 'owners');
insert into cases (id, parent_case_id, title, access_mode)
    values ('00000000-0000-0000-0000-000000000c02', '00000000-0000-0000-0000-000000000c01', 'Läxa 1', 'owners');
insert into cases (id, parent_case_id, title)
    values ('00000000-0000-0000-0000-000000000c03', '00000000-0000-0000-0000-000000000c02', 'Elevens inlämning');
insert into case_participants (case_id, user_id, role)
    values ('00000000-0000-0000-0000-000000000c03', '00000000-0000-0000-0000-0000000000b1', 'participant');

select is((select array_agg(title order by title) from case_breadcrumb('00000000-0000-0000-0000-000000000c03')),
          array['Klass 7B', 'Läxa 1'], 'The owner sees the whole path');

select pg_temp.login('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from case_breadcrumb('00000000-0000-0000-0000-000000000c03')), 2,
          'The student sees the titles above their case');
select ok((select bool_and(not has_access) from case_breadcrumb('00000000-0000-0000-0000-000000000c03')),
          '… but without access to them');
select is((select count(*)::int from case_breadcrumb('00000000-0000-0000-0000-000000000c02')), 0,
          'No path to a case one has no access to');
select pg_temp.logout();

select * from finish();
