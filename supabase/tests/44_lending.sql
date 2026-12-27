-- Lending from an organization (0063): its admin proposes engagements for several of its
-- consultants in one round, to a known customer or one found by the contact; the customer's admin
-- sees the round together. Nobody lends people of another organization.

select plan(12);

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

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000044a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'boss@k44.se', now(), '{"full_name":"Boss"}'),
  ('00000000-0000-0000-0000-0000000044a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'anna@k44.se', now(), '{"full_name":"Anna"}'),
  ('00000000-0000-0000-0000-0000000044a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bo@k44.se', now(), '{"full_name":"Bo"}'),
  ('00000000-0000-0000-0000-0000000044b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kadm@kund44.se', now(), '{"full_name":"Kadm"}'),
  ('00000000-0000-0000-0000-0000000044b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kmem@kund44.se', now(), '{"full_name":"Kmem"}');
insert into organizations (id, name, slug, plan_tier) values
  ('00000000-0000-0000-0000-0000000044f1', 'Konsult44', 'konsult44', 'growth'),
  ('00000000-0000-0000-0000-0000000044f2', 'Kund44', 'kund44', 'growth');
insert into organization_members (org_id, user_id, role, is_employee) values
  ('00000000-0000-0000-0000-0000000044f1', '00000000-0000-0000-0000-0000000044a1', 'admin', true),
  ('00000000-0000-0000-0000-0000000044f1', '00000000-0000-0000-0000-0000000044a2', 'member', true),
  ('00000000-0000-0000-0000-0000000044f1', '00000000-0000-0000-0000-0000000044a3', 'member', true),
  ('00000000-0000-0000-0000-0000000044f2', '00000000-0000-0000-0000-0000000044b1', 'admin', true),
  ('00000000-0000-0000-0000-0000000044f2', '00000000-0000-0000-0000-0000000044b2', 'member', true);
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000044f1'
 where user_id in ('00000000-0000-0000-0000-0000000044a1', '00000000-0000-0000-0000-0000000044a2', '00000000-0000-0000-0000-0000000044a3');
update user_preferences set home_org_id = '00000000-0000-0000-0000-0000000044f2'
 where user_id in ('00000000-0000-0000-0000-0000000044b1', '00000000-0000-0000-0000-0000000044b2');

select pg_temp.login('00000000-0000-0000-0000-0000000044a2');
select is(pg_temp.try($$ select propose_engagements('00000000-0000-0000-0000-0000000044f1', array['00000000-0000-0000-0000-0000000044a2'::uuid],
                          null, 'kmem@kund44.se', false, null, '2027-03-01', null, 1, '2027-03-01', array[0,480,0,0,0,0,0]) $$), 'forbidden',
    'A consultant who is not admin cannot lend from the organization');
select is(pg_temp.try($$ select propose_engagements(null, array['00000000-0000-0000-0000-0000000044a3'::uuid],
                          null, 'kmem@kund44.se', false, null, '2027-03-01', null, 1, '2027-03-01', array[0,480,0,0,0,0,0]) $$), 'forbidden',
    'nor lend a colleague as themselves');

select pg_temp.login('00000000-0000-0000-0000-0000000044a1');
select is((select count(*)::int from lending_customers('00000000-0000-0000-0000-0000000044f1')), 0, 'No known customers yet');
select is(pg_temp.try($$ select propose_engagements('00000000-0000-0000-0000-0000000044f1',
                          array['00000000-0000-0000-0000-0000000044a2', '00000000-0000-0000-0000-0000000044b2']::uuid[],
                          null, 'kmem@kund44.se', false, null, '2027-03-01', null, 1, '2027-03-01', array[0,480,0,0,0,0,0]) $$), 'forbidden',
    'Only the organization''s own people can be lent');
select is(pg_temp.try($$ select propose_engagements('00000000-0000-0000-0000-0000000044f1',
                          array['00000000-0000-0000-0000-0000000044a2', '00000000-0000-0000-0000-0000000044a3']::uuid[],
                          null, 'kmem@kund44.se', true, 'Nytt intranät', '2027-03-01', '2027-06-30', 1, '2027-03-01', array[0,480,0,0,0,0,0]) $$), 'ok',
    'The admin lends two consultants to the customer found by the contact');

select pg_temp.login('00000000-0000-0000-0000-0000000044b1');
select is((select count(distinct batch_id)::int || ':' || count(*)::int || ':' || count(contact_email)::int from engagement_requests()), '1:2:0',
    'The customer''s admin sees one round of two, with the admin as contact');
select is((select string_agg(distinct name, ',') from engagement_requests()), 'Nytt intranät', 'with the engagement''s name');
select is(pg_temp.try($$ select set_engagement_name((select id from engagement_requests() limit 1), 'Intranät 2027') $$), 'ok',
    'The customer''s admin may rename it');
select is(pg_temp.try($$ select accept_engagement(id) from engagement_requests() $$), 'ok', 'and accepts both');
reset role;
select is((select count(*)::int from organization_members where org_id = '00000000-0000-0000-0000-0000000044f2' and not is_employee), 2,
    'Both consultants are members of the customer');

select pg_temp.login('00000000-0000-0000-0000-0000000044a1');
select is((select string_agg(name, ',') from lending_customers('00000000-0000-0000-0000-0000000044f1')), 'Kund44',
    'Now a known customer of the lending organization');
select is(pg_temp.try($$ select propose_engagements('00000000-0000-0000-0000-0000000044f1', array['00000000-0000-0000-0000-0000000044a2'::uuid],
                          '00000000-0000-0000-0000-0000000044f2', null, false, null, '2027-09-01', null, 1, '2027-08-30', array[0,240,0,0,0,0,0]) $$), 'ok',
    'A new engagement with a known customer needs no contact');

select * from finish();
