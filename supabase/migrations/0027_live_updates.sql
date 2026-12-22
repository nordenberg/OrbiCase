-- Live updates (section 2, principle 3): Supabase Realtime Broadcast on private channels.
--
-- The database only sends a nudge – which part of what changed, never any content:
--   case:{case_id}  parts: case, thread, people, files, subcases
--   user:{user_id}  part:  inbox
-- The app then refetches that part the ordinary way, through RLS. A nudge can therefore never
-- show anyone something they could not read already.
--
-- Who may listen: realtime.messages RLS – a case channel needs has_case_access, a user channel
-- is only one's own. No insert policy: clients can never send on these channels.
-- Messages are written in the same transaction as the change; Realtime delivers them only
-- after commit, so a rolled-back change sends nothing.
--
-- Principle 2 allows this in triggers: like a queued job it is one insert, no fan-out logic.
-- When apps/worker exists, it can send instead (same channels, same payload).

-- ---------------------------------------------------------------------------
-- Sending
-- ---------------------------------------------------------------------------

-- The one place that talks to Realtime (tests replace it to see what is sent).
create function public.live_send(p_topic text, p_part text)
returns void language plpgsql security definer set search_path = public as $$
begin
    perform realtime.send(jsonb_build_object('part', p_part), 'changed', p_topic, true);
end $$;

-- At most one nudge per channel and part per transaction (a bulk update sends one, not thousands).
create function public.live_notify(p_topic text, p_part text)
returns void language plpgsql security definer set search_path = public as $$
declare
    k    text := ' ' || p_topic || '/' || p_part || ' ';
    sent text := coalesce(current_setting('orbicase.live_sent', true), '');
begin
    if position(k in sent) > 0 then
        return;
    end if;
    perform set_config('orbicase.live_sent', sent || k, true);
    perform live_send(p_topic, p_part);
end $$;

revoke all on function public.live_send(text, text), public.live_notify(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- Tables keyed by case_id: TG_ARGV[0] is the part.
create function public.trg_live_case_part()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op <> 'DELETE' then
        perform live_notify('case:' || new.case_id, tg_argv[0]);
    end if;
    if tg_op <> 'INSERT' and (tg_op = 'DELETE' or old.case_id is distinct from new.case_id) then
        perform live_notify('case:' || old.case_id, tg_argv[0]);
    end if;
    return null;
end $$;

-- A case itself, and the subcase lists of every case above it.
create function public.trg_live_cases()
returns trigger language plpgsql security definer set search_path = public as $$
declare a uuid;
begin
    if tg_op <> 'DELETE' then
        perform live_notify('case:' || new.id, 'case');
        foreach a in array coalesce(new.ancestor_ids, '{}') loop
            perform live_notify('case:' || a, 'subcases');
        end loop;
    end if;
    if tg_op <> 'INSERT' then
        if tg_op = 'DELETE' then
            perform live_notify('case:' || old.id, 'case');
        end if;
        if tg_op = 'DELETE' or old.ancestor_ids is distinct from new.ancestor_ids then
            foreach a in array coalesce(old.ancestor_ids, '{}') loop
                perform live_notify('case:' || a, 'subcases');
            end loop;
        end if;
    end if;
    return null;
end $$;

-- An inbox row: only its owner hears about it.
create function public.trg_live_inbox()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if tg_op <> 'DELETE' then
        perform live_notify('user:' || new.user_id, 'inbox');
    end if;
    if tg_op <> 'INSERT' and (tg_op = 'DELETE' or old.user_id is distinct from new.user_id) then
        perform live_notify('user:' || old.user_id, 'inbox');
    end if;
    return null;
end $$;

create trigger trg_live_cases after insert or update or delete on public.cases
    for each row execute function public.trg_live_cases();
create trigger trg_live_events after insert or update or delete on public.case_events
    for each row execute function public.trg_live_case_part('thread');
create trigger trg_live_topics after insert or update or delete on public.case_topics
    for each row execute function public.trg_live_case_part('thread');
create trigger trg_live_participants after insert or update or delete on public.case_participants
    for each row execute function public.trg_live_case_part('people');
create trigger trg_live_exclusions after insert or delete on public.case_access_exclusions
    for each row execute function public.trg_live_case_part('people');
create trigger trg_live_attachments after insert or update or delete on public.case_attachments
    for each row execute function public.trg_live_case_part('files');
create trigger trg_live_inbox after insert or update or delete on public.user_inbox_items
    for each row execute function public.trg_live_inbox();

revoke all on function public.trg_live_case_part(), public.trg_live_cases(), public.trg_live_inbox()
    from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Listening
-- ---------------------------------------------------------------------------

-- May the signed-in user listen on this channel? Anything not in the two known shapes: no.
create function public.can_listen(p_topic text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
    uuid_re constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
begin
    if (select auth.uid()) is null or p_topic is null then
        return false;
    elsif p_topic ~ ('^user:' || uuid_re || '$') then
        return substr(p_topic, 6)::uuid = (select auth.uid());
    elsif p_topic ~ ('^case:' || uuid_re || '$') then
        return has_case_access(substr(p_topic, 6)::uuid);
    end if;
    return false;
end $$;

revoke all on function public.can_listen(text) from public, anon;
grant execute on function public.can_listen(text) to authenticated;

create policy "Listen on own channels" on realtime.messages
    for select to authenticated
    using (extension = 'broadcast' and public.can_listen((select realtime.topic())));
