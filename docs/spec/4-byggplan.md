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
Status kontrollerad mot `supabase/migrations/` 2026-12-21.

**Klart**
- [x] **Kontrollera passkey-stödet i Supabase Auth** – kontrollerat 2026-12-21: passkeys finns men är märkta BETA i Supabase. Magic Link + OAuth tills vidare (avsnitt 7).
- [x] **Regioner som data** (`0001`): `regions` (`code`, `short_code`, `relay_url`, `is_active`), `region_config` (en rad per projekt), `current_region()`, `current_origin()`, `all_regions()`. `organizations.data_region` med FK mot `regions` och trigger som kräver databasens region.
- [x] **`case_origin` i stället för `case_region`** (`0003`): inkorgens nyckel är `(user_id, case_origin, case_id)`. Kvar: samma på `user_task_load` när den byggs, och formatet mellan regionerna dokumenterat som öppet format (när relän byggs).
- [x] **Ärendemodellen i avsnitt 3** (`0002`–`0013`, inga gamla migrationer skrivs om längre – ändringar sker i nya migrationer):
  - [x] `cases` med träd (`parent_case_id`, `root_case_id`, `ancestor_ids`, `depth` max 6), `kind`, `access_mode`, `child_access_default`, `priority`, `start_date`, `remaining_minutes`. Inga FK mot `auth.users` på ärendetabellerna.
  - [x] Triggers: underärende ärver ägarorganisation och träd; projekt bara på toppnivå eller under projekt; flytt räknar om underträdet.
  - [x] `case_access_exclusions` + färdigräknad `case_access`, `has_case_access` i alla policies. Bara ägare ändrar åtkomstläge, flytt, deltagare och urklickning.
  - [x] Inkorg: en rad per direkt inblandning, JOIN-fri, med sökväg (`path_ids`/`path_titles`) för projektvyn.
  - [x] Händelser (`case_events`), trådämnen, redigera/ta bort med historik, anmäl inlägg, `audit_log`.
  - [x] pgTAP-tester per policy för det som är byggt (`supabase/tests/`, körs med `pnpm db:check`).
- [x] Migrationerna körs i EU-projektet (`eu-north-1`) med rad i `region_config`.
- [x] Steg 1 i byggplanen (inloggning, inkorg, skapa ärende, ärendesida) och delar av steg 2 (tråd, underärenden). Språk: svenska + engelska, standard per organisation.

**Personer och medlemskap (beslut 2026-12-27, 3.I) – i den här ordningen**
- [x] Namn (för- och efternamn) och foto under Inställningar (`0048`); fotot visas i Deltagare och tråden. Kvar: organisationen bredvid namnet där personer listas, foto i fler listor (planeringen, inkorgen).
- [x] Adress per medlemskap och inloggningsadress (`0050`): Inställningar → Mina adresser; påminnelse om privat adress; företagets adress tas bort från kontot när medlemskapet tas bort; notiser om ett företags ärenden går till adressen där. Kvar: egna mejl för att bekräfta extra adresser (Postmark) – tills dess läggs en ny adress till genom att byta inloggningsadress.
- [x] Inbjudan till organisation (som anställd) med godkännande (`0051`); personen byter inte själv egen organisation. Inbjudningslänk som bevis för adressen, rolländring och systemadmin bjuder in admin (`0052`). Kvar: inbjudningsmejl (Postmark) – skickar samma länk; företag som skapar sig själva (med Stripe).
- [x] Anställd i flera företag (`0053`): huvudarbetsgivare och licens väljs av personen; sekundär arbetsgivare utan planering eller med egen tid utöver huvudtiden.
- [x] Ärendets organisation (`0054`): välj vid nytt ärende (senast använda som standard), flytta ett huvudärende med hela trädet; ut ur ett företag bara av dess admin.
- [ ] Uppdrag som väg in hos kunden (4b): medlemskapet (inte anställd) skapas när uppdraget godkänns och följer dess period; adressen hos kunden anges i uppdraget; notis till personen. Samma uppdrag ger delad tid hos en sekundär arbetsgivare.
- [ ] Överlämning vid avslut: lista över pågående ärenden där personen är ansvarig eller ensam ägare, flytt per ärende, läget "avslutas", notis före slutdatum.
- [x] Personväljare med foto, egen organisation och etikett mot ärendets organisation (`0049`), i alla personval. Kvar: söka fram personer som ännu inte finns i listan (exakt e-post vid inbjudan).

**Nästa (beslut 2026-12-21, i den här ordningen)**
- [x] **Inbjudningar till ärenden** (`0014`, 3.G) – kvar: inbjudningsmejl (Postmark), begränsning av antal inbjudningar per timme, flytta ägarskap (3.D). Ursprunglig beskrivning: bjud in en person med e-post. Uppslaget e-post → användare görs i **en egen funktion**, så att den senare kan fråga den globala katalogen (`email_directory`, avsnitt 6) i stället för den egna regionens konton. Flytta ägarskap (3.D) byggs i samma veva.
- [x] **En enda leveransfunktion** (`0015`): all skrivning i andras inkorgar går via `deliver_inbox(users, cases, kind, payload)`, som delar mottagarna i lokala (tillämpas direkt med `apply_inbox`) och andra regioner (hoppas över tills utkorgen finns). Mottagare räknas fram från ärendets deltagare, aldrig från inkorgstabellen. Testet `10_deliver_inbox.sql` larmar om ny kod skriver förbi den.
- [ ] **Asynkront utskick i `apps/worker`** – kräver beslut om var workern körs (en Node-process som alltid är igång, t.ex. Fly.io, Railway eller en container i EU). Görs när lasttestet eller realtiden kräver det; då ändras bara `deliver_inbox` (lägger jobb i kön i stället för att tillämpa direkt). Ursprunglig beskrivning: (avsnitt 2 princip 2 och avsnitt 7): triggers behåller bara konsistens i samma transaktion + lägger jobb i kön (pg-boss). Andras inkorgsrader, lyft, `case_access`-omräkning, notiser och e-post flyttas från PL/pgSQL till `apps/worker`. **All leverans till en användares inkorg går genom en funktion (`deliver_to_user`)** – det är där regionsynken kopplas på senare: samma region → direkt, annan region → utkorg (text strippas). I dag skriver flera triggers direkt i `user_inbox_items` och hoppar över användare med konto i annan region (`inbox_on_participant`).
- [ ] **Regel tills dess:** inga nya direkta uppslag mot `auth.users` för namn eller e-post utöver de som finns (`case_people`, `open_reports`). Personer från andra regioner har inget konto här och blir annars "Okänd". Undantag (`0050`): ens **egen** inloggningsadress (`my_addresses`, `remove_address`, `notification_address` för mottagaren) – kontot ligger alltid i hemregionen.

- [x] **Fasta attribut i ärendevyn** (`0016`): ansvarig (måste ha åtkomst, eller kollega vald av ägare), deadline, tid kvar, prio, startdatum. Ansvarig fyller i idag + 2 arbetsdagar och 2 h om tomt; projekt får inga standardvärden.
- [x] **Filer** (`0017`): uppladdning, fillista, nedladdning, ta bort.
- [x] **Beskrivning** (Tiptap): rubrik, listor, checklista i tre kolumner – kryssruta | prio (skriv 1/2/3, blir färgad etikett; även Alt+1/2/3, Alt+0) | text, inklistrade skärmklipp → WebP → filer med källa `description`. Sparas 1 s efter sista ändringen; sista sparning vinner. Gäster läser bara. Rubrik "Checklista" (på användarens språk) och omsortering efter prio med klara sist. Kvar: bilder som tas bort ur texten ligger kvar i fillistan, realtid.
- [ ] Jobb som raderar filer med `marked_for_deletion_at` (och reservationer som aldrig blev klara) ur Storage – i workern eller som schemalagt jobb.
- [x] Röda dagar i `add_working_days` (`0030`, svensk kalender).

**Härdning (analys 2026-12-21)** – snabbhet, säkerhet och proffsighet före fler funktioner
- [x] **Inkorgen sorteras och bläddras i databasen** (`0021`): ett index per sorteringsordning (`idx_inbox_due`, `idx_inbox_activity`), 100 rader per sida; listvyn hämtar fler vid scroll, projektvyn hämtar alla sidor (grupperar per projekt). Mätt 2026-12-21 med 200 000 syntetiska rader: indexet används utan sorteringssteg, 3–8 ms per sida. Kvar: projektvyn bläddras per projekt när sammanställningen per underträd (`subtree_next_due`) räknas i workern; byt till nyckelbaserad bläddring (keyset) om sidorna blir djupa.
- [x] Tråden (`0023`, `0024`): `thread_page` hämtar 20 diskussioner/händelser åt gången med alla svar (RLS som förut), "Visa äldre diskussioner" för fler. Inlägg visas som färdiga element (`RichView`), editorn startar bara vid skrivande/redigering. Mätt 2026-12-21 med 5 000 diskussioner + 20 000 svar: 9–13 ms per sida i databasen (första versionen 400 ms – ett OR-villkor gav full genomläsning). Kvar: en diskussion med mycket många svar hämtar alla sina svar; fäll ihop äldre svar om det behövs.
- [ ] Lasttest med syntetisk data (t.ex. 100 000 ärenden, 10 000 användare, 1 miljon inlägg) med mål i siffror; körs om vid större ändringar.
- [x] **Säkerhetshuvuden** (2026-12-21): nosniff, X-Frame-Options DENY, Referrer-Policy, Permissions-Policy, COOP, HSTS (produktion), ingen X-Powered-By (`next.config.ts`). CSP med nonce per förfrågan i `src/proxy.ts`, **i rapportläge** (Report-Only → `/api/csp-report` loggar).
- [ ] **CSP skarp** – blockerad av förrenderingen: med `cacheComponents` byggs sidornas skal vid bygget och får ingen nonce (kontrollerat med `next start`: 19 skript, 0 med nonce). Att slå på kräver att HTML-skalet renderas per förfrågan (stäng av `cacheComponents`/förrendering för sidorna) – ett arkitekturbeslut om lite längre svarstid mot starkare skydd. Sätt sedan `CSP_ENFORCE=1`.
- [x] **Begränsning av inbjudningar** (`0025`): alla försök 30/timme/person (`note_invite_attempt`, även misslyckade), lyckade 50/timme i `invite_to_case`. Kvar: inloggningslänkarnas gräns ställs i Supabase Auth (Rate Limits i dashboarden) – kontrollera inför pilot.
- [x] **Bevakning av beroenden**: `.github/dependabot.yml` (veckovis), `pnpm audit --prod` utan anmärkningar 2026-12-21. Kom ihåg att slå på Dependabot alerts i GitHub-repots inställningar.
- [x] **Sentry** (2026-12-21, EU-region): webbläsare, server och proxy (`instrumentation*.ts`, `global-error.tsx`). Integritet (`lib/sentry-options.ts`): ingen sessionsinspelning, inga personuppgifter, inga cookies/headers/förfrågningsdata/IP, användare bara som id. Kvar: källkartor (source maps) med auth-token när vi driftsätter, så felen pekar på rätt kodrad; Sentry i workern när den byggs.
- Bildkomprimeringen körs utan web worker (biblioteket hämtar annars sitt skript från ett publikt CDN).
- [x] **Behörighetsmatris** (2026-12-21): `18_access_matrix.sql` – ett realistiskt ärende med sju personer (ägare, deltagare, gäst, urklickad, kollega utan del, org-admin, annan organisation, anonym): exakt vad var och en ser och 10 försök som ska misslyckas. `17_privileges.sql` vaktar hela schemat: RLS på alla tabeller, inget för anon, ingen TRUNCATE, fast search_path, triggerfunktioner stängda, och **låsta listor** över skrivbara tabeller och SECURITY DEFINER-funktioner (en ny måste läggas till där – och få egna tester). `0026` stängde det kartläggningen hittade: TRUNCATE/TRIGGER/REFERENCES för klienter, funktioner körbara av anon, fyra funktioner utan search_path.
- [x] **CI på GitHub** (2026-12-21, `.github/workflows/ci.yml`): vid varje push och pull request körs typkontroll, lint och bygge av webben, och en tom lokal Supabase byggs med alla migrationer från noll + alla pgTAP-tester. Inga hemligheter behövs. Fångade direkt att databasen inte gick att bygga från noll (0005/0006 rättade). **Krav på varje ny miljö** (testmiljö, US-projekt, självhostning): Data API-inställningen *auto expose new tables* ska vara avstängd, precis som i vårt projekt – migrationerna ger tabellrättigheter uttryckligen (`supabase/config.jsonc`).
- [ ] **Separata miljöer (utveckling/test/skarp) – beslut 2026-12-21: väntar till version 1.0** medan funktionerna fortfarande uppfinns. Tills dess skyddar `pnpm db:check` (provkör och ångrar) och databasen innehåller bara testdata. Måste vara klart **innan första användare utöver produktägaren lägger in riktig data** (senast inför piloten); den skarpa miljön med betalplan för backup/PITR.
- [ ] Före första pilotkund: extern säkerhetsgranskning (penetrationstest), virusskanning av filer, tvåstegsinloggning/passkeys.

**Kvar av ärendemodellen**
- [ ] Sammanställning per underträd på inkorgsraden (`subtree_total`/`_done`/`_waiting`/`_overdue`/`_next_due` finns som kolumner men räknas inte än). Räkna inkrementellt (+1/−1 per status) i workern i stället för att räkna om hela underträdet.
- [ ] `project_settings` (fältinställningar) och `case_external_links` (GitHub).
- [ ] `user_task_load` och kapacitet från ärenden med ansvarig (tidpooler ingår som ärenden).
- [x] **Resursplanering del 1 – tillgänglighet** (2026-12-25, `0030`, `/planning`, beslut i 3.H): schema som cykel 1–12 veckor, svenska helgdagar 2020–2050, organisationens och personens lediga dagar, översikt sex veckor framåt med tillgänglig och effektiv tid. Betalfunktion med 30 dagars provperiod per organisation, spärren i databasen. Prövat mot riktiga databasen (gratis → spärrad, provperiod → schema, semester och helgdagar räknas rätt).
- [x] **Resursplanering del 2 – egen organisation, uppdrag och belastning** (2026-12-25, `0031`, beslut i 3.H): så sent som möjligt före deadline (`scheduleAsLateAsPossible`), egen organisation/kunder, uppdrag med förslag och godkännande, tid per del (uppdrag + övrig tid), belastning med överbokning, Team-kortet personer × veckor, admin planerar en medlem (`?user=`), kundens vy av en konsult (`?user=&org=`). Prövat mot riktiga databasen (kunden ser bara sin tid och sina ärenden utan titel, nekas helheten).
- [ ] Resursplanering del 3: veckokapacitetsmätaren i inkorgen (3.E), notis när ett uppdrag föreslås eller ändras, projektkoll (3.H.5), Stripe för att sätta planen, ändra fokusfaktor i inställningarna. Team-kortet hämtar två anrop per person – samla till ett anrop när team blir stora.
- [ ] **Tidpooler (3.H.4) – efter första pilotfeedbacken:** `cases.is_time_pool` (unikt index per projekt + ansvarig), trigger som låser deadline till projektets, pooler undantas från projektets sammanställning, frågan "ta från poolen?" i UI.
- [x] **Realtid** (2026-12-22, `0027`, `packages/shared/src/live.ts`, `apps/web/src/lib/live.ts`): privat Broadcast på `case:{id}` (delar: case, thread, people, files, subcases) och `user:{id}` (inbox). Databasen skickar bara en knuff – *vilken del* som ändrats, aldrig innehåll – och appen hämtar om delen genom RLS, så realtiden kan aldrig visa något man inte redan får läsa. Vem som får lyssna: RLS på `realtime.messages` via `can_listen` (samma som läsrätten; raden `live:` i `18_access_matrix.sql`); ingen skrivpolicy, så klienter kan inte skicka. Högst en knuff per kanal och del per transaktion. Prövat mot riktiga Realtime: knuffen kom på ~0,65 s, utomstående nekades. Beskrivningen tar emot andras sparade text när man inte själv skriver (en skribent åt gången tills samtidig redigering). Kvar: rapporträknaren för admin, och att workern tar över utskicket när den finns.
- [x] **Notiser via e-post** (2026-12-25, `0028`, `apps/worker`, beslut i 3.A): utkorg → en rad per mottagare → samlat mejl efter 10 min / dagligen kl. 07 / av; läst i appen stryker det som väntar. Prövat mot riktiga databasen med tillfälliga användare (mejl till den som inte läst, inget till den som läst, inget två gånger). Kvar: **Postmark + sändardomän** (väntar på namn och domän, avsnitt 5), drift av workern (beslut, se ovan), egen databasroll för workern i stället för `postgres`, tidszon per person för dagligt mejl, svar via e-post (e-postbryggan, steg 3).
- [x] **Sök** (2026-12-25, `0029`, `/search`, sökfält i sidhuvudet, `/` för att söka): rubriker, beskrivningar och inlägg (aktuell text, inte borttagna) i ärenden man har åtkomst till; privata inlägg bara för dem de skickats till. `simple` + prefix för alla språk, trigram för delord i rubriker ("plan" → "Projektplan"). Mätt 2026-12-25 med 20 000 ärenden och 200 000 inlägg: 5–30 ms i databasen även för den som har åtkomst till alla ärenden (med RLS först: 3,7 s – därför tillämpar sökfunktionerna läsreglerna själva, kontrollerat i åtkomstmatrisen). Kvar: sök i filnamn, hoppa till rätt inlägg i tråden (i dag öppnas ärendet), "visa fler" utöver 20 ärenden/30 inlägg, ordstammar per språk om prefix inte räcker.
- [ ] `post_message` med tom mottagarlista (`p_visible = {}`) blir ett inlägg som ingen annan ser; appen skickar `null` för "alla". Låt databasen neka tom lista (`invalid`).
- Obs: `service_role` har inga tabellrättigheter i vårt projekt (auto expose avstängt). Workern och annan serverkod behöver uttryckliga `grant` när den byggs.
- [ ] Gästregler: gäster får inte skapa ärenden i ägarorganisationen; domänspärren räknar gäster; gästers uppladdningar mot ägarens kvot.
- [ ] Revisionslogg (append-only) även för ändringar av åtkomst, deltagare, ägare, `access_mode` och undantag (`audit_log` finns och används för inlägg).
- [ ] För-inkorg (3.A): tabell för väntande poster (källa, avsändare, verifieringsresultat, metadata, utgångsdatum), godkännandelistor per användare och organisation (adress/domän), blocklista, flöde för godkänn/godkänn alltid/skräp. Används av e-postbryggan i v1; samma tabell tar senare emot tilldelningar från andra system.
- [ ] Lasttest (avsnitt 7): ärende med 500 deltagare och projektträd med 6 nivåer/2 000 ärenden – inlägg ska kännas omedelbart, inkorg < 10 ms.
- [ ] **Språk i e-post** (beslut 2026-12-21: UI på flera språk): inloggningsmejlet kommer från Supabase Auths mall och finns bara på ett språk. När e-postbryggan byggs skickas all e-post från `apps/worker` via Postmark med mall per språk; externa utan konto får organisationens språk (`organizations.locale`, finns sedan 0013).
- [ ] **Nödåtkomst** (3.D) – först när en kund kräver det: orsak, tidsgräns, logg, avisering till ägare och deltagare, ev. två administratörer.

**När USA ska öppnas** (först när en betalande kund kräver det – avsnitt 6, "Driftläge"):
- [ ] **Regionstest:** skapa ett andra Supabase-projekt (`us-east-1`) och verifiera att en token från EU godtas där – se avsnitt 6, "Inloggning över regioner".
  - [ ] Importera samma JWT-signeringsnyckel i båda projekten.
  - [ ] Logga in i EU, anropa US-projektet med samma access token: PostgREST (`select` med RLS), Storage (ladda upp/läs fil) och Realtime (privat Broadcast-kanal med Realtime Authorization).
  - [ ] Kontrollera att `auth.uid()` i US ger användarens id.
  - [ ] Fungerar det inte: designa token-utbyte via en endpoint i Next.js/`apps/worker` och uppdatera avsnitt 6.
- [ ] **Global katalog** (avsnitt 6): `user_directory` och `email_directory`, replikerade till alla regioner. Inbjudningarnas e-postuppslag och namn på personer i andra regioner går via katalogen.
- [ ] **Luckor med flera regioner** (avsnitt 6):
  - [ ] `case_title` och `path_titles` strippas vid leverans till annan region; klienten hämtar titel och sökväg från ärendets region.
  - [ ] Effektiv kapacitet per dag synkas från hemregionen till organisationernas regioner för planeringsvyn – bara minuter, aldrig orsak.
  - [ ] Sök över regioner: parallella sökanrop per region, sammanslagning i klienten.
  - [ ] Organisationens standardspråk (`my_locale`) ser bara organisationer i hemregionen – synka språket med medlemskapet.
- [ ] Bygg regionrelän i `apps/worker` (Node, schemalagt jobb i pg-boss) med utkastet `docs/arkiv/region-relay.ts` och `docs/arkiv/0002_multi_region.sql` (utkorg, `apply_region_message`) som underlag. Verifiera att inkorgen uppdateras över regioner.
- [ ] Driftsätt US-projektet enligt "Driftsättning per region" (avsnitt 6) och testa med två användare i olika regioner.
