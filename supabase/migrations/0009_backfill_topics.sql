-- ============================================================================
-- 0009_backfill_topics.sql – case_topics för inlägg skrivna före 0008
-- 0008 skapade case_topics men fyllde inte i rader för befintliga inlägg;
-- då gick de inte att markera som lösta ("Ämnet finns inte").
-- Idempotent: hoppar över ämnen som redan har en rad.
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
