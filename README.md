# Facienda

Persoonlijke takenlijst als PWA: dicteren, tags, lijsten en gekoppelde taken.
Vanilla JavaScript zonder build-stap, gehost op GitHub Pages. De taken staan in Firebase Firestore
onder je eigen Google-account, met een offline-kopie op de gsm.

## Zo werkt het

- **Tags** zijn de enige manier van groeperen: `#onderwerp`, `@persoon`. Een taak kan er zoveel hebben als je wil.
- **Lijsten** zijn bewaarde selecties met een naam: groene tags (erin), rode tags (eruit), prioriteit en datum. Eén taak staat zo vanzelf in meerdere lijsten.
- **Koppelen**: taken kunnen naar elkaar verwijzen ("hoort bij"), los van tags.
- **Selecteren**: meerdere taken tegelijk een tag, datum of koppeling geven, of afvinken.
- **Snelle notatie** bij het invoeren: `#tag`, `@persoon`, `P1`–`P4` (ook "prioriteit 1") of "dringend", en "morgen", "vrijdag", "15/12".
  Meerdere regels geven meerdere taken. Bestaande tags worden ook herkend als gewoon woord ("griet" → `@griet`); nieuwe tags enkel met # of @.
- **✨ Structureer**: een langere, gedicteerde tekst laat je door Claude omzetten in taken met datum, prioriteit en tags. Je leest ze eerst na.
  Dat loopt via de Firebase-functie in `functions/` (zie hieronder). Zonder verbinding werkt gewoon Toevoegen.

Het datamodel staat in [schema/SCHEMA.md](schema/SCHEMA.md).

## Bestanden

| Pad | Inhoud |
|---|---|
| `index.html`, `css/app.css` | De app-schil en de vier stijlen (Zon, Fjord, Avond, Kerst; Kerst schakelt in december vanzelf in) |
| `js/app.js` | Schermen en acties. `APP_VERSION` staat bovenaan. |
| `js/store.js` | Gegevenslaag: Firestore of demomodus |
| `js/parse.js` | Snelle notatie herkennen |
| `js/config.js` | Firebase-webconfiguratie (publiek; leeg = demomodus) |
| `vendor/firebase.js` | Firebase-SDK als één bestand (zie hieronder) |
| `firestore.rules` | Beveiliging: enkel de eigenaar leest en schrijft zijn eigen gegevens |
| `sw.js` | Service worker voor offline gebruik |
| `functions/` | Firebase-functies: `structureer` (roept Claude aan met de geheime API-sleutel) en `mcp` (connector voor Claude, code in `functions/mcp.js`) |
| `firebase.json`, `.firebaserc` | Instellingen voor `firebase deploy` |
| `tools/` | Tests en het script voor `vendor/firebase.js` |

## Een nieuwe versie uitbrengen

Verhoog samen `APP_VERSION` in `js/app.js` en `CACHE` in `sw.js`. De versie staat onder Meer › Over.

## Testen

```
npm test
```

## Firebase-SDK bijwerken

`vendor/firebase.js` is een gebundelde versie van het npm-pakket `firebase`, zodat de app zonder CDN en offline werkt:

```
node tools/build-vendor.mjs 13.3.0
```

## De Claude-functie installeren

Eenmalig, op een computer met Node 22 en de Firebase-CLI (`npm i -g firebase-tools`), met het Blaze-abonnement actief:

```
firebase login
firebase functions:secrets:set ANTHROPIC_API_KEY      # plak de sleutel van console.anthropic.com, hij blijft bij Google
echo "TOEGELATEN_UID=<jouw uid uit Firebase › Authentication>" > functions/.env.facienda-360b6
cd functions && npm install && cd ..
firebase deploy --only functions
```

`functions/.env.*` staat in `.gitignore`. De functie gebruikt het model `claude-haiku-5-5`, telt het gebruik per dag
in `users/<uid>/meta/gebruik` en stopt na 200 oproepen per dag.

## Taken toevoegen vanuit Claude (connector)

De functie `mcp` maakt van Facienda een eigen connector voor claude.ai. Daarna kan je in elke chat met Claude
(ook in de gsm-app) zeggen "zet *bel de loodgieter* op mijn lijst voor morgen", en staat de taak meteen in Facienda.
Claude kan ook taken opzoeken ("wat staat er vandaag op mijn lijst?") en afvinken.

| Tool | Wat het doet |
|---|---|
| `taken_toevoegen` | Een of meer taken met titel, notities, prioriteit, datum en tags. Bestaande tags worden hergebruikt, nieuwe aangemaakt (`@naam` = persoon). |
| `taken_opvragen` | Open (of afgevinkte) taken, te filteren op lijst, tags, tekst, datum en prioriteit. |
| `tags_en_lijsten` | Alle tags en lijsten met het aantal open taken. |
| `tag_instellen` | De uitleg van een tag vastleggen ("#fu: pas later opvolgen, altijd met datum"). |
| `taak_afvinken` | Een taak afvinken of terug open zetten. |
| `ster_zetten` | Een taak een ster geven of de ster weghalen. Met `taken_opvragen` en `ster: true` vraag je alle taken met een ster op. |

Er is geen verwijder-tool: Claude kan niets wissen.

**Tags laten kiezen.** Elke tag kan een uitleg krijgen: wanneer hij past en wat er dan moet gebeuren. Dat doe je in de app
(Tags › tik op een tag › "Wanneer gebruiken") of in een chat ("leg vast dat #fu betekent: …"). De connector geeft alle tags met
hun uitleg mee aan Claude, en Claude kiest ze dan zelf bij het toevoegen, ook als je ze niet noemt. Structureer in de app doet hetzelfde.

**Beveiliging.** Het adres van de connector bevat een lange geheime sleutel (`/mcp/<sleutel>`). Zonder de juiste sleutel
antwoordt de functie "Not found". De sleutel staat als geheim `FACIENDA_MCP_SLEUTEL` bij Google, niet in deze repo.
De functie schrijft enkel in de gegevens van `TOEGELATEN_UID` en stopt na 300 wijzigingen per dag (teller in `users/<uid>/meta/mcp`).
Behandel het volledige adres dus als een wachtwoord. Uitgelekt? Maak een nieuwe sleutel (stap 2 en 3), deploy opnieuw en
vervang het adres in Claude.

**Installeren**, eenmalig, op de computer waar ook `structureer` gedeployed werd:

```
git pull
cd functions && npm install && cd ..
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # 1. maakt een sleutel; kopieer hem
firebase functions:secrets:set FACIENDA_MCP_SLEUTEL                         # 2. plak de sleutel
firebase deploy --only functions:mcp                                        # 3. zet de functie online
```

Voeg daarna in claude.ai de connector toe: Instellingen › Connectors › Eigen connector toevoegen.
Naam `Facienda`, adres `https://europe-west1-facienda-360b6.cloudfunctions.net/mcp/<sleutel>`, zonder aanmelding (geen OAuth).

**Testen** zonder Firebase: `cd functions && npm test` (nep-Firestore en de echte MCP-client).

## Beveiliging

De Firebase-webconfiguratie in `js/config.js` is geen geheim. De toegang wordt geregeld door
`firestore.rules` (plak die in Firebase › Firestore › Regels). Een Claude-API-sleutel komt nooit in deze repo: die staat als geheim in Google Cloud en enkel de functie kan hem lezen.
De functie aanvaardt enkel oproepen van de ingelogde eigenaar (`TOEGELATEN_UID`).
