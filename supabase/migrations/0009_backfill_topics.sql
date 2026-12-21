-- ============================================================================
-- 0009_backfill_topics.sql – case_topics for posts written before 0008
-- 0008 created case_topics but did not fill in rows for existing posts,
-- so they could not be marked as resolved (topic not found).
-- Idempotent: skips topics that already have a row.
-- ============================================================================

insert into public.case_topics (topic_event_id, case_id, visible_to_user_ids, author_id, reply_count, last_activity_at)
select e.id, e.case_id, e.visible_to_user_ids, e.actor_id,
       count(r.id) filter (where r.event_type in ('message', 'email_in')),
       greatest(e.created_at, coalesce(max(r.created_at) filter (where r.event_type in ('message', 'email_in')), e.created_at))
from public.case_events e
left join public.case_events r on r.parent_event_id = e.id
where e.parent_event_id is null
  and e.event_type in ('message', 'email_in')
  and not exists (select 1 from public.case_topics t where t.topic_event_id = e.id)
group by e.id;
