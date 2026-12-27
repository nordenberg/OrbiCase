-- 0054_case_org.sql – a new case in the right organization, and moving one (decision 2026-12-27, 3.I)
--
-- The person owns the role (owner of the case); the organization owns the content (who sees it,
-- whose planning, which address, what happens when someone leaves).
--
--   Creating: the person picks the organization among those they belong to (lent ones too). The
--             default is the last one used (user_preferences.last_case_org_id), else the own one.
--   Moving:   a whole tree (the main case with all its subcases) to another organization the
--             person belongs to. Out of the private workspace: the case's owner. Out of a company
--             (to the private workspace or another company): only an owner of the case who is
--             also the company's admin – an employee cannot take the company's cases with them.

alter table public.user_preferences add column last_case_org_id uuid references public.organizations(id) on delete set null;

-- Remember the organization of my last new main case.
create function public.cases_remember_org()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if new.parent_case_id is null and new.created_by = (select auth.uid()) then
        insert into user_preferences (user_id, last_case_org_id) values (new.created_by, new.owner_org_id)
            on conflict (user_id) do update set last_case_org_id = excluded.last_case_org_id
            where user_preferences.last_case_org_id is distinct from excluded.last_case_org_id;
    end if;
    return null;
end $$;
create trigger trg_cases_remember_org after insert on public.cases
    for each row execute function public.cases_remember_org();

-- The organizations I can create a case in, the default first.
create function public.my_case_orgs()
returns table (id uuid, name text, org_type text, is_default boolean)
language sql stable security definer set search_path = public as $$
    with d as (
        select coalesce(
            (select p.last_case_org_id from user_preferences p
               join organization_members m on m.org_id = p.last_case_org_id and m.user_id = p.user_id
              where p.user_id = (select auth.uid())),
            own_org((select auth.uid()))) as id
    )
    select o.id, o.name, o.org_type, o.id = d.id
      from organization_members m
      join organizations o on o.id = m.org_id
      cross join d
     where m.user_id = (select auth.uid())
     order by o.id = d.id desc, o.org_type = 'personal' desc, o.name, o.id;
$$;

-- The tree's organization is changed only here: the before-update trigger keeps owner_org_id as
-- it was (0012), and this one, firing after it, lets the move through for the tree being moved.
create function public.cases_org_move()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_move text := current_setting('orbicase.case_org_move', true);
begin
    if coalesce(v_move, '') <> '' and new.root_case_id::text = split_part(v_move, ':', 1) then
        new.owner_org_id := split_part(v_move, ':', 2)::uuid;
    end if;
    return new;
end $$;
create trigger trg_cases_zy_org_move before update on public.cases
    for each row execute function public.cases_org_move();

create function public.move_case_org(p_case uuid, p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    c cases%rowtype;
    v_from organizations%rowtype;
    v_ids uuid[];
    v_users uuid[];
begin
    select * into c from cases where id = p_case for update;
    if not found or not has_case_access(p_case) then
        raise exception 'not_found';
    end if;
    if c.parent_case_id is not null then
        raise exception 'move_only_main_case';
    end if;
    if not is_case_owner(p_case) or not is_org_member(p_org) then
        raise exception 'forbidden';
    end if;
    if p_org = c.owner_org_id then
        return;
    end if;
    select * into v_from from organizations where id = c.owner_org_id;
    if v_from.org_type = 'business' and not is_org_member(v_from.id, 'admin') then
        raise exception 'move_out_needs_admin';
    end if;

    select array_agg(id) into v_ids from cases where root_case_id = p_case;
    perform set_config('orbicase.case_org_move', p_case::text || ':' || p_org::text, true);
    update cases set updated_at = now() where root_case_id = p_case;
    perform set_config('orbicase.case_org_move', '', true);

    -- Files belong to the case's organization too.
    update stored_files f set org_id = p_org
      from case_attachments a
     where a.file_id = f.id and a.case_id = any (v_ids) and f.org_id = c.owner_org_id;

    perform refresh_case_access(p_case);
    select array_agg(distinct user_id) into v_users from user_inbox_items where case_id = any (v_ids);
    if v_users is not null then
        perform sync_inbox_rows(v_ids, v_users);
    end if;

    insert into audit_log (org_id, actor_id, action, target_id, details)
    select x, (select auth.uid()), 'case_moved_org', p_case,
           jsonb_build_object('from', c.owner_org_id, 'to', p_org, 'cases', cardinality(v_ids))
      from unnest(array[c.owner_org_id, p_org]) x;
end $$;

-- 0043, plus: the organization itself (it can change now).
create or replace function public.sync_inbox_rows(p_case_ids uuid[], p_users uuid[])
returns void language sql security definer set search_path = public as $$
    update user_inbox_items u set
        owner_org_id         = c.owner_org_id,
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

revoke all on function public.cases_remember_org(), public.cases_org_move(), public.my_case_orgs(),
    public.move_case_org(uuid, uuid) from public, anon;
revoke all on function public.cases_remember_org(), public.cases_org_move() from authenticated;
grant execute on function public.my_case_orgs(), public.move_case_org(uuid, uuid) to authenticated;
