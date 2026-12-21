-- ============================================================================
-- 0005_inbox_grouping.sql – inkorgen grupperas per huvudärende (beslut 2026-12-21)
-- Spec: docs/spec/3-funktioner.md avsnitt A, "Gruppering per huvudärende".
--
-- Raden bär huvudärendets id och rubrik samt rubrikerna mellan huvudärendet och
-- ärendet, så att inkorgen kan grupperas och visa sökvägen utan JOIN.
-- ============================================================================

alter table public.user_inbox_items
    add column root_case_id uuid,
    add column root_title   text,      -- NULL för ärenden i annan region (som case_title)
    add column path_titles  text[];    -- rubriker från huvudärendet till föräldern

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

-- Fyll i befintliga rader
select public.sync_inbox_rows(array(select distinct case_id from public.user_inbox_items));

revoke execute on function public.sync_inbox_rows(uuid[]) from public, anon, authenticated;
