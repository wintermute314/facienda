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
| `index.html`, `css/app.css` | De app-schil en de drie stijlen (Zon, Fjord, Avond) |
| `js/app.js` | Schermen en acties. `APP_VERSION` staat bovenaan. |
| `js/store.js` | Gegevenslaag: Firestore of demomodus |
| `js/parse.js` | Snelle notatie herkennen |
| `js/config.js` | Firebase-webconfiguratie (publiek; leeg = demomodus) |
| `vendor/firebase.js` | Firebase-SDK als één bestand (zie hieronder) |
| `firestore.rules` | Beveiliging: enkel de eigenaar leest en schrijft zijn eigen gegevens |
| `sw.js` | Service worker voor offline gebruik |
| `functions/` | Firebase-functie `structureer`: roept Claude aan met de geheime API-sleutel |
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

## Beveiliging

De Firebase-webconfiguratie in `js/config.js` is geen geheim. De toegang wordt geregeld door
`firestore.rules` (plak die in Firebase › Firestore › Regels). Een Claude-API-sleutel komt nooit in deze repo: die staat als geheim in Google Cloud en enkel de functie kan hem lezen.
De functie aanvaardt enkel oproepen van de ingelogde eigenaar (`TOEGELATEN_UID`).
