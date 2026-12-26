> Del av specen. Översikt, stack och konventioner finns i [CLAUDE.md](../../CLAUDE.md). Hänvisningar som "avsnitt 3.H" pekar på filen med samma nummer i den här mappen.

## 7. Säkerhet, prestanda & ekonomi
Tre nyckelord styr alla avvägningar: **prestanda**, **säkerhet** och en **ekonomisk modell som håller**.

### Säkerhet
- **Inkommande e-post verifieras.** Ett mejl till `reply+…` blir en händelse i ärendet bara om (1) SPF/DKIM/DMARC godkänns och (2) avsändaren matchar en deltagare (`notify_email` eller verifierad identitet). Annars hamnar det i ärendeägarens för-inkorg (3.A) som "Ej verifierad avsändare", där ägaren kan godkänna eller markera som skräp. Svarsadressen är inte en hemlighet.
- **Inloggning:** Magic Link + OAuth via Microsoft (Entra ID), Apple och Google från start. **Passkeys (WebAuthn)** blir standard när Supabase Auths stöd är kontrollerat och stabilt (kontrollerat 2026-12-21: stödet är fortfarande beta, så Magic Link + OAuth gäller tills vidare). Passkeys är plattformarnas gemensamma standard – vi är en del av deras ekosystem, inte en konkurrent.
- **Ingen end-to-end-kryptering utlovas.** Det krockar med sökning, e-postbryggan, arkivet och AI. Vi erbjuder: kryptering i vila och under överföring, vald dataregion, revisionslogg, och senare kundhanterade nycklar (BYOK) för Enterprise/kommun.
- **Revisionslogg:** vem som ändrat åtkomst, deltagare, ägare, `access_mode` och undantag – append-only, synlig för organisationens administratörer.
- Säkerhetsgrunder som redan gäller: RLS på alla tabeller, `SECURITY DEFINER` med fast `search_path`, versionerade händelser (redigering sparar tidigare versioner; permanent radering bara av administratör och loggas), kolumnrättigheter.

### Prestanda
- **Planeringen är sekundär** (beslut 2026-12-26): ärendena ska uppdateras blixtsnabbt; allt som rör planering (sammanfattningen "Min tid", röd tid i inkorgen, marginalraden i ärendet, teamplaneringen) får släpa efter.
  - **I databasen** gör en ändring i ett ärende bara det billiga direkt (inkorgens andel av tid kvar, resursernas timmar ryms i tid kvar) – uppmätt ca 5 ms per ändring, varav planeringen < 1 ms. Marginaler räknas aldrig i skrivvägen, bara när någon läser planeringen.
  - **I appen** hämtas planeringen först när ärendena visas, räknas med låg prioritet (sidan ritas först) och hämtas inte om vid varje ändring: efter min egen ändring en gång ca 2 s efter den sista, efter andras ändringar (live) högst var 30:e sekund. Under tiden visas förra resultatet.
  - **Om planeringen blir tung** (stora team, långa perioder): räkna den i `apps/worker` och spara resultatet, i stället för att låta den konkurrera med ärendena.
- **Mål:** inkorg < 10 ms (JOIN-fri), att skicka ett inlägg ska kännas omedelbart oavsett hur stort ärendet är.
- **Synkront i transaktionen:** bara det skribenten själv behöver – själva händelsen och den egna inkorgsraden.
- **Asynkront via kö** (pg-boss, bearbetad av `apps/worker` i TypeScript – se avsnitt 2): andras inkorgsrader, lyft, sammanställningar uppåt i trädet, `case_access`-omräkning vid stora förändringar, notiser, e-post och regionsynk. Andra ser ändringen inom några hundra millisekunder.
- Sammanställningar räknas inkrementellt (+1/−1), aldrig genom att räkna om hela underträdet.
- Lasttest innan pilot: ärende med 500 deltagare, projektträd med 6 nivåer och 2 000 ärenden.

### Ekonomi
- **Gäster är gratis men begränsade:** en gäst kan delta, svara och bifoga i ärenden hen bjudits in till, men kan **inte skapa ärenden i ägarorganisationen**. Domänspärren (> 3 kollegor på samma företagsdomän) räknar även gäster, så ett företag kan inte göra alla anställda till gäster i ett gratiskonto.
- **Gästers uppladdningar** räknas mot ägarens lagringskvot (ägaren betalar). Max filstorlek per plan.
- **App Store:** säljs Personal Plus i en iOS-app tar Apple 15–30 % (särregler i EU och USA). B2B säljs alltid utanför appen (webb/faktura). Privatprisets marginal ska tåla avgiften.
- **Regioner:** varje region har en fast grundkostnad. Koden stöder flera regioner, men USA öppnas först när en betalande kund kräver det.
- Följ kostnad per aktiv användare per månad (databas, lagring, e-post, worker) från första piloten.
