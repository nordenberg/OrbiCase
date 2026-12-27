-- Handover when leaving (0057): open cases where the person is the assignee or the only owner go
-- to someone else first; until then the membership is leaving and gets no new cases; then the
-- membership and all participation end. Ended engagements start the same.

select plan(14);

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
  ('00000000-0000-0000-0000-0000000041a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kadm@k41.se', now(), '{"full_name":"Kadm"}'),
  ('00000000-0000-0000-0000-0000000041b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kons@x41.se', now(), '{"full_name":"Kons"}'),
  ('00000000-0000-0000-0000-0000000041c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kollega@k41.se', now(), '{"full_name":"Kollega"}'),
  ('00000000-0000-0000-0000-0000000041d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dora@x41.se', now(), '{"full_name":"Dora"}');
insert into organizations (id, name, slug, plan_tier) values ('00000000-0000-0000-0000-0000000041f1', 'Kund41', 'kund41', 'growth');
insert into organization_members (org_id, user_id, role, is_employee) values
  ('00000000-0000-0000-0000-0000000041f1', '00000000-0000-0000-0000-0000000041a1', 'admin', true),
  ('00000000-0000-0000-0000-0000000041f1', '00000000-0000-0000-0000-0000000041b1', 'member', false),
  ('00000000-0000-0000-0000-0000000041f1', '00000000-0000-0000-0000-0000000041c1', 'member', true),
  ('00000000-0000-0000-0000-0000000041f1', '00000000-0000-0000-0000-0000000041d1', 'member', false);
insert into engagements (user_id, org_id, starts_on, ends_on, weeks, week1_start, minutes, proposed_side, accepted_at) values
  ('00000000-0000-0000-0000-0000000041b1', '00000000-0000-0000-0000-0000000041f1', '2026-01-05', null, 1, '2026-01-05', '{480,0,0,0,0,0,0}', 'org', now()),
  ('00000000-0000-0000-0000-0000000041d1', '00000000-0000-0000-0000-0000000041f1', '2026-01-05', local_today() - 1, 1, '2026-01-05', '{480,0,0,0,0,0,0}', 'org', now());
-- A: Kons is assignee (Kadm owns). B: Kons is the only owner. C: Kons owns with Kadm. D: closed.
insert into cases (id, owner_org_id, title, assignee_id, created_by, access_mode) values
  ('00000000-0000-0000-0000-0000000c4101', '00000000-0000-0000-0000-0000000041f1', 'A', '00000000-0000-0000-0000-0000000041b1', '00000000-0000-0000-0000-0000000041a1', 'owners'),
  ('00000000-0000-0000-0000-0000000c4102', '00000000-0000-0000-0000-0000000041f1', 'B', null, '00000000-0000-0000-0000-0000000041b1', 'owners'),
  ('00000000-0000-0000-0000-0000000c4103', '00000000-0000-0000-0000-0000000041f1', 'C', null, '00000000-0000-0000-0000-0000000041b1', 'owners');
insert into cases (id, owner_org_id, title, assignee_id, created_by, status) values
  ('00000000-0000-0000-0000-0000000c4104', '00000000-0000-0000-0000-0000000041f1', 'D', '00000000-0000-0000-0000-0000000041b1', '00000000-0000-0000-0000-0000000041a1', 'closed');
insert into case_participants (case_id, user_id, role) values ('00000000-0000-0000-0000-0000000c4103', '00000000-0000-0000-0000-0000000041a1', 'owner');

-- An engagement that has ended, with nothing to hand over: the worker ends the membership.
select is(process_ended_engagements(), 1, 'The worker finds one ended engagement');
select is((select count(*)::int from organization_members where org_id = '00000000-0000-0000-0000-0000000041f1'
            and user_id = '00000000-0000-0000-0000-0000000041d1'), 0, 'and with nothing to hand over the membership ends');

select pg_temp.login('00000000-0000-0000-0000-0000000041c1');
select is(pg_temp.try($$ select * from handover_cases('00000000-0000-0000-0000-0000000041f1', '00000000-0000-0000-0000-0000000041b1') $$),
    'forbidden', 'A colleague does not see someone else''s list');

select pg_temp.login('00000000-0000-0000-0000-0000000041a1');
select is((select string_agg(title || ':' || is_assignee || ':' || is_sole_owner, ' ' order by title)
             from handover_cases('00000000-0000-0000-0000-0000000041f1', '00000000-0000-0000-0000-0000000041b1')),
    'A:true:false B:false:true', 'Open cases where Kons is assignee or the only owner');
select is(end_membership('00000000-0000-0000-0000-0000000041f1', '00000000-0000-0000-0000-0000000041b1'), 2,
    'Ending the membership: two cases left to hand over');
select is((select leaving from org_people('00000000-0000-0000-0000-0000000041f1') where user_id = '00000000-0000-0000-0000-0000000041b1'), true,
    'Kons is leaving');
select is((select count(*)::int from org_leaving('00000000-0000-0000-0000-0000000041f1') where leaving and open_cases = 2), 1,
    'and the admin sees it');
select is(pg_temp.try($$ insert into cases (owner_org_id, title, assignee_id)
                          values ('00000000-0000-0000-0000-0000000041f1', 'Ny', '00000000-0000-0000-0000-0000000041b1') $$),
    'person_leaving', 'Someone leaving gets no new cases');
select is(pg_temp.try($$ select hand_over_case('00000000-0000-0000-0000-0000000041f1', '00000000-0000-0000-0000-0000000c4101',
                          '00000000-0000-0000-0000-0000000041b1', '00000000-0000-0000-0000-0000000041b1') $$),
    'handover_target_invalid', 'Not to the one leaving');
select is(hand_over_case('00000000-0000-0000-0000-0000000041f1', '00000000-0000-0000-0000-0000000c4101',
                         '00000000-0000-0000-0000-0000000041b1', '00000000-0000-0000-0000-0000000041c1'), 1,
    'A goes to the colleague');
reset role;
select is((select assignee_id from cases where id = '00000000-0000-0000-0000-0000000c4101'), '00000000-0000-0000-0000-0000000041c1'::uuid,
    'who is the assignee now');
select is((select count(*)::int from case_events where case_id = '00000000-0000-0000-0000-0000000c4101' and event_type = 'handover'), 1,
    'and the thread says so');
select pg_temp.login('00000000-0000-0000-0000-0000000041a1');
select is(hand_over_case('00000000-0000-0000-0000-0000000041f1', '00000000-0000-0000-0000-0000000c4102',
                         '00000000-0000-0000-0000-0000000041b1', '00000000-0000-0000-0000-0000000041c1'), 0,
    'B too: nothing left');
reset role;
select is((select count(*)::int from organization_members where org_id = '00000000-0000-0000-0000-0000000041f1' and user_id = '00000000-0000-0000-0000-0000000041b1')
          + (select count(*)::int from case_participants p join cases c on c.id = p.case_id
              where c.owner_org_id = '00000000-0000-0000-0000-0000000041f1' and p.user_id = '00000000-0000-0000-0000-0000000041b1'), 0,
    'The membership and every participation in the organization''s cases have ended');

select * from finish();
