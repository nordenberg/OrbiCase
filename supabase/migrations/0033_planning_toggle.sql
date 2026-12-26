-- Turning planning on and off (3.H, decision 2026-12-26): a personal choice. Off hides the
-- planning link, the margin in the inbox and the case, and the red marks; nothing is removed –
-- schedule, days off and engagements stay, and others (the own organization's admins, customers)
-- still plan with them.
alter table public.user_preferences add column planning_enabled boolean not null default true;
grant update (planning_enabled) on public.user_preferences to authenticated;
