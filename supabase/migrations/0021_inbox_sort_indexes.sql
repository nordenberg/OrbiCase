-- The inbox is sorted and paged in the database (hardening 2026-12-21). Before, the app fetched the
-- 200 rows with the latest activity and sorted them by deadline in the browser, so a case with a near
-- deadline could be missing. One index per sort order, matching the ORDER BY exactly (including the
-- case_id tie-break), so a page is read straight from the index.
--   due:      due_date asc nulls last, last_activity_at desc, case_id
--   activity: last_activity_at desc, case_id
create index idx_inbox_due on public.user_inbox_items
    (user_id, inbox_state, due_date asc nulls last, last_activity_at desc, case_id);
create index idx_inbox_activity on public.user_inbox_items
    (user_id, inbox_state, last_activity_at desc, case_id);

-- Covered by idx_inbox_activity (it was only for state 'inbox').
drop index public.idx_inbox_active;
