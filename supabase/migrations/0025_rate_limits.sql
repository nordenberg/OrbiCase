-- Rate limits (hardening 2026-12-21). Two levels for invitations:
--  1. every attempt, also failed ones (e.g. guessing addresses, creating dormant accounts):
--     note_invite_attempt(), called by /api/invite before anything else – 30 per hour and person.
--     It is its own call, so the count is kept even when the invitation then fails.
--  2. successful invitations, inside invite_to_case – 50 per hour and person, also when someone
--     calls the function directly past the app.
create table public.rate_limit_hits (
    user_id  uuid not null,
    action   text not null,
    at       timestamptz not null default now()
);
create index idx_rate_limit_hits on public.rate_limit_hits (user_id, action, at);
alter table public.rate_limit_hits enable row level security;
-- No policies: only the functions below read and write it.
revoke all on public.rate_limit_hits from anon, authenticated;

-- Count one hit for me; over the limit → 'rate_limited' (and the hit is not counted).
create or replace function public.hit_rate_limit(p_action text, p_max int, p_window interval)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
begin
    if v_me is null then
        raise exception 'forbidden';
    end if;
    -- Old hits are only needed for the window: clean my own as I go.
    delete from rate_limit_hits where user_id = v_me and action = p_action and at < now() - p_window;
    if (select count(*) from rate_limit_hits where user_id = v_me and action = p_action) >= p_max then
        raise exception 'rate_limited';
    end if;
    insert into rate_limit_hits (user_id, action) values (v_me, p_action);
end $$;
revoke all on function public.hit_rate_limit(text, int, interval) from public, anon, authenticated;

create or replace function public.note_invite_attempt()
returns void language sql security definer set search_path = public as $$
    select hit_rate_limit('invite_attempt', 30, interval '1 hour');
$$;
revoke all on function public.note_invite_attempt() from public, anon;
grant execute on function public.note_invite_attempt() to authenticated;

create or replace function public.invite_to_case(p_case uuid, p_email text, p_role text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    v_email text := lower(btrim(p_email));
    v_user uuid;
    v_org uuid;
begin
    if not is_case_owner(p_case) then
        raise exception 'invite_forbidden';
    end if;
    -- Level 2: at most 50 successful invitations per hour (rolled back with a failed invitation).
    perform hit_rate_limit('invite', 50, interval '1 hour');
    if not valid_email(v_email) then
        raise exception 'invalid_email';
    end if;
    if p_role not in ('participant', 'guest') then
        raise exception 'invalid_role';
    end if;
    v_user := find_user_by_email(v_email);
    if v_user is null then
        raise exception 'invitee_has_no_account';
    end if;
    if exists (select 1 from case_participants where case_id = p_case and user_id = v_user) then
        raise exception 'already_participant';
    end if;

    insert into case_participants (case_id, user_id, role, notify_email, added_by)
    values (p_case, v_user, p_role, v_email, v_me);

    insert into case_events (case_id, actor_id, event_type, metadata)
    values (p_case, v_me, 'participant_added', jsonb_build_object('user_id', v_user, 'role', p_role));

    select owner_org_id into v_org from cases where id = p_case;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_org, v_me, 'participant_added', p_case, jsonb_build_object('user_id', v_user, 'role', p_role));

    return v_user;
end $$;
