> Del av specen. Översikt, stack och konventioner finns i [CLAUDE.md](../../CLAUDE.md). Hänvisningar som "avsnitt 3.H" pekar på filen med samma nummer i den här mappen.

## 4. Byggplan
**Version 1** (målgrupp: konsult-/projektteam + privatpersoner, se avsnitt 1)
1. **Grund & inkorg (v.1–2):** pnpm-monorepo, Next.js + Supabase, Magic Link + OAuth (Microsoft, Apple, Google), automatisk personlig arbetsyta, `/inbox` (vanlig vy) med optimistic UI och kortkommandon, pg-boss + worker från start.
2. **Ärendevy (v.3–4):** Tiptap, beskrivning med checklista (kryssrutor + prio), skärmklipp → WebP, underärenden (rubrik + Enter), privata inlägg, realtid via Broadcast (`case:{id}`, `user:{id}`).
3. **Delning & e-postbrygga (v.5–6):** inbjudan via e-post med vilande konto, avsändare "via [Tjänsten]", verifiering av inkommande e-post (SPF/DKIM/DMARC + deltagarkontroll, för-inkorg), ICS-kalenderflöde med deadlines. Kräver namn och domän.
4. **Projekt & åtkomst (v.7–8):** projekt och delprojekt, projektvy i inkorgen, list-/tavelvy, åtkomstlägen + urklickning, multi-identitet med identitetsfilter.
5. **Resursplanering (v.9–10, 3.H):** tillgänglighetskalender, effektivitetsfaktor, startdatum + utspridning, kapacitetsmätare, planeringsvy, Excel/CSV-import. Pilot med Excel-kunden. **Tidpooler (3.H.4)** byggs efter första pilotfeedbacken.
6. **Betalning (efter pilot):** Stripe för Personal Plus och Growth, planspärrar server-side.

**Därefter (prioriteras efter pilotens utfall)**
7. GitHub-koppling; projektfält (fältschema); domänverifiering för egen avsändaradress (företagsplan).
8. Ekosystem (avsnitt 8), i ordning efter kundvärde: Entra ID SSO + SCIM → Outlook-tillägg → Microsoft Graph-frånvaro i planeringen → Teams-app → native iOS-app → Gmail-tillägg.
9. Skolor ("underärende per person"), sändlistor, testmodul, 10-årsarkiv/PDF/A, kommuner, fler regioner i drift.

Öppet API + export dokumenteras löpande från steg 1.

### Att göra (i ordning)
- [x] **Kontrollera passkey-stödet i Supabase Auth** – kontrollerat 2026-12-21: passkeys finns men är märkta BETA i Supabase. Magic Link + OAuth tills vidare (avsnitt 7).
- [ ] **Regioner som data i stället för hårdkodat** (innan migrationerna körs på riktigt): skapa tabell `regions` (`code` t.ex. `eu-north-1`, `short_code` t.ex. `eu` för svarsadressen `reply+{short_code}.{case_id}@`, `relay_url`, `is_active`). Låt `all_regions()` läsa från den och ersätt alla `CHECK (... in ('eu-north-1', 'us-east-1'))` med FK mot `regions(code)`. Tabellen ska ha samma innehåll i alla regionprojekt. Uppdatera avsnitt 6 så att en ny region = en rad + driftsättning (nytt projekt, signeringsnyckel, `REGION_PEERS`, worker).
- [ ] **`case_origin` i stället för `case_region`** (avsnitt 6, samma tillfälle som `regions`): byt kolumnen på `user_inbox_items` och `user_task_load` mot systemets adress, nyckel `(case_origin, case_id)`, kanonisk URL per ärende, och dokumentera formatet mellan regionerna som öppet format.
- [ ] **Arbeta om migrationerna till ärendemodellen i avsnitt 3** (innan de körs på riktigt – skriv om `0001`/`0002` direkt, ingen data finns):
  - [ ] `cases`: `parent_case_id`, `root_case_id`, `ancestor_ids`, `depth` (max 6), `kind`, `description_json`, `remaining_minutes`, `access_mode`, `child_access_default` – enligt tabellen "Fasta attribut" i 3.C. `priority` som `1/2/3/null`. Fältinställningarna från `projects` till ny tabell `project_settings`. `github_*` till ny tabell `case_external_links`. Ta bort `batch_id`/`batch_title`, `project_id` och arkivfälten (kommer i arkivsteget).
  - [ ] Triggers: underärende ärver `owner_org_id` och fyller `root_case_id`/`ancestor_ids`/`depth`; projekt bara på toppnivå eller under projekt; ansvarig blir automatiskt deltagare; flytt räknar om underträdet.
  - [ ] Ta bort `projects` och `case_tasks`; låt `test_cases`/`test_runs` peka på projektärendet.
  - [ ] `case_access_exclusions` + färdigräknad `case_access`; ersätt `is_case_participant` med `has_case_access` i alla policies och i Storage.
  - [ ] Inkorg: en rad per direkt inblandning; lyft bara för direkt inblandade i ärendet där händelsen skedde; tyst uppdatering av sammanställningen (status per underträd, försenade, närmaste deadline) på alla överordnade rader; `nearest_project_id` + `project_path` på raden för projektvyn. Tänk på kostnaden: en händelse djupt i ett stort träd uppdaterar sammanställningen för alla förfäder – räkna inkrementellt (+1/−1 per status) i stället för att räkna om hela underträdet.
  - [ ] `user_task_load` och kapacitet från ärenden med ansvarig (tidpooler ingår som ärenden); regionsynkningen i `0002` anpassas på samma sätt.
  - [ ] Resursplanering (3.H): `cases.start_date`, `user_work_schedule`, `user_availability_exceptions`, `holidays` + `organizations.holiday_calendar`, `user_preferences.focus_factor` (ersätter `weekly_capacity_minutes`). Skriv om `get_user_weekly_capacity` till effektiv kapacitet per dag och utspridning mellan start och deadline.
  - [ ] **Tidpooler (3.H.4) – efter första pilotfeedbacken:** `cases.is_time_pool` (unikt index per projekt + ansvarig), trigger som låser deadline till projektets, pooler undantas från projektets sammanställning, frågan "ta från poolen?" i UI.
  - [ ] Ägarbehörighet: bara ägare får ändra `access_mode`, undantag och deltagare; ägare ovanför kan inte klickas ur eller tas bort.
  - [ ] Asynkront utskick (avsnitt 2 princip 2 och avsnitt 7): triggers behåller bara konsistens i samma transaktion + lägger jobb i kön (pg-boss). Andras inkorgsrader, lyft, sammanställningar, `case_access`-omräkning, notiser, e-post och regionsynk flyttas från PL/pgSQL till `apps/worker` (TypeScript). `deliver_to_user`/`apply_region_message` i `0002` skrivs om därefter.
  - [ ] Ta bort `alter publication supabase_realtime add table …` ur migrationerna; inför Realtime Authorization-policies på `realtime.messages` för kanalerna `user:{id}` och `case:{id}`.
  - [ ] pgTAP-tester för varje RLS-policy och för åtkomstreglerna i 3.D (arv, `org`, `owners`, urklickning, ägare ovanför).
  - [ ] Gästregler: gäster får inte skapa ärenden i ägarorganisationen; domänspärren räknar gäster; gästers uppladdningar mot ägarens kvot.
  - [ ] Revisionslogg (append-only) för ändringar av åtkomst, deltagare, ägare, `access_mode` och undantag.
  - [ ] För-inkorg (3.A): tabell för väntande poster (källa, avsändare, verifieringsresultat, metadata, utgångsdatum), godkännandelistor per användare och organisation (adress/domän), blocklista, flöde för godkänn/godkänn alltid/skräp. Används av e-postbryggan i v1; samma tabell tar senare emot tilldelningar från andra system.
- [ ] Kör `0001` och `0002` i EU-projektet (`eu-north-1`), lägg in rad i `region_config` och `regions`, testa triggers och RLS med flera användare (inbjudan, inlägg, privat inlägg, underärende med `inherit`/`org`/`owners`, urklickning, kapacitet). Regiontabellerna och `region_outbox` finns, men utkorgen används inte så länge det bara finns en region.
- [ ] Lasttest (avsnitt 7): ärende med 500 deltagare och projektträd med 6 nivåer/2 000 ärenden – inlägg ska kännas omedelbart, inkorg < 10 ms.
- [ ] Steg 1 i byggplanen.
- [ ] **Språk i e-post** (beslut 2026-12-21: UI på flera språk): inloggningsmejlet kommer från Supabase Auths mall och finns bara på ett språk. När e-postbryggan byggs skickas all e-post från `apps/worker` via Postmark med mall per språk; externa utan konto får organisationens språk (`organizations.locale`, finns sedan 0013).
- [ ] **Flytta ägarskap** (3.D): administratören flyttar ägarskapet för organisationens ärenden från en person till en annan utan att se innehållet. Byggs med inbjudningar/deltagarhantering. Loggas i `audit_log`.
- [ ] **Nödåtkomst** (3.D) – först när en kund kräver det: orsak, tidsgräns, logg, avisering till ägare och deltagare, ev. två administratörer.

**När USA ska öppnas** (först när en betalande kund kräver det – avsnitt 6, "Driftläge"):
- [ ] **Regionstest:** skapa ett andra Supabase-projekt (`us-east-1`) och verifiera att en token från EU godtas där – se avsnitt 6, "Inloggning över regioner".
  - [ ] Importera samma JWT-signeringsnyckel i båda projekten.
  - [ ] Logga in i EU, anropa US-projektet med samma access token: PostgREST (`select` med RLS), Storage (ladda upp/läs fil) och Realtime (privat Broadcast-kanal med Realtime Authorization).
  - [ ] Kontrollera att `auth.uid()` i US ger användarens id.
  - [ ] Fungerar det inte: designa token-utbyte via en endpoint i Next.js/`apps/worker` och uppdatera avsnitt 6.
- [ ] **Luckor med flera regioner** (avsnitt 6):
  - [ ] `project_path` strippas vid leverans till annan region (som `case_title`); klienten hämtar sökvägen från ärendets region.
  - [ ] Effektiv kapacitet per dag synkas från hemregionen till organisationernas regioner för planeringsvyn – bara minuter, aldrig orsak.
  - [ ] Sök över regioner: parallella sökanrop per region, sammanslagning i klienten.
- [ ] Bygg regionrelän i `apps/worker` (Node, schemalagt jobb i pg-boss i stället för pg_cron + pg_net) med utkastet i `supabase/functions/region-relay` som underlag; ta sedan bort `supabase/functions/`. Verifiera att inkorgen uppdateras över regioner.
- [ ] Driftsätt US-projektet enligt "Driftsättning per region" (avsnitt 6) och testa med två användare i olika regioner.
