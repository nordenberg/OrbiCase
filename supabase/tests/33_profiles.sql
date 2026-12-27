-- Names and photos (0048): my name sets display_name; a photo is mine to set and is seen only
-- by people who share an organization or a case with me.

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

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000033a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ann@p33.se', now(), '{"full_name":"ann"}'),
  ('00000000-0000-0000-0000-0000000033b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kim@p33.se', now(), '{"full_name":"Kim"}'),
  ('00000000-0000-0000-0000-0000000033d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'x@x33.se', now(), '{"full_name":"X"}');
insert into organizations (id, name, slug) values ('00000000-0000-0000-0000-0000000033f1', 'P33', 'p33');
insert into organization_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000033f1', '00000000-0000-0000-0000-0000000033a1', 'member'),
  ('00000000-0000-0000-0000-0000000033f1', '00000000-0000-0000-0000-0000000033b1', 'member');
insert into cases (id, owner_org_id, title, access_mode, created_by) values
  ('00000000-0000-0000-0000-0000000c3301', '00000000-0000-0000-0000-0000000033f1', 'C', 'org', '00000000-0000-0000-0000-0000000033a1');
-- Ann's uploaded photo, and one in Kim's folder.
insert into storage.objects (bucket_id, name, owner) values
  ('avatars', '00000000-0000-0000-0000-0000000033a1/00000000-0000-0000-0000-0000000a3301.webp', '00000000-0000-0000-0000-0000000033a1'),
  ('avatars', '00000000-0000-0000-0000-0000000033b1/00000000-0000-0000-0000-0000000a3302.webp', '00000000-0000-0000-0000-0000000033b1');

select pg_temp.login('00000000-0000-0000-0000-0000000033a1');
select is(pg_temp.try($$ select set_my_name('  Ann ', 'Berg') $$), 'ok', 'I set my name');
select is((select display_name from user_preferences where user_id = '00000000-0000-0000-0000-0000000033a1'), 'Ann Berg',
    'and it becomes the name everyone reads');
select is(pg_temp.try($$ select set_my_name(' ', '') $$), 'invalid', 'A name is needed');
select is(pg_temp.try($$ select set_my_avatar('00000000-0000-0000-0000-0000000033b1/00000000-0000-0000-0000-0000000a3302.webp') $$), 'invalid',
    'Not someone else''s photo');
select is(pg_temp.try($$ select set_my_avatar('00000000-0000-0000-0000-0000000033a1/00000000-0000-0000-0000-0000000a3399.webp') $$), 'invalid',
    'Not a photo that was never uploaded');
select is(pg_temp.try($$ select set_my_avatar('00000000-0000-0000-0000-0000000033a1/00000000-0000-0000-0000-0000000a3301.webp') $$), 'ok',
    'My uploaded photo');
select is((select avatar_path from case_people('00000000-0000-0000-0000-0000000c3301') where user_id = '00000000-0000-0000-0000-0000000033a1'),
    '00000000-0000-0000-0000-0000000033a1/00000000-0000-0000-0000-0000000a3301.webp', 'The case''s people carry the photo');

select pg_temp.login('00000000-0000-0000-0000-0000000033b1');
select is((select count(*)::int from storage.objects where bucket_id = 'avatars'
             and name = '00000000-0000-0000-0000-0000000033a1/00000000-0000-0000-0000-0000000a3301.webp'), 1,
    'A colleague sees the photo');
select is(pg_temp.try($$ insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-0000-0000-0000000033a1/00000000-0000-0000-0000-0000000a3303.webp') $$) <> 'ok',
    true, 'but cannot upload into my folder');

select pg_temp.login('00000000-0000-0000-0000-0000000033d1');
select is((select count(*)::int from storage.objects where bucket_id = 'avatars'
             and name = '00000000-0000-0000-0000-0000000033a1/00000000-0000-0000-0000-0000000a3301.webp'), 0,
    'A stranger does not');

select * from finish();
