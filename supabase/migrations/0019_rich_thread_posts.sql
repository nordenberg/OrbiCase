-- Rich-text posts in the thread (3.B/3.F, decision 2026-12-21): the same editor as the description,
-- images inline in the text. content_json holds the Tiptap document, content_text a plain-text copy
-- (search, inbox preview, the email bridge). Inline images are ordinary thread attachments of the post,
-- so they follow its visibility and are removed with it.

-- ----------------------------------------------------------------------------
-- 1. post_message gets the document
-- ----------------------------------------------------------------------------
drop function public.post_message(uuid, uuid, text, uuid[], uuid, uuid[]);

create function public.post_message(p_id uuid, p_case uuid, p_text text, p_visible uuid[],
                                    p_parent uuid default null, p_files uuid[] default '{}',
                                    p_json jsonb default null)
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
    if v_n > 0 and not usable_uploads(p_case, v_files) then
        raise exception 'file_not_found';
    end if;

    insert into case_events (id, case_id, actor_id, content_text, content_json, visible_to_user_ids,
                             parent_event_id, metadata)
    values (p_id, p_case, v_me, nullif(btrim(coalesce(p_text, '')), ''), p_json, p_visible, p_parent,
            case when v_n > 0 then jsonb_build_object('files', v_n) else '{}'::jsonb end);

    perform attach_uploads(p_case, p_id, v_files);
end $$;

-- My own finished uploads, reserved for this case and not attached anywhere yet.
create or replace function public.usable_uploads(p_case uuid, p_files uuid[])
returns boolean language sql stable security definer set search_path = public as $$
    select cardinality(p_files) = (
        select count(*) from stored_files f
        where f.id = any (p_files) and f.uploaded_by = (select auth.uid()) and f.status = 'ready'
          and f.reserved_for_case = p_case
          and not exists (select 1 from case_attachments a where a.file_id = f.id));
$$;

create or replace function public.attach_uploads(p_case uuid, p_event uuid, p_files uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
    insert into case_attachments (case_id, file_id, source, event_id, added_by)
    select p_case, f, 'thread', p_event, (select auth.uid()) from unnest(p_files) as f;
    update stored_files set reserved_for_case = null where id = any (p_files);
end $$;

revoke all on function public.usable_uploads(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.attach_uploads(uuid, uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.post_message(uuid, uuid, text, uuid[], uuid, uuid[], jsonb) from public, anon;
grant execute on function public.post_message(uuid, uuid, text, uuid[], uuid, uuid[], jsonb) to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Editing keeps the document and may add images
-- ----------------------------------------------------------------------------
drop function public.edit_event(uuid, text);

create function public.edit_event(p_event uuid, p_text text, p_json jsonb default null,
                                  p_files uuid[] default '{}')
returns void language plpgsql security definer set search_path = public as $$
declare
    e case_events%rowtype;
    v_text text := btrim(coalesce(p_text, ''));
    v_files uuid[] := coalesce(p_files, '{}');
    v_n int := coalesce(cardinality(p_files), 0);
    v_has int;
begin
    select * into e from case_events where id = p_event for update;
    if not found or not can_see_event(e.case_id, e.actor_id, e.visible_to_user_ids) then
        raise exception 'event_not_found';
    end if;
    if e.actor_id is distinct from (select auth.uid()) then
        raise exception 'event_edit_forbidden';
    end if;
    if e.event_type not in ('message', 'email_in') or e.deleted_at is not null then
        raise exception 'event_not_editable';
    end if;
    select count(*) into v_has from case_attachments where event_id = p_event;
    if v_text = '' and v_has + v_n = 0 then
        raise exception 'event_empty';
    end if;
    if v_n > 0 and not usable_uploads(e.case_id, v_files) then
        raise exception 'file_not_found';
    end if;
    if v_n = 0 and v_text = coalesce(e.content_text, '') and p_json is not distinct from e.content_json then
        return;
    end if;
    perform save_revision(e, 'edit');
    -- Direct UPDATE: insert triggers do not run, so the inbox is not lifted.
    update case_events
    set content_text = nullif(v_text, ''), content_json = p_json, edited_at = now(),
        metadata = case when v_has + v_n > 0 then metadata || jsonb_build_object('files', v_has + v_n)
                        else metadata end
    where id = p_event;
    perform attach_uploads(e.case_id, p_event, v_files);
end $$;

revoke all on function public.edit_event(uuid, text, jsonb, uuid[]) from public, anon;
grant execute on function public.edit_event(uuid, text, jsonb, uuid[]) to authenticated;
