-- 0047_subcase_due.sql – a subcase is never due after its main case (decision 2026-12-26)
--
-- A case's deadline may not be later than the deadline of the case above it (when that has one).
-- Checked whenever a case's deadline or place in the tree changes, and when a case's deadline is
-- moved before one of its subcases': then the subcases must be moved first ('subcase_due_later').
-- The default deadline for a new assignee (today + 2 working days) is capped at the parent's.
-- Existing cases are not changed.

create function public.cases_due_rule()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_parent_due date;
begin
    if new.due_date is null then
        return new;
    end if;
    if tg_op = 'UPDATE' and new.due_date is not distinct from old.due_date
       and new.parent_case_id is not distinct from old.parent_case_id then
        return new;
    end if;
    if new.parent_case_id is not null then
        select due_date into v_parent_due from cases where id = new.parent_case_id;
        if v_parent_due is not null and new.due_date > v_parent_due then
            raise exception 'due_after_parent';
        end if;
    end if;
    if tg_op = 'UPDATE' and (old.due_date is null or new.due_date < old.due_date)
       and exists (select 1 from cases ch where ch.parent_case_id = new.id and ch.due_date > new.due_date) then
        raise exception 'subcase_due_later';
    end if;
    return new;
end $$;

revoke all on function public.cases_due_rule() from public, anon, authenticated;

-- Runs after the assignee rule (trg_cases_zz_assignee), which may fill in the deadline.
create trigger trg_cases_zzz_due_rule before insert or update of due_date, parent_case_id on public.cases
    for each row execute function public.cases_due_rule();

-- The assignee rule (0038), with the default deadline capped at the parent's, and a start
-- date after it moved to the deadline (not cleared).
create or replace function public.cases_assignee_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_me uuid := (select auth.uid());
    v_member boolean;
    v_ok boolean;
    v_team boolean;
begin
    if new.assignee_id is null
       or (tg_op = 'UPDATE' and new.assignee_id is not distinct from old.assignee_id) then
        return new;
    end if;

    if v_me is not null and new.assignee_id <> v_me then
        v_member := exists (select 1 from organization_members
                            where org_id = new.owner_org_id and user_id = new.assignee_id);
        v_team := v_member and current_setting('orbicase.team_edit', true) = new.owner_org_id::text
                  and is_org_member(new.owner_org_id, 'admin');
        if tg_op = 'UPDATE' then
            v_ok := exists (select 1 from case_access where case_id = new.id and user_id = new.assignee_id)
                    or (v_member and is_case_owner(new.id))
                    or v_team;
        elsif new.parent_case_id is not null then
            v_ok := exists (select 1 from case_access where case_id = new.parent_case_id and user_id = new.assignee_id)
                    or (v_member and is_case_owner(new.parent_case_id))
                    or v_team;
        else
            v_ok := v_member;
        end if;
        if not v_ok then
            raise exception 'assignee_needs_access';
        end if;
    end if;

    if new.kind = 'case' and (tg_op = 'INSERT' or old.assignee_id is null) then
        new.due_date := coalesce(new.due_date, least(add_working_days(local_today(), 2),
            (select p.due_date from cases p where p.id = new.parent_case_id)));
        new.remaining_minutes := coalesce(new.remaining_minutes, 120);
        if new.start_date is not null and new.start_date > new.due_date then
            new.start_date := new.due_date;
        end if;
    end if;
    return new;
end $$;
revoke execute on function public.cases_assignee_rules() from public, anon, authenticated;
