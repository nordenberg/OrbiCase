-- ============================================================================
-- 0011_event_reports.sql – anmäl inlägg (beslut 2026-12-21)
-- Spec: docs/spec/3-funktioner.md avsnitt B, "Anmäl inlägg", och avsnitt D.
--
--   * Administratören läser inte ärenden hen inte är med i. I stället kan en
--     deltagare som ser ett inlägg anmäla det; då får administratören i
--     ärendets ägarorganisation se just det inlägget (inte ärendet) och kan
--     ta bort det, radera det permanent eller avvisa anmälan.
--   * Den som anmäler ser sin egen anmälan; administratören ser alla i sin
--     organisation. Allt administratören gör med ett anmält inlägg loggas.
-- ============================================================================

create table public.event_reports (
    id           uuid primary key default gen_random_uuid(),
    event_id     uuid not null references public.case_events(id) on delete cascade,
    case_id      uuid not null references public.cases(id) on delete cascade,
    org_id       uuid not null references public.organizations(id) on delete cascade,
    reported_by  uuid not null default auth.uid(),
    reason       text not null check (length(btrim(reason)) between 1 and 1000),
    created_at   timestamptz not null default now(),
    status       text not null default 'open' check (status in ('open', 'removed', 'purged', 'dismissed')),
    handled_by   uuid,
    handled_at   timestamptz
);
create unique index uq_event_reports_open on public.event_reports (event_id, reported_by) where status = 'open';
create index idx_event_reports_org_open on public.event_reports (org_id, created_at) where status = 'open';
create index idx_event_reports_case on public.event_reports (case_id);

-- Finns en öppen anmälan av inlägget, och är den inloggade administratör för den?
create or replace function public.admin_of_reported_event(p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from event_reports r
        where r.event_id = p_event and r.status = 'open' and is_org_member(r.org_id, 'admin'));
$$;

-- ----------------------------------------------------------------------------
-- Anmäl
-- ----------------------------------------------------------------------------
create or replace function public.report_event(p_event uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
    v_org uuid;
    v_reason text := btrim(coalesce(p_reason, ''));
begin
    select * into e from case_events where id = p_event;
    if not found or not can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) then
        raise exception 'Inlägget finns inte';
    end if;
    if e.event_type not in ('message', 'email_in') or e.deleted_at is not null then
        raise exception 'Inlägget kan inte anmälas';
    end if;
    if e.actor_id = (select auth.uid()) then
        raise exception 'Ditt eget inlägg kan du ta bort själv';
    end if;
    if v_reason = '' then
        raise exception 'Skriv varför du anmäler inlägget';
    end if;
    select owner_org_id into v_org from cases where id = e.case_id;
    insert into event_reports (event_id, case_id, org_id, reported_by, reason)
    values (p_event, e.case_id, v_org, (select auth.uid()), left(v_reason, 1000))
    on conflict (event_id, reported_by) where status = 'open' do nothing;
end $$;

-- ----------------------------------------------------------------------------
-- Administratörens lista: bara det anmälda inlägget, aldrig ärendet.
-- ----------------------------------------------------------------------------
create or replace function public.open_reports()
returns table (
    event_id uuid, org_name text, author_name text, content_text text,
    written_at timestamptz, edited_at timestamptz,
    reports jsonb, first_reported_at timestamptz)
language sql stable security definer set search_path = public as $$
    select e.id, o.name,
           coalesce(pa.display_name, split_part(ua.email, '@', 1), e.actor_email, 'Borttagen användare'),
           e.content_text, e.created_at, e.edited_at,
           jsonb_agg(jsonb_build_object(
               'reason', r.reason, 'at', r.created_at,
               'by', coalesce(pr.display_name, split_part(ur.email, '@', 1), 'Borttagen användare'))
               order by r.created_at),
           min(r.created_at)
    from event_reports r
    join case_events e on e.id = r.event_id
    join organizations o on o.id = r.org_id
    left join auth.users ua on ua.id = e.actor_id
    left join user_preferences pa on pa.user_id = e.actor_id
    left join auth.users ur on ur.id = r.reported_by
    left join user_preferences pr on pr.user_id = r.reported_by
    where r.status = 'open' and is_org_member(r.org_id, 'admin')
    group by e.id, o.name, pa.display_name, ua.email, e.actor_email, e.content_text, e.created_at, e.edited_at
    order by min(r.created_at);
$$;

create or replace function public.open_report_count()
returns int language sql stable security definer set search_path = public as $$
    select count(distinct event_id)::int from event_reports
    where status = 'open' and is_org_member(org_id, 'admin');
$$;

create or replace function public.close_reports(p_event uuid, p_status text)
returns void language sql security definer set search_path = public as $$
    update event_reports set status = p_status, handled_by = auth.uid(), handled_at = now()
    where event_id = p_event and status = 'open';
$$;

-- Avvisa: inlägget står kvar.
create or replace function public.dismiss_reports(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_org uuid;
begin
    if not admin_of_reported_event(p_event) then
        raise exception 'Det finns ingen öppen anmälan du kan hantera';
    end if;
    select org_id into v_org from event_reports where event_id = p_event and status = 'open' limit 1;
    perform close_reports(p_event, 'dismissed');
    insert into audit_log (org_id, actor_id, action, target_id)
    values (v_org, (select auth.uid()), 'report_dismissed', p_event);
end $$;

-- ----------------------------------------------------------------------------
-- Ta bort / radera permanent: nu även för administratör via en öppen anmälan.
-- ----------------------------------------------------------------------------
create or replace function public.delete_event(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
    v_mine boolean;
    v_via_report boolean := admin_of_reported_event(p_event);
    v_org uuid;
begin
    select * into e from case_events where id = p_event for update;
    if not found or not (can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) or v_via_report) then
        raise exception 'Inlägget finns inte';
    end if;
    v_mine := e.actor_id = (select auth.uid());
    if not v_mine and not event_case_admin(p_event) then
        raise exception 'Bara den som skrev inlägget eller en administratör kan ta bort det';
    end if;
    if e.event_type not in ('message', 'email_in') then
        raise exception 'Inlägget kan inte tas bort';
    end if;
    if e.deleted_at is null then
        perform save_revision(e, 'delete');
        update case_events
        set content_text = null, content_json = null, deleted_at = now(), deleted_by = (select auth.uid())
        where id = p_event;
    end if;
    perform close_reports(p_event, 'removed');
    if not v_mine then
        select owner_org_id into v_org from cases where id = e.case_id;
        insert into audit_log (org_id, actor_id, action, target_id, details)
        values (v_org, (select auth.uid()), 'event_removed', p_event,
                jsonb_build_object('case_id', e.case_id, 'author_id', e.actor_id, 'via_report', v_via_report));
    end if;
end $$;

create or replace function public.purge_event(p_event uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
    v_org uuid;
    v_via_report boolean := admin_of_reported_event(p_event);
begin
    select * into e from case_events where id = p_event for update;
    if not found or not event_case_admin(p_event)
       or not (can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) or v_via_report) then
        raise exception 'Bara en administratör kan radera permanent';
    end if;
    select owner_org_id into v_org from cases where id = e.case_id;

    delete from case_event_revisions where event_id = p_event;
    update case_events
    set content_text = null, content_json = null,
        deleted_at = coalesce(deleted_at, now()), deleted_by = coalesce(deleted_by, (select auth.uid()))
    where id = p_event;
    update case_events
    set content_text = null, content_json = null, deleted_at = coalesce(deleted_at, now()),
        deleted_by = coalesce(deleted_by, (select auth.uid()))
    where event_type = 'topic_origin' and metadata ->> 'source_event_id' = p_event::text;
    perform close_reports(p_event, 'purged');

    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_org, (select auth.uid()), 'event_purged', p_event,
            jsonb_build_object('case_id', e.case_id, 'author_id', e.actor_id, 'reason', p_reason,
                               'via_report', v_via_report));
end $$;

-- ----------------------------------------------------------------------------
-- Behörighet
-- ----------------------------------------------------------------------------
alter table public.event_reports enable row level security;

create policy "View own or administered reports" on public.event_reports
    for select to authenticated
    using (reported_by = (select auth.uid()) or public.is_org_member(org_id, 'admin'));

grant select on public.event_reports to authenticated;

grant execute on function
    public.report_event(uuid, text),
    public.open_reports(),
    public.open_report_count(),
    public.dismiss_reports(uuid)
to authenticated;
revoke execute on function
    public.report_event(uuid, text),
    public.open_reports(),
    public.open_report_count(),
    public.dismiss_reports(uuid)
from public, anon;
revoke execute on function
    public.close_reports(uuid, text),
    public.admin_of_reported_event(uuid)
from public, anon, authenticated;
