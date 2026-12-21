-- ============================================================================
-- 0001_core.sql – regioner, organisationer, användare
-- Spec: CLAUDE.md avsnitt 2, docs/spec/1-produkt.md, docs/spec/6-dataregioner.md
--
-- Efter första körningen i ett nytt regionprojekt, EN gång:
--   insert into public.region_config (region) values ('eu-north-1');
-- (scripts/db.mjs gör det automatiskt utifrån REGION, standard eu-north-1)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Regioner (referensdata – samma innehåll i alla regionprojekt)
-- ----------------------------------------------------------------------------
create table public.regions (
    code        text primary key,                 -- t.ex. 'eu-north-1'
    short_code  text not null unique,             -- t.ex. 'eu' (svarsadress, case_origin)
    relay_url   text,                             -- används först med flera regioner i drift
    is_active   boolean not null default false
);

insert into public.regions (code, short_code, is_active) values
    ('eu-north-1', 'eu', true),
    ('us-east-1',  'us', false);

-- Vilken region är just den här databasen? En rad per projekt.
create table public.region_config (
    id      boolean primary key default true check (id),
    region  text not null references public.regions(code)
);

create or replace function public.current_region()
returns text language plpgsql stable security definer set search_path = public as $$
declare
    v text;
begin
    select region into v from region_config;
    if v is null then
        raise exception 'region_config saknar rad – kör insert into region_config för detta projekt';
    end if;
    return v;
end $$;

-- Systemets adress för ärenden här (case_origin, avsnitt 6).
-- Tills namn och domän är beslutade: regionens kortkod, t.ex. 'eu'.
-- Byts mot 'eu.<domän>' innan riktig data finns.
create or replace function public.current_origin()
returns text language sql stable security definer set search_path = public as $$
    select r.short_code from regions r where r.code = current_region();
$$;

create or replace function public.all_regions()
returns text[] language sql stable security definer set search_path = public as $$
    select array_agg(code order by code) from regions;
$$;

-- ----------------------------------------------------------------------------
-- 2. Organisationer
-- ----------------------------------------------------------------------------
create table public.organizations (
    id                   uuid primary key default gen_random_uuid(),
    name                 text not null,
    slug                 text unique not null,
    org_type             text not null default 'business' check (org_type in ('personal', 'business')),
    plan_tier            text not null default 'free'
        check (plan_tier in ('free', 'personal_plus', 'team_starter', 'growth', 'scale', 'enterprise')),
    storage_quota_gb     int not null default 1,
    data_region          text not null references public.regions(code),
    holiday_calendar     text not null default 'SE',
    stripe_customer_id   text,
    subscription_status  text default 'trialing',
    created_at           timestamptz not null default now()
);
-- Default sätts separat: current_region() får inte utvärderas när tabellen skapas.
alter table public.organizations alter column data_region set default public.current_region();

-- En organisation lagras alltid i den region databasen ligger i.
create or replace function public.enforce_org_region()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.data_region <> current_region() then
        raise exception 'Organisationen hör till % men databasen är %', new.data_region, current_region();
    end if;
    return new;
end $$;

create trigger trg_enforce_org_region before insert or update of data_region on public.organizations
    for each row execute function public.enforce_org_region();

-- Ingen FK mot auth.users: medlemmar kan ha sitt konto i en annan region (avsnitt 6).
create table public.organization_members (
    org_id   uuid references public.organizations(id) on delete cascade,
    user_id  uuid not null,
    role     text not null default 'member' check (role in ('owner', 'admin', 'member')),
    primary key (org_id, user_id)
);
create index idx_org_members_user on public.organization_members (user_id);

-- ----------------------------------------------------------------------------
-- 3. Användarens hemdata (hemregionen)
-- ----------------------------------------------------------------------------
create table public.user_identities (
    id             uuid primary key default gen_random_uuid(),
    user_id        uuid references auth.users(id) on delete cascade not null,
    email          text not null check (email = lower(email)),
    label          text not null,
    identity_type  text not null default 'business' check (identity_type in ('business', 'personal')),
    color_hex      text not null default '#3B82F6',
    is_verified    boolean not null default false,
    created_at     timestamptz not null default now(),
    unique (user_id, email)
);
-- En adress kan bara ägas av en person – men först när den är verifierad.
create unique index uq_user_identities_verified_email on public.user_identities (email) where is_verified;
create index idx_user_identities_user on public.user_identities (user_id);

create table public.user_preferences (
    user_id        uuid primary key references auth.users(id) on delete cascade,
    display_name   text,
    focus_factor   numeric(3,2) not null default 0.70 check (focus_factor > 0 and focus_factor <= 1),
    updated_at     timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 4. Hjälpfunktioner
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
    new.updated_at := now();
    return new;
end $$;

create trigger trg_user_preferences_updated_at before update on public.user_preferences
    for each row execute function public.set_updated_at();

create or replace function public.is_org_member(target_org_id uuid, min_role text default 'member')
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from organization_members m
        where m.org_id = target_org_id and m.user_id = (select auth.uid())
          and case min_role
                when 'owner' then m.role = 'owner'
                when 'admin' then m.role in ('owner', 'admin')
                else true
              end
    );
$$;

-- Den inloggades personliga arbetsyta (skapas automatiskt vid registrering).
create or replace function public.my_personal_org_id()
returns uuid language sql stable security definer set search_path = public as $$
    select o.id from organizations o
    join organization_members m on m.org_id = o.id
    where m.user_id = (select auth.uid()) and o.org_type = 'personal' and m.role = 'owner'
    order by o.created_at
    limit 1;
$$;

-- ----------------------------------------------------------------------------
-- 5. Ny användare → personlig arbetsyta, preferenser, primär identitet
-- ----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_org uuid;
    v_name text := coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1));
begin
    insert into organizations (name, slug, org_type, plan_tier)
    values (coalesce(v_name, 'Min arbetsyta'), 'u-' || replace(new.id::text, '-', ''), 'personal', 'free')
    returning id into v_org;

    insert into organization_members (org_id, user_id, role) values (v_org, new.id, 'owner');
    insert into user_preferences (user_id, display_name) values (new.id, v_name);

    if new.email is not null then
        insert into user_identities (user_id, email, label, identity_type, is_verified)
        values (new.id, lower(new.email), 'Privat', 'personal', new.email_confirmed_at is not null)
        on conflict do nothing;
    end if;
    return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
    for each row execute function public.handle_new_user();

-- Verifiera primär identitet när Supabase bekräftar e-posten (inloggningslänk)
create or replace function public.handle_user_email_confirmed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    update user_identities set is_verified = true
    where user_id = new.id and email = lower(new.email) and not is_verified;
    return new;
end $$;

create trigger on_auth_user_email_confirmed after update of email_confirmed_at on auth.users
    for each row when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
    execute function public.handle_user_email_confirmed();

-- ----------------------------------------------------------------------------
-- 6. Behörighet
-- "Grant API access to new tables automatically" är avslaget i projektet:
-- allt som klienten får nå ges uttryckligen här.
-- ----------------------------------------------------------------------------
alter table public.regions              enable row level security;
alter table public.region_config        enable row level security;  -- inga policies: bara server
alter table public.organizations        enable row level security;
alter table public.organization_members enable row level security;
alter table public.user_identities      enable row level security;
alter table public.user_preferences     enable row level security;

create policy "Anyone signed in reads regions" on public.regions
    for select to authenticated using (true);

create policy "Members view org" on public.organizations
    for select to authenticated using (public.is_org_member(id));
create policy "Admins update org" on public.organizations
    for update to authenticated
    using (public.is_org_member(id, 'admin')) with check (public.is_org_member(id, 'admin'));

create policy "Members view members" on public.organization_members
    for select to authenticated using (public.is_org_member(org_id));

create policy "Users view own identities" on public.user_identities
    for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users add own identities" on public.user_identities
    for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users update own identities" on public.user_identities
    for update to authenticated
    using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users delete own identities" on public.user_identities
    for delete to authenticated using ((select auth.uid()) = user_id);

create policy "Users view own preferences" on public.user_preferences
    for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users update own preferences" on public.user_preferences
    for update to authenticated
    using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

grant select on public.regions to authenticated;
grant select on public.organizations to authenticated;
grant update (name) on public.organizations to authenticated;
grant select on public.organization_members to authenticated;
grant select, delete on public.user_identities to authenticated;
grant insert (user_id, email, label, identity_type, color_hex) on public.user_identities to authenticated;
grant update (label, identity_type, color_hex) on public.user_identities to authenticated;
grant select on public.user_preferences to authenticated;
grant update (display_name, focus_factor) on public.user_preferences to authenticated;

-- Interna funktioner ska inte kunna anropas via API:et
revoke execute on function
    public.handle_new_user(),
    public.handle_user_email_confirmed(),
    public.enforce_org_region(),
    public.all_regions()
from public, anon, authenticated;
