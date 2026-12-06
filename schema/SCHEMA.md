# Datamodel Facienda (schema 1.3)

Alle gegevens staan in Firestore onder de Google-account van de gebruiker: `users/{uid}/…`.
Niemand anders kan ze lezen of schrijven (zie `firestore.rules`). Firestore houdt een kopie op de gsm,
dus de app werkt ook offline en synchroniseert zodra er weer verbinding is.

Elk document heeft `schemaVersion` (nu `"1.3"`), `createdAt` en `updatedAt`.
Minor-versies (1.0 → 1.1 → 1.2 → 1.3) voegen alleen velden toe. De app negeert velden die ze niet kent.

## Het idee in één alinea

Er is maar één manier om taken te groeperen: **tags**. Een taak kan er zoveel hebben als je wil.
Een **lijst** is een bewaarde selectie met een naam: groene tags (moeten erin), rode tags (vallen weg),
prioriteiten en een datumfilter. Daardoor staat één taak vanzelf in meerdere lijsten, zonder dat je ze
moet kopiëren of verplaatsen. Daarnaast kan je **taken aan elkaar koppelen** ("hoort bij"), los van tags.

## `tasks/{id}`

| Veld | Type | Betekenis |
|---|---|---|
| `title` | string | Korte omschrijving, verplicht |
| `notes` | string | Meer uitleg, mag leeg |
| `tagIds` | string[] | Tags van deze taak |
| `prio` | 1–4 | P1 = dringend … P4 = ooit eens. Nieuwe taken krijgen P3. |
| `due` | `"JJJJ-MM-DD"` of `null` | Einddatum |
| `done` | boolean | Afgevinkt |
| `doneAt` | timestamp of `null` | Wanneer afgevinkt |
| `star` | boolean, optioneel (sinds 1.2) | Ster: de gebruiker heeft de taak gemarkeerd. Ontbreekt = geen ster. |
| `links` | string[] | Id's van gekoppelde taken. Een koppeling staat altijd aan beide kanten. |
| `source` | string | Optioneel: de oorspronkelijk gedicteerde tekst |
| `url` | string, optioneel (sinds 1.3) | Link van een artikel op de leeslijst (gedeeld vanuit de browser of geplakt) |
| `samenvatting` | `"wachten"` \| `"bezig"` \| `"klaar"` \| `"mislukt"`, optioneel (sinds 1.3) | Samenvatting door Claude. De app zet `"wachten"`; de Firebase-functie `leeslink` pikt dat op en zet de samenvatting vooraan in `notes`. |
| `samenvattingFout` | string, optioneel (sinds 1.3) | Waarom de samenvatting mislukte |
| `titelVoorlopig` | boolean, optioneel (sinds 1.3) | `true` = de titel komt van het delen; de functie mag hem vervangen door de echte artikeltitel. Wordt `false` zodra je de titel zelf aanpast. |

## `tags/{id}`

| Veld | Type | Betekenis |
|---|---|---|
| `name` | string | Naam zonder `#` of `@`, kleine letters |
| `kind` | `"onderwerp"` \| `"persoon"` \| `"plaats"` \| `"soort"` | Soort tag. Personen tonen als `@naam`, de rest als `#naam`. |
| `uitleg` | string, optioneel (sinds 1.1) | Wanneer de tag past, in gewone taal, bv. "iets wat pas later aandacht vraagt; altijd met datum". Claude volgt dit bij Structureer en in de connector. |

Een tag hernoemen verandert alleen dit document. Taken verwijzen naar de id, dus ze passen vanzelf mee aan.

## `lists/{id}`

| Veld | Type | Betekenis |
|---|---|---|
| `name` | string | Naam van de lijst |
| `order` | number | Volgorde in het overzicht |
| `rule.all` | string[] | Groene tags, taak moet ze allemaal hebben |
| `rule.any` | string[] | Groene tags, taak moet er minstens één hebben (leeg = geen voorwaarde) |
| `rule.none` | string[] | Rode tags, taak mag er geen van hebben |
| `rule.prio` | number[] | Alleen deze prioriteiten (leeg = alle) |
| `rule.star` | boolean, optioneel (sinds 1.2) | `true` = alleen taken met een ster |
| `rule.when` | `null` \| `"te-laat"` \| `"vandaag"` \| `"week"` \| `"geen-datum"` | Datumfilter |
| `tagId` | string of `null` | Niet meer gebruikt sinds app 0.2.0, altijd `null` |

## `meta/…`

Tellers van de Firebase-functies, niet zichtbaar in de app: `meta/gebruik` (structureer), `meta/lezen` (samenvattingen) en `meta/mcp`
(wijzigingen via de Claude-connector: `dag`, `aantal`, `laatst`).

## Snelle notatie bij het invoeren

Tot de structurering door Claude er is, herkent de app zelf:

- `#woord` → tag (onderwerp), `@naam` → tag (persoon)
- `P1` tot `P4` (ook "p 1" of "prioriteit één", zoals dicteren het schrijft) of het woord "dringend" → prioriteit
- "vandaag", "morgen", "overmorgen", een weekdag ("vrijdag") of "15/12" → einddatum
