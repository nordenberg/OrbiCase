-- ============================================================================
-- 0008_topics.sql – discussion topics with replies in the thread (decision 2026-12-21)
-- Spec: docs/spec/3-funktioner.md section B.
--
--   * A top-level post is a TOPIC. Replies have parent_event_id = the topic.
--     One level: replies to replies are not allowed.
--   * Replies inherit the topic's visibility (+ the topic author), so private stays private.
--   * case_topics holds the topic summary: reply count, latest activity
--     (the thread is sorted with latest activity on top), resolved, converted to subcase.
--   * Events are still immutable; resolved/reopened/converted are written as
--     events in the topic so the history is visible.
-- ============================================================================

alter table public.case_events
    add column parent_event_id uuid references public.case_events(id) on delete cascade;
create index idx_case_events_parent on public.case_events (parent_event_id) where parent_event_id is not null;

alter table public.case_events drop constraint case_events_event_type_check;
alter table public.case_events add constraint case_events_event_type_check
    check (event_type in ('message', 'status_change', 'email_in', 'file_added', 'github_event',
                          'topic_resolved', 'topic_reopened', 'topic_converted', 'topic_origin'));

-- ----------------------------------------------------------------------------
-- Topics
-- ----------------------------------------------------------------------------
create table public.case_topics (
    topic_event_id       uuid primary key references public.case_events(id) on delete cascade,
    case_id              uuid not null references public.cases(id) on delete cascade,
    visible_to_user_ids  uuid[],                -- copy of the topic's visibility (for RLS)
    author_id            uuid,
    reply_count          int not null default 0,
    last_activity_at     timestamptz not null,
    resolved_at          timestamptz,
    resolved_by          uuid,
    converted_case_id    uuid references public.cases(id) on delete set null
);
create index idx_case_topics_case on public.case_topics (case_id, last_activity_at desc);

-- May the signed-in user see the event (topic)? Same rule as RLS on case_events.
create or replace function public.can_see_event(p_case_id uuid, p_actor uuid, p_visible uuid[])
returns boolean language sql stable security definer set search_path = public as $$
    select has_case_access(p_case_id)
       and (p_visible is null or p_actor = (select auth.uid()) or (select auth.uid()) = any (p_visible));
$$;

-- Before insert: replies are checked and inherit the topic's visibility.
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
        raise exception 'topic_not_found';
    end if;
    if t.parent_event_id is not null or t.event_type not in ('message', 'email_in') then
        raise exception 'reply_to_reply_not_allowed';
    end if;
    if (select auth.uid()) is not null and not can_see_event(t.case_id, t.actor_id, t.visible_to_user_ids) then
        raise exception 'topic_not_found';
    end if;
    -- Replies inherit the topic's visibility; the topic author always sees the replies.
    new.visible_to_user_ids := case
        when t.visible_to_user_ids is null then null
        else array(select distinct x from unnest(t.visible_to_user_ids || t.actor_id) as x where x is not null)
    end;
    return new;
end $$;

create trigger trg_case_events_before_insert before insert on public.case_events
    for each row execute function public.case_events_before_insert();

-- After insert: a new topic or an updated summary.
create or replace function public.case_topics_on_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.parent_event_id is null and new.event_type in ('message', 'email_in') then
        insert into case_topics (topic_event_id, case_id, visible_to_user_ids, author_id, last_activity_at)
        values (new.id, new.case_id, new.visible_to_user_ids, new.actor_id, new.created_at);
    elsif new.parent_event_id is not null and new.event_type in ('message', 'email_in') then
        -- A new reply moves the topic up and reopens it if it was resolved.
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

-- Lift only for posts, replies, status changes and attachments (3.A) – not for
-- resolved/reopened/converted or the origin text in a new subcase.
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
-- Mark as resolved / reopen. Allowed for the topic author or anyone who
-- may contribute to the case (not guests).
-- ----------------------------------------------------------------------------
create or replace function public.set_topic_resolved(p_topic uuid, p_resolved boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
    t case_topics%rowtype;
    v_me uuid := (select auth.uid());
begin
    select * into t from case_topics where topic_event_id = p_topic for update;
    if not found or not can_see_event(t.case_id, t.author_id, t.visible_to_user_ids) then
        raise exception 'topic_not_found';
    end if;
    if not (t.author_id = v_me or can_contribute(t.case_id)) then
        raise exception 'topic_resolve_forbidden';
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
-- Turn a topic into a subcase. The subcase is created under the topic's case,
-- gets the topic text as its first event and is linked both ways; the topic
-- is marked as resolved. Private topics cannot be converted (content could leak).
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
        raise exception 'topic_not_found';
    end if;
    if t.visible_to_user_ids is not null then
        raise exception 'private_topic_cannot_convert';
    end if;
    if t.converted_case_id is not null then
        raise exception 'topic_already_converted';
    end if;
    if not can_contribute(t.case_id) then
        raise exception 'subcase_create_forbidden';
    end if;
    select * into e from case_events where id = p_topic;

    -- Same rules as when the client creates a subcase (triggers on cases).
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
-- Permissions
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
