> Del av specen. Översikt, stack och konventioner finns i [CLAUDE.md](../../CLAUDE.md). Hänvisningar som "avsnitt 3.H" pekar på filen med samma nummer i den här mappen.

## 3. Funktioner

### A. Global inkorg (`/inbox`)
- Listvyn läser **endast** `user_inbox_items` (inga JOINs). Mål < 10 ms.
- Filterbrickor per identitet (t.ex. `Alla jobb`, `Privat`, `Kund A`); kapacitetsmätaren räknas om när filter ändras.
- Varje inkorgsrad har en identitet (`user_inbox_items.identity_id`, som användaren själv kan byta). Identiteten styr vilket namn/vilken adress som **visas** för mottagarna och vart deras svar hamnar – inte den tekniska avsändaradressen (se 3.G). Ärendet sparar bara adressen personen bjöds in på (`case_participants.notify_email`). Se avsnitt 6.
- Inkorgsstatus är per person: `E` sätter `inbox_state = 'done'` bara för mig.
- Kortkommandon: `J`/`K`, `Enter`, `E`, `C`, `Cmd/Ctrl+Enter`.

**Vilka rader finns**
- **En rad per ärende jag är direkt inblandad i** (ägare, deltagare, gäst eller ansvarig) – vanliga ärenden, projekt och delprojekt behandlas lika.
- Ärenden jag bara har *ärvd* åtkomst till (eller ser för att jag äger något överordnat) får ingen rad. De syns i det överordnade ärendets lista över underärenden.
- Exempel skola: eleven har två rader (Läxa 1 och sin inlämning); läraren har en rad (Läxa 1).

**Lyft** = raden hamnar överst och blir oläst; arkiverad (`E`) kommer tillbaka (`inbox_state = 'inbox'`, `is_unread = true`, ny `last_activity_at`).
- Ny händelse i ett ärende (inlägg, statusändring, ny bilaga) från någon annan lyfter **bara de direkt inblandades rad för just det ärendet**.
- **Ingenting lyfts uppåt i trädet** – varken vanliga överordnade ärenden eller projekt. Ett projekt lyfts bara av aktivitet i själva projektet.
- Överordnade rader hålls aktuella genom att deras **sammanställning uppdateras utan lyft**. Deadline håller dem synliga (visas på raden, fångas av kapacitetsmätaren och veckofiltret).

**Sammanställning på raden** (uppdateras tyst av triggers)
- Antal underärenden per status i hela underträdet, t.ex. `12/25 klara · 3 väntar`, plus antal försenade.
- Närmaste deadline i underträdet.
- Mina återstående minuter.
- Fler mätvärden att följa (t.ex. ett eget fält som "inlämnad") bestäms senare; underlaget finns i datamodellen.

**Två vyer – samma rader** (växlas med knapp eller `V`; valet sparas)
- **Listvy – "vad är nytt?":** platt lista sorterad på **deadline** (beslut 2026-12-21): närmaste deadline överst, ärenden utan deadline sist, samma datum → senaste aktivitet först. Klick på kolumnrubriken "Senast" sorterar i stället på senaste aktivitet (gäller båda vyerna; valet sparas i webbläsaren). Kolumner till höger: deadline (röd när den passerat, gul i dag) och senaste aktivitet. Oläst markeras med blå prick. **Mina ärenden som standard** (beslut 2026-12-21): inkorgen visar bara ärenden där jag är ansvarig, eller som saknar ansvarig och där jag är ägare (så ett nytt ärende inte försvinner); kryssrutan "Visa alla" visar allt jag är med i (valet sparas i webbläsaren, gäller båda vyerna). Kolumnen "Tid kvar" visar min tid kvar när jag är ansvarig. Underärenden visas som egna rader med sökvägen som etikett (`Webbplats › Design ›`). Till för att beta av. **Täta rader** (beslut 2026-12-27) så att många ärenden får plats på en skärm. **Nytt ärende** skapas på en rad: rubrik, deadline och tid kvar (förifyllda med standardvärdena i dag + 2 arbetsdagar och 2 h, `new_case_defaults`), och organisation; Enter i vilket fält som helst skapar ärendet, Tab går till nästa fält. Datumet visas som förut, men datumväljaren är ett enda tabbstopp (inte dag, månad och år var för sig): mellanslag, pil ned eller klick fäller ut en kalender med veckonummer, där pilarna flyttar dag/vecka, Page up/down månad, Enter väljer och Escape stänger; med kalendern stängd skapar Enter ärendet (beslut 2026-12-28). Den som skapar ärendet blir ägare och – som standard – ansvarig. Varje ärende i listvyn visar organisationen det tillhör ("Privat" för den egna arbetsytan); i projektvyn står den bara på huvudärendet, eftersom underärenden alltid följer det (beslut 2026-12-28). **Filter på organisation** (beslut 2026-12-28): kolumnrubriken "Organisation" öppnar en lista med kryssrutor där man visar en eller flera organisationer (inga ikryssade = alla); gäller båda vyerna och valet sparas i webbläsaren.
- **Projektvy – "hur ligger jag till?"** (beslut 2026-12-21): ett **huvudärende** (ärende på toppnivå) likställs med ett projekt. Varje huvudärende blir ett träd; ärenden på nästa nivå dras in ett steg, och så vidare ned genom alla 6 nivåerna. Syskon och huvudärenden sorteras på närmaste deadline i sitt underträd (utan deadline sist, sedan senaste aktivitet), så en nära deadline djupt ned flyttar upp hela trädet. Ett ärende med underärenden (på vilken nivå som helst) visas som huvudärende: grå rubrikrad med fet text. Ett ensamt ärende utan underärenden är en vanlig rad. Aktiv rad: svagt blå med blå kant till vänster.
  - Där jag inte själv är med på en nivå (men på en nivå under) visas den nivån som grå mellanrubrik utan länk (som i sökvägen, 3.B), så att trädet hänger ihop.
- Oläst-status och `E` är desamma i båda vyerna – det är samma rader. `E` flyttar raden till fliken **Klara** (med Ångra), därifrån den kan flyttas tillbaka.
- Varje rad bär `root_case_id`, `root_title`, `path_ids` och `path_titles` (id och rubriker från huvudärendet till föräldern) så att båda vyerna läses JOIN-fritt. För ärenden i en annan region/ett annat system är rubrikerna `NULL` och hämtas därifrån (som `case_title`, se avsnitt 6); trädet bygger på id:n och fungerar ändå.
- `nearest_project_id` och `project_path` finns kvar på raden för filterbrickor per projekt (senare), som identiteterna.

**Inne i ett ärende, projekt eller delprojekt** visas *hela underträdet* (alla nivåer) som ett träd – alla underärenden jag har åtkomst till, oavsett roll och även med ärvd åtkomst. Saknar jag åtkomst till ett ärende i mitten hängs dess synliga underärenden på närmaste synliga ärende ovanför.

**För-inkorg** – ett gemensamt begrepp för allt som kommer in från okända avsändare (ersätter "karantän"). Samma funktion för alla vägar in: e-post till min inadress från okända, svar i ett ärende från ej verifierad avsändare (hamnar hos ärendets ägare), och senare tilldelningar från andra system (avsnitt 6 och 8).
- **Direkt till vanliga inkorgen:** min organisations domäner, avsändare jag redan arbetat med i ett ärende, adresser/domäner jag godkänt, domäner som organisationens administratör godkänt för alla.
- **Allt annat → för-inkorgen.** Val per rad: *Godkänn den här gången*, *Godkänn alltid* (adress, domän eller – för administratör – hela organisationen), *Skräp* (avsändaren blockeras och släpps inte in igen).
- **Verifiering först, godkännande sedan:** SPF/DKIM/DMARC respektive serversignatur kontrolleras innan godkännandelistan används. Ej verifierat kommer aldrig direkt in, oavsett lista.
- **Bara metadata tills godkänt:** innehåll från okända servrar hämtas inte automatiskt (skydd mot attacker och mot att avsändaren ser att jag tittat).
- **Inget viktigt får försvinna:** antalet visas tydligt, rader med nära deadline lyfts fram, deras tid visas separat i kapacitetsmätaren ("3 h väntar på godkännande").
- **Gränser:** max antal per avsändare; obehandlade rader rensas efter 30 dagar.
- **Avvisning är tyst:** blockerade avsändare får inget besked (bekräftar inte att adressen finns).
- **Godkännanden kan återkallas** av användaren och administratören.
- **AI (senare, när AI-principen i avsnitt 5 är beslutad):** bedömer (riktigt ärende/skräp/nätfiske), sammanfattar, föreslår (t.ex. "godkänn hela domänen") och upptäcker förväxlingsbara domäner. Regler: AI **föreslår, användaren bestämmer**; trolig skräp hamnar i en egen mapp och raderas aldrig tyst; AI kan **inte agera** (godkänna, blockera, hämta) – innehållet är data, inte instruktioner, eftersom för-inkorgen är just där angripare försöker lura systemet. Version 1 klarar sig med reglerna ovan.

**Notiser** (beslut 2026-12-25) – en knuff via e-post till den som inte är inne i appen; allt syns ändå i inkorgen.
- **Vad:** nytt inlägg i ett ärende där jag är med (ägare, ansvarig, deltagare, gäst), när någon gör mig ansvarig och när någon lägger till mig. Aldrig mina egna handlingar; privata inlägg bara till dem de skickas till; den som klickats ut eller saknar åtkomst får inget.
- **När:** var och en väljer under Inställningar – **samlat** (standard: ett mejl 10 minuter efter det första nya, med allt som hänt), **en gång per dag** (kl. 07, svensk tid tills tidszon per person finns) eller **av**.
- **Läst stoppar mejlet:** öppnar jag ärendet i appen innan mejlet gått stryks det som väntar för det ärendet.
- **Innehåll:** per ärende vad som hänt, de senaste fem inläggen (300 tecken var), länk till ärendet och till inställningarna; på mottagarens språk. Adressen är den identitet personen använder för ärendet, annars adressen hen bjöds in på.
- **Hur:** triggers skriver en rad i `notify_outbox` per händelse; `apps/worker` gör om den till en rad per mottagare (`notification_recipients` avgör vem, med åtkomstreglerna), väntar och skickar. Tills namn och domän är bestämda skrivs mejlen till en testinkorg (`apps/worker/.mail`); Postmark kopplas in i `mailer.ts`.

### B. Ärendevyn (`/cases/[id]`)
- Vänster 70 %: redigerbar rubrik, redigerbar beskrivning (`cases.description_json`, Tiptap, med checklista – se 3.E), **underärenden** (beslut 2026-12-21: platt tabell med de direkta underärendena – rubrik, ansvarig, deadline, tid kvar, status (ansvarigs namn via `subcase_assignees`, bara för underärenden man har åtkomst till) – öppna först efter närmaste deadline, klara sist; ett underärende med egna underärenden kan fällas ut och då listas allt under det platt med sökvägen som etikett, inte som djupare träd), tråd (`case_events`), Tiptap-svarsruta.
- **Tråd: ämnen och svar** (beslut 2026-12-21, som Facebook/Azure DevOps):
  - Ett inlägg på toppnivå är ett **ämne**; svar läggs under ämnet (`case_events.parent_event_id`). **En nivå** – inga svar på svar.
  - **Senaste aktivitet överst:** ett nytt svar flyttar upp ämnet. Rutan för en ny diskussion ligger överst; varje ämne har en egen Svara-ruta. Svaren under ett ämne visas äldst först. Bara inlägg och svar styr ordningen, inte löst/öppnat.
  - **Svar ärver ämnets synlighet** (+ ämnets författare) – ett privat ämne förblir privat.
  - **Markera som löst / öppna igen** (ämnets författare eller den som får bidra, inte gäster). Lösta ämnen fälls ihop. Ett nytt svar öppnar ämnet igen.
  - **Gör till underärende:** skapar ett underärende under ärendet med ämnets text som första händelse (`topic_origin`), länkar åt båda hållen och markerar ämnet som löst. Tumregel: ämne = diskussion, underärende = något som behöver ansvarig, deadline eller status. Privata ämnen kan inte göras om.
  - Sammanställningen per ämne ligger i `case_topics` (antal svar, senaste aktivitet, löst, omgjort). Löst/öppnat/omgjort skrivs också som händelser i ämnet, så historiken syns; de lyfter inte inkorgen.
  - E-postbryggan (steg 3): svarsadressen pekar på ämnet, så den som svarar via e-post hamnar i rätt ämne.
  - **@-omnämnanden** (beslut 2026-12-28, `0068`): skriver man @ i ett inlägg eller svar visas ärendets deltagare (inte en själv); pilarna väljer, Enter, Tab eller klick lägger in namnet. Namnet visas markerat i texten och öppnar personkortet. Den som nämns – och kan läsa inlägget, alltså inte vid ett privat inlägg till andra – får ärendet lyft i inkorgen med ett @ framför rubriken och ser det även under "mina ärenden" tills raden markeras klar. Ett namn som läggs till vid redigering räknas också. Ett omnämnande ger aldrig åtkomst; den som inte är deltagare kan inte nämnas. E-postnotisen är den vanliga för nytt inlägg.
- **Redigera och ta bort inlägg** (beslut 2026-12-21):
  - Författaren kan redigera och ta bort sina egna inlägg (ämnen och svar), utan tidsgräns. Organisationens administratör kan ta bort andras inlägg – i ärenden hen själv har åtkomst till.
  - Alla som ser inlägget ser **(redigerad)** resp. **"Inlägget togs bort av X"** med tidpunkt. Redigering lyfter inte inkorgen.
  - **Historik:** varje tidigare version sparas (`case_event_revisions`). Ändras inlägget inom **15 minuter** (fri rättningstid) ser bara författaren och administratören den tidigare versionen; efter det ser alla som ser inlägget historiken.
  - **Radera permanent:** bara administratören, med angiven orsak – texten tas bort även ur historiken och ur kopior (`topic_origin`), och åtgärden skrivs i `audit_log`. Används för t.ex. felaktigt delade personuppgifter.
- **Anmäl inlägg** (beslut 2026-12-21): den som ser ett inlägg (utom sitt eget) kan anmäla det med en orsak (`event_reports`). Administratören i ärendets ägarorganisation får då se **just det inlägget, inte ärendet**, under *Anmälningar* (syns i sidhuvudet när något väntar), och kan ta bort det, radera det permanent eller avvisa anmälan. Allt loggas i `audit_log`. När anmälan är hanterad har administratören ingen åtkomst längre. Den som anmäler ser att inlägget är anmält; andra deltagare ser inte vem som anmält.
- Höger 30 %: status (`open`/`waiting`/`resolved`/`closed`), ägare, ansvarig, deltagare, synlighet för underärenden, GitHub-kort, projektfält, filer (flyttade hit 2026-12-21).
- Sökväg (breadcrumb) överst: `Projekt X › Delprojekt Y › Ärendet`. Överordnade ärenden jag saknar åtkomst till visas bara med rubrik, utan länk till innehåll.
- Projekt (`kind = 'project'`) öppnas som standard i en list-/tavelvy över underärendena; tråd och dokument ligger på egna flikar. Samma data, annan presentation.
- Skapa underärende: skriv rubrik + Enter – inget formulär.
- Skärmklipp via Ctrl/Cmd+V: komprimera till WebP → ladda upp till Storage-bucket `files` under `{owner_org_id}/files/{uuid}.webp` → rad i `stored_files` + `case_attachments` → i `content_json` sparas endast relativ sökväg:
  ```json
  { "type": "image", "attrs": { "src": "org_123/files/8f9a2b.webp", "alt": "Skärmklipp" } }
  ```

### C. Ärendeträd & huvudärenden
**Allt är ärenden i ett träd.** Det ersätter tre specialbegrepp från ursprungsspecen:

| Tidigare | Nu |
|---|---|
| Deluppgift (`case_tasks`) | Underärende med ansvarig, `due_date` och `remaining_minutes` |
| Batch (`batch_id`) | En knapp i UI som skapar underärenden (se nedan) – inget i datamodellen |
| Projekt (`projects`) | Huvudärende = ärende med underärenden (`0043`; ingen egen typ) |

**Datamodell på `cases`**
- `parent_case_id` – överordnat ärende (NULL = toppnivå).
- `root_case_id`, `ancestor_ids uuid[]` (GIN-index), `depth` – denormaliserat så att åtkomst och aggregat inte kräver rekursiva frågor. Max djup 6.
- `kind` – bara `'case'` sedan `0043` (kvar för bakåtkompatibilitet).
- `description_json` – redigerbar beskrivning (Tiptap), inkl. checklista, bilder (storlek ändras genom att dra i hörnet) och tabeller (▦ i verktygsraden; lägg till/ta bort rader och kolumner, kolumnbredd dras med musen).
- `remaining_minutes` – återstående tid för ansvarig (används av kapacitetsmätaren).
- `access_mode` och `child_access_default` – se 3.D.
- Ett underärende har alltid samma `owner_org_id` (och därmed region) som sitt överordnade ärende. Ett helt träd ligger i en region.
- Flytt av ärende i trädet: räkna om `root_case_id`/`ancestor_ids`/`depth` och åtkomst för hela underträdet i samma transaktion.

**Huvudärenden – inget separat projektbegrepp (beslut 2026-12-26, `0043`)**
- Ett ärende med underärenden är ett **huvudärende**; "projekt" är bara ett vardagsord för det (t.ex. "+ Nytt projekt" i teamplaneringen). Det finns ingen projektflagga att välja: ett ärende blir huvudärende när det får sitt första underärende. `cases.kind` finns kvar men tillåter bara `'case'`; tidigare projekt gjordes om till vanliga ärenden utan att något data gick förlorat.
- Ett huvudärende är ett ärende som alla andra: ägare, deltagare, tråd, dokument/bilagor, samma statusar – och **egen tid kvar**. Egen tid och underärendenas tid räknas var för sig i planeringen. För att samma arbete inte ska skrivas in två gånger visar huvudärendet en rad under Tid kvar: "Underärenden: Y h" (öppna underärenden jag ser).
- **Deadline** (beslut 2026-12-26, `0047`): ett underärende får aldrig ha senare deadline än ärendet ovanför (om det har en). Kontrolleras när deadline sätts eller ändras och när ett ärende flyttas i trädet. Ett huvudärendes deadline kan inte flyttas före ett underärendes – underärendet flyttas först. Standarddeadline för en ny ansvarig (idag + 2 vardagar) blir högst huvudärendets. Ärenden som redan bröt mot regeln ändrades inte.
- Ärenden får ligga var som helst i trädet (max 6 nivåer).
- Teamplaneringen grupperar arbetet per **översta ärendet** i varje träd som har underärenden; ensamma ärenden hamnar under "Övriga ärenden". Inkorgens `nearest_project_id` är närmaste ärende ovanför (föräldern).
- Fältinställningarna ligger i tabellen `project_settings` (en rad per ärende som har egna fält; namnet är kvar från tidigare): `field_schema`, senare `enabled_standard_fields`, `enable_test_module`. De ligger inte på `cases`, som hålls smal. Värden i `cases.custom_fields`, validerade server-side.
  - **Egna fält (beslut 2026-12-26, `0042`/`0043`):** läggs på vilket ärende som helst och gäller **ärendet självt och alla ärenden under det**; ett underärende visar ärvda fält skrivskyddat och kan lägga till egna. Inget eget kort: fälten ställs in bakom **kugghjulet i Detaljer-kortets rubrikrad** (bara för ärendets ägare och organisationens admin; också på teamplaneringens ärendesida). Där läggs fält till, döps om, tas bort, **flyttas upp/ned** (ordningen är den som visas i Detaljer) och får ett **standardvärde** (`0044`): nya ärenden under ärendet får standardvärdena när de skapas, befintliga ändras inte. Standardvärdet kontrolleras som ett värde (en person måste ha åtkomst till ärendet). Typerna text, tal (med valfri enhet), datum, ja/nej, val ur lista och person (måste ha åtkomst till ärendet). Fält läggs till, döps om och tas bort av ärendets ägare och organisationens admin (också från teamplaneringen). Varje fält har en fast nyckel (`f_` + hex), så att byta namn behåller värdena; typen kan inte ändras. Tas ett fält bort ligger värdena kvar i `custom_fields` men visas inte. Värden sätts en i taget via `set_case_field` av den som får bidra i ärendet; `custom_fields` är inte skrivbar direkt. Bara Growth, Scale och Enterprise (spärr nu): på andra planer visas inga fält och inga kan läggas till. Upp till 50 fält per ärende.
- Testmodulen (`test_cases`, `test_runs`) pekar på ett ärende (i praktiken ett huvudärende) i stället för `projects`.

**Fasta attribut på `cases`**
Tumregel: ett attribut blir fast kolumn bara om (1) databasen måste sortera, filtrera, indexera eller räkna på det, (2) behörigheten bygger på det, (3) det synkas mellan regioner/system eller (4) en affärsregel kontrolleras server-side. Allt annat läggs i `description_json`, `custom_fields` (schema från projektet), underärenden eller händelser. Nya kolumner läggs till när piloten visar att de behövs.

| Grupp | Kolumner (version 1) |
|---|---|
| Identitet och träd | `id`, `owner_org_id`, `parent_case_id`, `root_case_id`, `ancestor_ids`, `depth`, `kind` |
| Innehåll | `title`, `description_json` |
| Arbetsflöde | `status`, `assignee_id`, `due_date`, `start_date`, `remaining_minutes`, `priority` |
| Åtkomst | `access_mode`, `child_access_default` |
| Planering | `is_time_pool` (läggs till med tidpoolerna, efter första pilotfeedbacken) |
| Livscykel | `created_by`, `created_at`, `updated_at`, `closed_at` |
| Övrigt | `custom_fields` (jsonb) |

- **`priority`** använder samma skala som checklistan: `1 | 2 | 3 | null` (1 = viktigast). Ett begrepp för prio i hela produkten.
- **Kopplingar till andra system** ligger i `case_external_links (case_id, system, external_id, url, status, …)`, inte i kolumner på `cases`. GitHub är en rad (`system = 'github'`); Jira, Azure DevOps m.fl. blir nya rader, inte nya kolumner.
- `archive_hash` och övriga arkivfält läggs till i arkivsteget.
- **Svårt att ändra senare – ska vara rätt nu:** trädet, id:n, åtkomstmodellen, betydelsen av sparade händelsetyper och formatet mellan regioner/system. Det öppna API:et kallas **beta till efter piloten** så att kolumner fortfarande kan döpas om eller tas bort.

**Knappen "Skapa ett underärende per person"** (ersätter batch)
Väljer en grupp (`groups`) eller lista med personer och:
1. lägger till dem som deltagare på det aktuella ärendet,
2. skapar ett underärende per person med personen som **ägare** och `access_mode = 'owners'`.

Exempel skola: läraren skapar "Läxa 1" (läge Alla), bifogar PDF:en och trycker på knappen för klassen. Varje elev ser Läxa 1 och sitt eget underärende; klasskamraternas underärenden syns inte. Läraren ser alla eftersom ägare ovanför alltid ser underärenden.

### D. Åtkomst & synlighet

- **Systemadmin och admin i egna organisationen** (beslut 2026-12-26, `0040`):
  - **Systemadmin** är den som ansvarar för systemet (i praktiken en person) – en egen roll, skild från organisationernas roller, som bara sätts direkt i databasen (`pnpm sysadmin:grant`), aldrig i appen. Systemadmin skapar organisationer, sätter plan, ett avtalat pris per användare när det avviker från listpriset (tabellen `org_billing`, bara systemadmin) och vem som är organisationens admin (sidan `/admin`). Allt hamnar i organisationens logg. Systemadmin ser aldrig organisationernas ärenden. **Support** (åtkomst till en kunds organisation med kundens godkännande, loggat) byggs senare.
  - **Admin bara i egna organisationen:** i en företagsorganisation kan man bara vara ägare eller admin om den är ens egen organisation (där ens tid planeras). Blir man admin och saknar egen organisation (eller har bara sin privata arbetsyta) blir den ens egen; har man en annan egen organisation nekas det, och man kan inte byta egen organisation medan man är admin. **Demoorganisationer** (`is_demo`, sätts av systemadmin) är undantagna – där administrerar systemadmin utan att höra till dem. Befintliga medlemskap ändrades inte; regeln gäller varje ändring.
**Roller på ett ärende** (`case_participants.role`)
- **Ägare** (`owner`) – får ändra synlighet, lägga till/ta bort deltagare och klicka ur personer. Rollen gäller ärendet, inte datan: `owner_org_id` äger fortfarande datan (en elev som äger sitt underärende äger inte skolans data).
- **Deltagare** (`participant`) och **gäst** (`guest`).
- **Ansvarig** (`cases.assignee_id`) – blir automatiskt deltagare. Kan inte ändra synlighet. Används när en extern part eller kollega får en uppgift i ett ärende den inte ska styra.

**Vem ser ett ärende?** En person har åtkomst om något av följande gäller:
1. personen är **direkt inblandad**: deltagare, gäst eller ansvarig i ärendet;
2. personen är **ägare av något överordnat ärende** – kan aldrig klickas ur;
3. personen har **åtkomst till det överordnade ärendet** och ärendets `access_mode` tillåter arv:
   - `inherit` (standard) – alla med åtkomst till det överordnade, utom de som klickats ur,
   - `org` – som `inherit`, men bara medlemmar i ägarorganisationen (externa får inte arv). I en privat arbetsyta betyder det i praktiken "bara jag" – UI ska säga det tydligt,
   - `owners` – inget arv; bara direkt inblandade och ägare ovanför.

Regeln gäller på varje nivå: den som klickas ur ett delprojekt försvinner från allt under det.

- **Klicka ur personer:** `case_access_exclusions (case_id, user_id)`. En lista över undantag, inte en frusen lista över vilka som har åtkomst – den som senare läggs till på det överordnade ärendet får automatiskt åtkomst. Regel 1 och 2 går före undantag.
- **Standard för nya underärenden:** `child_access_default` på det överordnade ärendet (standard `inherit`); kan ändras per underärende. Mallar kan sätta det (t.ex. skoluppgift → `owners`).
- **UI i klartext:** `Synlig för: alla i "Handla till helgen" utom Kalle`.
- **Färdigräknad åtkomst:** tabellen `case_access (user_id, case_id)` uppdateras av triggers när deltagare, ägare, `access_mode`, undantag eller trädet ändras. RLS (`is_case_participant` ersätts av `has_case_access`) blir en indexuppslagning. (Inkorgsrader styrs däremot av direkt inblandning, inte av `case_access` – se 3.A.)
- Med åtkomst till ett underärende men inte till det överordnade ser man bara det överordnade ärendets rubrik i sökvägen, inget innehåll.

**Administratörer läser inte allt** (beslut 2026-12-21). Ärenden kan vara lika känsliga som e-post, så en organisationsadministratör ser bara ärenden där hen själv har åtkomst enligt reglerna ovan. Organisationen kommer åt ett ärende på tre sätt, utan fri läsrätt:
1. **Anmäl inlägg** (3.B) – en deltagare släpper in administratören till just ett inlägg.
2. **Flytta ägarskap** – när någon slutar eller är borta länge kan administratören flytta ägarskapet för ärenden i organisationen till någon annan utan att läsa innehållet. Byggs tillsammans med inbjudningar och deltagarhantering.
3. **Nödåtkomst** (senare, när en kund kräver det) – administratören anger orsak, får tidsbegränsad åtkomst till ett ärende, allt loggas och ärendets ägare och deltagare får veta det. För större kunder: två administratörer måste godkänna.
Radering av en person (GDPR) kräver ingen läsning: personen anonymiseras, innehållet ligger kvar (`erase_user`).

**Enskilda privata inlägg** (`case_events.visible_to_user_ids`) finns kvar: `NULL` = alla med åtkomst, annars bara författaren + listade (🔒). Strukturen (underärenden med `owners`) löser det mesta; detta är för enstaka viskningar.

### E. Checklista & veckokapacitet
**Checklista** – innehåll i ett ärende, inte underärenden.
- Ligger i `cases.description_json` som Tiptap `TaskList`/`TaskItem` med kryssrutor.
- Prio per punkt: attribut `priority: 1 | 2 | 3 | null` på `TaskItem` (1 = viktigast, standard ingen). Checklistan visas i **tre kolumner** (beslut 2026-12-21): kryssruta | prio | text. I prio-kolumnen skriver man siffran och den blir en färgad etikett; `Alt+1/2/3` och `Alt+0` fungerar också från texten.
- **Rubrik och sortering** (beslut 2026-12-21, ersätter "sortering ändrar bara visningen"): ovanför checklistan visas rubriken "Checklista" på användarens språk (visas av appen, sparas inte i dokumentet). När man lämnar prio-fältet eller kryssar i en punkt sorteras listan om och den nya ordningen sparas: ej klara efter prio 1, 2, 3, sedan utan prio (ordningen inom varje grupp behålls); klara längst ned, senast avklarade först (utan datum sist). Klar punkt: hela raden nedtonad + texten överstruken + grön bock, ingen bakgrundsfärg. **Ny rad** (Enter eller när checklistan slås på) ärver inte prio och börjar i prio-fältet (markerat): 1–3 sätter prio och går vidare till texten; annat tecken börjar texten direkt (prio är frivillig). Markören följer med raden vid omsortering. **Avkryssningsdatum:** när en punkt kryssas i sparas tidpunkten (`checkedAt`, ISO) och **vem** (`checkedBy`, användar-id – namnet slås upp vid visning som i tråden, försvinner om kontot raderas). Visas efter texten: "21 dec. · Anna" på användarens språk (hela tiden vid hovring); tas bort när punkten kryssas ur.
- Påverkar inte inkorg eller kapacitet. Behöver en punkt ansvarig, deadline eller tid ska den vara ett underärende.
- Begränsning i v1: samtidig redigering = sista sparning vinner. Senare: Yjs eller punkter som egna rader (även om vi vill kunna söka på prio över ärenden).

**Veckokapacitet**
- Mätaren överst i inkorgen visar per ISO-vecka (Europe/Stockholm) min belastning mot min **effektiva kapacitet** enligt resursplaneringen (3.H). Röd vid överbokning; klick filtrerar inkorgen till veckan.
- Belastning = öppna ärenden (alla nivåer, inklusive tidpooler – de är ärenden) där jag är ansvarig och som har `due_date`. Kvarvarande tid läggs så sent som möjligt före deadline (3.H.3).
- Läser `user_task_load` i hemregionen (matas från ärenden med ansvarig i stället för `case_tasks`).

### F. Filer & lagring
- **Byggt i `0017` (beslut 2026-12-21):** privat bucket `files`, sökväg `{org_id}/files/{id}.{ext}`. Alla med åtkomst till ärendet får bifoga (även gäster), max **25 MB** per fil, organisationens kvot kontrolleras. Uppladdning: `begin_upload` reserverar sökvägen → klienten laddar upp → `finish_upload` kontrollerar att filen finns och visar den. Nedladdning via kortlivad signerad länk som alltid laddas ned (visas aldrig i webbläsaren). Ta bort: den som lade till eller ärendets ägare.
- **En fillista per ärende** (ärendevyn, ovanför tråden). Källa per bilaga: `case` (tillagd på ärendet), `description` (inklistrad i beskrivningen) eller `thread` (bilaga till inlägg, följer privata inlägg). Standard: bara `case` + `description`; kryssrutan "Visa även filer från tråden" visar resten. Ny fil på ärendet syns i tråden och lyfter inkorgen.
- **Bilagor i tråden** (beslut 2026-12-21): inläggen skrivs i samma editor som beskrivningen (`content_json` + ren text i `content_text` för sök, inkorg och e-post). Bilder som klistras in eller dras dit hamnar i texten (→ WebP); andra filer, eller via 📎, blir bilagor under inlägget. Redigering kan lägga till bilder. Markerad bild kan göras större/mindre genom att dra i hörnet (bredden sparas i dokumentet); gäller även beskrivningen. Filen laddas upp direkt men är reserverad för ärendet och syns för andra först när inlägget skickas; `post_message` sparar inlägget och bilagorna i ett steg. Inlägg med bara filer är tillåtna. Bilagan följer inläggets synlighet; tas inlägget bort märks filen för radering. Reservationer som aldrig skickas städas av samma jobb som raderade filer (att göra).
- Ej byggt: virussökning (risk med externa gäster), kvot per plan i stället för fast 25 MB.
- `stored_files` = en fysisk fil; `case_attachments` = pekare. Sista pekaren borta → `marked_for_deletion_at` (trigger); ett schemalagt jobb raderar.
- Bilagor i ärenden stängda > 90 dagar → kall lagring (`storage_tier = 'cold'`).
- Vid `closed`: `archive_hash` (SHA-256); Enterprise exporterar ZIP (PDF/A + `data.json` + `/bilagor/`) till `archive_webhook_url`.

### G. Integrationer
- **GitHub:** "Skapa GitHub Issue" → rad i `case_external_links` (`system = 'github'`, issue-nummer, url, status). Webhook med `X-GitHub-Delivery` som `external_event_id` (`ON CONFLICT DO NOTHING`), logga `github_event`, uppdatera status.
- **E-post – avsändare:** vi kan inte skicka från domäner vi inte kontrollerar (SPF/DKIM/DMARC stoppar det). Standard: `From: Erik Nordenberg via [Tjänsten] <noreply@vår-domän>` + `Reply-To: reply+{region}.{case_id}@vår-domän` + magic link. **Företagsplan:** kunden verifierar sin domän (DNS: SPF/DKIM-poster) och då skickas från deras egna adresser (`erik@kundA.se`). Egen sändardomän och dess rykte (uppvärmning, DMARC-rapporter) sköts från start.
- **E-post – gäster utan konto:** inbjudan via e-post skapar ett **vilande konto** (`auth.admin.inviteUserByEmail`, ingen inloggning krävs). Gästen deltar enbart via e-post: svarar, bifogar, får notiser. Kontot aktiveras när personen klickar på inloggningslänken – då finns hela historiken redan där. Vilande konton räknas inte som användarlicenser.
- **Inbjudan till ärende** (beslut 2026-12-21, byggt i `0014`): bara ärendets **ägare** bjuder in och tar bort. Rollen föreslås: kollega i ärendets organisation → deltagare, övriga → gäst; den som bjuder in kan ändra. Saknar adressen konto skapar servern ett **vilande konto** (utan mejl tills egen e-post via Postmark finns) och ärendet ligger direkt i personens inkorg; appen ber den som bjöd in att säga till personen. Uppslaget e-post → person görs i en enda funktion (`find_user_by_email`) som bara räknar verifierade identiteter och kontots egen adress, så att den senare kan fråga den globala katalogen (avsnitt 6). Tillägg och borttagning syns i tråden (lyfter inte inkorgen) och loggas i `audit_log`.
- **E-post – inkommande:** verifiera SPF/DKIM/DMARC och att avsändaren är deltagare – annars för-inkorgen (3.A, avsnitt 7); strippa citerad historik, ignorera `Auto-Submitted`, idempotens via Message-ID i `external_event_id`.
- **Öppet API:** all behörighet i RLS → Outlook-add-in / MCP-klienter kan använda samma API. Partnerintegrationer (Microsoft, Apple, Google): avsnitt 8.

### H. Resursplanering (`/planning`)
Ersätter kundernas projektplan i Excel: fördela tid i projekt så att deadlines nås utan att någon överbelastas. Ingen tidrapportering i v1.

**Betalfunktion** (beslut 2026-12-25): resursplaneringen ingår i de betalda planerna (Personal Plus, Growth, Scale, Enterprise) och kan provas gratis i 30 dagar, en gång per organisation (en administratör startar; för en privatperson den egna arbetsytan). Utan plan syns ingen planering – bara en hänvisning. Spärren sitter i databasen (`org_has_planning`). Betalning (Stripe) är inte byggd; planen sätts tills vidare för hand (`organizations.plan_tier`).

**Slå av och på** (beslut 2026-12-26, `0033`): ett personligt val under Inställningar (`user_preferences.planning_enabled`, standard på). Avslaget döljs planeringslänken, "Min tid" i inkorgen, de röda markeringarna och marginalen under deadline. Inget tas bort: schema, lediga dagar och uppdrag finns kvar, och den egna organisationens administratörer och kunder planerar fortfarande med dem.

**Egen organisation och kundorganisationer** (beslut 2026-12-25, ersätter "hemorganisation = den som betalar"; byggt i `0031`):
- Varje person har **en egen organisation**: arbetsgivaren eller den egna firman (för en frilans den privata arbetsytan). Personen väljer den; standard är ett betalande företag, annars den privata arbetsytan (`own_org`). Dess helgdagskalender och lediga dagar gäller. Personen själv och den egna organisationens administratörer ser och ändrar hela planeringen: schema, lediga dagar, alla uppdrag. Planeringen ingår om den egna organisationen har en betald plan eller provperiod.
- Alla andra organisationer personen tillhör är **kunder**. En kund ser bara personens tid i sitt eget uppdrag och sina egna ärenden i den tiden, aldrig andra kunder, hela schemat eller varför en dag saknar tid. Titlar visas bara för ärenden man får läsa.
- Admin i en organisation ser vilka medlemmar som har en annan egen organisation (så att ingen tyst kan dölja sin planering för arbetsgivaren).

**Uppdrag** (`engagements`): reserverar en del av en persons tid för en kund under en period (från–till eller tills vidare).
- Timmar per veckodag i en cykel på 1–12 veckor, som schemat. Delar av dagar fungerar: 4 h för en kund och 4 h för en annan samma dag.
- Föreslås av ena sidan (personen eller den egna organisationens admin – eller kundens admin) och **godkänns av den andra**. En ändring behöver godkännas igen. Båda sidor kan avsluta. Personens egen planering räknar godkända uppdrag och sådana personens sida föreslagit; kunden ser bara godkända.
- Ett uppdrag kräver att personen är medlem i kunden och att kunden inte är personens egen organisation. Två uppdrag med samma kund får inte överlappa.
- **Tiden per dag:** personens tillgängliga tid fördelas först på uppdragen (i den ordning de gjordes), resten är **övrig tid**. Kundens stängda dagar och helgdagar gäller bara uppdragets timmar (de blir övrig tid). Personens lediga dagar gäller allt. Vill uppdragen ha mer än dagen har visas en varning (`planning_time`).
- **Belastning:** ärenden i en kund med uppdrag planeras i uppdragets tid; alla andra (egna organisationen, privata, kunder utan uppdrag) i den övriga tiden. Varje del planeras så sent som möjligt (3.H.3) för sig. Slutar uppdraget före deadline blir resten överbokning.
- Betalning: kunden ser sin vy om kunden har planering; personen ser sin helhet om den egna organisationen har det.

**1. Tillgänglighet dag för dag** (byggt i `0030`, sidan `/planning`)
- **Schema som cykel:** 1–12 veckor som upprepas, timmar per veckodag och vecka (`work_cycles`, `work_cycle_days`) – deltid, varannan fredag ledig, rullande scheman. Vecka 1 börjar en vald måndag; cykeln räknas även bakåt. Inget schema = mån–fre 8 h.
- **Helgdagar:** `holidays (calendar_code, day, code)` + `organizations.holiday_calendar` (standard `SE`), beräknade 2020–2050. Julafton, midsommarafton och nyårsafton räknas som lediga. Namnen översätts i appen. Även standarddeadlines (idag + 2 arbetsdagar) hoppar nu över helgdagar.
- **Organisationens dagar** (`org_days_off`, admin): stängt, kortare dag, eller öppet som vanligt på en helgdag.
- **Personens dagar** (`user_days_off`): semester, sjuk, föräldraledig, tjänstledig, annat – hela dagen eller timmar kvar, med anteckning. Senare hämtas frånvaro från Outlook via Microsoft Graph (avsnitt 8).
- **Justera en dag** (beslut 2026-12-26, `0032`): klicka på en dag i Kommande veckor och skriv dagens timmar, uppåt (jobba över, 12 h) eller nedåt. Justeringen gäller exakt den dagen, går före schema, helgdag, organisationens dagar och ledighet, ligger kvar när schemat görs om och kan tas bort. Visas blå ("Justerad"). Samma behörighet som lediga dagar.
- **En dag** = cykelns timmar → 0 på helgdag om inte organisationen säger annat → högst organisationens dag → högst personens dag; en justering ersätter allt. `availability(person, från, till)` ger det dag för dag med orsak.

**2. Effektivitetsfaktor**
- `user_preferences.focus_factor`, standard 0,70 (Scrum focus factor). Ställs in av personen själv (inte av admin) i kortet Schema på planeringssidan i procent (10–100 %), med en ⓘ som förklarar vad den är, hur den används och ett exempel (beslut 2026-12-28).
- Effektiv kapacitet = tillgänglig tid × faktor. 40 h i kalendern → 28 h effektivt. UI visar båda talen.
- Alla uppskattningar (`remaining_minutes`, tidpooler) anges i **effektiva timmar**; faktorn används bara på kalendersidan.
- Senare ev. faktor per organisation (konsult hos flera kunder).

**3. Så sent som möjligt** (beslut 2026-12-25, ersätter utspridning mellan start och deadline; gäller alla ärenden)
- Ett ärendes kvarvarande tid läggs på **de sista dagarna och timmarna före deadline**: bakåt från `due_date` (deadlinedagen räknas med) i personens effektiva tid per dag. Lediga dagar får inget.
- Flera ärenden delar på samma tid: ärendet med senast deadline får de sista timmarna, nästa fyller bakåt från sin deadline i det som är kvar. Samma deadline: högst prio får den tidigare tiden (görs först).
- `cases.start_date` är tidigaste dag: inget läggs före det. Standard är dagen ärendet skapas (`0045`, beslut 2026-12-26), och startdatum visas alltid i Detaljer (ingen "Fler fält"-knapp). Det får aldrig ligga efter deadline: flyttas deadline före startdatum följer startdatum med.
- Räcker inte tiden mellan idag (eller startdatum) och deadline blir resten **överbokning** – rött. Ärenden vars deadline passerat är överbokning med hela sin kvarvarande tid.
- Ärenden utan deadline räknas inte in i kapaciteten (visas separat som "utan deadline").
- **Belastning visas som marginal per deadline** (beslut 2026-12-25, ersätter bokat per vecka, som var missvisande): för varje dag något har deadline = tillgänglig effektiv tid från idag till och med dagen − kvarvarande tid i alla ärenden med deadline senast den dagen. Minus = rött, "Fattas 5 h till fre 15 jan". Passerade deadlines räknas från idag. Räknas per del (varje uppdrag för sig, övrig tid för sig).
- **Privata ärenden planeras inte** (beslut 2026-12-27, `0066`): tid kvar på ett ärende i en privat arbetsyta har ingen tidsbank och räknas inte mot den egna organisationens tid – varken i min planering, i inkorgens marginal eller i teamplaneringen. Undantag: den som saknar företag, där den privata arbetsytan är den egna organisationen.
- **Ledig tid till ett datum** = det som är kvar före dagen när allt lagts så sent som möjligt – den minsta marginalen från dagen och framåt, så att nytt arbete aldrig tränger ut senare deadlines (startdatum räknas in). Svarar på "hinner jag ett nytt ärende med deadline X?". Teamvyn visar per person första deadline som inte hinns och ledig tid de närmaste två veckorna.
- **I inkorgen** (beslut 2026-12-25): ett ärende som inte hinns får röd bakgrund bakom tid kvar – utan siffra för det som fattas (beslut 2026-12-28: parentesen blev grötig; siffran finns kvar i hovringstexten). Det som fattas räknas **totalt fram till ärendets deadline** (marginalen den dagen), inte ärendets egen del (beslut 2026-12-26, `shortByDeadline`): fattas 4 h till 8 jan står det −4 på ärendet den 8 jan. Överst i inkorgen står den **lägsta marginalen, dagen och arbetsdagarna dit**: "Min tid: 2 h till godo fram till 31 dec (4 arbetsdagar)" eller "Fattas 2 h till 31 dec" (rött). Bara med planering i den egna organisationen.
- **I ärendet** står marginalen fram till ärendets deadline under deadlinefältet, i liten text: grönt "3 h till godo till deadline" eller rött "Fattas 2 h till deadline" (bara mina egna ärenden). Belastningen i planeringen visar datum, arbetsdagar kvar (dagar med tid från idag till och med deadline) och marginal. **Renare kort** (beslut 2026-12-28): överst lägsta marginalen (med dag och arbetsdagar kvar) och ledig tid de närmaste två veckorna; sedan personens rad ur teamplaneringen, i exakt samma format, en rad per del: varje kund med uppdrag och resten av tiden (med den egna organisationens namn). Raden visar saldot för varje vecka (grönt även när det finns tid till godo, rött när en deadline den veckan inte hinns), Kvar, Senare och Lägsta med dag; en totalrad när det finns flera delar. Raden fälls ut till projekt (timmar per vecka i deadlineveckan, rött med det som fattas inom parentes) och projekten till ärenden, som går att öppna (`0070`–`0071` ger organisationens och projektets namn); förklaringen längst ned.
- **Hela timmar** (beslut 2026-12-25, justerat 2026-12-26): marginaler, det som saknas och ledig tid visas i hela timmar. Det som fattas avrundas till närmaste timme men minst 1 h; det som finns till godo avrundas nedåt, så att siffran aldrig lovar tid som inte finns. Sammanfattningen säger "Fattas totalt 4 h till 8 jan"; i ärendet står "Fattas 4 h till deadline". Uppskattningarna (tid kvar) visas som de är inskrivna.
- Uträkningen: `scheduleAsLateAsPossible` och `deadlineMargins` i `packages/shared/src/planning.ts`, samma i webb, app och worker.

**4. Tidpooler** – reserverad tid per person i ett projekt
> **Byggs efter första pilotfeedbacken**, när Excel-kunden använt tillgänglighet, faktor, utspridning och planeringsvy några veckor och vi vet att pooler behövs. Designen nedan står fast; kolumnen `is_time_pool`, indexet och deadlinetriggern läggs till då.

En tidpool **är ett ärende** (allt är ett ärende) med flaggan `cases.is_time_pool = true`. Det ger Anna ett eget arbetsutrymme för projektet: checklista över det hon ser är kvar, anteckningar, bilagor och tråd.
- **Placering:** underärende direkt under projektet (`kind = 'project'`), med personen som ansvarig. En pool per (projekt, person) – unikt index på `(parent_case_id, assignee_id) WHERE is_time_pool`.
- **Deadline låst till projektets:** trigger håller poolens `due_date` = projektets `due_date` och följer med när projektets deadline ändras. Kan inte ändras i poolen. Pool i delprojekt följer delprojektets deadline.
- **Kapacitet:** räknas som vilket ärende som helst – `remaining_minutes` läggs så sent som möjligt före deadline.
- **Skapas i planeringen:** "Anna ska lägga 20 h i A" → poolens `remaining_minutes` förifylls med 20 − Annas befintliga uppskattningar i A (3) = 17 h, går att justera.
- **Dra från poolen:** när ett ärende i projektets underträd skapas med Anna som ansvarig, eller dess `remaining_minutes` ökar, frågar UI: *"Ta 5 h från tidpoolen i A (17 h kvar)?"* (förvalt ja). Närmaste projekts pool föreslås först. Poolen går inte under 0; tar man mer än som finns läggs resten ovanpå och syns som extra belastning. Naturligt flöde: en punkt i poolens checklista som växer görs om till eget ärende → frågan kommer automatiskt.
- **Minskning** av ett ärende ger ingen fråga (oftast utfört arbete). Att lägga tillbaka tid i poolen är ett eget val. Arbete utan eget ärende: Anna minskar poolen själv.
- **Ingår inte i projektets sammanställning** (`12/25 klara`, antal öppna, försenade) – pooler är reserverad tid, inte leveranser.
- **Visas separat** i projektets lista över underärenden: `Tidpooler: Anna 17 h · Johan 10 h`, inte blandat med ärendena.
- **Inkorg:** Anna har en rad för sin pool (hon är ansvarig). Den lyfts bara när någon annan skriver i den.
- **Synlighet:** standard arv – projektets team ser poolen och anteckningarna (öppen planering). Vill personen ha privata anteckningar sätts `access_mode = 'owners'` på poolen.
- **Ansvarig kan inte bytas.** Ska tid flyttas till Johan dras den från Annas pool och läggs i Johans.
- **Behörighet:** projektets ägare ändrar poolens storlek; den ansvariga får minska sin egen pool och redigera innehållet.
- **När projektet stängs** stängs poolerna; kvarvarande tid visas som ej förbrukad reservation i uppföljningen.

**5. Planeringsvy** (första versionen byggd 2026-12-25 på `/planning`: kortet Team per organisation man administrerar, Belastning som marginal per deadline per person och del)
- **Teamplanering** (beslut 2026-12-26, `0034`, sidan `/planning/team`, ersätter ett Excel-blad med en kolumn per person – som inte fungerar för stora team): två vyer med åtta veckor som kolumner (från nästa vecka på helgen) plus "Senare".
  - **Personer:** en rad per person med veckans lägsta marginal (rött/grönt), timmar kvar och lägsta marginal framåt med datum; de mest belastade överst; raden "Teamet totalt". Fäll ut en person → projektens timmar per vecka.
  - **Projekt:** en rad per projekt med timmar kvar per vecka; "någon hinner inte" om en person i projektet har minus. Fäll ut → personerna med deras timmar i projektet och deras marginal.
  - Timmar räknas i veckan för ärendets deadline (passerad deadline = denna vecka). Projekt = ärendets huvudärende med `kind = 'project'`; övrigt samlas under "Övriga ärenden", arbete i andra organisationer under "Hos <organisation>".
  - **Vem som är med:** medlemmar som har organisationen som egen (hela sin tid) och konsulter med godkänt uppdrag här (bara uppdragets tid och organisationens ärenden).
  - **Ändra ärenden från teamplaneringen** (beslut 2026-12-26, `0036`): organisationens admin ser rubriken på organisationens egna ärenden och kan öppna dem i en egen vy med bara metadata (status, projekt, deadline, tid kvar, prio, start, ansvarig) – aldrig beskrivning, tråd eller filer. Admin kan ändra **deadline** och **ansvarig** (en medlem i organisationen; den nya ansvariga får åtkomst som vanligt). Varje ändring skrivs i ärendets tråd: "X ändrade från teamplaneringen: deadline 30 dec → 20 jan, ansvarig Anna → Bo". Har admin själv åtkomst finns länken "Öppna hela ärendet". Ärenden i andra organisationer förblir "Hos <organisation>".
  - **Resurser** (beslut 2026-12-26, `0037`): en eller flera personer kan läggas till som resurs på ett ärende med ett antal timmar – i ärendet (av den som får ändra ärendet) eller från teamplaneringen (admin, som också kan ändra tid kvar). Resursens timmar räknas bort från den ansvariga; ärendets tid kvar är oförändrad. Resursernas timmar tillsammans får aldrig överstiga tid kvar: sänks tid kvar ger den senast tillagda resursen vika först. Resursen blir deltagare (åtkomst som vanligt), ser sina timmar i inkorgen (även i "mina"-urvalet) och i planeringen. Den ansvariga kan inte vara resurs i samma ärende (blir en resurs ansvarig tas resursraden bort). Varje ändring skrivs i tråden.
    - **Ingen egen resurssektion i ärendet (beslut 2026-12-26):** i ärendevyn sätts timmarna i Deltagare-kortet – ett timfält längst till höger på varje deltagare (tomt eller 0 = inga timmar). Den ansvarigas rad visar sin del (tid kvar minus deltagarnas timmar). Ordning: ägare, sedan de med tid (och den ansvariga), sedan övriga. Tas en person bort från ärendet försvinner timmarna också (`0046`). Teamplaneringens ärendesida behåller sin resurslista, eftersom den saknar deltagarlista.
  - **Skapa från teamplaneringen** (beslut 2026-12-26, `0038`): admin kan skapa ett nytt projekt (namn, ägare, medlemmar och de första underärendena), lägga till underärenden i befintliga projekt och ärenden även utan åtkomst till dem, och skriva en kommentar i ett ärendes tråd utan åtkomst. Admin blir inte själv deltagare (om hen inte väljer sig som ägare eller medlem): ett underärende får den åtkomst det ärver, och tråden går fortfarande inte att läsa. Allt märks: det skapade får raden "X skapade det här från teamplaneringen", kommentaren etiketten "Från teamplaneringen". Projektnamnen i teamvyn är länkar till projektets sida.
  - **Arbete bara inom teamet** (beslut 2026-12-26, `0039`): från teamplaneringen kan ansvarig och resurser bara väljas bland teamet – de som har organisationen som egen eller är utlånade dit med godkänt uppdrag. Annars skulle arbetet försvinna ur teamvyn, eftersom personens tid planeras i en annan organisation. Ägare och medlemmar i ett nytt projekt behöver bara vara medlemmar i organisationen. En admin får vara admin utan att höra till teamet.
  - **Ärendena och vägen tillbaka** (beslut 2026-12-26): alla timmar i heltal. Projekten under en person (och personerna under ett projekt) fälls ut till sina ärenden – rubrik, deadline, timmar i deadlineveckan. Ett ärende i organisationen går att klicka; det öppnas på en egen sida (ingen popup) med knappen "Tillbaka till teamplaneringen" överst. Flik och utfällda rader ligger i adressen och scrollläget sparas, så vyn är som jag lämnade den – med uppdaterade siffror. Webbläsarens bakåtknapp fungerar likadant.
  - **Fäll ut utlånad tid** (beslut 2026-12-26): raden "Utlånad till <kund>" fälls ut till ärendena som planeras i uppdraget – med rubrik, deadline och timmar som alla andra ärenden (`0041`). Bara ärenden som någon i den egna organisationen arbetar med syns. Ärendena tillhör kunden, så de kan inte öppnas härifrån.
  - **Röd tid** (beslut 2026-12-26): när tiden inte räcker visas timmarna med röd bakgrund och det som fattas inom parentes, t.ex. "6 (−2)" – på personens projekt, ärenden och i projektvyn. Det som fattas är den lägsta marginalen på deadlinedagarna för ärendena i just den cellen (för ett ärende: dess deadlinedag), inte personens lägsta marginal under hela veckan.
  - **Utlånad tid är helt upptagen** sett från den egna organisationen (beslut 2026-12-26, `0035`): marginalen räknas bara på tiden som inte är utlånad, kundens ärenden räknas inte in, och uppdraget visas som raden "Utlånad till <kund>" med uppdragets effektiva timmar per vecka – under personen och som egen rad i Projekt-vyn. Personens egen planering visar fortfarande båda delarna.
  - **Vad admin ser:** projektets namn, deadlines och timmar – inte beskrivning, tråd eller filer; ett enskilt ärendes rubrik bara med åtkomst. Hämtas i två anrop oavsett teamets storlek (`team_load`, `team_time`).
- Rutnät: personer × veckor (växla till dagar). Cell = belastning per projekt (ärenden + tidpooler) mot effektiv kapacitet, grön/gul/röd.
- Projektkoll per projekt: projektets uppskattning (`remaining_minutes` på projektet) jämfört med planerat = ärendenas kvarvarande tid i underträdet + tidpooler. Varning: `⚠️ A: 24 h ej fördelade` eller `Ärendena överstiger projektets uppskattning`.
- Avstämning: påminnelse till projektets ägare varje vecka (oftare nära deadline) – "Hur mycket är kvar i A?" + översyn av poolerna.
- Import av befintlig plan och tillgänglighet från Excel/CSV vid onboarding.
- Senare: knapp som föreslår fördelning (tidigast deadline först) och tidrapportering för planerat vs utfört.

### I. Personer, adresser och medlemskap (beslut 2026-12-27, inte byggt)
**Vem är en person**
- En människa = **ett konto** hela livet, oavsett antal organisationer. Kontots id syns aldrig.
- Under Inställningar: **förnamn, efternamn och foto**. Namnet identifierar inte – det känns igen med foto och organisation ("Anna Svensson · Ecrucial AB").
  - Byggt i `0048`: namnet sätts med `set_my_name` och blir `display_name` (som allt annat läser). Fotot krymps i webbläsaren till WebP (högst 256 px) och ligger i den privata hinken `avatars` som `<user_id>/<uuid>.webp`; bara den som delar organisation eller ärende med personen kan läsa det (`can_see_person`), via kortlivade länkar. Byts fotot tas det gamla bort.
- **Inget eget @-namn.** E-postadresser är nycklarna (inbjudningar, e-postbryggan); @-omnämnanden i en tråd väljs bland ärendets deltagare.

**Adresser**
- Kontot har en **primär adress** (inloggning, återställning, notiser när inget annat gäller). Rekommenderat men inget krav: en privat adress. Registrerar man sig med en jobbadress påminner appen (Inställningar) tills en privat finns.
- Varje medlemskap har **sin adress** – den organisationen anger när den bjuder in. Den visas för kollegor där och tar emot notiser om organisationens ärenden. Den privata adressen hör till den privata arbetsytan.
- Byggt i `0050`: `user_identities.org_id` knyter en bekräftad adress till ett av personens företag (högst en per företag; utan företag = privat). Inloggningsadressen är kontots egen och byts via Supabase Auth, som bekräftar med mejl; den bekräftade adressen sparas som privat och den gamla finns kvar. Inloggningsadressen kan inte tas bort. Notiser om ett ärende går till: vald identitet för ärendet → adressen hos ärendets organisation → inbjudningsadressen → inloggningsadressen. Tills egna mejl finns (Postmark) kan extra adresser bara läggas till genom att byta inloggningsadress. Personen kan själv ange vilket av sina företag en adress hör till; vid inbjudan knyts adressen automatiskt.
- **Organisationen äger adresserna på sin domän, personen äger kontot.** När medlemskapet tas bort kopplas organisationens adress loss: den går inte längre att logga in med eller få notiser till. Får en ny anställd samma adress blir det ett nytt konto. Saknar personen annan adress varnas admin före borttagningen och personen får ett meddelande.

**Tre sätt att höra till en organisation**
| Hur | Vad det ger | Vägen dit |
|---|---|---|
| **Anställd** – egen organisation, exakt en | Hela tiden planeras här (3.H) | Admin bjuder in som anställd, personen godkänner |
| **Utlånad** – kund | Bara uppdragets tid och period | Ett **uppdrag** godkänt av båda organisationerna; medlemskapet hos kunden skapas och upphör med uppdraget |
| **Gäst** i enskilda ärenden | Bara de ärendena | Ärendets ägare bjuder in (3.G) |
- **Medlemskap bara genom admins inbjudan** – aldrig att man lägger till sig själv. En kund kan inte lägga till någon annans anställda; vägen in för en konsult är uppdraget.
- Saknar man arbetsgivare är den privata arbetsytan den egna organisationen. En frilans är admin i sin egen firma och är själv ena parten i sina uppdrag.
- **Byta egen organisation** sker genom att den gamla arbetsgivaren tar bort medlemskapet (personen faller tillbaka på den privata arbetsytan) och den nya bjuder in. Personen byter inte själv. (Bekräftat 2026-12-27.)
- Licensen betalas av den egna organisationen; kunden betalar inte för inlånade konsulter.
- Byggt i `0051`: organisationens admin bjuder in med e-post och roll (medlem/administratör) på sidan Organisation (Inställningar → organisationen → Medlemmar), ser medlemmarna (foto, roll, anställd eller inte, adress hos företaget) och öppna inbjudningar som kan återkallas. Bara företag, inte privata arbetsytor. Personen ser inbjudan överst i inkorgen och under Inställningar och tackar ja eller nej. Ja: företaget blir egen organisation, medlemskapet skapas och adressen knyts till företaget. Är personen redan anställd någon annanstans nekas svaret (`already_employed`) tills den gamla arbetsgivaren tagit bort medlemskapet. Egen organisation kan inte längre väljas i planeringen. Inbjudan och svaret loggas i `audit_log`. Kvar: inbjudningsmejl (Postmark).
- **Inbjudningslänken är beviset för adressen** (beslut 2026-12-27, `0052`). Varje inbjudan har en hemlig länk som fungerar en gång och gäller i 7 dagar; en ny inbjudan förnyar den. Den som öppnar länken inloggad med vilket konto som helst – typiskt det privata – och tackar ja får adressen tillagd och bekräftad på sitt konto, knuten till företaget. Så blir en person med privat konto anställd eller admin utan att byta inloggningsadress. Tillhör adressen redan ett annat konto nekas det (`address_taken`). Tills appen skickar mejl (Postmark) kopierar admin länken och mejlar den själv; sedan skickar systemet samma länk.
- **Anställd i flera företag** (beslut 2026-12-27, `0053`) – ovanligt men det händer, t.ex. ett jobb och den egna firman. Varje medlemskap säger om man är anställd (`is_employee`) eller inte (kund man jobbar åt).
  - **Huvudarbetsgivaren** väljer personen själv bland sina arbetsgivare (Inställningar → Mina arbetsgivare). Den har alltid tiden: schema, helgdagar och lediga dagar. Den första arbetsgivaren blir huvudarbetsgivare; tackar man ja till ett andra företag blir det sekundär arbetsgivare.
  - **Licensen** betalas av den arbetsgivare personen väljer, normalt huvudarbetsgivaren. Systemadmin ser antal licenser per företag.
  - **En sekundär arbetsgivare** har ingen planering som standard – dess ärenden planeras inte alls. Eller **egen tid**: ett eget schema *utöver* huvudtiden (t.ex. 10 h i veckan i egna firman, kvällar), med det företagets helgdagar och lediga dagar och personens egna lediga dagar. Personen eller företagets admin sätter den. Huvudarbetsgivaren ser varken den tiden eller ärendena där. **Delad tid** (en del av huvudtiden enligt överenskommelse mellan företagen) är ett uppdrag och byggs i 4b.
  - **Admin** kan man vara där man är anställd, även hos en sekundär arbetsgivare – aldrig hos en kund.
  - Slutar man hos huvudarbetsgivaren tar en annan arbetsgivare över, annars den privata arbetsytan.
- **Uppdraget är vägen in hos en kund** (beslut 2026-12-27, `0056`, steg 4b). Konsulten behöver inte vara medlem först. Kundens admin föreslår med konsultens e-postadress (Organisation → Inlånade konsulter), eller konsultens sida föreslår till en kund den når. När uppdraget godkänns blir konsulten medlem hos kunden – inte anställd. Uppdraget kan ha konsultens adress hos kunden; är den bekräftad på kontot knyts den till kunden. Förslag som väntar på personen, och uppdrag som arbetsgivaren startat åt hen, visas överst i inkorgen tills de är besvarade eller sedda (mejl kommer med Postmark). Medlemskapets slut med perioden och överlämningen är steg 5.
- **Ny kund från konsultens sida via kontaktpersonens adress** (beslut 2026-12-27, `0061`). Organisationer söks aldrig fram (det skulle visa vilka som använder systemet). Under Uppdrag → Ny kund… skriver man kontaktpersonens e-post hos kunden: (1) adressen tillhör en admin → förslaget går till den organisationen; (2) tillhör en medlem → till organisationens admin, med kontaktpersonen angiven; (3) okänd adress men alla adresser på domänen hör till en och samma organisation → den föreslås (en adress räknas för organisationen den är knuten till, annars för företaget där ägaren är anställd, `0062`; konsulters adresser räknas aldrig för kunden) (vanliga e-posttjänster som gmail.com räknas aldrig; en kundorganisation som en annan arbetsgivare förvaltar hittas aldrig, den egna arbetsgivarens gör); (4) annars är kunden okänd och arbetsgivarens admin kan lägga upp en kundorganisation. Uppslagen är begränsade (30 i timmen). Kundens admin får förslaget överst i inkorgen och godkänner eller avböjer. Senare: organisationens admin anger och verifierar sin domän (DNS), samtidigt som e-postbryggan.
- **Uppdrag utgår från den utlånande sidan** (beslut 2026-12-27, `0063`). Uppdrag är teamets, inte personens: kortet Uppdrag ligger i teamplaneringen för den valda organisationen; på den egna planeringssidan visar samma kort **Mina uppdrag**, där man bara kan föreslå uppdrag för sig själv. Kunder som inte använder systemet (kundorganisationer) märks med en stjärna efter namnet, t.ex. "Iustum*". Man väljer en eller flera av organisationens egna konsulter (inte inlånade), kund (en känd – där någon av organisationens anställda redan är med, eller en kundorganisation den förvaltar – eller Ny kund…) och kontaktpersonens e-post hos kunden; samma fält hittar en ny kund. Vid träff kan man välja att låta kundens admin vara kontaktperson i stället (adminens namn visas aldrig). Uppdraget kan få ett valfritt namn (`0064`, t.ex. "Nytt intranät"); en namnändring kräver inget nytt godkännande. Konsulterna väljs med en rullgardin per person – en ny rad dyker upp när den sista är vald. Samma uppdrag (namn, kund, kontaktperson) men varje konsult har egen period och eget schema, en rad per konsult (`0065`); alla konsulter ser likadana ut: konsult, från, till och cykel på en rad, veckoschemat under; kundens admin ser omgången samlad och godkänner eller avböjer alla eller var och en. Teamplaneringen nås med en knapp vid rubriken (öppnar huvudorganisationen); kortet Team är borttaget. Under Mina uppdrag står inget namn på raderna – all tid där är ens egen; kundens namn och uppdragets status står på samma rad, utan rubrik per kund. I Kommande veckor har dagens datum en blå ram och "I dag"; passerade dagar är nedtonade.
- **Uppdragen ryms i schemat** (beslut 2026-12-28, `0069`): summan av en persons uppdrag (godkända och de egna sidans förslag) får en dag inte bli fler timmar än schemat den dagen (cykeln, före helgdagar och lediga dagar). Kontrolleras när ett uppdrag sparas, föreslås och godkänns, från idag två år framåt; felet säger vilken dag som inte ryms. Ändras schemat senare kontrolleras inte befintliga uppdrag (då syns det som överbokning).
- **Mina organisationer** (beslut 2026-12-27, `0061`): Inställningar → Organisationer visar alla organisationer personen är med i och föreslagna uppdrag, med vad den är (arbetsgivare, sekundär arbetsgivare, kund, kund utanför systemet, föreslaget uppdrag), uppdragets period och personens roll. Vad man ser när man öppnar organisationen beror på rollen: admin förvaltar den som tidigare; en anställd ser kollegorna (läsbart); en konsult hos en kund ser bara kundens admins som kontaktpersoner och sina uppdrag där – aldrig hela personallistan.
- **Förvaltade kundorganisationer** (beslut 2026-12-27, `0056`). För en kund som inte använder systemet skapar arbetsgivarens admin (eller personen själv i sin egen firma) en kundorganisation – en vanlig organisation som allt i systemet behandlar som kund. Dess admins är arbetsgivarens admins (medlemmar, inte anställda; undantagna från adminregeln som demoorganisationer). Den har inga anställda, inga inbjudningar och betalar ingen licens, och syns inte i systemadminens lista. Ett uppdrag dit godkänns direkt eftersom samma admin står på båda sidor. Flera arbetsgivare kan ha var sin "Peab". Ingen överlämning av hela organisationen; när kunden börjar använda systemet kan arbetsgivaren senare föra över ärenden och uppdrag dit, eller låta bli (byggs när det första fallet finns).
- **Ärendets organisation** (beslut 2026-12-27, `0054`). Personen äger rollen (ägare av ärendet), organisationen äger innehållet: vem som ser det, vems planering, vilken adress notiserna går till och vad som händer när någon slutar. En konsult som skapar ett ärende hos kunden är ägare, men ärendet stannar hos kunden (överlämning, steg 5).
  - **Personkort** (beslut 2026-12-27, `0060`): klick på ett namn (tråden, deltagare, medlemmar) visar foto (stort, så man känner igen personen; i listor och formulär är fotona små), namn, företag och e-postadress – adressen som hör till organisationen där namnet visas, annars den hos personens eget företag, annars inloggningsadressen. Bara för personer man redan ser (`can_see_person`).
  - Nytt ärende: personen väljer organisation bredvid rutan i inkorgen bland dem hen tillhör (även inlånad). Standard är den senast använda, annars den egna. Underärenden följer alltid huvudärendet.
  - **Fri flytt med spår** (beslut 2026-12-28, `0067`, ersätter att bara admin fick flytta ut ur ett företag): ett huvudärende flyttas med hela trädet och filerna (Detaljer → Organisation). Varje ägare kan flytta sitt huvudärende till vilken organisation den är med i, även ut ur ett företag – misstag ska kunna rättas utan admin. Flytten kan få en valfri kommentar. Varje flytt ut ur en organisation loggas (`case_moves`: vem, vad, antal underärenden och filer, vart, kommentar), och organisationens admins får en notis överst i inkorgen och ser loggen på organisationssidan (Flyttade ärenden, senaste året). Admins ser bara rubriken, inte innehållet, och kan **flytta tillbaka** ärendet inom 30 dagar. Flyttar samma person tillbaka ärendet dit det kom ifrån inom ett dygn räknas det som ett rättat misstag: ingen notis, men raden står kvar i loggen ("Ångrades"). Flytt ut ur den privata arbetsytan loggas inte. Samma regel gäller konsulter hos kunder.
  - Senare: e-postbryggan lägger ärenden i rätt organisation utifrån adressen.
- **Roller:** organisationens admin ändrar medlem ↔ administratör på sidan Medlemmar; den sista administratören kan inte lämna rollen (`last_admin`). Ägarrollen ändras inte där.
- **Systemadmin utser ett företags admin genom inbjudan** (`sys_invite_admin`), så att alla administratörer har tackat ja. Demoorganisationer sätts fortfarande direkt. Att företag skapar sig själva väntar till betalningen (Stripe).

**Utlåning**
1. **Förslag** från kundens admin eller den egna organisationens admin (frilans: personen själv): person, period (från–till eller tills vidare), tid (fasta dagar/timmar per dag eller vecka i en cykel, som idag).
2. **Godkännande** av den andra organisationen. Personen får en **notis** – godkänner inte själv.
3. Under uppdraget: medlem hos kunden, kan bli ansvarig, syns i kundens teamplanering med bara uppdragets tid; hemma som "Utlånad till X" (byggt, 3.H).
4. Ändring: ena sidan föreslår, andra godkänner (byggt).
5. **Avslut** (slutdatum eller förtida avslut av någon sida) – se nedan.

**Överlämning är ett krav vid avslut** (gäller både uppdrag som slutar och anställning som tas bort)
- Pågående ärenden (status öppen eller väntar) i organisationen där personen är **ansvarig** eller **ensam ägare** måste flyttas till en annan person innan avslutet träder i kraft. Har ärendet en annan ägare krävs inget för ägarskapet.
- Avslutet visar listan; admin väljer ny ansvarig/ägare per ärende (eller samma för alla). Först när listan är tom upphör medlemskapet.
- Når ett uppdrag sitt slutdatum utan att listan är tom: tiden upphör (planeras inte längre), men medlemskapet ligger kvar i läget **avslutas** – personen kan inte få nya ärenden – tills överlämningen är klar. Kundens admin får notis i förväg (t.ex. 14 dagar före slutdatum) med listan och ärendena markeras i teamplaneringen.
- Efter avslut upphör all åtkomst till organisationens ärenden; kunden kan välja att ha kvar personen som gäst i enskilda ärenden. (Bekräftat 2026-12-27.)
- Varje överlämning skrivs i ärendets tråd och i `audit_log`.
- Byggt i `0057`: Organisation → Medlemmar → **Avsluta** visar listan; admin väljer ny person per ärende eller samma för alla. Ensam ägare → den nya blir ägare; ansvarig → den nya blir ansvarig. Ett uppdrag som tas bort i förtid, eller når sitt slutdatum (workern kontrollerar en gång i timmen), startar samma avslut för den som kom in genom uppdraget. Kortet **Slutar snart** visar vilka som avslutas och vilkas uppdrag slutar inom 14 dagar, med antal ärenden att lämna över. Vid avslut tas personens deltagande i organisationens ärenden bort och uppdragstiden upphör. Kvar: mejlnotis 14 dagar före (Postmark), markering i teamplaneringen, behålla personen som gäst i enskilda ärenden.

**Söka personer**
- Ingen global personsökning. Man söker bland dem man delar organisation eller ärende med; en ny person hittas med **exakt e-postadress**. Träffar visar foto, namn och organisation.
- **Fotot är en del av varje personval** (beslut 2026-12-27): sökträffar och alla ställen där man väljer en person (ansvarig, deltagare, timmar, teamplaneringen, nytt projekt) visar foto + namn + organisation, så att man ser att det är rätt person. Dagens enkla rullistor kan inte visa bilder och byts mot en gemensam personväljare med sökning.
- **Personväljaren** (byggd 2026-12-27, `0049` `person_cards`): varje träff visar foto, namn, personens egen organisation (ett företag – aldrig den privata arbetsytan) och hur personen hör till **ärendets organisation** (i teamplaneringen den man planerar för): ingen etikett = medlem, grå **Utlånad** = godkänt uppdrag som inte slutat, gul **Extern** = inte ansluten. Sortering: medlemmar, utlånade, externa – inom varje grupp på namn. Sökning på namn eller företag. Bara personer man redan ser (`can_see_person`); etiketten visas bara för den som själv är medlem i organisationen, och aldrig vilka andra kunder någon arbetar åt. Samma etiketter i ärendets Deltagare-kort. Används för ansvarig, personfält, resurser och underärenden i teamplaneringen, och ägare/medlemmar i nytt projekt.
- Vid inbjudan med exakt e-post visas namn och foto bara om man redan delar organisation eller ärende med personen (`can_see_person`); annars visas bara adressen – en adress ska inte räcka för att ta reda på vem som står bakom den.
