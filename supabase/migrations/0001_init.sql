-- ============================================================================
-- 0001_init.sql – Globalt ärendehanteringssystem
-- Bygger på specen i CLAUDE.md; avvikelser listas i CLAUDE.md avsnitt 5.
-- ============================================================================

-- ============================================================================
-- 1. ORGANISATIONER, IDENTITETER & INSTÄLLNINGAR
-- ============================================================================

create table public.organizations (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    slug text unique not null,
    org_type text not null default 'business' check (org_type in ('personal', 'business')),
    plan_tier text not null default 'free'
        check (plan_tier in ('free', 'personal_plus', 'team_starter', 'growth', 'scale', 'enterprise')),
    storage_quota_gb int not null default 1,
    data_region text not null default 'eu-north-1' check (data_region in ('eu-north-1', 'us-east-1')),
    stripe_customer_id text,
    subscription_status text default 'trialing',
    archive_webhook_url text,
    archive_retention_days int not null default 3650,
    created_at timestamptz not null default now()
);

create table public.organization_members (
    org_id uuid references public.organizations(id) on delete cascade,
    user_id uuid references auth.users(id) on delete cascade,
    role text not null default 'member' check (role in ('owner', 'admin', 'member')),
    primary key (org_id, user_id)
);
create index idx_org_members_user on public.organization_members (user_id);

create table public.user_identities (
    id uuid primary key default gen_random_uuid(),
    user_id uuid references auth.users(id) on delete cascade not null,
    email text not null check (email = lower(email)),
    label text not null,
    identity_type text not null default 'business' check (identity_type in ('business', 'personal')),
    color_hex text not null default '#3B82F6',
    is_verified boolean not null default false,
    created_at timestamptz not null default now(),
    unique (user_id, email)
);
-- En adress kan bara ägas av en person – men först när den är verifierad.
create unique index uq_user_identities_verified_email on public.user_identities (email) where is_verified;
create index idx_user_identities_user on public.user_identities (user_id);

create table public.user_preferences (
    user_id uuid primary key references auth.users(id) on delete cascade,
    weekly_capacity_minutes int not null default 2400 check (weekly_capacity_minutes > 0),
    updated_at timestamptz not null default now()
);

create table public.github_integrations (
    id uuid primary key default gen_random_uuid(),
    org_id uuid references public.organizations(id) on delete cascade unique not null,
    github_installation_id bigint not null,
    account_login text not null,
    created_at timestamptz not null default now()
);

-- ============================================================================
-- 2. PROJEKT, SÄNDLISTOR & ÄRENDEN
-- ============================================================================

create table public.projects (
    id uuid primary key default gen_random_uuid(),
    org_id uuid references public.organizations(id) on delete cascade not null,
    name text not null,
    description text,
    enabled_standard_fields text[] not null default array['priority', 'assignee_id', 'due_date'],
    field_schema jsonb not null default '[]'::jsonb,
    enable_test_module boolean not null default false,
    created_at timestamptz not null default now()
);
create index idx_projects_org on public.projects (org_id);

create table public.groups (
    id uuid primary key default gen_random_uuid(),
    org_id uuid references public.organizations(id) on delete cascade not null,
    name text not null,
    description text,
    created_by uuid references auth.users(id) default auth.uid(),
    created_at timestamptz not null default now()
);
create index idx_groups_org on public.groups (org_id);

create table public.group_members (
    id uuid primary key default gen_random_uuid(),
    group_id uuid references public.groups(id) on delete cascade not null,
    user_id uuid references auth.users(id) on delete cascade,
    email text not null,
    added_at timestamptz not null default now(),
    unique (group_id, email)
);

create table public.cases (
    id uuid primary key default gen_random_uuid(),
    owner_org_id uuid references public.organizations(id) on delete cascade not null,
    project_id uuid references public.projects(id) on delete set null,
    title text not null,
    status text not null default 'open' check (status in ('open', 'waiting', 'resolved', 'closed')),
    priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
    assignee_id uuid references auth.users(id) on delete set null,
    due_date timestamptz,
    custom_fields jsonb not null default '{}'::jsonb,
    github_repo text,
    github_issue_number int,
    github_issue_url text,
    github_status text,
    batch_id uuid,
    batch_title text,
    archived_at timestamptz,
    archive_hash text,
    created_by uuid references auth.users(id) default auth.uid(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index idx_cases_custom_fields on public.cases using gin (custom_fields);
create index idx_cases_batch_id on public.cases (batch_id) where batch_id is not null;
create index idx_cases_active on public.cases (owner_org_id, updated_at desc) where status <> 'closed';

create table public.case_participants (
    case_id uuid references public.cases(id) on delete cascade,
    user_id uuid references auth.users(id) on delete cascade,
    identity_id uuid references public.user_identities(id) on delete set null,
    role text not null default 'participant' check (role in ('owner', 'participant', 'guest')),
    added_at timestamptz not null default now(),
    primary key (user_id, case_id)
);
create index idx_case_participants_case on public.case_participants (case_id);

create table public.case_events (
    id uuid primary key default gen_random_uuid(),
    case_id uuid references public.cases(id) on delete cascade not null,
    actor_id uuid references auth.users(id) default auth.uid(),
    actor_email text not null default lower(auth.jwt() ->> 'email'),
    event_type text not null
        check (event_type in ('message', 'email_in', 'github_event', 'status_change', 'file_added')),
    visible_to_user_ids uuid[] default null, -- NULL = alla deltagare
    content_text text,
    content_json jsonb,
    external_event_id text unique,           -- idempotensnyckel (GitHub delivery, Message-ID)
    metadata jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);
create index idx_case_events_case_created on public.case_events (case_id, created_at asc);
create index idx_case_events_visibility on public.case_events using gin (visible_to_user_ids);

-- ============================================================================
-- 3. FILER (1 FYSISK FIL -> N PEKARE)
-- ============================================================================

create table public.stored_files (
    id uuid primary key default gen_random_uuid(),
    owner_org_id uuid references public.organizations(id) on delete cascade not null,
    storage_path text unique not null,
    file_name text not null,
    mime_type text not null,
    size_bytes bigint not null check (size_bytes >= 0),
    file_hash text,
    storage_tier text not null default 'hot' check (storage_tier in ('hot', 'cold', 'deleted_expired')),
    marked_for_deletion_at timestamptz,
    uploaded_by uuid references auth.users(id) default auth.uid(),
    created_at timestamptz not null default now()
);
create index idx_stored_files_org on public.stored_files (owner_org_id);
create index idx_stored_files_pending_delete on public.stored_files (marked_for_deletion_at)
    where marked_for_deletion_at is not null;

create table public.case_attachments (
    id uuid primary key default gen_random_uuid(),
    case_id uuid references public.cases(id) on delete cascade not null,
    file_id uuid references public.stored_files(id) on delete restrict not null,
    attached_by uuid references auth.users(id) default auth.uid(),
    created_at timestamptz not null default now(),
    unique (case_id, file_id)
);
create index idx_case_attachments_file on public.case_attachments (file_id);

-- ============================================================================
-- 4. DELUPPGIFTER & DENORMALISERAD INKORG
-- ============================================================================

create table public.case_tasks (
    id uuid primary key default gen_random_uuid(),
    case_id uuid references public.cases(id) on delete cascade not null,
    assignee_id uuid references auth.users(id) on delete set null,
    assignee_email text not null,
    title text not null,
    is_completed boolean not null default false,
    due_at timestamptz,
    remaining_minutes int not null default 0 check (remaining_minutes >= 0),
    position int not null default 0,
    completed_at timestamptz,
    created_by uuid references auth.users(id) default auth.uid(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index idx_case_tasks_case_id on public.case_tasks (case_id, position asc);
create index idx_case_tasks_assignee on public.case_tasks (assignee_id, due_at asc) where is_completed = false;

create table public.user_inbox_items (
    user_id uuid references auth.users(id) on delete cascade,
    case_id uuid references public.cases(id) on delete cascade,
    identity_id uuid references public.user_identities(id) on delete set null,
    identity_type text not null default 'business' check (identity_type in ('business', 'personal')),
    owner_org_id uuid not null,
    org_name text not null,
    case_title text not null,
    case_status text not null,
    assignee_id uuid,
    github_status text,
    last_message_preview text,
    my_next_task_due_at timestamptz,
    my_remaining_minutes int not null default 0,
    total_open_tasks int not null default 0,
    inbox_state text not null default 'inbox' check (inbox_state in ('inbox', 'snoozed', 'done')),
    is_unread boolean not null default true,
    snoozed_until timestamptz,
    last_activity_at timestamptz not null default now(),
    primary key (user_id, case_id)
);
create index idx_user_active_inbox on public.user_inbox_items (user_id, last_activity_at desc)
    where inbox_state = 'inbox';
create index idx_user_inbox_case on public.user_inbox_items (case_id);

-- ============================================================================
-- 5. TESTBANK (V2.0)
-- ============================================================================

create table public.test_cases (
    id uuid primary key default gen_random_uuid(),
    project_id uuid references public.projects(id) on delete cascade not null,
    owner_org_id uuid references public.organizations(id) on delete cascade not null,
    source_case_id uuid references public.cases(id) on delete set null,
    title text not null,
    preconditions text,
    steps_json jsonb not null default '[]'::jsonb,
    custom_fields jsonb not null default '{}'::jsonb,
    is_active boolean not null default true,
    created_by uuid references auth.users(id) default auth.uid(),
    created_at timestamptz not null default now()
);

create table public.test_runs (
    id uuid primary key default gen_random_uuid(),
    project_id uuid references public.projects(id) on delete cascade not null,
    owner_org_id uuid references public.organizations(id) on delete cascade not null,
    name text not null,
    status text not null default 'in_progress' check (status in ('planned', 'in_progress', 'completed')),
    created_by uuid references auth.users(id) default auth.uid(),
    created_at timestamptz not null default now()
);

create table public.test_run_results (
    id uuid primary key default gen_random_uuid(),
    test_run_id uuid references public.test_runs(id) on delete cascade not null,
    test_case_id uuid references public.test_cases(id) on delete cascade not null,
    assignee_id uuid references auth.users(id),
    status text not null default 'pending' check (status in ('pending', 'passed', 'failed', 'blocked', 'skipped')),
    comment_text text,
    comment_json jsonb,
    linked_bug_case_id uuid references public.cases(id) on delete set null,
    executed_by uuid references auth.users(id),
    executed_at timestamptz,
    unique (test_run_id, test_case_id)
);

-- ============================================================================
-- 6. BEHÖRIGHETSFUNKTIONER (används i policies)
-- ============================================================================

create or replace function public.is_case_participant(target_case_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from case_participants
        where case_id = target_case_id and user_id = auth.uid()
    );
$$;

create or replace function public.case_role(target_case_id uuid)
returns text language sql stable security definer set search_path = public as $$
    select role from case_participants
    where case_id = target_case_id and user_id = auth.uid();
$$;

create or replace function public.is_org_member(target_org_id uuid, min_role text default 'member')
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from organization_members m
        where m.org_id = target_org_id and m.user_id = auth.uid()
          and case min_role
                when 'owner' then m.role = 'owner'
                when 'admin' then m.role in ('owner', 'admin')
                else true
              end
    );
$$;

-- Får användaren lägga filer i en organisations lagring? (medlem, eller deltagare i något av dess ärenden)
create or replace function public.can_upload_to_org(target_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select is_org_member(target_org_id)
        or exists (
            select 1 from cases c
            join case_participants p on p.case_id = c.id
            where c.owner_org_id = target_org_id and p.user_id = auth.uid()
        );
$$;

-- Storage-sökväg: "{org_id}/files/{namn}"
create or replace function public.can_upload_to_storage_path(object_name text)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from organizations o
        where o.id::text = (storage.foldername(object_name))[1]
          and can_upload_to_org(o.id)
    );
$$;

-- Är alla angivna användare deltagare i ärendet?
create or replace function public.all_are_participants(target_case_id uuid, ids uuid[])
returns boolean language sql stable security definer set search_path = public as $$
    select coalesce(bool_and(exists (
        select 1 from case_participants p where p.case_id = target_case_id and p.user_id = x.v
    )), true)
    from unnest(ids) as x(v);
$$;

-- ============================================================================
-- 7. TRIGGERS
-- ============================================================================

-- 7.1 updated_at
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
    new.updated_at := now();
    return new;
end $$;

create trigger trg_cases_updated_at before update on public.cases
    for each row execute function public.set_updated_at();
create trigger trg_user_preferences_updated_at before update on public.user_preferences
    for each row execute function public.set_updated_at();

create or replace function public.case_tasks_before_write()
returns trigger language plpgsql as $$
begin
    new.updated_at := now();
    if new.is_completed and new.completed_at is null then
        new.completed_at := now();
    elsif not new.is_completed then
        new.completed_at := null;
    end if;
    return new;
end $$;

create trigger trg_case_tasks_before_write before insert or update on public.case_tasks
    for each row execute function public.case_tasks_before_write();

-- 7.2 Ny användare → personlig arbetsyta, preferenser, primär identitet
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_org uuid;
begin
    insert into organizations (name, slug, org_type, plan_tier)
    values (
        coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1), 'Min arbetsyta'),
        'u-' || replace(new.id::text, '-', ''),
        'personal',
        'free'
    )
    returning id into v_org;

    insert into organization_members (org_id, user_id, role) values (v_org, new.id, 'owner');
    insert into user_preferences (user_id) values (new.id);

    if new.email is not null then
        insert into user_identities (user_id, email, label, identity_type, is_verified)
        values (new.id, lower(new.email), 'Privat', 'personal', new.email_confirmed_at is not null)
        on conflict do nothing;
    end if;
    return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
    for each row execute function public.handle_new_user();

-- Verifiera primär identitet när Supabase bekräftar e-posten (magic link)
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

-- 7.3 Uppgiftsstatistik i inkorgen
create or replace function public.refresh_inbox_task_stats(p_case_id uuid)
returns void language sql security definer set search_path = public as $$
    update user_inbox_items u set
        total_open_tasks = (
            select count(*) from case_tasks t
            where t.case_id = p_case_id and not t.is_completed),
        my_next_task_due_at = (
            select min(t.due_at) from case_tasks t
            where t.case_id = p_case_id and t.assignee_id = u.user_id and not t.is_completed),
        my_remaining_minutes = coalesce((
            select sum(t.remaining_minutes) from case_tasks t
            where t.case_id = p_case_id and t.assignee_id = u.user_id and not t.is_completed), 0)
    where u.case_id = p_case_id;
$$;

create or replace function public.sync_inbox_on_task_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op <> 'INSERT' then
        perform refresh_inbox_task_stats(old.case_id);
    end if;
    if tg_op = 'INSERT' then
        perform refresh_inbox_task_stats(new.case_id);
    elsif tg_op = 'UPDATE' and new.case_id is distinct from old.case_id then
        perform refresh_inbox_task_stats(new.case_id);
    end if;
    return null;
end $$;

create trigger trg_sync_case_tasks after insert or update or delete on public.case_tasks
    for each row execute function public.sync_inbox_on_task_change();

-- 7.4 Deltagare → inkorgsrad
create or replace function public.sync_inbox_on_participant()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op = 'INSERT' then
        insert into user_inbox_items (
            user_id, case_id, identity_id, identity_type, owner_org_id, org_name,
            case_title, case_status, assignee_id, github_status, last_activity_at, is_unread)
        select new.user_id, c.id, new.identity_id, coalesce(i.identity_type, 'business'),
               c.owner_org_id, o.name, c.title, c.status, c.assignee_id, c.github_status,
               c.updated_at, new.user_id is distinct from c.created_by
        from cases c
        join organizations o on o.id = c.owner_org_id
        left join user_identities i on i.id = new.identity_id
        where c.id = new.case_id
        on conflict (user_id, case_id) do nothing;
        perform refresh_inbox_task_stats(new.case_id);
        return new;
    elsif tg_op = 'UPDATE' then
        update user_inbox_items u
        set identity_id = new.identity_id,
            identity_type = coalesce(
                (select i.identity_type from user_identities i where i.id = new.identity_id), 'business')
        where u.user_id = new.user_id and u.case_id = new.case_id;
        return new;
    else
        delete from user_inbox_items where user_id = old.user_id and case_id = old.case_id;
        return old;
    end if;
end $$;

create trigger trg_sync_inbox_participant after insert or delete or update of identity_id
    on public.case_participants
    for each row execute function public.sync_inbox_on_participant();

-- 7.5 Skaparen blir ägare av sitt ärende
create or replace function public.add_case_creator_as_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.created_by is not null then
        insert into case_participants (case_id, user_id, role)
        values (new.id, new.created_by, 'owner')
        on conflict (user_id, case_id) do nothing;
    end if;
    return null;
end $$;

create trigger trg_add_case_creator after insert on public.cases
    for each row execute function public.add_case_creator_as_owner();

-- 7.6 Ärendeändring → inkorgar
create or replace function public.sync_inbox_on_case_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    update user_inbox_items
    set case_title = new.title,
        case_status = new.status,
        assignee_id = new.assignee_id,
        github_status = new.github_status
    where case_id = new.id;
    return null;
end $$;

create trigger trg_sync_inbox_case after update of title, status, assignee_id, github_status
    on public.cases
    for each row
    when (old.title is distinct from new.title
       or old.status is distinct from new.status
       or old.assignee_id is distinct from new.assignee_id
       or old.github_status is distinct from new.github_status)
    execute function public.sync_inbox_on_case_change();

create or replace function public.sync_inbox_on_org_rename()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    update user_inbox_items set org_name = new.name where owner_org_id = new.id;
    return null;
end $$;

create trigger trg_sync_inbox_org_name after update of name on public.organizations
    for each row when (old.name is distinct from new.name)
    execute function public.sync_inbox_on_org_rename();

-- 7.7 Ny händelse → lyft upp i inkorgar (respekterar visible_to_user_ids)
create or replace function public.sync_inbox_on_new_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    update user_inbox_items u
    set inbox_state = 'inbox',
        is_unread = true,
        snoozed_until = null,
        last_message_preview = left(coalesce(new.content_text, ''), 140),
        last_activity_at = new.created_at
    where u.case_id = new.case_id
      and (new.actor_id is null or u.user_id <> new.actor_id)
      and (new.visible_to_user_ids is null or u.user_id = any(new.visible_to_user_ids));

    if new.actor_id is not null then
        update user_inbox_items
        set last_message_preview = left(coalesce(new.content_text, ''), 140),
            last_activity_at = new.created_at
        where case_id = new.case_id and user_id = new.actor_id;
    end if;

    update cases set updated_at = new.created_at where id = new.case_id;
    return null;
end $$;

create trigger trg_new_case_event after insert on public.case_events
    for each row execute function public.sync_inbox_on_new_event();

-- 7.8 Sista pekaren borta → markera fysisk fil för radering
create or replace function public.check_orphan_stored_file()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if not exists (select 1 from case_attachments where file_id = old.file_id) then
        update stored_files set marked_for_deletion_at = now() where id = old.file_id;
    end if;
    return null;
end $$;

create trigger trg_cleanup_stored_file after delete on public.case_attachments
    for each row execute function public.check_orphan_stored_file();

-- Fil kopplas på nytt → ta bort raderingsmarkering
create or replace function public.unmark_stored_file()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    update stored_files set marked_for_deletion_at = null
    where id = new.file_id and marked_for_deletion_at is not null;
    return null;
end $$;

create trigger trg_unmark_stored_file after insert on public.case_attachments
    for each row execute function public.unmark_stored_file();

-- ============================================================================
-- 8. RPC: VECKOKAPACITET
-- ============================================================================

create or replace function public.get_user_weekly_capacity(
    weeks_ahead int default 4,
    exclude_personal boolean default true,
    filter_identity_ids uuid[] default null
)
returns table (
    iso_year int, iso_week int, week_start date,
    booked_minutes bigint, capacity_minutes int, remaining_minutes bigint, is_overbooked boolean
)
language sql stable security definer set search_path = public as $$
    with cap as (
        select coalesce(
            (select p.weekly_capacity_minutes from user_preferences p where p.user_id = auth.uid()),
            2400) as c
    ),
    weeks as (
        select (date_trunc('week', (now() at time zone 'Europe/Stockholm'))
                + make_interval(weeks => g))::date as w_start
        from generate_series(0, greatest(weeks_ahead, 0)) as g
    ),
    my_tasks as (
        -- Filtren ligger här, inte i yttre WHERE, så att tomma veckor inte försvinner.
        select date_trunc('week', t.due_at at time zone 'Europe/Stockholm')::date as w_start,
               t.remaining_minutes as mins
        from case_tasks t
        left join user_inbox_items u on u.case_id = t.case_id and u.user_id = t.assignee_id
        where t.assignee_id = auth.uid()
          and not t.is_completed
          and t.due_at is not null
          and (not exclude_personal or coalesce(u.identity_type, 'business') <> 'personal')
          and (filter_identity_ids is null or u.identity_id = any(filter_identity_ids))
    )
    select extract(isoyear from w.w_start)::int,
           extract(week from w.w_start)::int,
           w.w_start,
           coalesce(sum(m.mins), 0)::bigint,
           (select c from cap),
           ((select c from cap) - coalesce(sum(m.mins), 0))::bigint,
           coalesce(sum(m.mins), 0) > (select c from cap)
    from weeks w
    left join my_tasks m on m.w_start = w.w_start
    group by w.w_start
    order by w.w_start;
$$;

-- Interna funktioner ska inte kunna anropas via PostgREST
revoke execute on function
    public.refresh_inbox_task_stats(uuid),
    public.handle_new_user(),
    public.handle_user_email_confirmed(),
    public.sync_inbox_on_task_change(),
    public.sync_inbox_on_participant(),
    public.add_case_creator_as_owner(),
    public.sync_inbox_on_case_change(),
    public.sync_inbox_on_org_rename(),
    public.sync_inbox_on_new_event(),
    public.check_orphan_stored_file(),
    public.unmark_stored_file()
from public, anon, authenticated;

-- ============================================================================
-- 9. ROW LEVEL SECURITY
-- ============================================================================

alter table public.organizations        enable row level security;
alter table public.organization_members enable row level security;
alter table public.user_identities      enable row level security;
alter table public.user_preferences     enable row level security;
alter table public.github_integrations  enable row level security;
alter table public.projects             enable row level security;
alter table public.groups               enable row level security;
alter table public.group_members        enable row level security;
alter table public.cases                enable row level security;
alter table public.case_participants    enable row level security;
alter table public.case_events          enable row level security;
alter table public.stored_files         enable row level security;
alter table public.case_attachments     enable row level security;
alter table public.case_tasks           enable row level security;
alter table public.user_inbox_items     enable row level security;
alter table public.test_cases           enable row level security;
alter table public.test_runs            enable row level security;
alter table public.test_run_results     enable row level security;

-- Organisationer (plan, Stripe och medlemskap ändras bara av server-kod)
create policy "Members view org" on public.organizations
    for select to authenticated using (public.is_org_member(id));
create policy "Admins update org" on public.organizations
    for update to authenticated
    using (public.is_org_member(id, 'admin')) with check (public.is_org_member(id, 'admin'));

create policy "Members view members" on public.organization_members
    for select to authenticated using (public.is_org_member(org_id));

-- Identiteter & inställningar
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

create policy "Members view github integration" on public.github_integrations
    for select to authenticated using (public.is_org_member(org_id));

-- Projekt & grupper
create policy "Members view projects" on public.projects
    for select to authenticated using (public.is_org_member(org_id));
create policy "Admins manage projects" on public.projects
    for all to authenticated
    using (public.is_org_member(org_id, 'admin')) with check (public.is_org_member(org_id, 'admin'));

create policy "Members view groups" on public.groups
    for select to authenticated using (public.is_org_member(org_id));
create policy "Admins manage groups" on public.groups
    for all to authenticated
    using (public.is_org_member(org_id, 'admin')) with check (public.is_org_member(org_id, 'admin'));

create policy "Members view group members" on public.group_members
    for select to authenticated using (exists (
        select 1 from public.groups g where g.id = group_id and public.is_org_member(g.org_id)));
create policy "Admins manage group members" on public.group_members
    for all to authenticated
    using (exists (
        select 1 from public.groups g where g.id = group_id and public.is_org_member(g.org_id, 'admin')))
    with check (exists (
        select 1 from public.groups g where g.id = group_id and public.is_org_member(g.org_id, 'admin')));

-- Ärenden
-- created_by-villkoret behövs för INSERT ... RETURNING (deltagarraden skapas först i AFTER-triggern).
create policy "Participants view cases" on public.cases
    for select to authenticated
    using (public.is_case_participant(id) or created_by = (select auth.uid()));
create policy "Org members create cases" on public.cases
    for insert to authenticated
    with check (public.is_org_member(owner_org_id) and created_by = (select auth.uid()));
create policy "Participants update cases" on public.cases
    for update to authenticated
    using (public.case_role(id) in ('owner', 'participant'))
    with check (public.case_role(id) in ('owner', 'participant'));
create policy "Org admins delete cases" on public.cases
    for delete to authenticated using (public.is_org_member(owner_org_id, 'admin'));

-- Deltagare (e-postinbjudan av gäster sköts av server-kod)
create policy "Participants view participants" on public.case_participants
    for select to authenticated using (public.is_case_participant(case_id));
create policy "Case owners add participants" on public.case_participants
    for insert to authenticated with check (public.case_role(case_id) = 'owner');
create policy "Users set own identity on case" on public.case_participants
    for update to authenticated
    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Owners remove participants, users leave" on public.case_participants
    for delete to authenticated
    using (user_id = (select auth.uid()) or public.case_role(case_id) = 'owner');

-- Händelser: oföränderliga, klienten skriver bara meddelanden
create policy "Participants view authorized events" on public.case_events
    for select to authenticated using (
        public.is_case_participant(case_id) and (
            visible_to_user_ids is null
            or actor_id = (select auth.uid())
            or (select auth.uid()) = any(visible_to_user_ids)
        )
    );
create policy "Participants post messages" on public.case_events
    for insert to authenticated with check (
        public.is_case_participant(case_id)
        and actor_id = (select auth.uid())
        and event_type = 'message'
        and external_event_id is null
        and exists (
            select 1 from public.user_identities i
            where i.user_id = (select auth.uid()) and i.is_verified and i.email = lower(actor_email))
        and (visible_to_user_ids is null or public.all_are_participants(case_id, visible_to_user_ids))
    );

-- Filer
create policy "View accessible files" on public.stored_files
    for select to authenticated using (
        uploaded_by = (select auth.uid())
        or public.is_org_member(owner_org_id)
        or exists (
            select 1 from public.case_attachments a
            where a.file_id = stored_files.id and public.is_case_participant(a.case_id))
    );
create policy "Upload files" on public.stored_files
    for insert to authenticated with check (
        uploaded_by = (select auth.uid()) and public.can_upload_to_org(owner_org_id));

create policy "Participants view attachments" on public.case_attachments
    for select to authenticated using (public.is_case_participant(case_id));
create policy "Participants attach files" on public.case_attachments
    for insert to authenticated with check (
        public.is_case_participant(case_id)
        and attached_by = (select auth.uid())
        and exists (select 1 from public.stored_files f where f.id = file_id)  -- RLS på stored_files gäller
    );
create policy "Attacher or owner removes attachment" on public.case_attachments
    for delete to authenticated using (
        attached_by = (select auth.uid()) or public.case_role(case_id) = 'owner');

-- Deluppgifter
create policy "Participants view tasks" on public.case_tasks
    for select to authenticated using (public.is_case_participant(case_id));
create policy "Participants create tasks" on public.case_tasks
    for insert to authenticated with check (
        public.is_case_participant(case_id) and created_by = (select auth.uid()));
create policy "Assignee, creator or owner updates task" on public.case_tasks
    for update to authenticated
    using (public.is_case_participant(case_id) and (
        assignee_id = (select auth.uid()) or created_by = (select auth.uid())
        or public.case_role(case_id) = 'owner'))
    with check (public.is_case_participant(case_id));
create policy "Assignee, creator or owner deletes task" on public.case_tasks
    for delete to authenticated
    using (public.is_case_participant(case_id) and (
        assignee_id = (select auth.uid()) or created_by = (select auth.uid())
        or public.case_role(case_id) = 'owner'));

-- Inkorg: läs och ändra egen status, inget annat
create policy "Users view own inbox" on public.user_inbox_items
    for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users update own inbox state" on public.user_inbox_items
    for update to authenticated
    using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Testmodul
create policy "Org members manage test cases" on public.test_cases
    for all to authenticated
    using (public.is_org_member(owner_org_id)) with check (public.is_org_member(owner_org_id));
create policy "Org members manage test runs" on public.test_runs
    for all to authenticated
    using (public.is_org_member(owner_org_id)) with check (public.is_org_member(owner_org_id));
create policy "Org members manage test results" on public.test_run_results
    for all to authenticated
    using (exists (
        select 1 from public.test_runs r where r.id = test_run_id and public.is_org_member(r.owner_org_id)))
    with check (exists (
        select 1 from public.test_runs r where r.id = test_run_id and public.is_org_member(r.owner_org_id)));

-- ============================================================================
-- 10. KOLUMNRÄTTIGHETER (vad klienten får skriva)
-- ============================================================================

revoke insert, update on public.organizations from anon, authenticated;
grant update (name, archive_webhook_url) on public.organizations to authenticated;

revoke insert, update on public.user_identities from anon, authenticated;
grant insert (user_id, email, label, identity_type, color_hex) on public.user_identities to authenticated;
grant update (label, identity_type, color_hex) on public.user_identities to authenticated;

revoke insert, update on public.user_preferences from anon, authenticated;
grant update (weekly_capacity_minutes) on public.user_preferences to authenticated;

revoke insert, update on public.cases from anon, authenticated;
grant insert (owner_org_id, project_id, title, status, priority, assignee_id, due_date,
              custom_fields, batch_id, batch_title, created_by) on public.cases to authenticated;
grant update (project_id, title, status, priority, assignee_id, due_date, custom_fields)
    on public.cases to authenticated;

revoke update on public.case_participants from anon, authenticated;
grant update (identity_id) on public.case_participants to authenticated;

revoke update, delete on public.case_events from anon, authenticated;

revoke update on public.stored_files from anon, authenticated;
revoke update on public.case_attachments from anon, authenticated;

revoke insert, update, delete on public.user_inbox_items from anon, authenticated;
grant update (inbox_state, is_unread, snoozed_until) on public.user_inbox_items to authenticated;

-- ============================================================================
-- 11. STORAGE & REALTIME
-- ============================================================================

insert into storage.buckets (id, name, public)
values ('files', 'files', false)
on conflict (id) do nothing;

create policy "files: read via stored_files" on storage.objects
    for select to authenticated using (
        bucket_id = 'files'
        and exists (select 1 from public.stored_files f where f.storage_path = storage.objects.name)
    );

create policy "files: upload to own or participating org" on storage.objects
    for insert to authenticated with check (
        bucket_id = 'files' and public.can_upload_to_storage_path(name)
    );

alter publication supabase_realtime add table public.user_inbox_items, public.case_events;
