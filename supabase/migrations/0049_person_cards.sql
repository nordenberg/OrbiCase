-- 0049_person_cards.sql – who a person is, for the person picker (decision 2026-12-27, 3.I)
--
-- For people I can already see (can_see_person): name, photo, their own organization (a company,
-- never the private workspace) and how they belong to the organization of the case or the team
-- planning: 'member', 'lent' (an accepted engagement that has not ended) or 'external'. The
-- relation is given only to members of that organization; others see the person without it.
-- Never which other customers someone works for.
create function public.person_cards(p_org uuid, p_users uuid[])
returns table (user_id uuid, display_name text, avatar_path text, own_org_name text, relation text)
language plpgsql stable security definer set search_path = public as $$
declare
    v_member boolean := p_org is not null and is_org_member(p_org);
begin
    if cardinality(p_users) > 500 then
        raise exception 'invalid';
    end if;
    return query
    select u.id, pr.display_name, pr.avatar_path,
           (select o.name from organizations o where o.id = own_org(u.id) and o.org_type = 'business'),
           case when not v_member then null
                when exists (select 1 from engagements e
                              where e.user_id = u.id and e.org_id = p_org and e.accepted_at is not null
                                and (e.ends_on is null or e.ends_on >= local_today())) then 'lent'
                when exists (select 1 from organization_members m where m.org_id = p_org and m.user_id = u.id) then 'member'
                else 'external' end
      from (select distinct x as id from unnest(p_users) x) u
      left join user_preferences pr on pr.user_id = u.id
     where can_see_person(u.id);
end $$;

revoke all on function public.person_cards(uuid, uuid[]) from public, anon;
grant execute on function public.person_cards(uuid, uuid[]) to authenticated;
