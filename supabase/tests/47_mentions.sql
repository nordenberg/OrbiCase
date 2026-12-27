-- @-mentions (0068): a mentioned participant who can read the post gets the case lifted with a
-- mark; others and outsiders are not marked; marking the row done clears it.

select plan(7);

create function pg_temp.login(p_user uuid) returns void language sql as $$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
           set_config('role', 'authenticated', true);
$$;
create function pg_temp.mention(p_user text) returns jsonb language sql as $$
    select jsonb_build_object('type', 'doc', 'content', jsonb_build_array(jsonb_build_object('type', 'paragraph',
        'content', jsonb_build_array(jsonb_build_object('type', 'mention', 'attrs', jsonb_build_object('id', p_user, 'label', 'X'))))));
$$;
grant execute on function pg_temp.mention(text) to authenticated;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000047a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ola@f47.se', now(), '{"full_name":"Ola"}'),
  ('00000000-0000-0000-0000-0000000047a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'anna@f47.se', now(), '{"full_name":"Anna"}'),
  ('00000000-0000-0000-0000-0000000047a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'eva@f47.se', now(), '{"full_name":"Eva"}');

select pg_temp.login('00000000-0000-0000-0000-0000000047a1');
insert into cases (id, title) values ('00000000-0000-0000-0000-0000000c4701', 'Offert');
reset role;
insert into case_participants (case_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000c4701', '00000000-0000-0000-0000-0000000047a2', 'participant'),
  ('00000000-0000-0000-0000-0000000c4701', '00000000-0000-0000-0000-0000000047a3', 'participant');
update user_inbox_items set is_unread = false, inbox_state = 'done' where case_id = '00000000-0000-0000-0000-0000000c4701';

select is(mentioned_ids(pg_temp.mention('00000000-0000-0000-0000-0000000047a2') || '{"x": {"type": "mention", "attrs": {"id": "nonsense"}}}'),
    array['00000000-0000-0000-0000-0000000047a2']::uuid[], 'Mentions are read from the document; malformed ids are ignored');

-- A private post to Ola and Anna mentioning both Anna and Eva: only Anna can read it.
select pg_temp.login('00000000-0000-0000-0000-0000000047a1');
select post_message('00000000-0000-0000-0000-0000000e4701', '00000000-0000-0000-0000-0000000c4701', '@Anna @Eva',
    array['00000000-0000-0000-0000-0000000047a1', '00000000-0000-0000-0000-0000000047a2']::uuid[], null, '{}',
    pg_temp.mention('00000000-0000-0000-0000-0000000047a2') || jsonb_build_object('more', pg_temp.mention('00000000-0000-0000-0000-0000000047a3')));
reset role;
select is((select mentioned::text || ':' || inbox_state from user_inbox_items
           where user_id = '00000000-0000-0000-0000-0000000047a2' and case_id = '00000000-0000-0000-0000-0000000c4701'),
    'true:inbox', 'The mentioned participant who can read the post gets the case lifted with a mark');
select is((select mentioned from user_inbox_items
           where user_id = '00000000-0000-0000-0000-0000000047a3' and case_id = '00000000-0000-0000-0000-0000000c4701'),
    false, 'A mention in a post the person cannot read marks nothing');
select is((select mentioned from user_inbox_items
           where user_id = '00000000-0000-0000-0000-0000000047a1' and case_id = '00000000-0000-0000-0000-0000000c4701'),
    false, 'The writer is not marked');

-- Anna marks it done: the mark goes.
select pg_temp.login('00000000-0000-0000-0000-0000000047a2');
update user_inbox_items set inbox_state = 'done' where case_id = '00000000-0000-0000-0000-0000000c4701';
reset role;
select is((select mentioned from user_inbox_items
           where user_id = '00000000-0000-0000-0000-0000000047a2' and case_id = '00000000-0000-0000-0000-0000000c4701'),
    false, 'Marking the row done clears the mark');

-- An edit that adds Eva to a public post marks her.
select pg_temp.login('00000000-0000-0000-0000-0000000047a1');
select post_message('00000000-0000-0000-0000-0000000e4702', '00000000-0000-0000-0000-0000000c4701', 'Hej', null);
select edit_event('00000000-0000-0000-0000-0000000e4702', 'Hej @Eva', pg_temp.mention('00000000-0000-0000-0000-0000000047a3'));
reset role;
select is((select mentioned from user_inbox_items
           where user_id = '00000000-0000-0000-0000-0000000047a3' and case_id = '00000000-0000-0000-0000-0000000c4701'),
    true, 'A mention added by an edit counts');

select pg_temp.login('00000000-0000-0000-0000-0000000047a2');
select throws_ok($$ update user_inbox_items set mentioned = true $$, '42501', null, 'Nobody sets the mark by hand');

select * from finish();
