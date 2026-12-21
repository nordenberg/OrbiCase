-- ============================================================================
-- 0005_inbox_grouping.sql – the inbox is grouped per root case (decision 2026-12-21)
-- Spec: docs/spec/3-funktioner.md section A.
--
-- The row carries the root case's id and title plus the titles between the root
-- and the case, so the inbox can group and show the path without a JOIN.
-- ============================================================================

alter table public.user_inbox_items
    add column root_case_id uuid,
    add column root_title   text,      -- NULL for cases in another region (like case_title)
    add column path_titles  text[];    -- titles from the root case to the parent

create index idx_inbox_root on public.user_inbox_items (user_id, root_case_id);

create or replace function public.sync_inbox_rows(p_case_ids uuid[])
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
        my_remaining_minutes = case when c.assignee_id = u.user_id
                                    and c.status in ('open', 'waiting')
                                    then coalesce(c.remaining_minutes, 0) else 0 end,
        root_case_id         = c.root_case_id,
        root_title           = coalesce(r.title, c.title),
        path_titles          = coalesce((
                                   select array_agg(t.title order by t.depth)
                                   from cases t where t.id = any (c.ancestor_ids)), '{}'),
        nearest_project_id   = np.id,
        project_path         = np.path
    from cases c
    join organizations o on o.id = c.owner_org_id
    left join cases r on r.id = c.root_case_id
    left join lateral (
        select pr.id,
               (select array_agg(t.title order by t.depth)
                from cases t
                where t.id = any (pr.ancestor_ids || pr.id)) as path
        from cases pr
        where pr.kind = 'project' and (pr.id = c.id or pr.id = any (c.ancestor_ids))
        order by pr.depth desc
        limit 1
    ) np on true
    where c.id = any (p_case_ids)
      and u.case_origin = current_origin()
      and u.case_id = c.id;
$$;

-- Backfill existing rows
-- Only when there is something to backfill: a fresh database (CI, a new region) has no region_config yet.
select public.sync_inbox_rows(array(select distinct case_id from public.user_inbox_items))
where exists (select 1 from public.user_inbox_items);

revoke execute on function public.sync_inbox_rows(uuid[]) from public, anon, authenticated;
