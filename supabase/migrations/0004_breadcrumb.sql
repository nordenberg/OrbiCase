-- ============================================================================
-- 0004_breadcrumb.sql – path at the top of the case view (section 3.B)
-- "Ancestor cases I have no access to are shown by title only, without a link
-- to content." Hence a SECURITY DEFINER function: RLS on cases would hide
-- them completely. Returns nothing if the user has no access to the case itself.
-- ============================================================================

create or replace function public.case_breadcrumb(p_case_id uuid)
returns table (id uuid, title text, kind text, has_access boolean)
language sql stable security definer set search_path = public as $$
    select a.id, a.title, a.kind, has_case_access(a.id)
    from cases c
    join cases a on a.id = any (c.ancestor_ids)
    where c.id = p_case_id
      and has_case_access(p_case_id)
    order by a.depth;
$$;

revoke execute on function public.case_breadcrumb(uuid) from public, anon;
grant execute on function public.case_breadcrumb(uuid) to authenticated;
