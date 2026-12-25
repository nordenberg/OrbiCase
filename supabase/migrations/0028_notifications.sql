-- Notifications (decision 2026-12-25): an email nudge to people who are not in the app.
--
--   What:  a new post in a case I am in, I become the assignee, I am added to a case.
--          Never my own actions. Private posts only to those who can see them.
--   When:  per person – 'batched' (default: wait 10 minutes, one email with everything new),
--          'daily' (07:00 Stockholm time) or 'off'.
--   Read:  opening the case in the app (inbox row read) cancels what is pending for that case,
--          so nobody gets an email about something they have already seen.
--
-- Principle 2: triggers only write one outbox row per fact, in the same transaction.
-- apps/worker expands each into one row per recipient (notification_recipients decides who,
-- with the access rules), waits, composes and sends. Clients never see these tables.

-- ---------------------------------------------------------------------------
-- Preference
-- ---------------------------------------------------------------------------
alter table public.user_preferences
    add column notify_mode text not null default 'batched' check (notify_mode in ('batched', 'daily', 'off'));
grant update (notify_mode) on public.user_preferences to authenticated;

-- ---------------------------------------------------------------------------
-- Tables (worker only)
-- ---------------------------------------------------------------------------
create table public.notify_outbox (
    id          bigint generated always as identity primary key,
    kind        text not null check (kind in ('message', 'assigned', 'invited')),
    case_id     uuid not null references public.cases(id) on delete cascade,
    event_id    uuid references public.case_events(id) on delete cascade,  -- message
    target_id   uuid,  -- assigned / invited (no FK: may be a person from another region, see 6)
    actor_id    uuid,
    created_at  timestamptz not null default now()
);

create table public.notifications (
    id               bigint generated always as identity primary key,
    user_id          uuid not null references auth.users(id) on delete cascade,
    case_id          uuid not null references public.cases(id) on delete cascade,
    kind             text not null check (kind in ('message', 'assigned', 'invited')),
    event_id         uuid references public.case_events(id) on delete cascade,
    actor_id         uuid,
    created_at       timestamptz not null default now(),
    sent_at          timestamptz,
    skipped_at       timestamptz,                    -- read in the app, or turned off
    attempts         int not null default 0,         -- failed sends (backoff, gives up after 5)
    last_attempt_at  timestamptz,
    -- The worker may expand an outbox row twice (crash between steps): no duplicates.
    unique nulls not distinct (user_id, kind, case_id, event_id)
);
create index idx_notifications_pending on public.notifications (user_id, created_at)
    where sent_at is null and skipped_at is null;
create index idx_notifications_case on public.notifications (case_id);

alter table public.notify_outbox enable row level security;
alter table public.notifications enable row level security;
revoke all on public.notify_outbox, public.notifications from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Writing the outbox (same transaction as the change)
-- ---------------------------------------------------------------------------
create function public.trg_notify_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.event_type in ('message', 'email_in') and new.deleted_at is null then
        insert into notify_outbox (kind, case_id, event_id, actor_id)
        values ('message', new.case_id, new.id, new.actor_id);
    end if;
    return null;
end $$;

-- Someone else made me the assignee (setting oneself is not news).
create function public.trg_notify_assignee()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.assignee_id is not null
       and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id)
       and new.assignee_id is distinct from (select auth.uid()) then
        insert into notify_outbox (kind, case_id, target_id, actor_id)
        values ('assigned', new.id, new.assignee_id, (select auth.uid()));
    end if;
    return null;
end $$;

-- Someone else added me to a case.
create function public.trg_notify_participant()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.user_id is distinct from (select auth.uid()) then
        insert into notify_outbox (kind, case_id, target_id, actor_id)
        values ('invited', new.case_id, new.user_id, coalesce(new.added_by, (select auth.uid())));
    end if;
    return null;
end $$;

-- Read in the app: nothing pending for that case is sent (consistency, same transaction).
create function public.trg_notify_read()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if not new.is_unread and old.is_unread then
        update notifications set skipped_at = now()
         where user_id = new.user_id and case_id = new.case_id
           and sent_at is null and skipped_at is null;
    end if;
    return null;
end $$;

create trigger trg_notify_event after insert on public.case_events
    for each row execute function public.trg_notify_event();
create trigger trg_notify_assignee after insert or update of assignee_id on public.cases
    for each row execute function public.trg_notify_assignee();
create trigger trg_notify_participant after insert on public.case_participants
    for each row execute function public.trg_notify_participant();
create trigger trg_notify_read after update of is_unread on public.user_inbox_items
    for each row execute function public.trg_notify_read();

revoke all on function public.trg_notify_event(), public.trg_notify_assignee(),
    public.trg_notify_participant(), public.trg_notify_read() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- For the worker (not callable by clients)
-- ---------------------------------------------------------------------------

-- Who gets a notification for an outbox row. The access rules live here, not in the worker:
-- people in the case (participants) who still have access, can see the post (private topics),
-- are not the one who did it and have not turned notifications off.
create function public.notification_recipients(p_outbox bigint)
returns setof uuid language sql stable security definer set search_path = public as $$
    select p.user_id
      from notify_outbox o
      join case_participants p on p.case_id = o.case_id
      join case_access a on a.case_id = o.case_id and a.user_id = p.user_id
      join user_preferences up on up.user_id = p.user_id
      left join case_events e on e.id = o.event_id
     where o.id = p_outbox
       and up.notify_mode <> 'off'
       and p.user_id is distinct from o.actor_id
       and (o.target_id is null or p.user_id = o.target_id)
       and (o.kind <> 'message'
            or (e.deleted_at is null
                and (e.visible_to_user_ids is null or p.user_id = any (e.visible_to_user_ids))));
$$;

-- When a person's pending notifications are due: 10 minutes after the oldest (batched),
-- or the next 07:00 Stockholm time after it (daily). Null = never (off).
create function public.notification_due_at(p_mode text, p_oldest timestamptz)
returns timestamptz language sql immutable set search_path = public as $$
    select case p_mode
        when 'batched' then p_oldest + interval '10 minutes'
        when 'daily' then
            (date_trunc('day', (p_oldest at time zone 'Europe/Stockholm') - interval '7 hours')
             + interval '1 day 7 hours') at time zone 'Europe/Stockholm'
    end;
$$;

-- People with something to send now (failed sends back off: 1, 2, 4, 8 minutes; then give up).
create function public.notifications_due(p_now timestamptz default now())
returns setof uuid language sql stable security definer set search_path = public as $$
    select n.user_id
      from notifications n
      join user_preferences up on up.user_id = n.user_id
     where n.sent_at is null and n.skipped_at is null
     group by n.user_id, up.notify_mode
    having notification_due_at(up.notify_mode, min(n.created_at)) <= p_now
       and max(n.attempts) < 5
       and (max(n.last_attempt_at) is null
            or max(n.last_attempt_at) + interval '1 minute' * power(2, max(n.attempts) - 1) <= p_now);
$$;

-- The language for someone's emails: own choice, else their organization's default, else Swedish.
create function public.user_locale(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
    select coalesce(
        (select p.locale from user_preferences p where p.user_id = p_user),
        (select o.locale from organizations o join organization_members m on m.org_id = o.id
          where m.user_id = p_user and o.org_type <> 'personal' order by o.created_at, o.id limit 1),
        'sv');
$$;

-- Where someone's email about a case goes: the identity they use for the case (3.A),
-- else the address they were invited at, else their first verified address.
create function public.notification_address(p_user uuid, p_case uuid)
returns text language sql stable security definer set search_path = public as $$
    select coalesce(
        (select i.email from user_inbox_items x join user_identities i on i.id = x.identity_id
          where x.user_id = p_user and x.case_id = p_case),
        (select notify_email from case_participants where user_id = p_user and case_id = p_case),
        (select email from user_identities where user_id = p_user and is_verified
          order by created_at, id limit 1));
$$;

-- Everything pending for one person, ready to compose (text, never translated here).
create function public.notification_digest(p_user uuid)
returns table (id bigint, case_id uuid, case_title text, kind text, actor_name text,
               preview text, created_at timestamptz, address text)
language sql stable security definer set search_path = public as $$
    select n.id, n.case_id, c.title, n.kind,
           (select display_name from user_preferences where user_id = n.actor_id),
           left(e.content_text, 300),
           n.created_at,
           notification_address(n.user_id, n.case_id)
      from notifications n
      join cases c on c.id = n.case_id
      left join case_events e on e.id = n.event_id
     where n.user_id = p_user and n.sent_at is null and n.skipped_at is null
       and (e.id is null or e.deleted_at is null)
     order by c.title, n.case_id, n.created_at;
$$;

revoke all on function public.notification_recipients(bigint), public.notification_due_at(text, timestamptz),
    public.notifications_due(timestamptz), public.user_locale(uuid), public.notification_address(uuid, uuid),
    public.notification_digest(uuid)
    from public, anon, authenticated;
