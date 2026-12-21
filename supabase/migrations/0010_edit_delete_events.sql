-- ============================================================================
-- 0010_edit_delete_events.sql – redigera och ta bort inlägg (beslut 2026-12-21)
-- Spec: docs/spec/3-funktioner.md avsnitt B, "Redigera och ta bort inlägg".
--
--   * Författaren kan redigera och ta bort sina inlägg, utan tidsgräns.
--     Administratören i ägarorganisationen kan ta bort andras – i ärenden hen
--     själv har åtkomst till (administratören ser inte alla ärenden).
--   * Tidigare versioner sparas i case_event_revisions (append-only).
--     Historiken syns alltid för författaren och administratören. Ändringar
--     gjorda mer än 15 minuter efter att inlägget skrevs syns för alla som ser
--     inlägget (fri period för stavfel).
--   * "Radera permanent" (bara administratör) tar bort texten för gott, även ur
--     historiken och ur kopior i underärenden, och loggas i audit_log.
--   * Ändringar lyfter inte inkorgen.
--   * Klienten får fortfarande inte UPDATE/DELETE på case_events; allt går via
--     funktionerna nedan.
-- ============================================================================

alter table public.case_events
    add column edited_at  timestamptz,
    add column deleted_at timestamptz,
    add column deleted_by uuid;

-- Ett borttaget meddelande får sakna text.
alter table public.case_events drop constraint case_events_check;
alter table public.case_events add constraint case_events_message_not_empty check (
    event_type <> 'message' or deleted_at is not null
    or length(btrim(coalesce(content_text, ''))) > 0 or content_json is not null);

-- ----------------------------------------------------------------------------
-- Versioner
-- ----------------------------------------------------------------------------
create table public.case_event_revisions (
    id                  uuid primary key default gen_random_uuid(),
    event_id            uuid not null references public.case_events(id) on delete cascade,
    content_text        text,
    content_json        jsonb,
    version_written_at  timestamptz not null,   -- när den här versionen skrevs
    replaced_at         timestamptz not null default now(),
    replaced_by         uuid,
    change              text not null check (change in ('edit', 'delete')),
    is_public           boolean not null        -- ändrad efter den fria perioden → syns för alla
);
create index idx_event_revisions_event on public.case_event_revisions (event_id, replaced_at);

-- ----------------------------------------------------------------------------
-- Revisionslogg (avsnitt 7). Append-only, läses av organisationens administratörer.
-- Börjar med permanenta raderingar; åtkomständringar läggs till senare.
-- ----------------------------------------------------------------------------
create table public.audit_log (
    id          bigint generated always as identity primary key,
    org_id      uuid not null references public.organizations(id) on delete cascade,
    actor_id    uuid,
    action      text not null,
    target_id   uuid,
    details     jsonb not null default '{}'::jsonb,
    created_at  timestamptz not null default now()
);
create index idx_audit_log_org on public.audit_log (org_id, created_at desc);

-- ----------------------------------------------------------------------------
-- Hjälpare
-- ----------------------------------------------------------------------------
create or replace function public.event_case_admin(p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from case_events e join cases c on c.id = e.case_id
        where e.id = p_event and is_org_member(c.owner_org_id, 'admin'));
$$;

-- Får den inloggade se en tidigare version?
create or replace function public.can_see_revision(p_event uuid, p_is_public boolean)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from case_events e
        where e.id = p_event
          and can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids)
          and (p_is_public or e.actor_id = (select auth.uid()) or event_case_admin(e.id)));
$$;

create or replace function public.save_revision(e case_events, p_change text)
returns void language sql security definer set search_path = public as $$
    insert into case_event_revisions
        (event_id, content_text, content_json, version_written_at, replaced_by, change, is_public)
    values (e.id, e.content_text, e.content_json, coalesce(e.edited_at, e.created_at),
            auth.uid(), p_change, now() > e.created_at + interval '15 minutes');
$$;

-- ----------------------------------------------------------------------------
-- Redigera (bara författaren)
-- ----------------------------------------------------------------------------
create or replace function public.edit_event(p_event uuid, p_text text)
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
    v_text text := btrim(coalesce(p_text, ''));
begin
    select * into e from case_events where id = p_event for update;
    if not found or not can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) then
        raise exception 'Inlägget finns inte';
    end if;
    if e.actor_id is distinct from (select auth.uid()) then
        raise exception 'Bara den som skrev inlägget kan redigera det';
    end if;
    if e.event_type not in ('message', 'email_in') or e.deleted_at is not null then
        raise exception 'Inlägget kan inte redigeras';
    end if;
    if v_text = '' then
        raise exception 'Inlägget får inte vara tomt';
    end if;
    if v_text = coalesce(e.content_text, '') then
        return;
    end if;
    perform save_revision(e, 'edit');
    -- Direkt UPDATE: triggers på insert körs inte, så inkorgen lyfts inte.
    update case_events set content_text = v_text, content_json = null, edited_at = now() where id = p_event;
end $$;

-- ----------------------------------------------------------------------------
-- Ta bort (författaren, eller administratören). Texten sparas i historiken.
-- ----------------------------------------------------------------------------
create or replace function public.delete_event(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
begin
    select * into e from case_events where id = p_event for update;
    if not found or not can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) then
        raise exception 'Inlägget finns inte';
    end if;
    if e.actor_id is distinct from (select auth.uid()) and not event_case_admin(p_event) then
        raise exception 'Bara den som skrev inlägget eller en administratör kan ta bort det';
    end if;
    if e.event_type not in ('message', 'email_in') then
        raise exception 'Inlägget kan inte tas bort';
    end if;
    if e.deleted_at is not null then
        return;
    end if;
    perform save_revision(e, 'delete');
    update case_events
    set content_text = null, content_json = null, deleted_at = now(), deleted_by = (select auth.uid())
    where id = p_event;
end $$;

-- ----------------------------------------------------------------------------
-- Radera permanent (bara administratör): t.ex. personnummer av misstag.
-- Tar bort texten ur inlägget, historiken och kopior i underärenden; loggas.
-- ----------------------------------------------------------------------------
create or replace function public.purge_event(p_event uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
    v_org uuid;
begin
    select * into e from case_events where id = p_event for update;
    if not found or not can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) or not event_case_admin(p_event) then
        raise exception 'Bara en administratör kan radera permanent';
    end if;
    select owner_org_id into v_org from cases where id = e.case_id;

    delete from case_event_revisions where event_id = p_event;
    update case_events
    set content_text = null, content_json = null,
        deleted_at = coalesce(deleted_at, now()), deleted_by = coalesce(deleted_by, (select auth.uid()))
    where id = p_event;
    -- Kopior: ursprungstexten i underärenden som skapats från ämnet.
    update case_events
    set content_text = null, content_json = null, deleted_at = coalesce(deleted_at, now()),
        deleted_by = coalesce(deleted_by, (select auth.uid()))
    where event_type = 'topic_origin' and metadata ->> 'source_event_id' = p_event::text;

    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_org, (select auth.uid()), 'event_purged', p_event,
            jsonb_build_object('case_id', e.case_id, 'author_id', e.actor_id, 'reason', p_reason));
end $$;

-- ----------------------------------------------------------------------------
-- Behörighet
-- ----------------------------------------------------------------------------
alter table public.case_event_revisions enable row level security;
alter table public.audit_log            enable row level security;

create policy "View permitted revisions" on public.case_event_revisions
    for select to authenticated using (public.can_see_revision(event_id, is_public));

create policy "Admins view audit log" on public.audit_log
    for select to authenticated using (public.is_org_member(org_id, 'admin'));

grant select on public.case_event_revisions to authenticated;
grant select on public.audit_log to authenticated;

grant execute on function
    public.edit_event(uuid, text),
    public.delete_event(uuid),
    public.purge_event(uuid, text),
    public.event_case_admin(uuid),
    public.can_see_revision(uuid, boolean)
to authenticated;
revoke execute on function
    public.edit_event(uuid, text),
    public.delete_event(uuid),
    public.purge_event(uuid, text)
from public, anon;
revoke execute on function public.save_revision(public.case_events, text) from public, anon, authenticated;
