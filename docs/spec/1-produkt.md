> Del av specen. Översikt, stack och konventioner finns i [CLAUDE.md](../../CLAUDE.md). Hänvisningar som "avsnitt 3.H" pekar på filen med samma nummer i den här mappen.

## 1. Produkt & affärslogik

### Kärnkoncept
- **Global inkorg (multi-homing):** ett globalt konto (`user_id`) kan länka flera e-postidentiteter (`user_identities`). Alla ärenden syns i en JOIN-fri inkorg (`user_inbox_items`).
- **Allt är ett ärende:** "Hämta på dagis", en inköpslista, en skoluppgift till 25 elever och ett projekt med delprojekt är samma sak – ärenden i ett träd. Ett ärende kan ha underärenden, en checklista, bilagor, deltagare, tidsestimat, GitHub-koppling och dynamiska fält. Det ska vara lika enkelt att skapa ett ärende som att skriva en rad text. Inga specialbegrepp för deluppgifter, batcher eller projekt (se avsnitt 3.C).
- **E-postbrygga:** externa parter utan konto svarar via vanlig e-post; svar och bilagor hamnar i ärendet.

### Målgrupp för version 1
**Konsult- och projektteam (små och medelstora) + privatpersoner.** Ofta samma människor: konsulten som har jobb och familj i samma inkorg – det multi-identiteten är byggd för. Privatpersoner ger spridning (man bjuder in sambon), team ger intäkter. Första pilotkund: team som i dag planerar projekt i Excel (se 3.H).

**Med i version 1**
- Inkorg: vanlig vy + projektvy, identitetsfilter (jobb/privat), kortkommandon, kapacitetsmätare.
- Ärenden: underärenden, beskrivning med checklista (kryssrutor + prio), bilagor/skärmklipp, privata inlägg.
- Projekt och delprojekt; åtkomstlägen (`inherit`/`org`/`owners`) och urklickning.
- E-postbrygga: verifiering av inkommande, gäster utan konto (vilande konto), avsändare "via [Tjänsten]" (se 3.G).
- Resursplanering i grundform: tillgänglighetskalender, effektivitetsfaktor, startdatum + utspridning, planeringsvy, Excel/CSV-import. Tidpooler läggs till efter första pilotfeedbacken (3.H.4).
- Privatpersoner: gratisplanen, delning med familj/vänner, inloggning med Apple/Google, ICS-kalenderflöde med deadlines, mobil via PWA.
- Multi-identitet (jobb- och privatadresser på samma konto).
- Stripe för Personal Plus och Growth – kan vänta till efter piloten om piloten är gratis.

**Senare (inte i version 1)**
- Skolor och knappen "underärende per person", kommuner (bl.a. DPIA, minderåriga, arkivlagen).
- 10-årsarkiv och PDF/A, testmodul, sändlistor.
- GitHub-koppling – tidigt i version 1.1 om konsultteamen efterfrågar det.
- Teams-/Outlook-tillägg, native iOS-app, flera regioner i drift.

Funktioner för senare behålls i datamodellen och specen så att de inte byggs bort, men de prioriteras inte.

### Affärsmodell
Ägaren (`cases.owner_org_id`) betalar lagring och interna licenser; externa gäster är gratis.

| Plan | Pris | Innehåll |
|---|---|---|
| Personal | 0 kr/mån | 1 användare, max 4 deltagare per delat ärende, 1 GB, inga B2B-funktioner |
| Personal Plus | 49 kr/mån | Egen mejladress in, mer lagring |
| Team Starter | 0 kr/mån | Upp till 3 användare på samma företagsdomän |
| Growth (4–25) | 119 kr/anv/mån | 50 GB, GitHub-synk, projektfält, sändlistor |
| Scale (26–100) | 79 kr/anv/mån | |
| Enterprise (101–500 / 501+) | 49 / 29 kr/anv/mån | 10-årsarkiv PDF/A, SSO |

**Spärrar mot missbruk av gratisplaner**
1. Domänigenkänning: > 3 kollegor på samma företagsdomän kräver företagsplan.
2. Dataägande: privatplan → individen äger datan; företagsplan → `owner_org_id` äger.
3. B2B-lås: GitHub-synk, sändlistor, granulär meddelandesynlighet och 10-årsarkiv kräver företagsplan.

Planspärrar kontrolleras **server-side** (route handlers / RPC), aldrig enbart i UI. Gästernas begränsningar, App Store-avgiften och regionkostnader: se avsnitt 7.
