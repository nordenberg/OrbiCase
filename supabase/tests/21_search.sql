-- Search (0029): what is found, and that nobody finds what they could not open.

select plan(16);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.logout() returns void language sql as $$
    select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;
create function pg_temp.cases(p_q text) returns text language sql as $$
    select coalesce(string_agg(title, ', ' order by title), '') from search_cases(p_q);
$$;
create function pg_temp.posts(p_q text) returns text language sql as $$
    select coalesce(string_agg(content_text, ', ' order by content_text), '') from search_posts(p_q);
$$;
grant execute on function pg_temp.cases(text), pg_temp.posts(text) to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-0000000021a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@firma21.se', now(), '{"full_name":"A"}'),
  ('00000000-0000-0000-0000-0000000021b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@firma21.se', now(), '{"full_name":"B"}'),
  ('00000000-0000-0000-0000-0000000021c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c@firma21.se', now(), '{"full_name":"C"}'),
  ('00000000-0000-0000-0000-0000000021d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'd@firma21.se', now(), '{"full_name":"D"}');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000021f1', 'Firma21', 'firma21-search');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000021f1', '00000000-0000-0000-0000-0000000021a1', 'admin');

-- A owns K (with a description) and its subcase S; B and D are in K; C is an outsider.
select pg_temp.login('00000000-0000-0000-0000-0000000021a1');
insert into cases (id, owner_org_id, title, access_mode, description_json) values
  ('00000000-0000-0000-0000-0000000c2101', '00000000-0000-0000-0000-0000000021f1', 'Projektplan Göteborg', 'owners',
   '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Lunch: räksmörgåsar till alla"}]}]}');
insert into cases (id, owner_org_id, parent_case_id, title) values
  ('00000000-0000-0000-0000-0000000c2102', '00000000-0000-0000-0000-0000000021f1', '00000000-0000-0000-0000-0000000c2101', 'Offert till kund');
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c2101', '00000000-0000-0000-0000-0000000021b1', 'participant'),
  ('00000000-0000-0000-0000-0000000c2101', '00000000-0000-0000-0000-0000000021d1', 'participant');
select post_message('00000000-0000-0000-0000-0000000e2101', '00000000-0000-0000-0000-0000000c2101', 'Offerten är skickad', null);
select post_message('00000000-0000-0000-0000-0000000e2102', '00000000-0000-0000-0000-0000000c2101', 'Hemlig budget',
                    array['00000000-0000-0000-0000-0000000021b1'::uuid]);
select post_message('00000000-0000-0000-0000-0000000e2103', '00000000-0000-0000-0000-0000000c2101', 'Fel offert, borttagen', null);
select delete_event('00000000-0000-0000-0000-0000000e2103');

-- ---------------------------------------------------------------------------
-- What is found
-- ---------------------------------------------------------------------------
select is(pg_temp.cases('offert'), 'Offert till kund', 'A word finds the case by its title');
select is(pg_temp.posts('offert'), 'Offerten är skickad', 'and posts that start with it ("offert" → "Offerten")');
select is(pg_temp.posts('OFFERT skick'), 'Offerten är skickad', 'Several words: all must match, any case');
select is(pg_temp.cases('plan'), 'Projektplan Göteborg', 'Part of a word in the title ("plan" in "Projektplan")');
select is(pg_temp.cases('räksmörg'), 'Projektplan Göteborg', 'The description is searched too, with å/ä/ö');
select is((select title_hit from search_cases('räksmörg')), false, 'and is ranked below a title hit');
select is((select title_hit from search_cases('göteborg')), true, 'A title hit is marked');
select is(pg_temp.posts('borttagen'), '', 'Deleted posts are not found');
select is(pg_temp.cases('o'), '', 'One letter: no search');
select lives_ok($$ select * from search_cases($q$ ' & | ! : * ( ) % _ \ $q$) $$, 'Odd characters do not break the query');

-- ---------------------------------------------------------------------------
-- Nobody finds what they could not open
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-0000000021b1');
select is(pg_temp.posts('budget'), 'Hemlig budget', 'B finds the private post sent to him');
select is(pg_temp.cases('offert'), 'Offert till kund', 'and the subcase he has inherited access to');

select pg_temp.login('00000000-0000-0000-0000-0000000021d1');
select is(pg_temp.posts('budget'), '', 'D, also in the case, does not find a private post not sent to her');

select pg_temp.login('00000000-0000-0000-0000-0000000021c1');
select is(pg_temp.cases('offert') || pg_temp.cases('göteborg') || pg_temp.posts('offert'), '', 'An outsider finds nothing');

select pg_temp.logout();
set local role anon;
select throws_ok($$ select * from search_cases('offert') $$, '42501', null, 'anon cannot search');
reset role;
select ok(has_function_privilege('authenticated', 'public.search_posts(text, int)', 'execute'), 'Signed-in users can');

select * from finish();
