-- 0048_profiles.sql – first name, last name and photo (decision 2026-12-27, 3.I)
--
-- A person sets their first and last name and a photo under Settings. display_name stays the
-- name everyone reads (case_people, the thread, notifications, search) and follows the names.
-- The photo is a small WebP in the private bucket "avatars", at <user_id>/<uuid>.webp; it can be
-- read only by people who share an organization or a case with its owner (no global directory).

alter table public.user_preferences
    add column first_name  text check (first_name is null or length(btrim(first_name)) between 1 and 100),
    add column last_name   text check (last_name is null or length(btrim(last_name)) between 1 and 100),
    add column avatar_path text;

-- display_name follows the names once they are set.
create function public.prefs_display_name()
returns trigger language plpgsql set search_path = public as $$
begin
    if new.first_name is not null or new.last_name is not null then
        new.display_name := concat_ws(' ', btrim(new.first_name), btrim(new.last_name));
    end if;
    return new;
end $$;

revoke all on function public.prefs_display_name() from public, anon, authenticated;

create trigger trg_prefs_display_name before insert or update of first_name, last_name on public.user_preferences
    for each row execute function public.prefs_display_name();

-- My name. An empty part is cleared; at least one part is needed.
create function public.set_my_name(p_first text, p_last text)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_first text := nullif(btrim(coalesce(p_first, '')), '');
    v_last text := nullif(btrim(coalesce(p_last, '')), '');
begin
    if (select auth.uid()) is null then
        raise exception 'forbidden';
    end if;
    if v_first is null and v_last is null
       or length(coalesce(v_first, '')) > 100 or length(coalesce(v_last, '')) > 100 then
        raise exception 'invalid';
    end if;
    update user_preferences set first_name = v_first, last_name = v_last, updated_at = now()
     where user_id = (select auth.uid());
end $$;

-- ----------------------------------------------------------------------------
-- Photo
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 262144, array['image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

-- Do I share an organization or a case with this person (or am I them)?
create function public.can_see_person(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select p_user = (select auth.uid())
        or exists (select 1 from organization_members a
                     join organization_members b on b.org_id = a.org_id
                    where a.user_id = (select auth.uid()) and b.user_id = p_user)
        or exists (select 1 from case_access a
                     join case_access b on b.case_id = a.case_id
                    where a.user_id = (select auth.uid()) and b.user_id = p_user);
$$;

-- The owner of an avatar path, or null for anything that is not one.
create function public.avatar_owner(p_path text)
returns uuid language sql immutable set search_path = public as $$
    select case when p_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$' then split_part(p_path, '/', 1)::uuid end;
$$;

create policy "People who share a context see the photo" on storage.objects
    for select to authenticated
    using (bucket_id = 'avatars' and public.can_see_person(public.avatar_owner(name)));

create policy "Owners upload their photo" on storage.objects
    for insert to authenticated
    with check (bucket_id = 'avatars' and public.avatar_owner(name) = (select auth.uid()));

create policy "Owners delete their photo" on storage.objects
    for delete to authenticated
    using (bucket_id = 'avatars' and public.avatar_owner(name) = (select auth.uid()));

-- Point my profile at an uploaded photo (null removes it). Returns the previous path, which the
-- app then deletes from storage.
create function public.set_my_avatar(p_path text)
returns text language plpgsql security definer set search_path = public as $$
declare
    v_old text;
begin
    if (select auth.uid()) is null then
        raise exception 'forbidden';
    end if;
    if p_path is not null and (avatar_owner(p_path) is distinct from (select auth.uid())
       or not exists (select 1 from storage.objects where bucket_id = 'avatars' and name = p_path)) then
        raise exception 'invalid';
    end if;
    select avatar_path into v_old from user_preferences where user_id = (select auth.uid());
    update user_preferences set avatar_path = p_path, updated_at = now() where user_id = (select auth.uid());
    return v_old;
end $$;

-- ----------------------------------------------------------------------------
-- The case's people with their photo (0014 otherwise unchanged)
-- ----------------------------------------------------------------------------
drop function public.case_people(uuid);
create function public.case_people(p_case_id uuid)
returns table (user_id uuid, display_name text, role text, is_erased boolean, avatar_path text)
language sql stable security definer set search_path = public as $$
    with mentioned as (
        select e.actor_id as user_id from case_events e
        where e.case_id = p_case_id and e.actor_id is not null
        union
        select (e.metadata ->> 'user_id')::uuid from case_events e
        where e.case_id = p_case_id and e.event_type in ('participant_added', 'participant_removed')
    ),
    people as (
        select p.user_id, p.role from case_participants p where p.case_id = p_case_id
        union
        select m.user_id, null::text from mentioned m
        where m.user_id is not null
          and not exists (select 1 from case_participants p
                          where p.case_id = p_case_id and p.user_id = m.user_id)
    )
    select pe.user_id,
           coalesce(pr.display_name, split_part(au.email, '@', 1)),
           pe.role,
           au.id is null,
           pr.avatar_path
    from people pe
    left join auth.users au on au.id = pe.user_id
    left join user_preferences pr on pr.user_id = pe.user_id
    where has_case_access(p_case_id);
$$;

revoke all on function public.case_people(uuid), public.set_my_name(text, text), public.set_my_avatar(text),
    public.can_see_person(uuid), public.avatar_owner(text) from public, anon;
-- The storage policies run as the reader, so both helpers are callable (they reveal only what the
-- policies already allow).
grant execute on function public.case_people(uuid), public.set_my_name(text, text), public.set_my_avatar(text),
    public.can_see_person(uuid), public.avatar_owner(text) to authenticated;
