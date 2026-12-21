-- The thread is read one page at a time (hardening 2026-12-21). Before, the app fetched up to 1 000
-- events of the case at once. A page = the next N items in the thread's order (latest activity first):
-- topics (activity from case_topics) and other top-level events (status changes, files, people …),
-- each with all of its replies and topic events. SECURITY INVOKER: the RLS on case_events and
-- case_topics decides what is seen, exactly as before (private topics and their replies included).
-- Cursor: (activity, id) of the last item of the previous page.

-- Top-level events that are not topics, in time order (the topics come from case_topics).
create index idx_case_events_top_level on public.case_events (case_id, created_at desc, id desc)
    where parent_event_id is null and event_type not in ('message', 'email_in');

create or replace function public.thread_page(p_case uuid, p_limit int default 20,
                                              p_before_at timestamptz default null, p_before_id uuid default null)
returns table (
    id uuid, parent_event_id uuid, actor_id uuid, actor_email text, event_type text,
    visible_to_user_ids uuid[], content_text text, content_json jsonb, metadata jsonb,
    created_at timestamptz, edited_at timestamptz, deleted_at timestamptz, deleted_by uuid,
    -- Set only on the page's items (the roots), null on replies:
    item_at timestamptz, reply_count int, resolved_at timestamptz, resolved_by uuid, converted_case_id uuid
)
language sql stable security invoker set search_path = public as $$
    with items as (
        (select t.topic_event_id as id, t.last_activity_at as at
         from case_topics t
         where t.case_id = p_case
           and (p_before_at is null or (t.last_activity_at, t.topic_event_id) < (p_before_at, p_before_id))
         order by t.last_activity_at desc, t.topic_event_id desc
         limit least(greatest(p_limit, 1), 100))
        union all
        (select e.id, e.created_at
         from case_events e
         where e.case_id = p_case and e.parent_event_id is null and e.event_type not in ('message', 'email_in')
           and (p_before_at is null or (e.created_at, e.id) < (p_before_at, p_before_id))
         order by e.created_at desc, e.id desc
         limit least(greatest(p_limit, 1), 100))
    ),
    page as (
        select i.id, i.at from items i order by i.at desc, i.id desc limit least(greatest(p_limit, 1), 100)
    )
    select e.id, e.parent_event_id, e.actor_id, e.actor_email, e.event_type, e.visible_to_user_ids,
           e.content_text, e.content_json, e.metadata, e.created_at, e.edited_at, e.deleted_at, e.deleted_by,
           p.at, t.reply_count, t.resolved_at, t.resolved_by, t.converted_case_id
    from case_events e
    left join page p on p.id = e.id
    left join case_topics t on t.topic_event_id = e.id
    where e.case_id = p_case
      and (e.id in (select id from page) or e.parent_event_id in (select id from page))
    order by e.created_at, e.id;
$$;

revoke execute on function public.thread_page(uuid, int, timestamptz, uuid) from public, anon;
grant execute on function public.thread_page(uuid, int, timestamptz, uuid) to authenticated;
