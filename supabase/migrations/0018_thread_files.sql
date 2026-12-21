-- 0018_thread_files.sql – screenshots and files in the thread (decision 2026-12-21)
--
-- * While writing, files are uploaded right away (begin_upload with source 'thread' →
--   Storage → finish_upload). They are reserved for the case but not attached yet.
-- * Sending goes through post_message(): the post and its files in ONE transaction, so a post
--   never ends up half-sent. A post may consist of files only.
-- * Thread files follow their post: private post → private files; a deleted post takes its
--   files with it (they are marked for deletion).

-- ----------------------------------------------------------------------------
-- 1. Reserved, not yet attached
-- ----------------------------------------------------------------------------
alter table public.stored_files add column reserved_for_case uuid references public.cases(id) on delete cascade;

-- A post with files only is not empty.
alter table public.case_events drop constraint case_events_message_not_empty;
alter table public.case_events add constraint case_events_message_not_empty check (
    event_type <> 'message' or deleted_at is not null
    or length(btrim(coalesce(content_text, ''))) > 0 or content_json is not null
    or coalesce((metadata ->> 'files')::int, 0) > 0);

-- ----------------------------------------------------------------------------
-- 2. Upload: 'thread' reserves the file for the case; post_message attaches it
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
    if p_source not in ('case', 'description', 'thread') then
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
    insert into stored_files (id, org_id, storage_path, file_name, mime_type, size_bytes, uploaded_by, reserved_for_case)
    values (v_id, v_org, v_path, left(btrim(p_name), 255), left(p_mime, 255), p_size, v_me,
            case when p_source = 'thread' then p_case end);
    if p_source <> 'thread' then
        insert into case_attachments (case_id, file_id, source, added_by)
        values (p_case, v_id, p_source, v_me);
    end if;

    return query select v_id, v_path;
end $$;

-- Unchanged for 'case' and 'description'; a thread file has no attachment yet and no event.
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
    if found and a.source = 'case' then
        insert into case_events (case_id, actor_id, event_type, metadata)
        values (a.case_id, v_me, 'file_added', jsonb_build_object('file_id', p_file, 'name', f.file_name));
    end if;
end $$;

-- ----------------------------------------------------------------------------
-- 3. Send a post with its files, in one go
-- ----------------------------------------------------------------------------
create or replace function public.post_message(p_id uuid, p_case uuid, p_text text, p_visible uuid[],
                                               p_parent uuid default null, p_files uuid[] default '{}')
returns void language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    v_files uuid[] := coalesce(p_files, '{}');
    v_n int := coalesce(cardinality(p_files), 0);
begin
    -- The same rules as the insert policy "Access posts messages".
    if v_me is null or not has_case_access(p_case) then
        raise exception 'case_not_found';
    end if;
    if p_visible is not null and not all_have_case_access(p_case, p_visible) then
        raise exception 'forbidden';
    end if;
    if length(btrim(coalesce(p_text, ''))) = 0 and v_n = 0 then
        raise exception 'event_empty';
    end if;
    -- My own finished uploads, reserved for this case and not attached anywhere yet.
    if v_n > 0 and v_n <> (
        select count(*) from stored_files f
        where f.id = any (v_files) and f.uploaded_by = v_me and f.status = 'ready'
          and f.reserved_for_case = p_case
          and not exists (select 1 from case_attachments a where a.file_id = f.id)
    ) then
        raise exception 'file_not_found';
    end if;

    insert into case_events (id, case_id, actor_id, content_text, visible_to_user_ids, parent_event_id, metadata)
    values (p_id, p_case, v_me, nullif(btrim(coalesce(p_text, '')), ''), p_visible, p_parent,
            case when v_n > 0 then jsonb_build_object('files', v_n) else '{}'::jsonb end);

    insert into case_attachments (case_id, file_id, source, event_id, added_by)
    select p_case, f, 'thread', p_id, v_me from unnest(v_files) as f;
    update stored_files set reserved_for_case = null where id = any (v_files);
end $$;

-- ----------------------------------------------------------------------------
-- 4. A deleted post takes its files with it
-- ----------------------------------------------------------------------------
create or replace function public.case_events_files_on_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    delete from case_attachments where event_id = new.id;  -- marks the files for deletion
    return null;
end $$;

create trigger trg_case_events_files_on_delete after update of deleted_at on public.case_events
    for each row when (old.deleted_at is null and new.deleted_at is not null)
    execute function public.case_events_files_on_delete();

-- ----------------------------------------------------------------------------
-- 5. Grants
-- ----------------------------------------------------------------------------
revoke execute on function public.post_message(uuid, uuid, text, uuid[], uuid, uuid[]) from public, anon;
grant execute on function public.post_message(uuid, uuid, text, uuid[], uuid, uuid[]) to authenticated;
revoke execute on function public.case_events_files_on_delete() from public, anon, authenticated;
