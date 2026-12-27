-- 0067_case_moves.sql – an owner moves a case freely; the organization it left sees it and can take it back
--
-- (Decision 2026-12-27.) Mistakes are easy and must not need an admin to put right, but a move
-- must leave a trace so nobody quietly takes cases with them. So:
--   * the owner of a main case may move it to any organization they belong to, also out of a
--     company (0054 required the company's admin);
--   * a move out of an organization is recorded (case_moves, plus audit_log as before) and shown
--     to that organization's admins as a notice, with who, what, where to and an optional comment;
--   * for 30 days the admins may move it back – they see only the title, not the content;
--   * moving it back to where it came from within a day is a corrected mistake: the notice goes,
--     the record stays.

create table public.case_moves (
    id          uuid primary key default gen_random_uuid(),
    case_id     uuid not null references public.cases(id) on delete cascade,
    from_org    uuid not null references public.organizations(id) on delete cascade,
    to_org      uuid not null references public.organizations(id) on delete cascade,
    moved_by    uuid references auth.users(id) on delete set null,
    moved_at    timestamptz not null default now(),
    comment     text check (length(comment) <= 500),
    cases       int not null,
    files       int not null,
    case_title  text not null,     -- as it was: the admins no longer have access to read it
    undone_at   timestamptz,       -- moved back by the mover within a day
    returned_at timestamptz,       -- moved back by an admin
    returned_by uuid references auth.users(id) on delete set null,
    seen_at     timestamptz        -- an admin dismissed the notice
);
create index idx_case_moves_from on public.case_moves (from_org, moved_at desc);
create index idx_case_moves_case on public.case_moves (case_id, moved_at desc);
-- No policies and no grants: read and written only through the functions below.
alter table public.case_moves enable row level security;

-- The mechanics of a move (0054), without the checks: every case of the tree, its files, access
-- and the inbox rows follow.
create function public.apply_case_org_move(p_case uuid, p_from uuid, p_org uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
    v_ids uuid[];
    v_users uuid[];
    v_files int;
begin
    select array_agg(id) into v_ids from cases where root_case_id = p_case;
    perform set_config('orbicase.case_org_move', p_case::text || ':' || p_org::text, true);
    update cases set updated_at = now() where root_case_id = p_case;
    perform set_config('orbicase.case_org_move', '', true);
    update stored_files f set org_id = p_org
      from case_attachments a
     where a.file_id = f.id and a.case_id = any (v_ids) and f.org_id = p_from;
    get diagnostics v_files = row_count;
    perform refresh_case_access(p_case);
    select array_agg(distinct user_id) into v_users from user_inbox_items where case_id = any (v_ids);
    if v_users is not null then
        perform sync_inbox_rows(v_ids, v_users);
    end if;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    select x, (select auth.uid()), 'case_moved_org', p_case,
           jsonb_build_object('from', p_from, 'to', p_org, 'cases', cardinality(v_ids))
      from unnest(array[p_from, p_org]) x;
    return v_files;
end $$;
revoke all on function public.apply_case_org_move(uuid, uuid, uuid) from public, anon, authenticated;

drop function public.move_case_org(uuid, uuid);
create function public.move_case_org(p_case uuid, p_org uuid, p_comment text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
    c cases%rowtype;
    v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
    v_undo uuid;
    v_files int;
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
    if length(v_comment) > 500 then
        raise exception 'invalid';
    end if;
    if p_org = c.owner_org_id then
        return;
    end if;
    v_files := apply_case_org_move(p_case, c.owner_org_id, p_org);

    -- Back where it came from within a day, by the one who moved it: a corrected mistake.
    select m.id into v_undo from case_moves m
     where m.case_id = p_case and m.from_org = p_org and m.to_org = c.owner_org_id
       and m.moved_by = (select auth.uid()) and m.moved_at > now() - interval '1 day'
       and m.undone_at is null and m.returned_at is null
     order by m.moved_at desc limit 1;
    if v_undo is not null then
        update case_moves set undone_at = now() where id = v_undo;
        return;
    end if;
    -- Out of a private workspace there is nobody to tell.
    if exists (select 1 from organizations o where o.id = c.owner_org_id and o.org_type = 'personal') then
        return;
    end if;
    insert into case_moves (case_id, from_org, to_org, moved_by, comment, cases, files, case_title)
    values (p_case, c.owner_org_id, p_org, (select auth.uid()), v_comment,
            (select count(*)::int from cases where root_case_id = p_case), v_files, c.title);
end $$;
revoke all on function public.move_case_org(uuid, uuid, text) from public, anon;
grant execute on function public.move_case_org(uuid, uuid, text) to authenticated;

-- Moves out of organizations I am admin of. p_org null = all of them (the inbox notices, only
-- those not yet seen, returned or undone); p_org set = that organization's log of the last year.
create function public.case_moves_out(p_org uuid default null)
returns table (id uuid, case_id uuid, case_title text, from_org uuid, from_name text, to_name text, to_private boolean,
               moved_by_name text, moved_at timestamptz, comment text, cases int, files int,
               undone_at timestamptz, returned_at timestamptz, returned_by_name text, can_return boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    if p_org is not null and not is_org_member(p_org, 'admin') then
        raise exception 'forbidden';
    end if;
    return query
    select m.id, m.case_id, m.case_title, m.from_org, f.name,
           case when t.org_type = 'personal' then null else t.name end, t.org_type = 'personal',
           coalesce(p.display_name, split_part(u.email, '@', 1)), m.moved_at, m.comment, m.cases, m.files,
           m.undone_at, m.returned_at, coalesce(rp.display_name, split_part(ru.email, '@', 1)),
           m.undone_at is null and m.returned_at is null and m.moved_at > now() - interval '30 days'
             and exists (select 1 from cases c where c.id = m.case_id)
      from case_moves m
      join organizations f on f.id = m.from_org
      join organizations t on t.id = m.to_org
      left join user_preferences p on p.user_id = m.moved_by
      left join auth.users u on u.id = m.moved_by
      left join user_preferences rp on rp.user_id = m.returned_by
      left join auth.users ru on ru.id = m.returned_by
     where is_org_member(m.from_org, 'admin')
       and (p_org is null and m.seen_at is null and m.undone_at is null and m.returned_at is null
                and m.moved_at > now() - interval '30 days'
            or p_org is not null and m.from_org = p_org and m.moved_at > now() - interval '1 year')
     order by m.moved_at desc, m.id;
end $$;
revoke all on function public.case_moves_out(uuid) from public, anon;
grant execute on function public.case_moves_out(uuid) to authenticated;

-- An admin takes a case back to the organization it left (within 30 days).
create function public.return_case_move(p_move uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    m case_moves%rowtype;
    v_now uuid;
begin
    select * into m from case_moves where id = p_move for update;
    if not found or not is_org_member(m.from_org, 'admin') then
        raise exception 'not_found';
    end if;
    if m.undone_at is not null or m.returned_at is not null or m.moved_at <= now() - interval '30 days' then
        raise exception 'move_not_returnable';
    end if;
    select owner_org_id into v_now from cases where id = m.case_id for update;
    if not found then
        raise exception 'not_found';
    end if;
    if v_now <> m.from_org then
        perform apply_case_org_move(m.case_id, v_now, m.from_org);
    end if;
    update case_moves set returned_at = now(), returned_by = (select auth.uid()) where id = p_move;
end $$;
revoke all on function public.return_case_move(uuid) from public, anon;
grant execute on function public.return_case_move(uuid) to authenticated;

-- An admin has seen the notice; the record stays in the log.
create function public.dismiss_case_move(p_move uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    update case_moves m set seen_at = now()
     where m.id = p_move and is_org_member(m.from_org, 'admin');
    if not found then
        raise exception 'not_found';
    end if;
end $$;
revoke all on function public.dismiss_case_move(uuid) from public, anon;
grant execute on function public.dismiss_case_move(uuid) to authenticated;
