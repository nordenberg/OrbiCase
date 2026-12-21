-- 0013_org_locale.sql – default UI language per organization (decision 2026-12-21)
--
-- Order: the user's own choice (user_preferences.locale) → the default of the user's
-- organization → the browser's language. Personal workspaces have no say: their
-- default would otherwise override the browser for people who only use OrbiCase privately.

alter table public.organizations
    add column locale text not null default 'sv' check (locale in ('sv', 'en'));

-- Admins change it through the existing "Admins update org" policy.
grant update (locale) on public.organizations to authenticated;

-- The signed-in user's language: their own choice and their organization's default.
-- With several organizations the oldest one wins (the one they most likely joined first).
create or replace function public.my_locale()
returns table (chosen text, org_default text)
language sql stable security definer set search_path = public as $$
    select
        (select p.locale from user_preferences p where p.user_id = (select auth.uid())),
        (select o.locale
           from organizations o
           join organization_members m on m.org_id = o.id
          where m.user_id = (select auth.uid()) and o.org_type <> 'personal'
          order by o.created_at, o.id
          limit 1);
$$;

revoke execute on function public.my_locale() from public, anon;
grant execute on function public.my_locale() to authenticated;
