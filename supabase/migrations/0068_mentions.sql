-- @-mentions in the thread (decision 2026-12-28, 3.B). The writer picks among the case's
-- participants; the Tiptap document holds {type: "mention", attrs: {id, label}}. A mentioned
-- participant who can see the post gets the case lifted into the inbox with a mark, and sees it
-- even under "my cases" until the row is marked done. A mention added by an edit counts too.
-- Only participants who can read the post are marked – a mention never grants access.

alter table public.user_inbox_items add column mentioned boolean not null default false;

-- The user ids mentioned in a document (malformed ids are ignored).
create function public.mentioned_ids(p_doc jsonb)
returns uuid[] language sql immutable set search_path = public as $$
    select coalesce(array_agg(distinct (m #>> '{}')::uuid), '{}')
    from jsonb_path_query(coalesce(p_doc, 'null'::jsonb), 'strict $.**?(@.type == "mention").attrs.id') m
    where jsonb_typeof(m) = 'string'
      and (m #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
$$;
revoke all on function public.mentioned_ids(jsonb) from public, anon, authenticated;

-- apply_inbox (0015) gets the kind 'mentioned'.
create or replace function public.apply_inbox(p_users uuid[], p_cases uuid[], p_kind text, p_payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_lift boolean := coalesce((p_payload ->> 'lift')::boolean, false);
begin
    if coalesce(cardinality(p_users), 0) = 0 or coalesce(cardinality(p_cases), 0) = 0 then
        return;
    end if;

    case p_kind
    when 'added' then
        insert into user_inbox_items (
            user_id, case_id, my_role, owner_org_id, case_status, identity_type, is_unread, last_activity_at)
        select x.u, c.id, p_payload ->> 'role', c.owner_org_id, c.status,
               case when o.org_type = 'personal' then 'personal' else 'business' end,
               coalesce((p_payload ->> 'unread')::boolean, true),
               now()
        from unnest(p_users) as x(u)
        cross join cases c
        join organizations o on o.id = c.owner_org_id
        where c.id = any (p_cases)
        on conflict (user_id, case_origin, case_id) do update set my_role = excluded.my_role;
        perform sync_inbox_rows(p_cases, p_users);

    when 'removed' then
        delete from user_inbox_items
        where user_id = any (p_users) and case_origin = current_origin() and case_id = any (p_cases);

    when 'role' then
        update user_inbox_items set my_role = p_payload ->> 'role'
        where user_id = any (p_users) and case_origin = current_origin() and case_id = any (p_cases);

    when 'refresh' then
        perform sync_inbox_rows(p_cases, p_users);

    when 'activity' then
        update user_inbox_items u set
            inbox_state          = case when v_lift then 'inbox' else u.inbox_state end,
            is_unread            = case when v_lift then true else u.is_unread end,
            snoozed_until        = case when v_lift then null else u.snoozed_until end,
            last_message_preview = coalesce(p_payload ->> 'preview', u.last_message_preview),
            last_activity_at     = coalesce((p_payload ->> 'at')::timestamptz, now())
        where u.user_id = any (p_users) and u.case_origin = current_origin() and u.case_id = any (p_cases);

    when 'mentioned' then
        update user_inbox_items u set
            mentioned = true, inbox_state = 'inbox', is_unread = true, snoozed_until = null
        where u.user_id = any (p_users) and u.case_origin = current_origin() and u.case_id = any (p_cases);

    else
        raise exception 'unknown_inbox_delivery';
    end case;
end $$;

-- A post (new or edited) that mentions participants who can read it.
create function public.inbox_on_mention()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_ids uuid[];
begin
    if new.event_type not in ('message', 'email_in') or new.deleted_at is not null then
        return null;
    end if;
    v_ids := mentioned_ids(new.content_json);
    if tg_op = 'UPDATE' then
        v_ids := array(select unnest(v_ids) except select unnest(mentioned_ids(old.content_json)));
    end if;
    if cardinality(v_ids) = 0 then
        return null;
    end if;
    perform deliver_inbox(
        array(select p.user_id from case_participants p
              where p.case_id = new.case_id
                and p.user_id = any (v_ids)
                and p.user_id is distinct from new.actor_id
                and (new.visible_to_user_ids is null or p.user_id = any (new.visible_to_user_ids))),
        array[new.case_id], 'mentioned');
    return null;
end $$;
revoke all on function public.inbox_on_mention() from public, anon, authenticated;

create trigger case_events_mention
    after insert or update of content_json on public.case_events
    for each row execute function public.inbox_on_mention();

-- Marking the row done clears the mark (consistency of my own row, same transaction).
create function public.inbox_clear_mention()
returns trigger language plpgsql set search_path = public as $$
begin
    if new.inbox_state = 'done' and old.inbox_state is distinct from 'done' then
        new.mentioned := false;
    end if;
    return new;
end $$;
revoke all on function public.inbox_clear_mention() from public, anon, authenticated;

create trigger user_inbox_items_clear_mention
    before update of inbox_state on public.user_inbox_items
    for each row execute function public.inbox_clear_mention();
