> Del av specen. Översikt, stack och konventioner finns i [CLAUDE.md](../../CLAUDE.md). Hänvisningar som "avsnitt 3.H" pekar på filen med samma nummer i den här mappen.

## 8. Ekosystem & partners
**Grundhållning: vi är ett lager ovanpå, inte en ersättare.** Ingen mottagare ska behöva byta verktyg – varje ärende ska nås från deras e-post, kalender och chatt. Då driver vi användning på Apples, Microsofts och Googles plattformar i stället för att ta den, och kan bli partner i stället för motståndare.

### Öppenhet ("standard")
- **Öppet, dokumenterat API** för ärenden (samma RLS-behörighet som appen). Underlag för tillägg, MCP/AI-agenter och tredjepart.
- **Fullständig export** per ärende, projekt och organisation i öppet format (JSON + bilagor) – förtroende, inlåsningsskydd och krav i upphandlingar.
- **Bygg på befintliga standarder**, inte egna: e-post (SMTP, SPF/DKIM/DMARC), iCalendar/ICS, OIDC/SAML, SCIM, WebAuthn.
- **Federation, inte central databas:** ett ärendes id pekar själv ut systemet där det finns (`case_origin`, kanonisk adress – se avsnitt 6), som e-post och Matrix. Ingen part, inte heller vi, äger mitten eller ser vem som samarbetar med vem.
- Ett eget protokoll för ärenden mellan leverantörer (i stil med JMAP/Matrix) är ett senare och separat beslut – först när produkten fått fäste. Ordning: produkt folk gillar → öppet API → federation mellan våra egna regioner → öppet protokoll för andra. Fram till dess är e-postbryggan standardlagret mot andra system.

### Microsoft (viktigast för företag och kommuner)
- **Outlook-tillägg:** "Gör om till ärende", sidopanel med ärendet, Actionable Messages så att mottagaren kan agera i mejlet.
- **Teams-app:** ärende som flik, notiser, "Skapa ärende" från ett chattmeddelande.
- **Entra ID:** SSO (OIDC/SAML) och SCIM-provisionering – i praktiken ett krav i upphandlingar.
- **Microsoft Graph i resursplaneringen (3.H):** hämta frånvaro och ledig/upptagen från Outlook-kalendern i stället för manuell inmatning; skriv deadlines tillbaka som kalenderhändelser.
- **AppSource / Microsoft Marketplace** och partnerprogram för synlighet och gemensam försäljning.
- **Drift för kommuner:** stacken ligger på AWS (via Supabase). Arkivexport till Azure finns, men frågan om Azure eller svensk drift kommer i upphandlingar – ha ett svar.

### Apple (viktigast för privatpersoner och mobil)
- **Sign in with Apple** från start; passkeys när stödet är kontrollerat.
- **Kalenderprenumeration (ICS-flöde per användare)** med deadlines – fungerar i Apple Kalender, Outlook och Google.
- **Native iOS-app** (Expo/React Native, återanvänder TypeScript) efter PWA:n: "Dela till ärende" från Mail/Bilder, Siri och Genvägar ("Skapa ärende Hämta på dagis"), widgets, synk till Påminnelser/Kalender på enheten (EventKit), pushnotiser.
- App Store-avgiften – se Ekonomi.

### Google (för neutralitet)
- Gmail-tillägg, Google Workspace-inloggning, ICS-flödet fungerar i Google Kalender.
