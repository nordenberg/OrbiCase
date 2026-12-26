-- 0043_no_projects.sql – no separate project concept (decision 2026-12-26)
--
-- A case with subcases is a main case, and "project" is only an everyday word for it. Every case
-- is a plain case: it may have its own time left, may lie anywhere in the tree, and carries the
-- same statuses. What hung on kind = 'project' now hangs on the tree:
--   * fields (0042) can be defined on any case and apply to it and everything below it
--   * team planning groups work by the top case of each tree, if that tree has subcases
--   * the inbox's nearest_project_id is the nearest case above (the parent)
-- The column cases.kind stays (only 'case' allowed), so nothing that reads it breaks. The old
-- project rules in the tree triggers (0012) can no longer fire.

-- Convert the projects, deepest first (the move rule in 0012 refuses demoting a project that
-- still has subprojects).
do $$
declare d int;
begin
    for d in reverse 5..0 loop
        update public.cases set kind = 'case' where kind = 'project' and depth = d;
    end loop;
end $$;

alter table public.cases drop constraint cases_kind_check;
alter table public.cases add constraint cases_kind_check check (kind = 'case');

-- ----------------------------------------------------------------------------
-- Inbox: the nearest case above
-- ----------------------------------------------------------------------------
create or replace function public.sync_inbox_rows(p_case_ids uuid[], p_users uuid[])
returns void language sql security definer set search_path = public as $$
    update user_inbox_items u set
        org_name             = o.name,
        case_title           = c.title,
        case_kind            = c.kind,
        case_status          = c.status,
        parent_case_id       = c.parent_case_id,
        assignee_id          = c.assignee_id,
        due_date             = c.due_date,
        priority             = c.priority,
        my_remaining_minutes = coalesce(my_case_minutes(c.id, u.user_id), 0),
        root_case_id         = c.root_case_id,
        root_title           = coalesce(r.title, c.title),
        path_ids             = c.ancestor_ids,
        path_titles          = coalesce((
                                   select array_agg(t.title order by t.depth)
                                   from cases t where t.id = any (c.ancestor_ids)), '{}'),
        nearest_project_id   = c.parent_case_id,
        project_path         = case when c.parent_case_id is not null then coalesce((
                                   select array_agg(t.title order by t.depth)
                                   from cases t where t.id = any (c.ancestor_ids)), '{}') end
    from cases c
    join organizations o on o.id = c.owner_org_id
    left join cases r on r.id = c.root_case_id
    where c.id = any (p_case_ids)
      and u.user_id = any (p_users)
      and u.case_origin = current_origin()
      and u.case_id = c.id;
$$;

update public.user_inbox_items u
   set nearest_project_id = c.parent_case_id,
       project_path = case when c.parent_case_id is not null then coalesce((
                          select array_agg(t.title order by t.depth)
                          from cases t where t.id = any (c.ancestor_ids)), '{}') end
  from public.cases c
 where c.id = u.case_id;

-- ----------------------------------------------------------------------------
-- Team planning: grouped by the top case of a tree that has subcases
-- ----------------------------------------------------------------------------
create or replace function public.team_load(p_org uuid)
returns table (user_id uuid, is_own boolean, case_id uuid, title text, owner_org_id uuid, owner_org_name text,
               pool_org uuid, project_id uuid, project_title text, due_date date, start_date date,
               remaining_minutes int, priority int)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_team_access(p_org);
    return query
    select tm.user_id, tm.is_own, l.case_id,
           coalesce(l.title, case when c.owner_org_id = p_org or (tm.is_own and l.pool_org is not null) then c.title end),
           l.owner_org_id, o.name, l.pool_org,
           case when g.is_tree then r.id end,
           case when g.is_tree
                     and (c.owner_org_id = p_org
                          or exists (select 1 from case_access ca where ca.case_id = r.id and ca.user_id = (select auth.uid())))
                then r.title end,
           l.due_date, l.start_date, l.remaining_minutes, l.priority
      from team_members(p_org) tm
      cross join lateral planning_load(tm.user_id, case when tm.is_own then null else p_org end) l
      join cases c on c.id = l.case_id
      left join cases r on r.id = c.root_case_id
      left join organizations o on o.id = c.owner_org_id
      cross join lateral (
          select r.id is not null
                 and (r.id <> c.id or exists (select 1 from cases ch where ch.parent_case_id = r.id)) as is_tree
      ) g;
end $$;

create or replace function public.team_case(p_org uuid, p_case uuid)
returns table (id uuid, title text, kind text, status text, project_title text, due_date date, start_date date,
               remaining_minutes int, priority int, assignee_id uuid, has_access boolean, helpers jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
    perform check_team_access(p_org);
    return query
    select c.id, c.title, c.kind::text, c.status::text, case when r.id <> c.id then r.title end,
           c.due_date, c.start_date, c.remaining_minutes::int, c.priority::int, c.assignee_id,
           exists (select 1 from case_access ca where ca.case_id = c.id and ca.user_id = (select auth.uid())),
           coalesce((select jsonb_agg(jsonb_build_object('user_id', h.user_id, 'minutes', h.minutes) order by h.created_at)
                       from case_helpers h where h.case_id = c.id), '[]'::jsonb)
      from cases c
      left join cases r on r.id = c.root_case_id
     where c.id = p_case and c.owner_org_id = p_org;
    if not found then
        raise exception 'not_found';
    end if;
end $$;

-- "New project" in team planning makes a plain top case (kind takes its default).
create or replace function public.team_create_project(p_org uuid, p_title text, p_owner uuid, p_members uuid[])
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
    insert into cases (id, owner_org_id, title, created_by) values (v_id, p_org, v_title, p_owner);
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

-- ----------------------------------------------------------------------------
-- Fields: on any case, applying to it and everything below it
-- ----------------------------------------------------------------------------
create or replace function public.effective_fields(p_case uuid)
returns jsonb language sql stable security definer set search_path = public as $$
    select coalesce(jsonb_agg(f || jsonb_build_object('project_id', p.id, 'project_title', p.title)
                              order by p.depth, ord), '[]'::jsonb)
      from cases c
      join cases p on p.id = any (c.ancestor_ids || c.id)
      join project_settings s on s.project_id = p.id
      cross join lateral jsonb_array_elements(s.field_schema) with ordinality as x(f, ord)
     where c.id = p_case and org_has_project_fields(c.owner_org_id);
$$;

create or replace function public.project_fields(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    c cases%rowtype;
    v_admin boolean;
begin
    select * into c from cases where id = p_project;
    v_admin := found and is_org_member(c.owner_org_id, 'admin');
    if not found or not (has_case_access(p_project) or v_admin) then
        raise exception 'not_found';
    end if;
    return jsonb_build_object(
        'own', coalesce((select field_schema from project_settings where project_id = p_project), '[]'::jsonb),
        'inherited', coalesce((select jsonb_agg(x) from jsonb_array_elements(effective_fields(p_project)) x
                                where x ->> 'project_id' <> p_project::text), '[]'::jsonb),
        'can_edit', is_case_owner(p_project) or v_admin,
        'included', org_has_project_fields(c.owner_org_id));
end $$;

create or replace function public.set_project_fields(p_project uuid, p_fields jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    c cases%rowtype;
    v_old jsonb;
    v_out jsonb := '[]'::jsonb;
    f jsonb;
    v_key text;
    v_label text;
    v_type text;
    v_prev jsonb;
    v_item jsonb;
    v_labels text[] := '{}';
begin
    select * into c from cases where id = p_project for update;
    if not found then
        raise exception 'not_found';
    end if;
    if not (is_case_owner(p_project) or is_org_member(c.owner_org_id, 'admin')) then
        raise exception 'forbidden';
    end if;
    if not org_has_project_fields(c.owner_org_id) then
        raise exception 'plan_required';
    end if;
    if jsonb_typeof(p_fields) is distinct from 'array' or jsonb_array_length(p_fields) > 50 then
        raise exception 'invalid';
    end if;
    v_old := coalesce((select field_schema from project_settings where project_id = p_project), '[]'::jsonb);

    for f in select * from jsonb_array_elements(p_fields) loop
        v_label := btrim(coalesce(f ->> 'label', ''));
        v_type := f ->> 'type';
        if length(v_label) not between 1 and 100
           or v_type is null or v_type not in ('text', 'number', 'date', 'boolean', 'choice', 'person') then
            raise exception 'invalid';
        end if;
        if lower(v_label) = any (v_labels) then
            raise exception 'field_label_taken';
        end if;
        v_labels := v_labels || lower(v_label);

        v_key := f ->> 'key';
        select x into v_prev from jsonb_array_elements(v_old) x where x ->> 'key' = v_key;
        if v_prev is null then
            v_key := 'f_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
        elsif v_prev ->> 'type' <> v_type then
            raise exception 'field_type_locked';
        end if;

        v_item := jsonb_build_object('key', v_key, 'label', v_label, 'type', v_type);
        if v_type = 'number' and length(btrim(coalesce(f ->> 'unit', ''))) > 0 then
            if length(btrim(f ->> 'unit')) > 20 then
                raise exception 'invalid';
            end if;
            v_item := v_item || jsonb_build_object('unit', btrim(f ->> 'unit'));
        end if;
        if v_type = 'choice' then
            if jsonb_typeof(f -> 'options') is distinct from 'array'
               or jsonb_array_length(f -> 'options') not between 1 and 50
               or exists (select 1 from jsonb_array_elements_text(f -> 'options') o where length(btrim(o)) not between 1 and 100)
               or (select count(distinct lower(btrim(o))) from jsonb_array_elements_text(f -> 'options') o)
                  <> jsonb_array_length(f -> 'options') then
                raise exception 'invalid';
            end if;
            v_item := v_item || jsonb_build_object('options',
                (select jsonb_agg(btrim(o) order by n) from jsonb_array_elements_text(f -> 'options') with ordinality as y(o, n)));
        end if;
        v_out := v_out || jsonb_build_array(v_item);
        v_prev := null;
    end loop;

    insert into project_settings (project_id, field_schema, updated_by) values (p_project, v_out, (select auth.uid()))
        on conflict (project_id) do update set field_schema = excluded.field_schema, updated_at = now(),
                                               updated_by = excluded.updated_by;
    return v_out;
end $$;
