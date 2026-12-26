# CLAUDE.md – Globalt ärendehanteringssystem

Händelsestyrd ersättare för ostrukturerade e-posttrådar i samarbeten över organisationsgränser – från privatpersoner till konsult- och projektteam (version 1) och senare skolor och kommuner.

> **Databasens sanning finns i `supabase/migrations/`.** SQL i specen är inte källan; ändra alltid via en ny migration. Avvikelser från ursprungsspecen listas i avsnitt 5.
>
> ⚠️ **Ärendemodellen i avsnitt 3 är delvis införd.** `0001`–`0013` innehåller regioner, organisationer, ärendeträdet, åtkomst (`case_access`, lägen, urklickning), inkorgen, händelser/tråd (ämnen, redigering, anmälan) och språk, med pgTAP-tester i `supabase/tests/`. Kvar: filer, resursplanering, för-inkorg, inbjudningar, revisionslogg för åtkomst och flytten av fan-out till `apps/worker` via en enda leveransfunktion (se att göra-listan i avsnitt 4). De ursprungliga migrationerna ligger i `docs/arkiv/` som underlag och körs aldrig. Där specen och migrationerna skiljer sig gäller specen.

## Läge just nu
- **Nästa arbete:** första skivan och tråden i ärendevyn är byggda. Inbjudningar är byggda (kräver `SUPABASE_SECRET_KEY` i `apps/web/.env.local` för personer utan konto). All leverans till inkorgar går via `deliver_inbox` (regionerna och workern kopplas på där). `apps/worker` finns och skickar notiser (`pnpm worker`, mejlen hamnar i `apps/worker/.mail` tills sändardomän finns); var den ska köras i drift väntar på beslut (avsnitt 4). Utveckling: `pnpm dev`, `pnpm db:check` (provkör migrationer + tester utan att spara), `pnpm db:push`, `pnpm db:test`, `pnpm db:types`. Systemadmin: `pnpm sysadmin:grant|revoke|list` (avsnitt 3.D); demodata: `pnpm demo:create|remove`. Ingen Docker: utvecklingsdatabasen är Supabase-projektet i `.env`.
- **Drift:** bara EU (`eu-north-1`). Datamodellen är förberedd för fler regioner, men relä, katalogsynk och US-projektet byggs först när en betalande kund kräver USA (avsnitt 6).
- **Uppskjutet till efter första pilotfeedbacken:** tidpooler (avsnitt 3.H.4).
- **Öppna frågor som blockerar:** namn och domän (före e-postbryggan, steg 3). Se avsnitt 5.

## Kärnan i en mening per begrepp
- **Allt är ett ärende** i ett träd: inköpslista, skoluppgift och projekt med delprojekt. Ett ärende med underärenden är ett huvudärende ("projekt" i vardagsspråk) – ingen egen projekttyp (`0043`). Inga deluppgifter, batcher eller separata projekt.
- **Global inkorg:** en JOIN-fri rad per ärende jag är direkt inblandad i; två vyer av samma rader – lista (vad är nytt) och projektvy (träd per huvudärende); flera e-postidentiteter på samma konto.
- **Åtkomst:** arv från överordnat ärende som standard, lägen `inherit`/`org`/`owners`, urklickning, ägare ovanför ser alltid.
- **E-postbrygga:** externa utan konto deltar via e-post (vilande konto); okända avsändare hamnar i för-inkorgen.
- **Resursplanering:** tillgänglighet dag för dag × effektivitetsfaktor, kvarvarande tid läggs så sent som möjligt före deadline (överbokning = rött). En egen organisation planerar helheten; kunder får tid via uppdrag (dagar/timmar under en period, godkänt av båda) och ser bara den.

## Specen – var finns vad
Läs den del som berör uppgiften innan du ändrar kod eller migrationer. Avsnittsnumren används som hänvisningar i hela specen.

| Avsnitt | Fil | Innehåll |
|---|---|---|
| 1 | [docs/spec/1-produkt.md](docs/spec/1-produkt.md) | Kärnkoncept, målgrupp för version 1, affärsmodell och planer |
| 2 | Nedan | Teknisk stack och arkitekturprinciper |
| 3 | [docs/spec/3-funktioner.md](docs/spec/3-funktioner.md) | A inkorg + för-inkorg, B ärendevy, C ärendeträd/projekt/fasta attribut, D åtkomst, E checklista/kapacitet, F filer, G integrationer, H resursplanering |
| 4 | [docs/spec/4-byggplan.md](docs/spec/4-byggplan.md) | Byggplan och att göra-lista |
| 5 | [docs/spec/5-avvikelser-och-oppna-fragor.md](docs/spec/5-avvikelser-och-oppna-fragor.md) | Avvikelser från ursprungsspecen, öppna frågor |
| 6 | [docs/spec/6-dataregioner.md](docs/spec/6-dataregioner.md) | Dataregioner, `case_origin`, synkning, inloggning över regioner |
| 7 | [docs/spec/7-sakerhet-prestanda-ekonomi.md](docs/spec/7-sakerhet-prestanda-ekonomi.md) | Säkerhet, prestanda, ekonomi |
| 8 | [docs/spec/8-ekosystem.md](docs/spec/8-ekosystem.md) | Öppenhet/standard, Microsoft, Apple, Google |
| 9 | Nedan | Konventioner |

Ändras ett beslut: uppdatera rätt fil i `docs/spec/` och, om det påverkar läget eller kärnan, avsnitten ovan.

---

## 2. Teknisk stack

> **Välj det tråkiga.** Varje beroende ska ha minst 5 års produktionsanvändning i stor skala *eller* ligga bakom ett eget gränssnitt så att det kan bytas. Inga experimentella funktioner i produktion. Så få runtimes och delar som möjligt. Varje leverantör har en dokumenterad utväg (Supabase: öppen källkod, kan självhostas; data är vanlig Postgres).

- **Monorepo (pnpm workspaces) från start.** Turborepo kan läggas till senare som byggcache om byggtiden blir ett problem.
  - `apps/web` – Next.js (App Router), TypeScript strict, Tailwind, shadcn/ui, PWA.
  - `apps/mobile` – senare: native iOS-app med Expo/React Native (avsnitt 8).
  - `apps/worker` – TypeScript-worker för asynkront utskick (se nedan).
  - `packages/shared` – DB-typer (`supabase gen types`), Zod-scheman (bl.a. för projektens `field_schema`), API-klient, domänlogik som delas av webb, app och worker.
  - `supabase/` – migrationer och pgTAP-tester. **Inga Edge Functions** (en runtime: Node). Webhooks i Next.js route handlers, bakgrundsjobb och regionrelä i `apps/worker`.
- **Klient-state:** TanStack Query med optimistic updates.
- **Rich text:** Tiptap (`@tiptap/react`, `@tiptap/extension-image`, `TaskList`/`TaskItem`) + `browser-image-compression` (skärmklipp → WebP före uppladdning). Innehållet struktureras så att det senare kan flyttas till Yjs (t.ex. Hocuspocus) för samtidig redigering utan datakonvertering.
- **Backend:** Supabase i `eu-north-1` (Postgres, Auth, Realtime Broadcast, Storage).
- **Inloggning:** Magic Link + OAuth (Microsoft/Entra ID, Apple, Google) från start. **Passkeys** (WebAuthn) läggs till när Supabase Auths stöd är kontrollerat och stabilt – se att göra-listan.
- **Kö:** **pg-boss** (Node, Postgres `SKIP LOCKED`, i bruk sedan 2016) i samma databas – ingen ny infrastruktur. Inte pgmq/Supabase Queues (för ungt).
- **Realtid:** Supabase Realtime Broadcast ligger bakom ett eget litet gränssnitt i `packages/shared`, så att det kan bytas mot egen WebSocket/SSE utan att appen påverkas (funktionen är relativt ny hos Supabase).
- **Sök:** Postgres fulltext + `pg_trgm` (`0029`, beslut 2026-12-25): `simple` för alla språk med prefixmatchning ("offert" → "offerten") + trigram för delord i rubriker; sparade sökkolumner (`search_tsv`), som appen aldrig hämtar. Sökfunktionerna tillämpar läsreglerna själva (snabbare än RLS); `18_access_matrix.sql` kontrollerar att alla hittar exakt det de får läsa. Separat sökmotor först om det behövs.
- **Språk (i18n):** i18next (+ react-i18next i webben). Texterna ligger i `packages/shared/src/i18n` (svenska = källspråk, engelska), delade av webb, app och worker (e-post). Språket väljs i ordningen: användarens eget val (`user_preferences.locale`, sparas och följer med mellan enheter) → organisationens standard (`organizations.locale`, sätts av admin; privata arbetsytor räknas inte) → webbläsarens språk. Regeln finns i `resolveLocale`.
- **E-post:** Postmark (in- och utgående). SPF/DKIM/DMARC kontrolleras i egen kod.
- **Integrationer:** GitHub App (REST + webhooks), Stripe Billing (graduated pricing).
- **Test & drift:** pgTAP (varje RLS-policy), Vitest (delad logik, worker), Playwright (huvudflöden), Sentry från första piloten.
- **PDF/A-arkiv (Enterprise):** eget arbetspaket – generering (t.ex. Gotenberg) + validering (veraPDF).

### Arkitekturprinciper
1. **Behörighet i Postgres.** RLS, kolumnrättigheter och `SECURITY DEFINER`-hjälpfunktioner. Klienten pratar med Supabase direkt med användarens JWT; service role bara i server-kod (worker, webhooks, e-post, billing, inbjudningar).
2. **Utskick i TypeScript, inte i PL/pgSQL.** Triggers gör bara två saker: håller data konsistent i samma transaktion (t.ex. `ancestor_ids`, låst deadline på tidpooler, skribentens egen inkorgsrad) och lägger ett jobb i kön. All fan-out – andras inkorgsrader, lyft, sammanställningar, `case_access`-omräkning, notiser, e-post, regionsynk – görs av `apps/worker`. Koden blir typad, testbar och delad.
3. **Realtid via Broadcast, inte `postgres_changes`.** `postgres_changes` kontrollerar RLS per prenumerant och ändring och skalar dåligt. Workern (eller `realtime.broadcast_changes` från databasen) skickar på privata kanaler: `user:{user_id}` för inkorg/kapacitet och `case:{case_id}` för tråden. Kanalbehörighet via Realtime Authorization (RLS på `realtime.messages`).
4. **JOIN-fria läsvägar** för inkorg och kapacitet (denormaliserat, inkrementellt uppdaterat).
5. **Planeringen är sekundär** (avsnitt 7): ärendena uppdateras blixtsnabbt, planeringsdata får släpa efter. Inga marginalberäkningar i skrivvägen; i appen hämtas och räknas planeringen efter ärendena och samlat (`refreshPlanning`), aldrig vid varje ändring.

### Hosting & driftfrågor
- Supabase Cloud körs på AWS. Kräver en kommun Azure eller svensk drift kan Supabase köras självhostat (t.ex. Azure) – med eget driftansvar. Ha ett svar klart före första upphandlingen; bygg inget som låser oss till Supabase Cloud-specifika funktioner utan att notera det.
- Next.js-hosting i EU-region (t.ex. Vercel med EU-funktioner eller egen container).

---

## 9. Konventioner
- TypeScript strict; generera DB-typer med `supabase gen types typescript` till `packages/shared`.
- Delad logik (validering, domänregler, typer) ligger i `packages/shared`, aldrig duplicerad i webb/app/worker.
- Nya tabeller: RLS på från start, policies med `(select auth.uid())`, och ett pgTAP-test per policy.
- **Behörighetsvakten `17_privileges.sql`** larmar när en ny tabell blir skrivbar för klienter eller en ny SECURITY DEFINER-funktion blir anropbar: lägg till den i listan i samma ändring, med egna tester – och en rad i `18_access_matrix.sql` om den påverkar vem som ser vad. Nya funktioner är inte körbara av någon som standard; ge `authenticated` rätt uttryckligen.
- Triggers bara för konsistens i samma transaktion + köa jobb. Fan-out hör hemma i `apps/worker`.
- **Skriv aldrig direkt i `user_inbox_items`** för andra användare: gå via `deliver_inbox()` (testet `10_deliver_inbox.sql` larmar annars).
- Realtid: Broadcast på privata kanaler, aldrig `postgres_changes` för användardata.
- Ingen affärslogik som bara finns i klienten.
- **Engelska** i kod, databas, kommentarer, tester och commit-meddelanden. Specen (`docs/spec`) och CLAUDE.md skrivs på svenska tills vidare.
- **Utseende:** grå bakgrund, vita kort med rubrikrad (`Card`), status som färgad etikett (`StatusBadge`), mörkt sidhuvud, en gemensam sidbredd (`PAGE`) för sidhuvud och alla sidor – byggstenarna i `apps/web/src/components/ui.tsx`. Använd dem i stället för egna ramar, så ändras en nyans på ett ställe. Färg betyder något (status, prio, privat, markering) – inga dekorfärger.
- **Ingen text som användaren ser skrivs i koden.** Alla texter ligger i språkfilerna i `packages/shared/src/i18n` (svenska är källan; engelska måste ha samma nycklar, annars går bygget inte igenom). Datum och tal via `useFormat()`, fel via `useErrorText()`.
- **Databasen skickar felkoder, aldrig meningar** (`raise exception 'event_not_found'`); appen översätter dem (`errors.*`). Databasen sparar aldrig översatt text – systemhändelser sparas som typ + data och blir text i appen.
