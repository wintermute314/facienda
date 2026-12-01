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
  Meerdere regels geven meerdere taken. Later structureert Claude gedicteerde tekst.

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

## Beveiliging

De Firebase-webconfiguratie in `js/config.js` is geen geheim. De toegang wordt geregeld door
`firestore.rules` (plak die in Firebase › Firestore › Regels). Een Claude-API-sleutel komt nooit in deze repo.
