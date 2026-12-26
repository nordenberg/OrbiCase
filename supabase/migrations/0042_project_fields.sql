-- Project fields (3.C, decision 2026-12-26): a project defines its own fields – a name and a data
-- type – that apply to every case below it. A subproject inherits its parents' fields and may add
-- its own. Values live in cases.custom_fields ({key: value}) and are checked here, server-side.
--
-- * Types: text, number (with an optional unit), date, yes/no, choice (one of a list), person.
-- * Who defines them: the project's owners and the organization's admin.
-- * Included in the company plans (Growth, Scale, Enterprise – section 1).
-- * A field's key never changes (renaming keeps the values); its type is locked once created.
--   A removed field's values stay on the cases but are no longer shown.

create table public.project_settings (
    project_id    uuid primary key references public.cases(id) on delete cascade,
    field_schema  jsonb not null default '[]'::jsonb check (jsonb_typeof(field_schema) = 'array'),
    updated_at    timestamptz not null default now(),
    updated_by    uuid
);
alter table public.project_settings enable row level security;
revoke all on public.project_settings from anon, authenticated;  -- read and written via the functions below

-- Values only through set_case_field, which checks them against the fields.
revoke insert (custom_fields), update (custom_fields) on public.cases from authenticated;

create function public.org_has_project_fields(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from organizations where id = p_org and plan_tier in ('growth', 'scale', 'enterprise'));
$$;

-- The fields that apply to a case: those of every project above it, from the top down.
create function public.effective_fields(p_case uuid)
returns jsonb language sql stable security definer set search_path = public as $$
    select coalesce(jsonb_agg(f || jsonb_build_object('project_id', p.id, 'project_title', p.title)
                              order by p.depth, ord), '[]'::jsonb)
      from cases c
      join cases p on p.id = any (c.ancestor_ids) and p.kind = 'project'
      join project_settings s on s.project_id = p.id
      cross join lateral jsonb_array_elements(s.field_schema) with ordinality as x(f, ord)
     where c.id = p_case and org_has_project_fields(c.owner_org_id);
$$;

-- For the case view: the fields that apply to the case.
create function public.case_fields(p_case uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    if not has_case_access(p_case) then
        raise exception 'not_found';
    end if;
    return effective_fields(p_case);
end $$;

-- For a project: its own fields, the ones it inherits, and whether I may change them.
create function public.project_fields(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
    c cases%rowtype;
    v_admin boolean;
begin
    select * into c from cases where id = p_project and kind = 'project';
    v_admin := found and is_org_member(c.owner_org_id, 'admin');
    if not found or not (has_case_access(p_project) or v_admin) then
        raise exception 'not_found';
    end if;
    return jsonb_build_object(
        'own', coalesce((select field_schema from project_settings where project_id = p_project), '[]'::jsonb),
        'inherited', effective_fields(p_project),
        'can_edit', is_case_owner(p_project) or v_admin,
        'included', org_has_project_fields(c.owner_org_id));
end $$;

-- Replace a project's own fields. Items without a key are new; a key keeps its field.
create function public.set_project_fields(p_project uuid, p_fields jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    c cases%rowtype;
    v_old jsonb;
    v_out jsonb := '[]'::jsonb;
    f jsonb;
    v_key text;
    v_label text;
    v_type text;
    v_prev jsonb;
    v_item jsonb;
    v_labels text[] := '{}';
begin
    select * into c from cases where id = p_project and kind = 'project' for update;
    if not found then
        raise exception 'not_found';
    end if;
    if not (is_case_owner(p_project) or is_org_member(c.owner_org_id, 'admin')) then
        raise exception 'forbidden';
    end if;
    if not org_has_project_fields(c.owner_org_id) then
        raise exception 'plan_required';
    end if;
    if jsonb_typeof(p_fields) is distinct from 'array' or jsonb_array_length(p_fields) > 50 then
        raise exception 'invalid';
    end if;
    v_old := coalesce((select field_schema from project_settings where project_id = p_project), '[]'::jsonb);

    for f in select * from jsonb_array_elements(p_fields) loop
        v_label := btrim(coalesce(f ->> 'label', ''));
        v_type := f ->> 'type';
        if length(v_label) not between 1 and 100
           or v_type is null or v_type not in ('text', 'number', 'date', 'boolean', 'choice', 'person') then
            raise exception 'invalid';
        end if;
        if lower(v_label) = any (v_labels) then
            raise exception 'field_label_taken';
        end if;
        v_labels := v_labels || lower(v_label);

        v_key := f ->> 'key';
        select x into v_prev from jsonb_array_elements(v_old) x where x ->> 'key' = v_key;
        if v_prev is null then
            v_key := 'f_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
        elsif v_prev ->> 'type' <> v_type then
            raise exception 'field_type_locked';
        end if;

        v_item := jsonb_build_object('key', v_key, 'label', v_label, 'type', v_type);
        if v_type = 'number' and length(btrim(coalesce(f ->> 'unit', ''))) > 0 then
            if length(btrim(f ->> 'unit')) > 20 then
                raise exception 'invalid';
            end if;
            v_item := v_item || jsonb_build_object('unit', btrim(f ->> 'unit'));
        end if;
        if v_type = 'choice' then
            if jsonb_typeof(f -> 'options') is distinct from 'array'
               or jsonb_array_length(f -> 'options') not between 1 and 50
               or exists (select 1 from jsonb_array_elements_text(f -> 'options') o where length(btrim(o)) not between 1 and 100)
               or (select count(distinct lower(btrim(o))) from jsonb_array_elements_text(f -> 'options') o)
                  <> jsonb_array_length(f -> 'options') then
                raise exception 'invalid';
            end if;
            v_item := v_item || jsonb_build_object('options',
                (select jsonb_agg(btrim(o) order by n) from jsonb_array_elements_text(f -> 'options') with ordinality as y(o, n)));
        end if;
        v_out := v_out || jsonb_build_array(v_item);
        v_prev := null;
    end loop;

    insert into project_settings (project_id, field_schema, updated_by) values (p_project, v_out, (select auth.uid()))
        on conflict (project_id) do update set field_schema = excluded.field_schema, updated_at = now(),
                                               updated_by = excluded.updated_by;
    return v_out;
end $$;

-- Set (or with null clear) one field's value on a case, checked against the field's type.
create function public.set_case_field(p_case uuid, p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
    f jsonb;
    v_type text;
    v_ok boolean;
begin
    if not can_contribute(p_case) then
        raise exception 'forbidden';
    end if;
    select x into f from jsonb_array_elements(effective_fields(p_case)) x where x ->> 'key' = p_key;
    if f is null then
        raise exception 'not_found';
    end if;

    if p_value is null or p_value = 'null'::jsonb or p_value = '""'::jsonb then
        update cases set custom_fields = custom_fields - p_key where id = p_case;
        return;
    end if;
    v_type := f ->> 'type';
    v_ok := case v_type
        when 'text' then jsonb_typeof(p_value) = 'string' and length(p_value #>> '{}') <= 2000
        when 'number' then jsonb_typeof(p_value) = 'number' and abs((p_value #>> '{}')::numeric) < 1e12
        when 'date' then jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^\d{4}-\d{2}-\d{2}$'
        when 'boolean' then jsonb_typeof(p_value) = 'boolean'
        when 'choice' then jsonb_typeof(p_value) = 'string' and (f -> 'options') ? (p_value #>> '{}')
        when 'person' then jsonb_typeof(p_value) = 'string'
                           and (p_value #>> '{}') ~ '^[0-9a-f-]{36}$'
                           and exists (select 1 from case_access a where a.case_id = p_case and a.user_id = (p_value #>> '{}')::uuid)
        else false
    end;
    if v_type = 'date' and v_ok then
        begin
            perform (p_value #>> '{}')::date;  -- a real date
        exception when others then
            v_ok := false;
        end;
    end if;
    if not coalesce(v_ok, false) then
        raise exception 'invalid';
    end if;
    update cases set custom_fields = custom_fields || jsonb_build_object(p_key, p_value) where id = p_case;
end $$;

revoke all on function public.org_has_project_fields(uuid), public.effective_fields(uuid), public.case_fields(uuid),
    public.project_fields(uuid), public.set_project_fields(uuid, jsonb), public.set_case_field(uuid, text, jsonb)
    from public, anon;
revoke all on function public.org_has_project_fields(uuid), public.effective_fields(uuid) from authenticated;
grant execute on function public.case_fields(uuid), public.project_fields(uuid), public.set_project_fields(uuid, jsonb),
    public.set_case_field(uuid, text, jsonb) to authenticated;
