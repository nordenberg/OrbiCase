-- thread_page without a full scan (measured 2026-12-21: 400 ms on a case with 25 000 events).
-- "the page's items OR their replies" made Postgres read every event of the case; two separate
-- lookups (by id, and by parent_event_id) each use their index. Same result and same RLS.
create or replace function public.thread_page(p_case uuid, p_limit int default 20,
                                              p_before_at timestamptz default null, p_before_id uuid default null)
returns table (
    id uuid, parent_event_id uuid, actor_id uuid, actor_email text, event_type text,
    visible_to_user_ids uuid[], content_text text, content_json jsonb, metadata jsonb,
    created_at timestamptz, edited_at timestamptz, deleted_at timestamptz, deleted_by uuid,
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
    page as materialized (
        select i.id, i.at from items i order by i.at desc, i.id desc limit least(greatest(p_limit, 1), 100)
    ),
    rows as (
        select e.*, p.at as item_at from case_events e join page p on p.id = e.id
        where e.case_id = p_case
        union all
        select e.*, null::timestamptz from case_events e
        where e.parent_event_id in (select page.id from page) and e.case_id = p_case
    )
    select r.id, r.parent_event_id, r.actor_id, r.actor_email, r.event_type, r.visible_to_user_ids,
           r.content_text, r.content_json, r.metadata, r.created_at, r.edited_at, r.deleted_at, r.deleted_by,
           r.item_at, t.reply_count, t.resolved_at, t.resolved_by, t.converted_case_id
    from rows r
    left join case_topics t on t.topic_event_id = r.id and r.item_at is not null
    order by r.created_at, r.id;
$$;
