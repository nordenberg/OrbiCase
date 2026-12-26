-- Team planning creates (decision 2026-12-26): the organization's admin may, from team planning,
--
-- * create a project: title, its owner and its members (participants);
-- * add subcases – to a new or an existing project (or case) – also without access to it;
-- * write a comment in a case's thread without access to it.
--
-- Everything is marked as made from team planning: a 'team_created' event on what was created,
-- and comments carry metadata {team: true}. Without access the admin does not become a
-- participant of what they add: a subcase gets the access it inherits, and the admin still
-- cannot read the thread or the description.

alter table public.case_events drop constraint case_events_event_type_check;
alter table public.case_events add constraint case_events_event_type_check
    check (event_type in ('message', 'status_change', 'email_in', 'file_added', 'github_event',
                          'topic_resolved', 'topic_reopened', 'topic_converted', 'topic_origin',
                          'participant_added', 'participant_removed', 'file_removed', 'planning_update',
                          'helper_changed', 'team_created'));

-- The assignee rule (0036), plus: a new subcase from team planning.
create or replace function public.cases_assignee_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    v_member boolean;
    v_ok boolean;
    v_team boolean;
begin
    if new.assignee_id is null
       or (tg_op = 'UPDATE' and new.assignee_id is not distinct from old.assignee_id) then
        return new;
    end if;

    if v_me is not null and new.assignee_id <> v_me then
        v_member := exists (select 1 from organization_members
                            where org_id = new.owner_org_id and user_id = new.assignee_id);
        v_team := v_member and current_setting('orbicase.team_edit', true) = new.owner_org_id::text
                  and is_org_member(new.owner_org_id, 'admin');
        if tg_op = 'UPDATE' then
            v_ok := exists (select 1 from case_access where case_id = new.id and user_id = new.assignee_id)
                    or (v_member and is_case_owner(new.id))
                    or v_team;
        elsif new.parent_case_id is not null then
            v_ok := exists (select 1 from case_access where case_id = new.parent_case_id and user_id = new.assignee_id)
                    or (v_member and is_case_owner(new.parent_case_id))
                    or v_team;
        else
            v_ok := v_member;
        end if;
        if not v_ok then
            raise exception 'assignee_needs_access';
        end if;
    end if;

    if new.kind = 'case' and (tg_op = 'INSERT' or old.assignee_id is null) then
        new.due_date := coalesce(new.due_date, add_working_days(local_today(), 2));
        new.remaining_minutes := coalesce(new.remaining_minutes, 120);
        if new.start_date is not null and new.start_date > new.due_date then
            new.start_date := null;
        end if;
    end if;
    return new;
end $$;
revoke execute on function public.cases_assignee_rules() from public, anon, authenticated;

-- A new project with its owner and members.
create function public.team_create_project(p_org uuid, p_title text, p_owner uuid, p_members uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    v_title text := btrim(coalesce(p_title, ''));
    v_id uuid := gen_random_uuid();
    v_user uuid;
begin
    perform check_team_access(p_org);
    if length(v_title) not between 1 and 500 or p_owner is null then
        raise exception 'invalid';
    end if;
    if exists (select 1 from unnest(array[p_owner] || coalesce(p_members, '{}')) as u(id)
                where not exists (select 1 from organization_members m where m.org_id = p_org and m.user_id = u.id)) then
        raise exception 'assignee_needs_access';
    end if;
    perform hit_rate_limit('team_create', 200, interval '1 hour');

    -- The owner is the creator in the tree's sense: they become its owner (cases_after_insert).
    insert into cases (id, owner_org_id, title, kind, created_by) values (v_id, p_org, v_title, 'project', p_owner);
    for v_user in select distinct u from unnest(coalesce(p_members, '{}')) as u where u <> p_owner loop
        insert into case_participants (case_id, user_id, role, added_by) values (v_id, v_user, 'participant', v_me);
        insert into case_events (case_id, actor_id, event_type, metadata)
        values (v_id, v_me, 'participant_added', jsonb_build_object('user_id', v_user, 'role', 'participant'));
        insert into audit_log (org_id, actor_id, action, target_id, details)
        values (p_org, v_me, 'participant_added', v_id, jsonb_build_object('user_id', v_user, 'role', 'participant', 'team', true));
    end loop;
    insert into case_events (case_id, actor_id, event_type, metadata)
    values (v_id, v_me, 'team_created', jsonb_build_object('owner', p_owner));
    return v_id;
end $$;

-- A new subcase under a case of the organization, also without access to it.
create function public.team_add_subcase(p_org uuid, p_parent uuid, p_title text, p_assignee uuid,
                                        p_due date default null, p_remaining int default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    v_title text := btrim(coalesce(p_title, ''));
    v_id uuid := gen_random_uuid();
    v_had boolean;
begin
    perform check_team_access(p_org);
    if not exists (select 1 from cases where id = p_parent and owner_org_id = p_org) then
        raise exception 'not_found';
    end if;
    if length(v_title) not between 1 and 500 or p_assignee is null
       or (p_remaining is not null and (p_remaining < 0 or p_remaining > 100000)) then
        raise exception 'invalid';
    end if;
    if not exists (select 1 from organization_members where org_id = p_org and user_id = p_assignee) then
        raise exception 'assignee_needs_access';
    end if;
    perform hit_rate_limit('team_create', 200, interval '1 hour');
    v_had := has_case_access(p_parent);

    perform set_config('orbicase.team_edit', p_org::text, true);
    insert into cases (id, owner_org_id, parent_case_id, title, kind, assignee_id, due_date, remaining_minutes, created_by)
    values (v_id, p_org, p_parent, v_title, 'case', p_assignee, p_due, p_remaining, v_me);
    perform set_config('orbicase.team_edit', '', true);

    -- Without access to the parent the admin does not become the owner of what they added.
    if not v_had and p_assignee <> v_me then
        delete from case_participants where case_id = v_id and user_id = v_me;
    end if;
    insert into case_events (case_id, actor_id, event_type, metadata)
    values (v_id, v_me, 'team_created', '{}'::jsonb);
    return v_id;
end $$;

-- A comment in a case's thread from team planning (plain text).
create function public.team_post_message(p_org uuid, p_case uuid, p_text text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_text text := btrim(coalesce(p_text, ''));
    v_id uuid := gen_random_uuid();
begin
    perform check_team_access(p_org);
    if not exists (select 1 from cases where id = p_case and owner_org_id = p_org) then
        raise exception 'not_found';
    end if;
    if length(v_text) = 0 then
        raise exception 'event_empty';
    end if;
    if length(v_text) > 100000 then
        raise exception 'invalid';
    end if;
    perform hit_rate_limit('team_post', 100, interval '1 hour');
    insert into case_events (id, case_id, actor_id, event_type, content_text, metadata)
    values (v_id, p_case, (select auth.uid()), 'message', v_text, '{"team": true}'::jsonb);
    return v_id;
end $$;

revoke all on function public.team_create_project(uuid, text, uuid, uuid[]),
    public.team_add_subcase(uuid, uuid, text, uuid, date, int),
    public.team_post_message(uuid, uuid, text) from public, anon;
grant execute on function public.team_create_project(uuid, text, uuid, uuid[]),
    public.team_add_subcase(uuid, uuid, text, uuid, date, int),
    public.team_post_message(uuid, uuid, text) to authenticated;
