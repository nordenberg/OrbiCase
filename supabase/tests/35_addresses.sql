-- Addresses (0050): an address per company membership, the login address is kept, a changed
-- login address is recorded, leaving releases the organization's address, notices use it.

select plan(10);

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
create temp table ids (name text primary key, id uuid);
grant all on ids to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000035a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ann@jobb35.se', now(), '{"full_name":"Ann"}');
insert into organizations (id, name, slug) values
  ('00000000-0000-0000-0000-0000000035f1', 'Jobb35', 'jobb35'),
  ('00000000-0000-0000-0000-0000000035f2', 'Annat35', 'annat35');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000035f1', '00000000-0000-0000-0000-0000000035a1', 'member'),
  ('00000000-0000-0000-0000-0000000035f2', '00000000-0000-0000-0000-0000000035a1', 'member');
insert into cases (id, owner_org_id, title, created_by) values
  ('00000000-0000-0000-0000-0000000c3501', '00000000-0000-0000-0000-0000000035f1', 'C', '00000000-0000-0000-0000-0000000035a1');

-- Ann changes her login to a private address (Supabase confirms it, then updates auth.users).
update auth.users set email = 'ann@privat35.se' where id = '00000000-0000-0000-0000-0000000035a1';

select pg_temp.login('00000000-0000-0000-0000-0000000035a1');
insert into ids select 'jobb', id from my_addresses() where email = 'ann@jobb35.se';
select is((select string_agg(email || ':' || is_login, ' ' order by email) from my_addresses()),
    'ann@jobb35.se:false ann@privat35.se:true', 'The new login address is recorded, the old one kept');
select is(pg_temp.try($$ select set_address_org((select id from ids where name = 'jobb'), '00000000-0000-0000-0000-0000000035f1') $$),
    'ok', 'The work address belongs to the company');
select is(pg_temp.try($$ select set_address_org((select id from my_addresses() where email = 'ann@privat35.se'), '00000000-0000-0000-0000-0000000035f1') $$),
    'address_org_taken', 'One address per organization');
select is(pg_temp.try($$ select set_address_org((select id from ids where name = 'jobb'), (select my_personal_org_id())) $$),
    'forbidden', 'Not the private workspace');
select is(pg_temp.try($$ select remove_address((select id from my_addresses() where is_login)) $$),
    'address_is_login', 'The login address cannot be removed');

reset role;
select is((select notification_address('00000000-0000-0000-0000-0000000035a1', '00000000-0000-0000-0000-0000000c3501')),
    'ann@jobb35.se', 'Notices about the company''s cases go to the address there');
select is((select identity_type from user_identities where id = (select id from ids where name = 'jobb')),
    'business', 'and it counts as a work address');

delete from organization_members where org_id = '00000000-0000-0000-0000-0000000035f1' and user_id = '00000000-0000-0000-0000-0000000035a1';
select is((select count(*)::int from user_identities where id = (select id from ids where name = 'jobb')), 0,
    'Leaving the company releases its address');
select is((select notification_address('00000000-0000-0000-0000-0000000035a1', '00000000-0000-0000-0000-0000000c3501')),
    'ann@privat35.se', 'Then notices go to the login address');

-- Leaving the organization of the login address keeps it (the leaving flow handles that).
update user_identities set org_id = '00000000-0000-0000-0000-0000000035f2', identity_type = 'business'
 where user_id = '00000000-0000-0000-0000-0000000035a1' and email = 'ann@privat35.se';
delete from organization_members where org_id = '00000000-0000-0000-0000-0000000035f2' and user_id = '00000000-0000-0000-0000-0000000035a1';
select is((select coalesce(org_id::text, 'private') from user_identities where user_id = '00000000-0000-0000-0000-0000000035a1' and email = 'ann@privat35.se'),
    'private', 'The login address is kept, without the organization');

select * from finish();
