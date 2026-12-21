-- ============================================================================
-- 0008_topics.sql – diskussionsämnen med svar i tråden (beslut 2026-12-21)
-- Spec: docs/spec/3-funktioner.md avsnitt B, "Tråd: ämnen och svar".
--
--   * Ett inlägg på toppnivå är ett ÄMNE. Svar har parent_event_id = ämnet.
--     En nivå: svar på svar tillåts inte.
--   * Svar ärver ämnets synlighet (+ ämnets författare), så privat förblir privat.
--   * case_topics håller ämnets sammanställning: antal svar, senaste aktivitet
--     (tråden sorteras med senaste aktivitet överst), löst, omgjort till underärende.
--   * Händelser är fortfarande oföränderliga; löst/öppnat/omgjort skrivs som
--     händelser i ämnet så att historiken syns.
-- ============================================================================

alter table public.case_events
    add column parent_event_id uuid references public.case_events(id) on delete cascade;
create index idx_case_events_parent on public.case_events (parent_event_id) where parent_event_id is not null;

alter table public.case_events drop constraint case_events_event_type_check;
alter table public.case_events add constraint case_events_event_type_check
    check (event_type in ('message', 'status_change', 'email_in', 'file_added', 'github_event',
                          'topic_resolved', 'topic_reopened', 'topic_converted', 'topic_origin'));

-- ----------------------------------------------------------------------------
-- Ämnen
-- ----------------------------------------------------------------------------
create table public.case_topics (
    topic_event_id       uuid primary key references public.case_events(id) on delete cascade,
    case_id              uuid not null references public.cases(id) on delete cascade,
    visible_to_user_ids  uuid[],                -- kopia av ämnets synlighet (för RLS)
    author_id            uuid,
    reply_count          int not null default 0,
    last_activity_at     timestamptz not null,
    resolved_at          timestamptz,
    resolved_by          uuid,
    converted_case_id    uuid references public.cases(id) on delete set null
);
create index idx_case_topics_case on public.case_topics (case_id, last_activity_at desc);

-- Får den inloggade se händelsen (ämnet)? Samma regel som RLS på case_events.
create or replace function public.can_see_event(p_case_id uuid, p_actor uuid, p_visible uuid[])
returns boolean language sql stable security definer set search_path = public as $$
    select has_case_access(p_case_id)
       and (p_visible is null or p_actor = (select auth.uid()) or (select auth.uid()) = any (p_visible));
$$;

-- Före insert: svar kontrolleras och ärver ämnets synlighet.
create or replace function public.case_events_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    t case_events%rowtype;
begin
    if new.parent_event_id is null then
        return new;
    end if;
    select * into t from case_events where id = new.parent_event_id;
    if not found or t.case_id <> new.case_id then
        raise exception 'Ämnet finns inte i det här ärendet';
    end if;
    if t.parent_event_id is not null or t.event_type not in ('message', 'email_in') then
        raise exception 'Det går bara att svara på ett ämne (en nivå)';
    end if;
    if (select auth.uid()) is not null and not can_see_event(t.case_id, t.actor_id, t.visible_to_user_ids) then
        raise exception 'Ämnet finns inte i det här ärendet';
    end if;
    -- Svar ärver ämnets synlighet; ämnets författare ser alltid svaren.
    new.visible_to_user_ids := case
        when t.visible_to_user_ids is null then null
        else array(select distinct x from unnest(t.visible_to_user_ids || t.actor_id) as x where x is not null)
    end;
    return new;
end $$;

create trigger trg_case_events_before_insert before insert on public.case_events
    for each row execute function public.case_events_before_insert();

-- Efter insert: nytt ämne eller uppdaterad sammanställning.
create or replace function public.case_topics_on_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.parent_event_id is null and new.event_type in ('message', 'email_in') then
        insert into case_topics (topic_event_id, case_id, visible_to_user_ids, author_id, last_activity_at)
        values (new.id, new.case_id, new.visible_to_user_ids, new.actor_id, new.created_at);
    elsif new.parent_event_id is not null and new.event_type in ('message', 'email_in') then
        -- Ett nytt svar flyttar upp ämnet och öppnar det igen om det var löst.
        update case_topics
        set reply_count = reply_count + 1,
            last_activity_at = greatest(last_activity_at, new.created_at),
            resolved_at = null,
            resolved_by = null
        where topic_event_id = new.parent_event_id;
    end if;
    return null;
end $$;

create trigger trg_case_topics_on_event after insert on public.case_events
    for each row execute function public.case_topics_on_event();

-- Lyft bara för inlägg, svar, statusändringar och bilagor (3.A) – inte för
-- löst/öppnat/omgjort eller ursprungstexten i ett nytt underärende.
create or replace function public.case_events_after_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_preview text := left(regexp_replace(coalesce(new.content_text, ''), '\s+', ' ', 'g'), 140);
    v_is_msg boolean := new.event_type in ('message', 'email_in');
begin
    if new.event_type not in ('message', 'email_in', 'status_change', 'file_added') then
        return null;
    end if;

    update user_inbox_items u
    set inbox_state = 'inbox',
        is_unread = true,
        snoozed_until = null,
        last_message_preview = case when v_is_msg then v_preview else u.last_message_preview end,
        last_activity_at = new.created_at
    where u.case_origin = current_origin()
      and u.case_id = new.case_id
      and u.user_id is distinct from new.actor_id
      and (new.visible_to_user_ids is null or u.user_id = any (new.visible_to_user_ids));

    if new.actor_id is not null then
        update user_inbox_items
        set last_message_preview = case when v_is_msg then v_preview else last_message_preview end,
            last_activity_at = new.created_at
        where case_origin = current_origin() and case_id = new.case_id and user_id = new.actor_id;
    end if;
    return null;
end $$;

-- ----------------------------------------------------------------------------
-- Markera som löst / öppna igen. Får göras av ämnets författare eller den som
-- får bidra i ärendet (inte gäster).
-- ----------------------------------------------------------------------------
create or replace function public.set_topic_resolved(p_topic uuid, p_resolved boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
    t case_topics%rowtype;
    v_me uuid := (select auth.uid());
begin
    select * into t from case_topics where topic_event_id = p_topic for update;
    if not found or not can_see_event(t.case_id, t.author_id, t.visible_to_user_ids) then
        raise exception 'Ämnet finns inte';
    end if;
    if not (t.author_id = v_me or can_contribute(t.case_id)) then
        raise exception 'Bara ämnets författare eller den som får bidra i ärendet kan markera som löst';
    end if;
    if (t.resolved_at is not null) = p_resolved then
        return;
    end if;
    update case_topics
    set resolved_at = case when p_resolved then now() end,
        resolved_by = case when p_resolved then v_me end
    where topic_event_id = p_topic;
    insert into case_events (case_id, actor_id, event_type, parent_event_id)
    values (t.case_id, v_me, case when p_resolved then 'topic_resolved' else 'topic_reopened' end, p_topic);
end $$;

-- ----------------------------------------------------------------------------
-- Gör ett ämne till underärende. Underärendet skapas under ämnets ärende,
-- får ämnets text som första händelse och länkas åt båda hållen; ämnet
-- markeras som löst. Privata ämnen kan inte göras om (innehållet kunde läcka).
-- ----------------------------------------------------------------------------
create or replace function public.topic_to_subcase(p_topic uuid, p_title text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    t case_topics%rowtype;
    e case_events%rowtype;
    v_me uuid := (select auth.uid());
    v_new uuid := gen_random_uuid();
    v_title text := btrim(p_title);
begin
    select * into t from case_topics where topic_event_id = p_topic for update;
    if not found or not can_see_event(t.case_id, t.author_id, t.visible_to_user_ids) then
        raise exception 'Ämnet finns inte';
    end if;
    if t.visible_to_user_ids is not null then
        raise exception 'Privata ämnen kan inte göras om till underärenden';
    end if;
    if t.converted_case_id is not null then
        raise exception 'Ämnet är redan ett underärende';
    end if;
    if not can_contribute(t.case_id) then
        raise exception 'Saknar behörighet att skapa underärenden här';
    end if;
    select * into e from case_events where id = p_topic;

    -- Samma regler som när klienten skapar ett underärende (triggers på cases).
    insert into cases (id, parent_case_id, title, created_by)
    values (v_new, t.case_id, v_title, v_me);

    insert into case_events (case_id, actor_id, event_type, content_text, content_json, metadata)
    values (v_new, e.actor_id, 'topic_origin', e.content_text, e.content_json,
            jsonb_build_object('source_case_id', t.case_id, 'source_event_id', p_topic, 'converted_by', v_me));

    update case_topics
    set converted_case_id = v_new, resolved_at = now(), resolved_by = v_me
    where topic_event_id = p_topic;

    insert into case_events (case_id, actor_id, event_type, parent_event_id, metadata)
    values (t.case_id, v_me, 'topic_converted', p_topic, jsonb_build_object('case_id', v_new, 'title', v_title));

    return v_new;
end $$;

-- ----------------------------------------------------------------------------
-- Behörighet
-- ----------------------------------------------------------------------------
alter table public.case_topics enable row level security;

create policy "Access views visible topics" on public.case_topics
    for select to authenticated using (
        public.can_see_event(case_id, author_id, visible_to_user_ids));

grant select on public.case_topics to authenticated;
grant insert (parent_event_id) on public.case_events to authenticated;

grant execute on function
    public.set_topic_resolved(uuid, boolean),
    public.topic_to_subcase(uuid, text),
    public.can_see_event(uuid, uuid, uuid[])
to authenticated;
revoke execute on function
    public.set_topic_resolved(uuid, boolean),
    public.topic_to_subcase(uuid, text)
from public, anon;

revoke execute on function
    public.case_events_before_insert(),
    public.case_topics_on_event()
from public, anon, authenticated;
