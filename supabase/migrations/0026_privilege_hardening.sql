-- Privilege hardening (access matrix, 2026-12-21). Found when mapping every table and function:
--  1. anon and authenticated had TRUNCATE/TRIGGER/REFERENCES on the tables (Supabase defaults).
--     TRUNCATE bypasses RLS; the app's API has no such command, but the right should not exist.
--  2. helper functions could be executed by anon (default EXECUTE to PUBLIC). They answer "no"
--     without a user, but nothing should be open to anon.
--  3. four simple functions had no fixed search_path.
-- The test 17_privileges.sql guards all of this for future migrations.

-- 1. Tables: anon gets nothing; authenticated keeps only what the migrations granted on purpose.
revoke all on all tables in schema public from anon;
revoke truncate, trigger, references on all tables in schema public from authenticated;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke truncate, trigger, references on tables from authenticated;

-- 2. Functions: keep what authenticated can run today, but as an explicit grant; close PUBLIC and anon.
--    Trigger and event-trigger functions (incl. Supabase's rls_auto_enable for ensure_rls) are run by
--    the database, never called: no client gets EXECUTE on them.
do $$
declare f record;
begin
    for f in
        select p.oid::regprocedure as sig,
               has_function_privilege('authenticated', p.oid, 'execute') as auth,
               p.prorettype in ('trigger'::regtype, 'event_trigger'::regtype) as is_trigger
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prokind = 'f' and pg_get_userbyid(p.proowner) = current_user
    loop
        if f.auth and not f.is_trigger then
            execute format('grant execute on function %s to authenticated', f.sig);
        end if;
        execute format('revoke execute on function %s from public, anon', f.sig);
        if f.is_trigger then
            execute format('revoke execute on function %s from authenticated', f.sig);
        end if;
    end loop;
end $$;
-- New functions are not executable by everyone by default; each migration grants what it means to.
alter default privileges in schema public revoke execute on functions from public, anon;

-- 3. A fixed search_path on the functions that lacked one.
alter function public.add_working_days(date, integer) set search_path = public;
alter function public.local_today() set search_path = public;
alter function public.set_updated_at() set search_path = public;
alter function public.valid_email(text) set search_path = public;
