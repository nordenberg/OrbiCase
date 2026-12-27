-- Privilege guards (access matrix, 2026-12-21). These look at the whole schema, not one feature,
-- so a future migration that opens something by mistake fails here. When a test fails because
-- you added something on purpose: update the list below in the same change, and make sure the
-- new table/function has its own pgTAP test of who may see and do what.

select plan(8);

-- 1. Every table in public has row level security on.
select is(
    (select array_agg(c.relname::text order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity),
    null, 'Every table has RLS enabled');

-- 2. Anonymous visitors have no rights on any table.
select is(
    (select array_agg(distinct table_name::text) from information_schema.role_table_grants
     where grantee = 'anon' and table_schema = 'public'),
    null, 'anon has no table privileges');

-- 3. No TRUNCATE / TRIGGER / REFERENCES for signed-in users (TRUNCATE would bypass RLS).
select is(
    (select array_agg(distinct table_name::text || ':' || privilege_type) from information_schema.role_table_grants
     where grantee = 'authenticated' and table_schema = 'public'
       and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')),
    null, 'authenticated cannot truncate, add triggers or references');

-- 4. Exactly these tables can be written by signed-in users (directly; the rest only through functions).
select results_eq(
    $$ select (c.relname::text || ':' ||
              concat_ws('', case when has_any_column_privilege('authenticated', c.oid, 'INSERT') then 'I' end,
                            case when has_any_column_privilege('authenticated', c.oid, 'UPDATE') then 'U' end,
                            case when has_table_privilege('authenticated', c.oid, 'DELETE') then 'D' end)) collate "default"
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
         and (has_any_column_privilege('authenticated', c.oid, 'INSERT')
              or has_any_column_privilege('authenticated', c.oid, 'UPDATE')
              or has_table_privilege('authenticated', c.oid, 'DELETE'))
       order by 1 $$,
    $$ values ('case_access_exclusions:ID'), ('case_events:I'), ('case_participants:IUD'), ('cases:IUD'),
              ('organizations:U'), ('user_identities:IUD'), ('user_inbox_items:U'), ('user_preferences:U') $$,
    'Only the intended tables are writable by signed-in users');

-- 5. No function of ours can be run by anonymous visitors.
select is(
    (select array_agg(p.proname::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and pg_get_userbyid(p.proowner) = current_user
       and has_function_privilege('anon', p.oid, 'execute')),
    null, 'anon cannot execute any function');

-- 6. Every function has a fixed search_path (SECURITY DEFINER without one can be hijacked).
select is(
    (select array_agg(p.proname::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and pg_get_userbyid(p.proowner) = current_user and p.prokind = 'f'
       and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
    null, 'Every function has a fixed search_path');

-- 7. Trigger functions are never callable by clients.
select is(
    (select array_agg(p.proname::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prorettype in ('trigger'::regtype, 'event_trigger'::regtype)
       and has_function_privilege('authenticated', p.oid, 'execute')),
    null, 'Trigger functions are not executable by clients');

-- 8. Exactly these SECURITY DEFINER functions (they bypass RLS and check access themselves) can be
--    called by signed-in users. A new one must be added here – and get its own access tests.
select results_eq(
    $$ select p.proname::text collate "default" from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute')
       order by 1 $$,
    $$ values ('accept_engagement'), ('all_have_case_access'), ('answer_org_invitation'), ('answer_org_invitation_by_link'), ('availability'), ('begin_upload'), ('can_contribute'), ('can_listen'),
              ('can_manage_availability'), ('can_read_file'), ('can_see_event'), ('can_see_person'), ('can_see_revision'),
              ('can_write_file'), ('cancel_org_invitation'), ('case_breadcrumb'), ('case_fields'), ('case_files'), ('case_moves_out'), ('case_people'), ('create_managed_org'), ('current_origin'),
              ('current_region'), ('delete_event'), ('dismiss_case_move'), ('dismiss_reports'), ('edit_event'), ('end_membership'), ('engagement_customers'), ('engagement_requests'), ('engagements_for'), ('event_case_admin'), ('find_customer'),
              ('finish_upload'), ('hand_over_case'), ('handover_cases'), ('has_case_access'), ('invite_to_case'), ('invite_to_org'), ('is_case_owner'), ('is_org_member'), ('is_system_admin'), ('lending_customers'),
              ('managed_orgs'), ('mark_engagement_seen'), ('move_case_org'), ('my_addresses'), ('my_case_orgs'), ('my_employers'), ('my_engagement_news'), ('my_locale'), ('my_org_invitations'), ('my_orgs'), ('my_personal_org_id'), ('my_planning_orgs'), ('new_case_defaults'), ('note_invite_attempt'),
              ('open_report_count'), ('open_reports'), ('org_directory'), ('org_invitation_by_link'), ('org_invitation_token'), ('org_leaving'), ('org_people'), ('person_card'), ('person_cards'), ('planning_load'), ('planning_people'), ('planning_time'),
              ('post_message'), ('project_fields'), ('propose_engagement_by_email'), ('propose_engagements'), ('purge_event'), ('remove_address'), ('remove_attachment'),
              ('remove_day_adjustment'), ('remove_days_off'), ('remove_engagement'), ('remove_org_days_off'), ('remove_participant'), ('report_event'), ('return_case_move'),
              ('save_engagement'), ('search_cases'), ('search_posts'), ('set_address_org'), ('set_case_field'), ('set_case_helper'), ('set_day_adjustment'), ('set_days_off'), ('set_employer_time'), ('set_engagement_address'), ('set_engagement_name'), ('set_member_role'), ('set_my_avatar'), ('set_my_employment'), ('set_my_name'), ('set_org_days_off'), ('set_project_fields'),
              ('set_topic_resolved'), ('set_work_cycle'), ('start_planning_trial'), ('subcase_assignees'),
              ('suggest_invite_role'), ('sys_cancel_invitation'), ('sys_create_org'), ('sys_invite_admin'), ('sys_open_invitations'), ('sys_org_members'), ('sys_orgs'), ('sys_set_admin'), ('sys_update_org'), ('team_add_subcase'), ('team_case'), ('team_create_project'), ('team_load'), ('team_people'), ('team_post_message'), ('team_time'),
              ('team_update_case'), ('topic_to_subcase') $$,
    'Only the reviewed SECURITY DEFINER functions are callable');

select * from finish();
