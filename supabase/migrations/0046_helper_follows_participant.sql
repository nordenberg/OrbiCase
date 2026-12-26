-- 0046_helper_follows_participant.sql – hours belong to someone on the case (decision 2026-12-26)
--
-- A participant's hours are shown in the people list, so they go with the person: removed from
-- the case, their hours are removed too (otherwise planning would count time nobody sees).
create function public.case_participant_gone()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    delete from case_helpers where case_id = old.case_id and user_id = old.user_id;
    return old;
end $$;

revoke all on function public.case_participant_gone() from public, anon, authenticated;

create trigger trg_participant_gone_helpers after delete on public.case_participants
    for each row execute function public.case_participant_gone();

delete from public.case_helpers h
 where not exists (select 1 from public.case_participants p where p.case_id = h.case_id and p.user_id = h.user_id);
