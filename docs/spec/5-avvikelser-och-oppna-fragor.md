> Del av specen. Översikt, stack och konventioner finns i [CLAUDE.md](../../CLAUDE.md). Hänvisningar som "avsnitt 3.H" pekar på filen med samma nummer i den här mappen.

## 5. Avvikelser från ursprungsspecen (införda i `0001_init.sql`, regionstöd i `0002`)
1. Alla `SECURITY DEFINER`-funktioner har `SET search_path = public`.
2. **RLS påslaget på alla tabeller**, även `github_integrations` och `test_*` (var exponerade via PostgREST).
3. Policies saknades för organisationer, projekt, grupper, filer m.m. och för INSERT/UPDATE på `cases`/`case_participants` – nu tillagda. Medlemskap i organisationer och gästinbjudningar via e-post sköts av server-kod (service role).
4. `user_inbox_items`-rader skapades aldrig. Nu: trigger på `case_participants` skapar/raderar rader; trigger på `cases` synkar titel/status/ansvarig/GitHub-status.
5. Skaparen av ett ärende läggs automatiskt till som `owner`-deltagare.
6. Ny användare får automatiskt personlig organisation, preferenser och verifierad primär identitet.
7. `user_inbox_items`: klienten får bara läsa och uppdatera `inbox_state`, `is_unread`, `snoozed_until` (kolumnrättigheter).
8. `case_events` INSERT kräver `actor_id = auth.uid()`, `event_type = 'message'`, avsändaradress bland mina verifierade identiteter och att alla i `visible_to_user_ids` är deltagare. Händelser ändras bara via `edit_event`/`delete_event`/`purge_event` (2026-12-21): varje tidigare version sparas i `case_event_revisions`, ingen direkt UPDATE/DELETE.
9. `user_identities.email` är unik bara bland **verifierade** identiteter – annars kan vem som helst "boka" någons adress.
10. `get_user_weekly_capacity`: filter flyttade så tomma veckor inte försvinner när identitetsfilter används; "idag" räknas i Europe/Stockholm.
11. ~~`case_tasks`-behörighet~~ – utgår, deluppgifter ersätts av underärenden (avsnitt 3.C).
12. `plan_tier` har fått `team_starter`.
13. Storage-bucket `files` (privat) med policies kopplade till `stored_files`.

### Öppna frågor
- ~~**Skolfallet**~~ – löst: underärende per elev med `access_mode = 'owners'` (avsnitt 3.C–D).
- ~~**Gäster utan konto**~~ – löst: vilande konto vid inbjudan via e-post (avsnitt 3.G).
- ~~**Radering kontra arkiv**~~ – löst 2026-12-21: **innehållet sparas, personen anonymiseras.** `case_events` bär bara `actor_id` (pseudonymt id), aldrig namn; namnet hämtas från kontot vid visning (`case_people`) och blir "Raderad användare" när kontot raderas. `actor_email` finns bara för avsändare utan konto och töms av `erase_user()`. Lagringstid per organisation och anonymisering av personuppgifter *i texten* (t.ex. namn i ett inlägg) bestäms i arkivsteget.
- **AI:** hållning (t.ex. sammanfattning, förslag på underärenden ur mejl) och dataprincip (ingen träning på kunddata, vilken region modellen körs i). Principen bör bestämmas före första kundavtalet.
- **Namn och domän:** behövs för svarsadresser, sändardomänens rykte och OAuth-appar hos Microsoft/Apple/Google. Blockerar e-postbryggan.
- **Försenade uppgifter** (due före innevarande vecka) räknas inte in i kapaciteten.
