-- 0044_field_defaults.sql – default values for fields (decision 2026-12-26)
--
-- A field may carry a default ("default" in field_schema). A new case gets the defaults of the
-- fields that apply to it when it is created; existing cases are left as they are. The order
-- of the fields is the order of the array, set by the case's owners and the org's admin.
-- One check for a value, used for both defaults and values.

-- Is the value valid for the field? A person must have access to p_case.
create function public.field_value_ok(p_field jsonb, p_value jsonb, p_case uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
    v_ok boolean;
begin
    v_ok := case p_field ->> 'type'
        when 'text' then jsonb_typeof(p_value) = 'string' and length(p_value #>> '{}') <= 2000
        when 'number' then jsonb_typeof(p_value) = 'number' and abs((p_value #>> '{}')::numeric) < 1e12
        when 'date' then jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^\d{4}-\d{2}-\d{2}$'
        when 'boolean' then jsonb_typeof(p_value) = 'boolean'
        when 'choice' then jsonb_typeof(p_value) = 'string' and (p_field -> 'options') ? (p_value #>> '{}')
        when 'person' then jsonb_typeof(p_value) = 'string'
                           and (p_value #>> '{}') ~ '^[0-9a-f-]{36}$'
                           and exists (select 1 from case_access a where a.case_id = p_case and a.user_id = (p_value #>> '{}')::uuid)
        else false
    end;
    if p_field ->> 'type' = 'date' and v_ok then
        begin
            perform (p_value #>> '{}')::date;  -- a real date
        exception when others then
            v_ok := false;
        end;
    end if;
    return coalesce(v_ok, false);
end $$;

revoke all on function public.field_value_ok(jsonb, jsonb, uuid) from public, anon, authenticated;

create or replace function public.set_case_field(p_case uuid, p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
    f jsonb;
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
    if not field_value_ok(f, p_value, p_case) then
        raise exception 'invalid';
    end if;
    update cases set custom_fields = custom_fields || jsonb_build_object(p_key, p_value) where id = p_case;
end $$;

-- A new case starts with the defaults of the fields above it (runs after trg_cases_before_insert,
-- which has set ancestor_ids). Values given on insert win.
create function public.cases_field_defaults()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_defaults jsonb;
begin
    if cardinality(new.ancestor_ids) = 0 or not org_has_project_fields(new.owner_org_id) then
        return new;
    end if;
    select jsonb_object_agg(f ->> 'key', f -> 'default') into v_defaults
      from project_settings s
      cross join lateral jsonb_array_elements(s.field_schema) f
     where s.project_id = any (new.ancestor_ids) and f ? 'default';
    if v_defaults is not null then
        new.custom_fields := v_defaults || coalesce(new.custom_fields, '{}'::jsonb);
    end if;
    return new;
end $$;

create trigger trg_cases_zz_field_defaults before insert on public.cases
    for each row execute function public.cases_field_defaults();

-- Fields with an optional default, checked like a value (a person: with access to this case).
create or replace function public.set_project_fields(p_project uuid, p_fields jsonb)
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
    select * into c from cases where id = p_project for update;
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
        if f -> 'default' is not null and f -> 'default' not in ('null'::jsonb, '""'::jsonb) then
            if not field_value_ok(v_item, f -> 'default', p_project) then
                raise exception 'invalid';
            end if;
            v_item := v_item || jsonb_build_object('default', f -> 'default');
        end if;
        v_out := v_out || jsonb_build_array(v_item);
        v_prev := null;
    end loop;

    insert into project_settings (project_id, field_schema, updated_by) values (p_project, v_out, (select auth.uid()))
        on conflict (project_id) do update set field_schema = excluded.field_schema, updated_at = now(),
                                               updated_by = excluded.updated_by;
    return v_out;
end $$;

revoke all on function public.cases_field_defaults() from public, anon, authenticated;
