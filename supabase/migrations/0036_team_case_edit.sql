-- Team planning: the organization's admin may open a case from the team view and change its
-- deadline and assignee (decision 2026-12-26).
--
-- * What the admin sees: the title and the case's metadata (status, project, deadline, start,
--   time left, priority, assignee) â€“ never the description, the thread or the files. Only cases
--   owned by the organization; work elsewhere stays "at <organization>".
-- * A change is logged in the case's thread as 'planning_update': who, and what changed from
--   what to what (ids and dates â€“ the app writes the text).
-- * The new assignee must be a member of the organization. The assignee rule (0016) lets the
--   change through only inside team_update_case (a transaction-local mark) and only for an admin.

alter table public.case_events drop constraint case_events_event_type_check;
alter table public.case_events add constraint case_events_event_type_check
    check (event_type in ('message', 'status_change', 'email_in', 'file_added', 'github_event',
                          'topic_resolved', 'topic_reopened', 'topic_converted', 'topic_origin',
                          'participant_added', 'participant_removed', 'file_removed', 'planning_update'));

-- The assignee rule (0016), plus: an admin changing a case from team planning.
create or replace function public.cases_assignee_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    v_member boolean;
    v_ok boolean;
begin
    if new.assignee_id is null
       or (tg_op = 'UPDATE' and new.assignee_id is not distinct from old.assignee_id) then
        return new;
    end if;

    if v_me is not null and new.assignee_id <> v_me then
        v_member := exists (select 1 from organization_members
                            where org_id = new.owner_org_id and user_id = new.assignee_id);
        if tg_op = 'UPDATE' then
            v_ok := exists (select 1 from case_access where case_id = new.id and user_id = new.assignee_id)
                    or (v_member and is_case_owner(new.id))
                    or (v_member and current_setting('orbicase.team_edit', true) = new.owner_org_id::text
                        and is_org_member(new.owner_org_id, 'admin'));
        elsif new.parent_case_id is not null then
            v_ok := exists (select 1 from case_access where case_id = new.parent_case_id and user_id = new.assignee_id)
                    or (v_member and is_case_owner(new.parent_case_id));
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

-- Team load: the organization's own cases show their title to its admin.
create or replace function public.team_load(p_org uuid)
returns table (user_id uuid, is_own boolean, case_id uuid, title text, owner_org_id uuid, owner_org_name text,
               pool_org uuid, project_id uuid, project_title text, due_date date, start_date date,
               remaining_minutes int, priority int)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_team_access(p_org);
    return query
    select tm.user_id, tm.is_own, l.case_id,
           coalesce(l.title, case when c.owner_org_id = p_org then c.title end),
           l.owner_org_id, o.name, l.pool_org,
           case when r.kind = 'project' then r.id end,
           case when r.kind = 'project'
                     and (c.owner_org_id = p_org
                          or exists (select 1 from case_access ca where ca.case_id = r.id and ca.user_id = (select auth.uid())))
                then r.title end,
           l.due_date, l.start_date, l.remaining_minutes, l.priority
      from team_members(p_org) tm
      cross join lateral planning_load(tm.user_id, case when tm.is_own then null else p_org end) l
      join cases c on c.id = l.case_id
      left join cases r on r.id = c.root_case_id
      left join organizations o on o.id = c.owner_org_id;
end $$;

-- One case's metadata, for the organization's admin.
create function public.team_case(p_org uuid, p_case uuid)
returns table (id uuid, title text, kind text, status text, project_title text, due_date date, start_date date,
               remaining_minutes int, priority int, assignee_id uuid, has_access boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_team_access(p_org);
    return query
    select c.id, c.title, c.kind::text, c.status::text, case when r.kind = 'project' and r.id <> c.id then r.title end,
           c.due_date, c.start_date, c.remaining_minutes::int, c.priority::int, c.assignee_id,
           exists (select 1 from case_access ca where ca.case_id = c.id and ca.user_id = (select auth.uid()))
      from cases c
      left join cases r on r.id = c.root_case_id
     where c.id = p_case and c.owner_org_id = p_org;
    if not found then
        raise exception 'not_found';
    end if;
end $$;

-- Change the deadline and the assignee from team planning; the change is logged in the thread.
create function public.team_update_case(p_org uuid, p_case uuid, p_due date, p_assignee uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    c cases%rowtype;
    v_changes jsonb := '{}'::jsonb;
begin
    perform check_team_access(p_org);
    select * into c from cases where id = p_case and owner_org_id = p_org and kind = 'case' for update;
    if not found then
        raise exception 'not_found';
    end if;
    if p_due is null or p_assignee is null then
        raise exception 'invalid';
    end if;
    if not exists (select 1 from organization_members where org_id = p_org and user_id = p_assignee) then
        raise exception 'assignee_needs_access';
    end if;

    if c.due_date is distinct from p_due then
        v_changes := v_changes || jsonb_build_object('due_date', jsonb_build_object('from', c.due_date, 'to', p_due));
    end if;
    if c.assignee_id is distinct from p_assignee then
        v_changes := v_changes || jsonb_build_object('assignee', jsonb_build_object('from', c.assignee_id, 'to', p_assignee));
    end if;
    if v_changes = '{}'::jsonb then
        return;
    end if;

    perform set_config('orbicase.team_edit', p_org::text, true);
    update cases
       set due_date = p_due,
           assignee_id = p_assignee,
           start_date = case when start_date > p_due then null else start_date end
     where id = p_case;
    perform set_config('orbicase.team_edit', '', true);

    insert into case_events (case_id, actor_id, event_type, metadata)
    values (p_case, (select auth.uid()), 'planning_update', v_changes);
end $$;

revoke all on function public.team_case(uuid, uuid), public.team_update_case(uuid, uuid, date, uuid) from public, anon;
grant execute on function public.team_case(uuid, uuid), public.team_update_case(uuid, uuid, date, uuid) to authenticated;
