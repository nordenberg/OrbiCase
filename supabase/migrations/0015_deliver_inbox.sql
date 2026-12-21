-- 0015_deliver_inbox.sql – one way into other users' inboxes (decision 2026-12-21)
--
-- Every write to someone's inbox row now goes through deliver_inbox(). Triggers only work out
-- WHO is affected (from the case's participants – never from the inbox table, which in a
-- multi-region setup lives in each user's home region) and WHAT happened.
--
--   deliver_inbox(users, cases, kind, payload)
--     ├─ users with an account in this region → apply_inbox() right away
--     └─ other users → (multiple regions, section 6) the region outbox, text stripped
--
-- This is the seam for region sync and for moving fan-out to apps/worker later: either
-- changes deliver_inbox() only. Behaviour is unchanged; the existing tests cover it.
--
-- Kinds:  added    {role, unread}   a row appears
--         removed  {}               the row disappears
--         role     {role}           my role changed
--         refresh  {}               case data changed (title, status, path …), silently
--         activity {at, preview, lift}  something happened; lift = back to the inbox, unread

-- ----------------------------------------------------------------------------
-- 1. Denormalized case data, limited to given users
-- ----------------------------------------------------------------------------
create or replace function public.sync_inbox_rows(p_case_ids uuid[], p_users uuid[])
returns void language sql security definer set search_path = public as $$
    update user_inbox_items u set
        org_name             = o.name,
        case_title           = c.title,
        case_kind            = c.kind,
        case_status          = c.status,
        parent_case_id       = c.parent_case_id,
        assignee_id          = c.assignee_id,
        due_date             = c.due_date,
        priority             = c.priority,
        my_remaining_minutes = case when c.assignee_id = u.user_id
                                    and c.status in ('open', 'waiting')
                                    then coalesce(c.remaining_minutes, 0) else 0 end,
        root_case_id         = c.root_case_id,
        root_title           = coalesce(r.title, c.title),
        path_ids             = c.ancestor_ids,
        path_titles          = coalesce((
                                   select array_agg(t.title order by t.depth)
                                   from cases t where t.id = any (c.ancestor_ids)), '{}'),
        nearest_project_id   = np.id,
        project_path         = np.path
    from cases c
    join organizations o on o.id = c.owner_org_id
    left join cases r on r.id = c.root_case_id
    left join lateral (
        select pr.id,
               (select array_agg(t.title order by t.depth)
                from cases t
                where t.id = any (pr.ancestor_ids || pr.id)) as path
        from cases pr
        where pr.kind = 'project' and (pr.id = c.id or pr.id = any (c.ancestor_ids))
        order by pr.depth desc
        limit 1
    ) np on true
    where c.id = any (p_case_ids)
      and u.user_id = any (p_users)
      and u.case_origin = current_origin()
      and u.case_id = c.id;
$$;

-- The old variant (all users of a case) read the inbox table to find recipients.
drop function public.sync_inbox_rows(uuid[]);

-- ----------------------------------------------------------------------------
-- 2. Apply a delivery to local inbox rows
-- ----------------------------------------------------------------------------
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

    else
        raise exception 'unknown_inbox_delivery';
    end case;
end $$;

-- ----------------------------------------------------------------------------
-- 3. The single entry point
-- ----------------------------------------------------------------------------
create or replace function public.deliver_inbox(p_users uuid[], p_cases uuid[], p_kind text, p_payload jsonb default '{}')
returns void language plpgsql security definer set search_path = public as $$
declare
    v_local uuid[];
begin
    v_local := array(select distinct u.id from auth.users u where u.id = any (p_users));
    -- Multiple regions (section 6): users not in v_local have their account – and inbox –
    -- in another region. Their delivery goes to the region outbox here, with text
    -- (preview, titles) stripped. Until then they are skipped, as before.
    perform apply_inbox(v_local, p_cases, p_kind, p_payload);
end $$;

-- Participants of a set of cases: the recipients of deliveries about them.
create or replace function public.participants_of(p_cases uuid[])
returns uuid[] language sql stable security definer set search_path = public as $$
    select coalesce(array_agg(distinct p.user_id), '{}') from case_participants p where p.case_id = any (p_cases);
$$;

-- ----------------------------------------------------------------------------
-- 4. Triggers: work out who and what, then deliver
-- ----------------------------------------------------------------------------
create or replace function public.inbox_on_participant()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op = 'DELETE' then
        perform deliver_inbox(array[old.user_id], array[old.case_id], 'removed');
    elsif tg_op = 'UPDATE' then
        perform deliver_inbox(array[new.user_id], array[new.case_id], 'role', jsonb_build_object('role', new.role));
    else
        -- Own row is read; someone added by another user gets an unread row.
        perform deliver_inbox(array[new.user_id], array[new.case_id], 'added',
            jsonb_build_object('role', new.role, 'unread', new.user_id is distinct from (select auth.uid())));
    end if;
    return null;
end $$;

-- Title/kind/move affect the path in the whole subtree.
create or replace function public.inbox_on_case_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_cases uuid[];
begin
    if new.title is distinct from old.title
       or new.kind is distinct from old.kind
       or new.parent_case_id is distinct from old.parent_case_id then
        v_cases := array(select c.id from cases c where c.id = new.id or new.id = any (c.ancestor_ids));
    else
        v_cases := array[new.id];
    end if;
    perform deliver_inbox(participants_of(v_cases), v_cases, 'refresh');
    return null;
end $$;

create or replace function public.inbox_on_org_rename()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_cases uuid[] := array(select id from cases where owner_org_id = new.id);
begin
    perform deliver_inbox(participants_of(v_cases), v_cases, 'refresh');
    return null;
end $$;

-- A new event: others are lifted (respecting private posts), the writer's own row is updated quietly.
create or replace function public.case_events_after_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_is_msg boolean := new.event_type in ('message', 'email_in');
    v_payload jsonb;
begin
    if new.event_type not in ('message', 'email_in', 'status_change', 'file_added') then
        return null;
    end if;
    v_payload := jsonb_build_object(
        'at', new.created_at,
        'preview', case when v_is_msg
                        then left(regexp_replace(coalesce(new.content_text, ''), '\s+', ' ', 'g'), 140) end);

    perform deliver_inbox(
        array(select p.user_id from case_participants p
              where p.case_id = new.case_id
                and p.user_id is distinct from new.actor_id
                and (new.visible_to_user_ids is null or p.user_id = any (new.visible_to_user_ids))),
        array[new.case_id], 'activity', v_payload || '{"lift": true}');

    if new.actor_id is not null then
        perform deliver_inbox(array[new.actor_id], array[new.case_id], 'activity', v_payload || '{"lift": false}');
    end if;
    return null;
end $$;

-- ----------------------------------------------------------------------------
-- 5. Internal only
-- ----------------------------------------------------------------------------
revoke execute on function
    public.sync_inbox_rows(uuid[], uuid[]),
    public.apply_inbox(uuid[], uuid[], text, jsonb),
    public.deliver_inbox(uuid[], uuid[], text, jsonb),
    public.participants_of(uuid[])
from public, anon, authenticated;
