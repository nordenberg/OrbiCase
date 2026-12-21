-- ============================================================================
-- 0004_breadcrumb.sql – sökväg överst i ärendevyn (avsnitt 3.B)
-- "Överordnade ärenden jag saknar åtkomst till visas bara med rubrik, utan länk
-- till innehåll." Därför en SECURITY DEFINER-funktion: RLS på cases skulle
-- dölja dem helt. Returnerar ingenting om man saknar åtkomst till själva ärendet.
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
