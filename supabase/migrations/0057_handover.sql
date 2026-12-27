-- 0057_handover.sql – handing over when someone leaves an organization (decision 2026-12-27, 3.I, step 5)
--
-- Leaving (an engagement that ends, early or at its end date, or an admin ending a membership)
-- requires a handover: open cases in the organization where the person is the assignee or the
-- only owner go to someone else first. Until the list is empty the membership is "leaving"
-- (leaving_since): the person gets no new cases there, and an engagement's time has already
-- stopped. When the list is empty the membership ends: the person's participation in the
-- organization's cases goes with it (the customer can invite them back as a guest), and so does
-- the address at the organization (0050). Each handover is written in the case's thread and the
-- audit log. The organization's admins see who is leaving or whose engagement ends within 14 days.

alter table public.organization_members add column leaving_since timestamptz;

alter table public.case_events drop constraint case_events_event_type_check;
alter table public.case_events add constraint case_events_event_type_check
    check (event_type in ('message', 'status_change', 'email_in', 'file_added', 'github_event',
                          'topic_resolved', 'topic_reopened', 'topic_converted', 'topic_origin',
                          'participant_added', 'participant_removed', 'file_removed', 'planning_update',
                          'helper_changed', 'team_created', 'handover'));

-- ----------------------------------------------------------------------------
-- What has to be handed over
-- ----------------------------------------------------------------------------
-- Open cases in the organization where the person is the assignee, or an owner with no other
-- owner on the case or above it. The title is shown as in team planning (the organization's cases).
create function public.handover_list(p_org uuid, p_user uuid)
returns table (case_id uuid, title text, due_date date, is_assignee boolean, is_sole_owner boolean)
language sql stable security definer set search_path = public as $$
    select c.id, c.title, c.due_date, coalesce(c.assignee_id = p_user, false), o.sole
      from cases c
      cross join lateral (
          select exists (select 1 from case_participants p where p.case_id = c.id and p.user_id = p_user and p.role = 'owner')
                 and not exists (select 1 from case_participants p
                                  where p.case_id = any (c.ancestor_ids || c.id) and p.role = 'owner' and p.user_id <> p_user) as sole
      ) o
     where c.owner_org_id = p_org and c.status in ('open', 'waiting')
       and (c.assignee_id = p_user or o.sole)
     order by c.due_date nulls last, c.title, c.id;
$$;

create function public.handover_cases(p_org uuid, p_user uuid)
returns table (case_id uuid, title text, due_date date, is_assignee boolean, is_sole_owner boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    if not (is_org_member(p_org, 'admin') or p_user = (select auth.uid())) then
        raise exception 'forbidden';
    end if;
    return query select * from handover_list(p_org, p_user);
end $$;

-- ----------------------------------------------------------------------------
-- Ending a membership
-- ----------------------------------------------------------------------------
create function public.finish_membership(p_org uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    -- The engagement time with the organization stops today; future ones go.
    delete from engagements where user_id = p_user and org_id = p_org and starts_on >= local_today();
    update engagements set ends_on = local_today() - 1
     where user_id = p_user and org_id = p_org and (ends_on is null or ends_on >= local_today());
    -- All access to the organization's cases ends with the membership.
    delete from case_participants p using cases c
     where c.id = p.case_id and c.owner_org_id = p_org and p.user_id = p_user;
    delete from organization_members where org_id = p_org and user_id = p_user;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (p_org, (select auth.uid()), 'member_ended', p_user, jsonb_build_object('user_id', p_user));
end $$;

-- Leave now if nothing needs handing over, else mark the membership leaving. Returns what is left.
create function public.leave_or_mark(p_org uuid, p_user uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
    v_left int := (select count(*)::int from handover_list(p_org, p_user));
begin
    if v_left = 0 then
        perform finish_membership(p_org, p_user);
    else
        update organization_members set leaving_since = coalesce(leaving_since, now())
         where org_id = p_org and user_id = p_user;
        -- The engagement's time stops all the same.
        update engagements set ends_on = local_today() - 1
         where user_id = p_user and org_id = p_org and starts_on < local_today()
           and (ends_on is null or ends_on >= local_today());
        delete from engagements where user_id = p_user and org_id = p_org and starts_on >= local_today();
    end if;
    return v_left;
end $$;

-- An admin ends someone's membership (an employee leaving, or a consultant's time here ending).
create function public.end_membership(p_org uuid, p_user uuid)
returns int language plpgsql security definer set search_path = public as $$
begin
    if not is_org_member(p_org, 'admin')
       or not exists (select 1 from organization_members where org_id = p_org and user_id = p_user) then
        raise exception 'forbidden';
    end if;
    if not exists (select 1 from organization_members
                    where org_id = p_org and user_id <> p_user and role in ('owner', 'admin')) then
        raise exception 'last_admin';
    end if;
    return leave_or_mark(p_org, p_user);
end $$;

-- Hand one case over: the assignee role and/or the sole ownership go to someone in the organization.
create function public.hand_over_case(p_org uuid, p_case uuid, p_from uuid, p_to uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
    h record;
begin
    if not is_org_member(p_org, 'admin') then
        raise exception 'forbidden';
    end if;
    if p_to is null or p_to = p_from
       or not exists (select 1 from organization_members where org_id = p_org and user_id = p_to and leaving_since is null) then
        raise exception 'handover_target_invalid';
    end if;
    select * into h from handover_list(p_org, p_from) l where l.case_id = p_case;
    if not found then
        raise exception 'not_found';
    end if;
    if h.is_sole_owner then
        insert into case_participants (case_id, user_id, role, added_by) values (p_case, p_to, 'owner', (select auth.uid()))
            on conflict (case_id, user_id) do update set role = 'owner';
    end if;
    if h.is_assignee then
        perform set_config('orbicase.team_edit', p_org::text, true);
        update cases set assignee_id = p_to where id = p_case;
        perform set_config('orbicase.team_edit', '', true);
    end if;
    insert into case_events (case_id, actor_id, event_type, metadata)
    values (p_case, (select auth.uid()), 'handover',
            jsonb_build_object('from', p_from, 'to', p_to, 'assignee', h.is_assignee, 'owner', h.is_sole_owner));
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (p_org, (select auth.uid()), 'case_handed_over', p_case, jsonb_build_object('from', p_from, 'to', p_to));
    -- The last one handed over completes a pending leave.
    if exists (select 1 from organization_members where org_id = p_org and user_id = p_from and leaving_since is not null)
       and not exists (select 1 from handover_list(p_org, p_from)) then
        perform finish_membership(p_org, p_from);
    end if;
    return (select count(*)::int from handover_list(p_org, p_from));
end $$;

-- No new cases for someone who is leaving.
create function public.cases_not_to_leaving()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id)
       and exists (select 1 from organization_members
                    where org_id = new.owner_org_id and user_id = new.assignee_id and leaving_since is not null) then
        raise exception 'person_leaving';
    end if;
    return new;
end $$;
create trigger trg_cases_zz_leaving before insert or update of assignee_id on public.cases
    for each row execute function public.cases_not_to_leaving();

-- 0031, plus: ending an engagement early starts the leave when it was the way in.
create or replace function public.remove_engagement(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_row engagements;
begin
    select * into v_row from engagements where id = p_id;
    if not found then
        raise exception 'not_found';
    end if;
    if not (is_person_side(v_row.user_id) or is_org_member(v_row.org_id, 'admin')) then
        raise exception 'forbidden';
    end if;
    delete from engagements where id = p_id;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_row.org_id, (select auth.uid()), 'engagement_removed', p_id, jsonb_build_object('user_id', v_row.user_id));
    if v_row.accepted_at is not null
       and exists (select 1 from organization_members
                    where org_id = v_row.org_id and user_id = v_row.user_id and not is_employee and role = 'member')
       and not exists (select 1 from engagements e
                        where e.user_id = v_row.user_id and e.org_id = v_row.org_id and e.accepted_at is not null
                          and (e.ends_on is null or e.ends_on >= local_today())) then
        perform leave_or_mark(v_row.org_id, v_row.user_id);
    end if;
end $$;

-- Engagements that have reached their end date: the worker calls this (not the app).
create function public.process_ended_engagements()
returns int language plpgsql security definer set search_path = public as $$
declare
    r record;
    n int := 0;
begin
    for r in
        select m.org_id, m.user_id
          from organization_members m
         where not m.is_employee and m.role = 'member' and m.leaving_since is null
           and exists (select 1 from engagements e where e.user_id = m.user_id and e.org_id = m.org_id and e.accepted_at is not null)
           and not exists (select 1 from engagements e
                            where e.user_id = m.user_id and e.org_id = m.org_id
                              and (e.ends_on is null or e.ends_on >= local_today()))
    loop
        perform leave_or_mark(r.org_id, r.user_id);
        n := n + 1;
    end loop;
    return n;
end $$;

-- ----------------------------------------------------------------------------
-- What the organization's admins see
-- ----------------------------------------------------------------------------
-- Who is leaving, and whose engagement ends within 14 days, with what they still hold.
create function public.org_leaving(p_org uuid)
returns table (user_id uuid, display_name text, avatar_path text, ends_on date, leaving boolean, open_cases int)
language plpgsql stable security definer set search_path = public as $$
begin
    if not is_org_member(p_org, 'admin') then
        raise exception 'forbidden';
    end if;
    return query
    select m.user_id, pr.display_name, pr.avatar_path,
           (select max(e.ends_on) from engagements e where e.user_id = m.user_id and e.org_id = p_org and e.accepted_at is not null),
           m.leaving_since is not null,
           (select count(*)::int from handover_list(p_org, m.user_id))
      from organization_members m
      left join user_preferences pr on pr.user_id = m.user_id
     where m.org_id = p_org
       and (m.leaving_since is not null
            or (not m.is_employee
                and exists (select 1 from engagements e where e.user_id = m.user_id and e.org_id = p_org and e.accepted_at is not null
                              and e.ends_on between local_today() and local_today() + 14)
                and not exists (select 1 from engagements e where e.user_id = m.user_id and e.org_id = p_org
                                  and (e.ends_on is null or e.ends_on > local_today() + 14))))
     order by m.leaving_since is null, 4 nulls last, pr.display_name;
end $$;

-- 0053, plus: leaving.
drop function public.org_people(uuid);
create function public.org_people(p_org uuid)
returns table (user_id uuid, display_name text, avatar_path text, role text, employment text, address text,
               leaving boolean, invitation_id uuid, invited_email text, invited_at timestamptz, expired boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    if not is_org_member(p_org, 'admin') then
        raise exception 'forbidden';
    end if;
    return query
    select m.user_id, pr.display_name, pr.avatar_path, m.role,
           case when own_org(m.user_id) = p_org then 'primary' when m.is_employee then 'secondary' end,
           (select i.email from user_identities i where i.user_id = m.user_id and i.org_id = p_org and i.is_verified),
           m.leaving_since is not null,
           null::uuid, null::text, null::timestamptz, null::boolean
      from organization_members m
      left join user_preferences pr on pr.user_id = m.user_id
     where m.org_id = p_org
    union all
    select null, null, null, v.role, null, null, null, v.id, v.email, v.created_at, v.expires_at < now()
      from org_invitations v
     where v.org_id = p_org and v.answered_at is null;
end $$;

revoke all on function public.handover_list(uuid, uuid), public.handover_cases(uuid, uuid),
    public.finish_membership(uuid, uuid), public.leave_or_mark(uuid, uuid), public.end_membership(uuid, uuid),
    public.hand_over_case(uuid, uuid, uuid, uuid), public.cases_not_to_leaving(), public.process_ended_engagements(),
    public.org_leaving(uuid), public.org_people(uuid) from public, anon;
revoke all on function public.handover_list(uuid, uuid), public.finish_membership(uuid, uuid),
    public.leave_or_mark(uuid, uuid), public.cases_not_to_leaving(), public.process_ended_engagements() from authenticated;
grant execute on function public.handover_cases(uuid, uuid), public.end_membership(uuid, uuid),
    public.hand_over_case(uuid, uuid, uuid, uuid), public.org_leaving(uuid), public.org_people(uuid) to authenticated;
