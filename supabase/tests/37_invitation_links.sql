-- Invitation links (0052): the link proves the address and adds it to whoever opens it; it works
-- once and expires; admins change roles but the last admin stays; the system admin appoints a
-- company's admin by invitation.

select plan(21);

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
create temp table ids (name text primary key, id uuid, token text);
grant all on ids to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000037a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sys@s37.se', now(), '{"full_name":"Sys"}'),
  ('00000000-0000-0000-0000-0000000037b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bo@privat37.se', now(), '{"full_name":"Bo"}'),
  ('00000000-0000-0000-0000-0000000037c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cia@privat37.se', now(), '{"full_name":"Cia"}'),
  ('00000000-0000-0000-0000-0000000037d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dan@f37.se', now(), '{"full_name":"Dan"}');
insert into system_admins (user_id) values ('00000000-0000-0000-0000-0000000037a1');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000037f1', 'Firma37', 'firma37');

-- The system admin appoints Bo, who has only a private account, by his work address.
select pg_temp.login('00000000-0000-0000-0000-0000000037a1');
select is(pg_temp.try($$ insert into ids (name, id) select 'bo', sys_invite_admin('00000000-0000-0000-0000-0000000037f1', 'bo@f37.se') $$), 'ok',
    'The system admin invites a company''s admin');
select is((select role from sys_open_invitations() where email = 'bo@f37.se'), 'admin', 'and sees the open invitation');
update ids set token = org_invitation_token(id) where name = 'bo';
select is((select length(token) from ids where name = 'bo'), 64, 'and gets its link');

select pg_temp.login('00000000-0000-0000-0000-0000000037c1');
select is(pg_temp.try($$ select org_invitation_token((select id from ids where name = 'bo')) $$), 'not_found',
    'Others do not get the link');
select is((select count(*)::int from my_org_invitations()), 0, 'Bo''s invitation is not shown to Cia in the app');
select is((select count(*)::int from org_invitation_by_link('nonsense')), 0, 'A wrong link leads nowhere');

select pg_temp.login('00000000-0000-0000-0000-0000000037b1');
select is((select count(*)::int from my_org_invitations()), 0, 'Bo''s private account does not know the work address');
select is((select org_name || ' ' || role || ' ' || state || ' ' || mine from org_invitation_by_link((select token from ids where name = 'bo'))),
    'Firma37 admin open false', 'but the link shows the invitation');
select is(pg_temp.try($$ select answer_org_invitation_by_link((select token from ids where name = 'bo'), true) $$), 'ok',
    'Bo accepts by the link');
reset role;
select is((select role from organization_members where org_id = '00000000-0000-0000-0000-0000000037f1'
            and user_id = '00000000-0000-0000-0000-0000000037b1'), 'admin', 'Bo is the company''s admin');
select is((select own_org('00000000-0000-0000-0000-0000000037b1')), '00000000-0000-0000-0000-0000000037f1'::uuid,
    'and it is his own organization');
select pg_temp.login('00000000-0000-0000-0000-0000000037b1');
select is((select org_name from my_addresses() where email = 'bo@f37.se'), 'Firma37', 'The work address is on his account, tied to the company');
select is(pg_temp.try($$ select answer_org_invitation_by_link((select token from ids where name = 'bo'), true) $$), 'not_found',
    'The link works once');

-- Bo invites Cia; a link for an address someone else owns cannot be taken.
select is(pg_temp.try($$ insert into ids (name, id) select 'dan', invite_to_org('00000000-0000-0000-0000-0000000037f1', 'dan@f37.se') $$), 'ok',
    'The new admin invites');
update ids set token = org_invitation_token(id) where name = 'dan';
select pg_temp.login('00000000-0000-0000-0000-0000000037c1');
select is(pg_temp.try($$ select answer_org_invitation_by_link((select token from ids where name = 'dan'), true) $$), 'address_taken',
    'An address that is someone else''s cannot be taken by the link');

-- The system admin makes someone already in the company admin at once.
reset role;
insert into organization_members (org_id, user_id, role, is_employee)
values ('00000000-0000-0000-0000-0000000037f1', '00000000-0000-0000-0000-0000000037c1', 'member', true);
select pg_temp.login('00000000-0000-0000-0000-0000000037a1');
select is(pg_temp.try($$ select sys_invite_admin('00000000-0000-0000-0000-0000000037f1', 'cia@privat37.se') $$), 'ok',
    'The system admin makes an existing member admin');
reset role;
select is((select role from organization_members where org_id = '00000000-0000-0000-0000-0000000037f1'
            and user_id = '00000000-0000-0000-0000-0000000037c1'), 'admin', 'directly, without an invitation');
delete from organization_members where org_id = '00000000-0000-0000-0000-0000000037f1' and user_id = '00000000-0000-0000-0000-0000000037c1';
update user_preferences set home_org_id = null where user_id = '00000000-0000-0000-0000-0000000037c1';

-- Expired links.
reset role;
update org_invitations set expires_at = now() - interval '1 minute' where id = (select id from ids where name = 'dan');
select pg_temp.login('00000000-0000-0000-0000-0000000037d1');
select is(pg_temp.try($$ select answer_org_invitation_by_link((select token from ids where name = 'dan'), true) $$) || ' '
          || (select count(*) from my_org_invitations()), 'not_found 0', 'An expired invitation cannot be accepted');

-- Roles.
reset role;
insert into organization_members (org_id, user_id, role) values ('00000000-0000-0000-0000-0000000037f1', '00000000-0000-0000-0000-0000000037c1', 'member');
select pg_temp.login('00000000-0000-0000-0000-0000000037c1');
select is(pg_temp.try($$ select set_member_role('00000000-0000-0000-0000-0000000037f1', '00000000-0000-0000-0000-0000000037c1', 'admin') $$),
    'forbidden', 'A member cannot make themselves admin');
select pg_temp.login('00000000-0000-0000-0000-0000000037b1');
select is(pg_temp.try($$ select set_member_role('00000000-0000-0000-0000-0000000037f1', '00000000-0000-0000-0000-0000000037b1', 'member') $$),
    'last_admin', 'The last admin cannot step down');
select is(pg_temp.try($$ select set_member_role('00000000-0000-0000-0000-0000000037f1', '00000000-0000-0000-0000-0000000037c1', 'admin') $$)
          || ' ' || pg_temp.try($$ select set_member_role('00000000-0000-0000-0000-0000000037f1', '00000000-0000-0000-0000-0000000037b1', 'member') $$),
    'ok ok', 'The admin makes a member admin, and can then step down');

select * from finish();
