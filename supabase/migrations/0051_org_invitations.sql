-- 0051_org_invitations.sql – becoming an employee: the admin invites, the person accepts
-- (decision 2026-12-27, 3.I)
--
-- Membership only by the admin's invitation, never by oneself. An invitation goes to an email
-- address; whoever has that address verified (or signs in with it) sees it and accepts or
-- declines. Accepting makes the organization one's own (where one's time is planned) and ties
-- the invited address to it. Someone employed elsewhere cannot accept – the old employer removes
-- them first. A person no longer chooses their own organization (set_home_org is internal).
-- No email is sent yet (no sending domain); the invitation shows in the app.

create table public.org_invitations (
    id          uuid primary key default gen_random_uuid(),
    org_id      uuid not null references public.organizations(id) on delete cascade,
    email       text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    role        text not null default 'member' check (role in ('member', 'admin')),
    invited_by  uuid not null,
    created_at  timestamptz not null default now(),
    answered_at timestamptz,
    accepted    boolean
);
create unique index uq_org_invitations_open on public.org_invitations (org_id, email) where answered_at is null;
create index idx_org_invitations_email on public.org_invitations (email) where answered_at is null;
alter table public.org_invitations enable row level security;
-- No grants: read and written only through the functions below.

-- The addresses that are mine: verified ones and the sign-in address.
create function public.my_emails()
returns setof text language sql stable security definer set search_path = public as $$
    select email from user_identities where user_id = (select auth.uid()) and is_verified
    union
    select lower(email) from auth.users where id = (select auth.uid()) and email is not null;
$$;

-- ----------------------------------------------------------------------------
-- The admin's side
-- ----------------------------------------------------------------------------
create function public.invite_to_org(p_org uuid, p_email text, p_role text default 'member')
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_email text := lower(btrim(coalesce(p_email, '')));
    v_id uuid;
begin
    if not is_org_member(p_org, 'admin')
       or not exists (select 1 from organizations where id = p_org and org_type = 'business') then
        raise exception 'forbidden';
    end if;
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or p_role not in ('member', 'admin') then
        raise exception 'invalid';
    end if;
    if exists (select 1 from organization_members m
                 join user_identities i on i.user_id = m.user_id and i.is_verified
                where m.org_id = p_org and i.email = v_email) then
        raise exception 'already_member';
    end if;
    perform hit_rate_limit('org_invite', 100, interval '1 hour');
    insert into org_invitations (org_id, email, role, invited_by)
    values (p_org, v_email, p_role, (select auth.uid()))
    on conflict (org_id, email) where answered_at is null do update set role = excluded.role
    returning id into v_id;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (p_org, (select auth.uid()), 'org_invited', v_id, jsonb_build_object('email', v_email, 'role', p_role));
    return v_id;
end $$;

create function public.cancel_org_invitation(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_org uuid;
begin
    select org_id into v_org from org_invitations where id = p_id and answered_at is null;
    if v_org is null or not is_org_member(v_org, 'admin') then
        raise exception 'not_found';
    end if;
    delete from org_invitations where id = p_id;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v_org, (select auth.uid()), 'org_invitation_cancelled', p_id, '{}');
end $$;

-- The organization's people and open invitations, for its admins.
create function public.org_people(p_org uuid)
returns table (user_id uuid, display_name text, avatar_path text, role text, is_own boolean, address text,
               invitation_id uuid, invited_email text, invited_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
    if not is_org_member(p_org, 'admin') then
        raise exception 'forbidden';
    end if;
    return query
    select m.user_id, pr.display_name, pr.avatar_path, m.role, own_org(m.user_id) = p_org,
           (select i.email from user_identities i where i.user_id = m.user_id and i.org_id = p_org and i.is_verified),
           null::uuid, null::text, null::timestamptz
      from organization_members m
      left join user_preferences pr on pr.user_id = m.user_id
     where m.org_id = p_org
    union all
    select null, null, null, v.role, null, null, v.id, v.email, v.created_at
      from org_invitations v
     where v.org_id = p_org and v.answered_at is null;
end $$;

-- ----------------------------------------------------------------------------
-- The invited person's side
-- ----------------------------------------------------------------------------
create function public.my_org_invitations()
returns table (id uuid, org_name text, role text, email text, invited_by_name text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
    select v.id, o.name, v.role, v.email, pr.display_name, v.created_at
      from org_invitations v
      join organizations o on o.id = v.org_id
      left join user_preferences pr on pr.user_id = v.invited_by
     where v.answered_at is null and v.email in (select my_emails())
     order by v.created_at;
$$;

create function public.answer_org_invitation(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
    v org_invitations%rowtype;
    v_me uuid := (select auth.uid());
    v_own uuid;
begin
    select * into v from org_invitations
     where id = p_id and answered_at is null and email in (select my_emails()) for update;
    if not found then
        raise exception 'not_found';
    end if;
    if p_accept then
        v_own := own_org(v_me);
        if v_own is distinct from v.org_id
           and exists (select 1 from organizations where id = v_own and org_type = 'business') then
            raise exception 'already_employed';
        end if;
        -- The organization becomes one's own first, so the admin rule (0040) accepts an admin role.
        insert into user_preferences (user_id, home_org_id) values (v_me, v.org_id)
            on conflict (user_id) do update set home_org_id = excluded.home_org_id;
        insert into organization_members (org_id, user_id, role) values (v.org_id, v_me, v.role)
            on conflict (org_id, user_id) do update set role = excluded.role;
        update user_identities set org_id = v.org_id, identity_type = 'business'
         where user_id = v_me and email = v.email and is_verified
           and not exists (select 1 from user_identities x where x.user_id = v_me and x.org_id = v.org_id);
    end if;
    update org_invitations set answered_at = now(), accepted = p_accept where id = p_id;
    insert into audit_log (org_id, actor_id, action, target_id, details)
    values (v.org_id, v_me, case when p_accept then 'org_joined' else 'org_invitation_declined' end, p_id,
            jsonb_build_object('role', v.role));
end $$;

-- ----------------------------------------------------------------------------
-- No longer chosen by the person
-- ----------------------------------------------------------------------------
revoke execute on function public.set_home_org(uuid) from authenticated;

revoke all on function public.my_emails(), public.invite_to_org(uuid, text, text), public.cancel_org_invitation(uuid),
    public.org_people(uuid), public.my_org_invitations(), public.answer_org_invitation(uuid, boolean) from public, anon;
revoke all on function public.my_emails() from authenticated;
grant execute on function public.invite_to_org(uuid, text, text), public.cancel_org_invitation(uuid),
    public.org_people(uuid), public.my_org_invitations(), public.answer_org_invitation(uuid, boolean) to authenticated;
