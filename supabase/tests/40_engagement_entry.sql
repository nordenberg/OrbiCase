-- The engagement as the way in (0056): a managed customer organization for a customer outside the
-- system; an accepted engagement makes the consultant a member (not an employee); the customer
-- proposes by email; the address at the customer is tied; the person gets a notice.

select plan(16);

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
  ('00000000-0000-0000-0000-0000000040a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss@k40.se', now(), '{"full_name":"Boss"}'),
  ('00000000-0000-0000-0000-0000000040b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'erik@k40.se', now(), '{"full_name":"Erik"}'),
  ('00000000-0000-0000-0000-0000000040c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kadm@kund40.se', now(), '{"full_name":"Kadm"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000040f1', 'Konsult40', 'konsult40', 'growth'),
  ('00000000-0000-0000-0000-0000000040f2', 'Kund40', 'kund40', 'growth');
insert into organization_members (org_id, user_id, role, is_employee) values
  ('00000000-0000-0000-0000-0000000040f1', '00000000-0000-0000-0000-0000000040a1', 'admin', true),
  ('00000000-0000-0000-0000-0000000040f1', '00000000-0000-0000-0000-0000000040b1', 'member', true),
  ('00000000-0000-0000-0000-0000000040f2', '00000000-0000-0000-0000-0000000040c1', 'admin', true);
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000040f1'
 where user_id in ('00000000-0000-0000-0000-0000000040a1', '00000000-0000-0000-0000-0000000040b1');
-- Erik already has his address at the customer on his account.
insert into user_identities (user_id, email, label, identity_type, is_verified) values
  ('00000000-0000-0000-0000-0000000040b1', 'erik@kund40.se', 'erik@kund40.se', 'business', true);

-- A managed customer organization.
select pg_temp.login('00000000-0000-0000-0000-0000000040b1');
select is(pg_temp.try($$ select create_managed_org('00000000-0000-0000-0000-0000000040f1', 'Peab') $$), 'forbidden',
    'An employee cannot create a managed organization');
select pg_temp.login('00000000-0000-0000-0000-0000000040a1');
select is(pg_temp.try($$ insert into ids select 'peab', create_managed_org('00000000-0000-0000-0000-0000000040f1', 'Peab') $$), 'ok',
    'The employer''s admin creates one for a customer outside the system');
select is((select name from managed_orgs('00000000-0000-0000-0000-0000000040f1')), 'Peab', 'and sees it');
select is((select string_agg(name || ':' || managed, ' ') from engagement_customers('00000000-0000-0000-0000-0000000040b1')),
    'Peab:true', 'It is a customer an engagement for Erik can be with');
select is(pg_temp.try($$ select invite_to_org((select id from ids where name = 'peab'), 'x@peab.se') $$), 'managed_org_no_employees',
    'It has no employees');
select is(pg_temp.try($$ insert into ids select 'e1', save_engagement(null, '00000000-0000-0000-0000-0000000040b1', (select id from ids where name = 'peab'),
                          '2027-03-01', '2027-06-30', 1, '2027-03-01', array[0,480,0,480,0,0,0]) $$), 'ok',
    'The admin lends Erik to it');
reset role;
select is((select accepted_at is not null from engagements where id = (select id from ids where name = 'e1')), true,
    'Accepted at once: the same admin is on both sides');
select is((select role || ':' || is_employee from organization_members
            where org_id = (select id from ids where name = 'peab') and user_id = '00000000-0000-0000-0000-0000000040b1'),
    'member:false', 'Erik is a member of the customer, not an employee');
select is((select own_org('00000000-0000-0000-0000-0000000040b1')), '00000000-0000-0000-0000-0000000040f1'::uuid,
    'His own organization is still the employer');

select pg_temp.login('00000000-0000-0000-0000-0000000040b1');
select is((select org_name || ':' || state from my_engagement_news()), 'Peab:started', 'Erik gets a notice');
select mark_engagement_seen((select id from my_engagement_news()));
select is((select count(*)::int from my_engagement_news()), 0, 'until he has seen it');

-- A real customer proposes by email.
select pg_temp.login('00000000-0000-0000-0000-0000000040c1');
select is(pg_temp.try($$ select propose_engagement_by_email('00000000-0000-0000-0000-0000000040f2', 'ingen@nowhere.se',
                          '2027-03-01', null, 1, '2027-03-01', array[480,0,0,0,0,0,0]) $$), 'invitee_has_no_account',
    'Only to someone with an account');
select is(pg_temp.try($$ insert into ids select 'e2', propose_engagement_by_email('00000000-0000-0000-0000-0000000040f2', 'Erik@Kund40.se',
                          '2027-03-01', null, 1, '2027-03-01', array[480,0,0,0,0,0,0]) $$), 'ok',
    'The customer''s admin proposes to Erik by his address there');
select pg_temp.login('00000000-0000-0000-0000-0000000040b1');
select is((select org_name || ':' || state from my_engagement_news()), 'Kund40:proposal', 'Erik sees the proposal');
select is(pg_temp.try($$ select accept_engagement((select id from ids where name = 'e2')) $$), 'ok', 'and accepts');
select is((select org_name from my_addresses() where email = 'erik@kund40.se'), 'Kund40',
    'He is a member now, and the address belongs to the customer');

select * from finish();
