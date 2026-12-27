-- 0050_addresses.sql – an address per membership, and the login address (decision 2026-12-27, 3.I)
--
-- A verified address can belong to one of my organizations (a company): it is my address there,
-- shown to colleagues and used for notices about that organization's cases. An address without
-- an organization is private. One address per organization. The login address is the account's
-- own (auth.users.email); changing it goes through Supabase Auth, which confirms the new address
-- by email – the confirmed address is then recorded here as a verified, private address.
-- Leaving an organization releases its address: it is removed from the account (unless it is
-- the login address, which the leaving flow handles – 3.I, step 5).

alter table public.user_identities
    add column org_id uuid references public.organizations(id) on delete set null;
create unique index uq_user_identities_org on public.user_identities (user_id, org_id) where org_id is not null;

-- A changed (and confirmed) login address becomes a verified private address of the account.
create function public.handle_user_email_changed()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_email text := lower(new.email);
begin
    if v_email is null or new.email_confirmed_at is null then
        return new;
    end if;
    -- Never take an address someone else has verified (the unique index would refuse anyway).
    if exists (select 1 from user_identities where email = v_email and is_verified and user_id <> new.id) then
        return new;
    end if;
    insert into user_identities (user_id, email, label, identity_type, is_verified)
    values (new.id, v_email, v_email, 'personal', true)
    on conflict (user_id, email) do update set is_verified = true;
    return new;
end $$;

revoke all on function public.handle_user_email_changed() from public, anon, authenticated;

create trigger on_auth_user_email_changed after update of email on auth.users
    for each row when (old.email is distinct from new.email)
    execute function public.handle_user_email_changed();

-- My addresses: verified ones, with their organization and which one I log in with.
create function public.my_addresses()
returns table (id uuid, email text, org_id uuid, org_name text, is_login boolean)
language sql stable security definer set search_path = public as $$
    select i.id, i.email, i.org_id, o.name,
           i.email = lower((select au.email from auth.users au where au.id = (select auth.uid())))
      from user_identities i
      left join organizations o on o.id = i.org_id
     where i.user_id = (select auth.uid()) and i.is_verified
     order by (i.org_id is null) desc, i.email;
$$;

-- Tie one of my verified addresses to one of my companies (null: private).
create function public.set_address_org(p_identity uuid, p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not exists (select 1 from user_identities
                    where id = p_identity and user_id = (select auth.uid()) and is_verified) then
        raise exception 'not_found';
    end if;
    if p_org is not null and not exists (
        select 1 from organization_members m join organizations o on o.id = m.org_id
         where m.org_id = p_org and m.user_id = (select auth.uid()) and o.org_type = 'business') then
        raise exception 'forbidden';
    end if;
    if p_org is not null and exists (select 1 from user_identities
                                      where user_id = (select auth.uid()) and org_id = p_org and id <> p_identity) then
        raise exception 'address_org_taken';
    end if;
    update user_identities
       set org_id = p_org, identity_type = case when p_org is null then 'personal' else 'business' end
     where id = p_identity;
end $$;

-- Remove one of my addresses – never the login address.
create function public.remove_address(p_identity uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_email text;
begin
    select email into v_email from user_identities where id = p_identity and user_id = (select auth.uid());
    if v_email is null then
        raise exception 'not_found';
    end if;
    if v_email = lower((select au.email from auth.users au where au.id = (select auth.uid()))) then
        raise exception 'address_is_login';
    end if;
    delete from user_identities where id = p_identity;
end $$;

-- Leaving an organization releases its address (the login address is left to the leaving flow).
create function public.org_member_gone_address()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    delete from user_identities i
     where i.user_id = old.user_id and i.org_id = old.org_id
       and i.email is distinct from lower((select au.email from auth.users au where au.id = old.user_id));
    update user_identities set org_id = null
     where user_id = old.user_id and org_id = old.org_id;
    return old;
end $$;

revoke all on function public.org_member_gone_address() from public, anon, authenticated;

create trigger trg_org_member_gone_address after delete on public.organization_members
    for each row execute function public.org_member_gone_address();

-- Notices about a case: the identity chosen for the case, else my address at the case's
-- organization, else the address I was invited at, else the login address, else the first verified.
create or replace function public.notification_address(p_user uuid, p_case uuid)
returns text language sql stable security definer set search_path = public as $$
    select coalesce(
        (select i.email from user_inbox_items x join user_identities i on i.id = x.identity_id
          where x.user_id = p_user and x.case_id = p_case),
        (select i.email from user_identities i join cases c on c.owner_org_id = i.org_id
          where i.user_id = p_user and c.id = p_case and i.is_verified),
        (select notify_email from case_participants where user_id = p_user and case_id = p_case),
        (select i.email from user_identities i
          where i.user_id = p_user and i.is_verified
            and i.email = lower((select au.email from auth.users au where au.id = p_user))),
        (select email from user_identities where user_id = p_user and is_verified
          order by created_at, id limit 1));
$$;

revoke all on function public.my_addresses(), public.set_address_org(uuid, uuid), public.remove_address(uuid)
    from public, anon;
grant execute on function public.my_addresses(), public.set_address_org(uuid, uuid), public.remove_address(uuid)
    to authenticated;
