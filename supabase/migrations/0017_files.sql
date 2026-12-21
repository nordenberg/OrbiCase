-- 0017_files.sql – files on a case (section 3.F, decision 2026-12-21)
--
-- * stored_files = one physical file in Storage (bucket "files", path {org_id}/files/{id}.{ext}).
--   case_attachments = a pointer from a case. The last pointer gone → marked for deletion;
--   a scheduled job removes the object later (apps/worker).
-- * Everyone with access to the case may attach (guests too, section 7). Max 25 MB a file,
--   and the owner organization's storage quota (organizations.storage_quota_gb).
-- * Source: 'case' (added to the case), 'description' (pasted into the description) or
--   'thread' (attached to a post – respects private posts). The file list shows 'case' and
--   'description' by default; the thread's files with a checkbox.
-- * Upload: begin_upload() reserves a path → the client uploads to Storage → finish_upload()
--   checks that the object exists and makes the file visible (and tells the participants).

-- ----------------------------------------------------------------------------
-- 1. Storage bucket (private)
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('files', 'files', false, 26214400)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

-- ----------------------------------------------------------------------------
-- 2. Tables
-- ----------------------------------------------------------------------------
create table public.stored_files (
    id                      uuid primary key default gen_random_uuid(),
    org_id                  uuid not null references public.organizations(id) on delete cascade,
    storage_path            text not null unique,
    file_name               text not null check (length(btrim(file_name)) between 1 and 255),
    mime_type               text check (length(mime_type) <= 255),
    size_bytes              bigint not null check (size_bytes between 0 and 26214400),
    uploaded_by             uuid,               -- no FK: may have an account in another region
    status                  text not null default 'pending' check (status in ('pending', 'ready')),
    created_at              timestamptz not null default now(),
    marked_for_deletion_at  timestamptz
);
create index idx_stored_files_org on public.stored_files (org_id) where status = 'ready';
create index idx_stored_files_deletion on public.stored_files (marked_for_deletion_at)
    where marked_for_deletion_at is not null;

create table public.case_attachments (
    id          uuid primary key default gen_random_uuid(),
    case_id     uuid not null references public.cases(id) on delete cascade,
    file_id     uuid not null references public.stored_files(id) on delete cascade,
    source      text not null default 'case' check (source in ('case', 'description', 'thread')),
    event_id    uuid references public.case_events(id) on delete cascade,
    added_by    uuid default auth.uid(),
    created_at  timestamptz not null default now(),
    unique (case_id, file_id),
    check ((source = 'thread') = (event_id is not null))
);
create index idx_case_attachments_case on public.case_attachments (case_id);
create index idx_case_attachments_file on public.case_attachments (file_id);

-- Read only through the functions below (they check access per file).
alter table public.stored_files enable row level security;
alter table public.case_attachments enable row level security;

-- Thread events for files
alter table public.case_events drop constraint case_events_event_type_check;
alter table public.case_events add constraint case_events_event_type_check
    check (event_type in ('message', 'status_change', 'email_in', 'file_added', 'github_event',
                          'topic_resolved', 'topic_reopened', 'topic_converted', 'topic_origin',
                          'participant_added', 'participant_removed', 'file_removed'));

-- ----------------------------------------------------------------------------
-- 3. Who may read a file
-- ----------------------------------------------------------------------------
create or replace function public.can_read_file(p_path text)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1
        from stored_files f
        join case_attachments a on a.file_id = f.id
        left join case_events e on e.id = a.event_id
        where f.storage_path = p_path and f.status = 'ready'
          and has_case_access(a.case_id)
          and (a.source <> 'thread' or can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids))
    );
$$;

create policy "Readers of the case read its files" on storage.objects
    for select to authenticated
    using (bucket_id = 'files' and public.can_read_file(name));

-- Only a path reserved by begin_upload, by the same person, before it is finished.
create or replace function public.can_write_file(p_path text)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from stored_files f
                   where f.storage_path = p_path and f.status = 'pending'
                     and f.uploaded_by = (select auth.uid()));
$$;

create policy "Uploaders write their reserved path" on storage.objects
    for insert to authenticated
    with check (bucket_id = 'files' and public.can_write_file(name));

-- ----------------------------------------------------------------------------
-- 4. Upload
-- ----------------------------------------------------------------------------
create or replace function public.begin_upload(p_case uuid, p_name text, p_mime text, p_size bigint,
                                               p_source text default 'case')
returns table (file_id uuid, storage_path text)
language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    v_org uuid;
    v_quota bigint;
    v_used bigint;
    v_id uuid := gen_random_uuid();
    v_ext text := lower(substring(btrim(p_name) from '\.([A-Za-z0-9]{1,10})$'));
    v_path text;
begin
    if not has_case_access(p_case) then
        raise exception 'case_not_found';
    end if;
    if p_source not in ('case', 'description') then
        raise exception 'invalid';
    end if;
    if p_size is null or p_size < 0 then
        raise exception 'invalid';
    end if;
    if p_size > 26214400 then
        raise exception 'file_too_large';
    end if;
    if length(btrim(coalesce(p_name, ''))) = 0 then
        raise exception 'invalid';
    end if;

    select c.owner_org_id, o.storage_quota_gb::bigint * 1073741824
      into v_org, v_quota
      from cases c join organizations o on o.id = c.owner_org_id where c.id = p_case;
    select coalesce(sum(size_bytes), 0) into v_used
      from stored_files where org_id = v_org and marked_for_deletion_at is null;
    if v_used + p_size > v_quota then
        raise exception 'storage_quota_exceeded';
    end if;

    v_path := v_org || '/files/' || v_id || coalesce('.' || v_ext, '');
    insert into stored_files (id, org_id, storage_path, file_name, mime_type, size_bytes, uploaded_by)
    values (v_id, v_org, v_path, left(btrim(p_name), 255), left(p_mime, 255), p_size, v_me);
    insert into case_attachments (case_id, file_id, source, added_by)
    values (p_case, v_id, p_source, v_me);

    return query select v_id, v_path;
end $$;

create or replace function public.finish_upload(p_file uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    f stored_files%rowtype;
    a case_attachments%rowtype;
    v_size bigint;
begin
    select * into f from stored_files where id = p_file for update;
    if not found or f.uploaded_by is distinct from v_me then
        raise exception 'file_not_found';
    end if;
    if f.status <> 'pending' then
        raise exception 'upload_not_pending';
    end if;
    select (o.metadata ->> 'size')::bigint into v_size
      from storage.objects o where o.bucket_id = 'files' and o.name = f.storage_path;
    if not found then
        raise exception 'upload_missing';
    end if;

    update stored_files set status = 'ready', size_bytes = coalesce(v_size, size_bytes) where id = p_file;

    select * into a from case_attachments where file_id = p_file order by created_at limit 1;
    if a.source = 'case' then
        insert into case_events (case_id, actor_id, event_type, metadata)
        values (a.case_id, v_me, 'file_added', jsonb_build_object('file_id', p_file, 'name', f.file_name));
    end if;
end $$;

-- ----------------------------------------------------------------------------
-- 5. List and remove
-- ----------------------------------------------------------------------------
create or replace function public.case_files(p_case uuid, p_include_thread boolean default false)
returns table (file_id uuid, file_name text, mime_type text, size_bytes bigint, storage_path text,
               source text, event_id uuid, added_by uuid, created_at timestamptz)
language sql stable security definer set search_path = public as $$
    select f.id, f.file_name, f.mime_type, f.size_bytes, f.storage_path,
           a.source, a.event_id, a.added_by, a.created_at
    from case_attachments a
    join stored_files f on f.id = a.file_id
    left join case_events e on e.id = a.event_id
    where a.case_id = p_case and f.status = 'ready'
      and has_case_access(p_case)
      and (a.source <> 'thread'
           or (p_include_thread and can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids)))
    order by a.created_at desc;
$$;

-- The one who added it, or an owner of the case.
create or replace function public.remove_attachment(p_case uuid, p_file uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    a case_attachments%rowtype;
    v_name text;
begin
    select * into a from case_attachments where case_id = p_case and file_id = p_file;
    if not found or not has_case_access(p_case) then
        raise exception 'file_not_found';
    end if;
    if a.added_by is distinct from v_me and not is_case_owner(p_case) then
        raise exception 'file_remove_forbidden';
    end if;
    if a.source = 'thread' then
        raise exception 'file_remove_forbidden';  -- removed with its post
    end if;

    delete from case_attachments where id = a.id;
    select file_name into v_name from stored_files where id = p_file;
    insert into case_events (case_id, actor_id, event_type, metadata)
    values (p_case, v_me, 'file_removed', jsonb_build_object('file_id', p_file, 'name', v_name));
end $$;

-- The last pointer gone → the file is marked for deletion (the job deletes the object later).
create or replace function public.attachments_after_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    update stored_files set marked_for_deletion_at = now()
    where id = old.file_id
      and not exists (select 1 from case_attachments where file_id = old.file_id);
    return null;
end $$;

create trigger trg_attachments_after_delete after delete on public.case_attachments
    for each row execute function public.attachments_after_delete();

-- ----------------------------------------------------------------------------
-- 6. Grants
-- ----------------------------------------------------------------------------
revoke execute on function
    public.can_read_file(text),
    public.can_write_file(text),
    public.begin_upload(uuid, text, text, bigint, text),
    public.finish_upload(uuid),
    public.case_files(uuid, boolean),
    public.remove_attachment(uuid, uuid),
    public.attachments_after_delete()
from public, anon;
revoke execute on function public.attachments_after_delete() from authenticated;
grant execute on function
    public.can_read_file(text),
    public.can_write_file(text),
    public.begin_upload(uuid, text, text, bigint, text),
    public.finish_upload(uuid),
    public.case_files(uuid, boolean),
    public.remove_attachment(uuid, uuid)
to authenticated;
