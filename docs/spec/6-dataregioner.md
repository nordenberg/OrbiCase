> Del av specen. Översikt, stack och konventioner finns i [CLAUDE.md](../../CLAUDE.md). Hänvisningar som "avsnitt 3.H" pekar på filen med samma nummer i den här mappen.

## 6. Dataregioner (EU + USA)

> Förberett i `0001`/`0003` (regioner, `case_origin`). Utkorg, relä och katalog finns som utkast i `docs/arkiv/0002_multi_region.sql` och `docs/arkiv/region-relay.ts` och byggs när USA öppnas (avsnitt 4).

> **Driftläge: bara EU tills vidare.** Datamodellen är förberedd för flera regioner (`regions`, `region_config`, `case_origin`, inga FK mot `auth.users`, ägarorganisationens region på ärendet), men bara `eu-north-1` drivs. Regionrelä, katalogsynk mellan regioner, US-projektet och luckorna nedan byggs först när en betalande kund kräver USA (se "När USA ska öppnas" i att göra-listan). Allt i det här avsnittet beskriver målbilden och ska inte byggas bort.

### Grundregel
- **Ett ärende lagras i ägarorganisationens region**: `cases` (hela trädet), `case_events`, `case_participants`, `case_access`, filer. Det följer affärsmodellen: ägaren betalar och äger datan. En EU-deltagares inlägg i ett amerikanskt ärende lagras alltså i USA – visa det i UI (t.ex. etikett "Ärendet lagras i USA" i ärendehuvudet och inkorgsraden).
- **En användares hemdata lagras i hemregionen**: konto (Supabase Auth), `user_identities`, `user_preferences`, `user_inbox_items`, `user_task_load`.
- **Mellan regioner går bara metadata**: id:n, status, tider, minuter, e-post-hash. Aldrig titel, text, förhandsvisning, `project_path` eller bilagor. För ärenden i annan region har inkorgsraden `case_title = NULL` och `project_path = NULL`; klienten hämtar titel, sökväg och förhandsvisning direkt från ärendets region.

### Id som pekar ut systemet (`case_origin`) – förberedelse för en öppen standard
Samma princip som e-post: adressen säger var ärendet finns, **ingen central katalog behövs** för att hitta det.
- Inkorgsraden och `user_task_load` bär `case_origin` (systemets adress, t.ex. `eu.<domän>`) i stället för `case_region`. Våra regioner är då bara två system bland flera; ett ärende i ett helt annat system kan ligga i inkorgen på samma sätt. Nyckeln för ett ärende utifrån är `(case_origin, case_id)`.
- Varje ärende har en **kanonisk adress** (URL) från dag ett, som används i e-post, ICS-flöden och API:et.
- Formatet mellan regionerna (inkorgsrad, statusändring, deltagare, belastning) dokumenteras som ett **öppet format** – frön till standarden. Andra system ska senare kunna hitta oss via en fast adress (t.ex. `/.well-known/…`) under domänen.
- En central katalog får finnas ovanpå som frivillig söktjänst, men systemet ska aldrig behöva den för att fungera.
- **Påverkar inte inkorg eller kapacitet:** rader, lyft, oläst, sammanställningar, deadlines och kapacitet bygger på metadata som redan går mellan regioner. För system som inte är våra blir det minsta gemensamma nämnare (rad, lyft, status, deadline); åtkomstlägen, checklista och tidpooler finns bara i ärenden hos oss. System som inte stöder formatet nås via e-postbryggan.

### Uppbyggnad
- Ett Supabase-projekt per region (`eu-north-1`, `us-east-1`), samma migrationer. Varje projekt har en rad i `region_config`.
- `organizations.data_region` sätts vid skapande och måste vara databasens region (trigger). Byte av region = export/import, inte en uppdatering.
- Hemregion väljs vid registrering (standard: EU; inbjudan till en amerikansk organisation föreslår USA). Personlig arbetsyta skapas i hemregionen.
- **Global katalog** (replikeras till alla regioner, bara server läser): `user_directory` (user_id → hemregion) och `email_directory` (sha256 av verifierad e-post → user_id). Används vid inbjudan och för att kontrollera avsändaradress i RLS (`owns_verified_email`).
- Användar-id:n kan höra till andra regioner, därför finns inga FK mot `auth.users` på ärendetabellerna.

### Synkning
- *(Flyttas till `apps/worker` enligt avsnitt 2, princip 2 – logiken nedan är densamma, men körs i TypeScript i stället för i triggers.)*
- Triggers anropar `deliver_inbox(users, cases, kind, payload)` (finns sedan `0015`). Samma region → tillämpas direkt med `apply_inbox`. Annan region → rad i `region_outbox` (text strippas) – den grenen byggs när USA öppnas.
- Katalogändringar går via `broadcast_region_message` till alla regioner.
- Regionrelä i `apps/worker` (utkast i `docs/arkiv/region-relay.ts`): ett schemalagt pg-boss-jobb var 5:e sekund skickar utkorgen i id-ordning till andra regionens worker; mottagaren tillämpar batchen med `apply_region_batch` (idempotent per källa + id). Ingen service role-nyckel lämnar sitt projekt; regionerna autentiserar med `RELAY_SECRET`.
- Fel i en batch stoppar leveransen till den regionen (ordningen bevaras). Larma på `region_outbox.attempts > 3`.
- Fördröjning mellan regioner: några sekunder. Klienten uppdaterar ändå sin egen inkorg optimistiskt.
- Kapacitetsmätaren läser `user_task_load`, som täcker ärenden med mig som ansvarig i alla regioner.
- **Tillgänglighet till planeringsvyn:** projektägaren planerar i projektets region, men personernas schema, undantag och effektivitetsfaktor ligger i deras hemregioner. Hemregionen skickar därför personens **effektiva kapacitet per dag** (bara minuter) till de organisationer personen är medlem i. Orsaken till ledighet (t.ex. "sjuk") skickas aldrig.

### Inloggning över regioner ⚠️ verifiera innan USA öppnas
Klienten loggar in i hemregionen och använder samma access token mot övriga regioner (`createClient(url, anonKey, { accessToken: async () => homeSession.access_token })`). Det kräver att **alla regionprojekt delar JWT-signeringsnyckel**, så att `auth.uid()` fungerar överallt. Gör en spike innan US-projektet byggs: importera samma signeringsnyckel i två projekt och kontrollera att PostgREST, Storage och Realtime godtar den andra regionens token. Fungerar det inte: token-utbyte via edge function i varje region.

### Övrigt
- E-postbryggan: svarsadressen innehåller regionen, `reply+{eu|us}.{case_id}@<domän>`, så inkommande mejl kan routas.
- **Sök i inkorgen:** fulltextsök på titlar täcker bara ärenden i den egna regionen (titlar för andra regioner finns inte i hemregionen). Sök över regioner = fråga varje regions sök-endpoint parallellt med användarens token och slå ihop resultaten i klienten.
- GitHub-webhooks: routa på `installation_id` → organisationens region (lägg till i katalogen när GitHub-steget byggs).
- Radering av konto: hemregionen skickar `user_erase` till alla regioner, där `erase_user()` tar bort deltagarskap, medlemskap och ansvar och tömmer `actor_email`. `case_events.actor_id` ligger kvar som pseudonymt id; namnet försvinner med kontot (avsnitt 5, beslut 2026-12-21).
- Varje region kräver egna avtal och underbiträden (Postmark, Stripe m.fl.) med regionsval där det finns.

### Driftsättning per region
1. Kör migrationerna. 2. `insert into region_config (region) values ('<region>')`. 3. Driftsätt `apps/worker` i regionen med `REGION`, `REGION_PEERS` och `RELAY_SECRET`. 4. Dela JWT-signeringsnyckeln (se ovan).
