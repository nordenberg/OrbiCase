-- 0014_invitations.sql – invite people to a case (decision 2026-12-21)
--
-- * Only owners invite (as the "Owners add participants" policy already says).
-- * Suggested role: a colleague in the case's organization → participant, others → guest.
-- * Someone without an account gets a dormant account (server code with the secret key,
--   apps/web/src/app/api/invite) – no email until our own email sending exists (Postmark).
-- * The email → user lookup lives in ONE function, find_user_by_email(), so it can ask the
--   global directory (email_directory, section 6) once there are several regions.

-- ----------------------------------------------------------------------------
-- 1. Thread events for added/removed participants (quiet: they do not lift the inbox)
-- ----------------------------------------------------------------------------
alter table public.case_events drop constraint case_events_event_type_check;
alter table public.case_events add constraint case_events_event_type_check
    check (event_type in ('message', 'status_change', 'email_in', 'file_added', 'github_event',
                          'topic_resolved', 'topic_reopened', 'topic_converted', 'topic_origin',
                          'participant_added', 'participant_removed'));

-- ----------------------------------------------------------------------------
-- 2. Email → user (internal; the seam for the global directory)
-- ----------------------------------------------------------------------------
-- Verified identities first, then the account's own address (also dormant accounts).
-- Unverified identities never count: anyone could add someone else's address to their account.
create or replace function public.find_user_by_email(p_email text)
returns uuid language sql stable security definer set search_path = public as $$
    select coalesce(
        (select i.user_id from user_identities i where i.email = lower(btrim(p_email)) and i.is_verified limit 1),
        (select u.id from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1)
    );
$$;

create or replace function public.valid_email(p_email text)
returns boolean language sql immutable as $$
    select coalesce(btrim(p_email) ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(p_email) <= 320, false);
$$;

-- ----------------------------------------------------------------------------
-- 3. Suggested role for an address
-- ----------------------------------------------------------------------------
-- Says "participant" only when the address belongs to a member of the case's organization
-- AND I am a member of it myself – so nobody learns anything about other organizations.
create or replace function public.suggest_invite_role(p_case uuid, p_email text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
    v_org uuid;
    v_user uuid;
begin
    if not is_case_owner(p_case) then
        raise exception 'invite_forbidden';
    end if;
    select owner_org_id into v_org from cases where id = p_case;
    if not is_org_member(v_org) or not valid_email(p_email) then
        return 'guest';
    end if;
    v_user := find_user_by_email(p_email);
    if v_user is not null and exists (
        select 1 from organization_members where org_id = v_org and user_id = v_user
    ) then
        return 'participant';
    end if;
    return 'guest';
end $$;

-- ----------------------------------------------------------------------------
-- 4. Invite and remove
-- ----------------------------------------------------------------------------
-- Raises invitee_has_no_account when the address has no account: the server then creates
-- a dormant account and calls again.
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

-- Owners remove participants and guests; owners are not removed here (moving ownership is 3.D).
create or replace function public.remove_participant(p_case uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    v_role text;
    v_org uuid;
begin
    if not is_case_owner(p_case) then
        raise exception 'invite_forbidden';
    end if;
    select role into v_role from case_participants where case_id = p_case and user_id = p_user;
    if not found then
        raise exception 'participant_not_found';
    end if;
    if v_role = 'owner' then
        raise exception 'cannot_remove_owner';
    end if;

    delete from case_participants where case_id = p_case and user_id = p_user;

    insert into case_events (case_id, actor_id, event_type, metadata)
    values (p_case, v_me, 'participant_removed', jsonb_build_object('user_id', p_user, 'role', v_role));

    select owner_org_id into v_org from cases where id = p_case;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_org, v_me, 'participant_removed', p_case, jsonb_build_object('user_id', p_user, 'role', v_role));
end $$;

-- ----------------------------------------------------------------------------
-- 5. Names: people mentioned in participant events are shown by name too (even when removed)
-- ----------------------------------------------------------------------------
create or replace function public.case_people(p_case_id uuid)
returns table (user_id uuid, display_name text, role text, is_erased boolean)
language sql stable security definer set search_path = public as $$
    with mentioned as (
        select e.actor_id as user_id from case_events e
        where e.case_id = p_case_id and e.actor_id is not null
        union
        select (e.metadata ->> 'user_id')::uuid from case_events e
        where e.case_id = p_case_id and e.event_type in ('participant_added', 'participant_removed')
    ),
    people as (
        select p.user_id, p.role from case_participants p where p.case_id = p_case_id
        union
        select m.user_id, null::text from mentioned m
        where m.user_id is not null
          and not exists (select 1 from case_participants p
                          where p.case_id = p_case_id and p.user_id = m.user_id)
    )
    select pe.user_id,
           coalesce(pr.display_name, split_part(au.email, '@', 1)),
           pe.role,
           au.id is null
    from people pe
    left join auth.users au on au.id = pe.user_id
    left join user_preferences pr on pr.user_id = pe.user_id
    where has_case_access(p_case_id);
$$;

-- ----------------------------------------------------------------------------
-- 6. Grants
-- ----------------------------------------------------------------------------
revoke execute on function public.find_user_by_email(text) from public, anon, authenticated;
revoke execute on function
    public.suggest_invite_role(uuid, text),
    public.invite_to_case(uuid, text, text),
    public.remove_participant(uuid, uuid)
from public, anon;
grant execute on function
    public.suggest_invite_role(uuid, text),
    public.invite_to_case(uuid, text, text),
    public.remove_participant(uuid, uuid)
to authenticated;
