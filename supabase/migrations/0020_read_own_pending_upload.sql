-- The writer sees their own pasted image while the post is being written (bug 2026-12-21: the image
-- in the thread editor stayed grey). An upload reserved for a case but not yet attached is readable
-- only by the person who uploaded it, and only while they still have access to the case.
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
    ) or exists (
        select 1
        from stored_files f
        where f.storage_path = p_path and f.status = 'ready'
          and f.uploaded_by = (select auth.uid())
          and f.reserved_for_case is not null
          and has_case_access(f.reserved_for_case)
          and not exists (select 1 from case_attachments a where a.file_id = f.id)
    );
$$;
