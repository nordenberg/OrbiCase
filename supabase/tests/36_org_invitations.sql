-- Inviting to an organization (0051): only its admin invites; the person with the address
-- accepts or declines; accepting makes it their own organization and ties the address;
-- someone employed elsewhere becomes a secondary employee (0053).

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
create temp table ids (name text primary key, id uuid);
grant all on ids to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000036a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@f36.se', now(), '{"full_name":"Ada"}'),
  ('00000000-0000-0000-0000-0000000036b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bo@privat36.se', now(), '{"full_name":"Bo"}'),
  ('00000000-0000-0000-0000-0000000036c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cia@annan36.se', now(), '{"full_name":"Cia"}');
insert into organizations (id, name, slug) values
  ('00000000-0000-0000-0000-0000000036f1', 'Firma36', 'firma36'),
  ('00000000-0000-0000-0000-0000000036f2', 'Annan36', 'annan36');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000036f1', '00000000-0000-0000-0000-0000000036a1', 'admin'),
  ('00000000-0000-0000-0000-0000000036f2', '00000000-0000-0000-0000-0000000036c1', 'member');
update organization_members set is_employee = true where user_id = '00000000-0000-0000-0000-0000000036c1' and org_id = '00000000-0000-0000-0000-0000000036f2';
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000036f2' where user_id = '00000000-0000-0000-0000-0000000036c1';
-- Bo also has his work address verified on his account.
insert into user_identities (user_id, email, label, identity_type, is_verified) values
  ('00000000-0000-0000-0000-0000000036b1', 'bo@f36.se', 'bo@f36.se', 'business', true);

select pg_temp.login('00000000-0000-0000-0000-0000000036b1');
select is(pg_temp.try($$ select invite_to_org('00000000-0000-0000-0000-0000000036f1', 'x@f36.se') $$), 'forbidden',
    'Only the organization''s admin invites');

select pg_temp.login('00000000-0000-0000-0000-0000000036a1');
select is(pg_temp.try($$ insert into ids select 'bo', invite_to_org('00000000-0000-0000-0000-0000000036f1', ' Bo@F36.se ') $$), 'ok',
    'The admin invites by address');
select is(pg_temp.try($$ insert into ids select 'cia', invite_to_org('00000000-0000-0000-0000-0000000036f1', 'cia@annan36.se', 'admin') $$), 'ok',
    'and with a role');
select is(pg_temp.try($$ select invite_to_org('00000000-0000-0000-0000-0000000036f1', 'admin@f36.se') $$), 'already_member',
    'Not someone already there');
select is((select count(*)::int from org_people('00000000-0000-0000-0000-0000000036f1') where invitation_id is not null), 2,
    'The admin sees the open invitations');

select pg_temp.login('00000000-0000-0000-0000-0000000036c1');
select is((select string_agg(org_name || ':' || role, ' ') from my_org_invitations()), 'Firma36:admin', 'Cia sees hers');
select is(pg_temp.try($$ select answer_org_invitation((select id from ids where name = 'bo'), true) $$), 'not_found',
    'Nobody answers someone else''s invitation');
select is(pg_temp.try($$ select answer_org_invitation((select id from ids where name = 'cia'), true) $$), 'ok',
    'Employed elsewhere, she accepts');
select is((select string_agg(name || ':' || is_primary, ' ' order by name) from my_employers()),
    'Annan36:true Firma36:false', 'and Firma36 is a secondary employer');

select pg_temp.login('00000000-0000-0000-0000-0000000036b1');
select is(pg_temp.try($$ select answer_org_invitation((select id from ids where name = 'bo'), true) $$), 'ok',
    'Bo accepts the invitation to his work address');
reset role;
select is((select own_org('00000000-0000-0000-0000-0000000036b1')), '00000000-0000-0000-0000-0000000036f1'::uuid,
    'It is his own organization now');
select pg_temp.login('00000000-0000-0000-0000-0000000036b1');
select is((select org_name from my_addresses() where email = 'bo@f36.se'), 'Firma36', 'and the address belongs to it');
select is((select count(*)::int from my_org_invitations()), 0, 'The invitation is answered');

select * from finish();
