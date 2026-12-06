// Firebase-functies van Facienda.
// - "structureer": zet gedicteerde of getypte tekst om in taken via Claude.
//   De API-sleutel staat als geheim in Google (firebase functions:secrets:set ANTHROPIC_API_KEY),
//   nooit in deze repo. Enkel de eigenaar (TOEGELATEN_UID in functions/.env.<project>) mag ze gebruiken.
// - "mcp": eigen connector voor claude.ai, zodat Claude taken kan toevoegen en opvragen (zie mcp.js).
//   Beveiligd met een lange geheime sleutel in het adres (geheim FACIENDA_MCP_SLEUTEL).
// - "leeslink": zodra er een taak met een link bijkomt (gedeeld vanuit de browser), haalt deze functie het artikel op
//   en zet ze een korte samenvatting van Claude in de uitleg van de taak (zie lezen.js).
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { behandelMcp } from './mcp.js';
import { vatSamen, controleerUrl, voorlopigeTitel } from './lezen.js';
import { defineSecret, defineString } from 'firebase-functions/params';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import Anthropic from '@anthropic-ai/sdk';

initializeApp();
const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
const FACIENDA_MCP_SLEUTEL = defineSecret('FACIENDA_MCP_SLEUTEL');
const TOEGELATEN_UID = defineString('TOEGELATEN_UID');
const MAX_PER_DAG = 200;
const MODEL = 'claude-haiku-5-5';

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['tasks'],
  properties: {
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'notes', 'prio', 'due', 'tags'],
        properties: {
          title: { type: 'string', description: 'Korte, duidelijke taaktitel in het Nederlands, zonder tags, datum of prioriteit.' },
          notes: { type: 'string', description: 'Extra uitleg uit de tekst, of lege string.' },
          prio: { type: 'integer', enum: [1, 2, 3, 4] },
          due: { type: 'string', description: 'Datum als JJJJ-MM-DD, of lege string als er geen datum genoemd wordt.' },
          tags: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'kind'],
              properties: {
                name: { type: 'string', description: 'Tagnaam in kleine letters, één woord.' },
                kind: { type: 'string', enum: ['onderwerp', 'persoon', 'soort'] },
              },
            },
          },
        },
      },
    },
  },
};

function systemPrompt({ today, weekday, tags }) {
  const lijst = tags.length ? tags.map(t => `- ${t.name} (${t.kind})${t.uitleg ? `: ${t.uitleg}` : ''}`).join('\n') : '(nog geen tags)';
  return `Je zet een gedicteerde of getypte notitie om in taken voor een persoonlijke takenlijst. Vandaag is ${weekday} ${today}.

Regels:
- Splits de tekst in afzonderlijke taken. Eén handeling per taak. Houd titels kort (liefst onder 60 tekens), in het Nederlands, beginnend met wat er moet gebeuren.
- Verbeter duidelijke dicteerfouten en laat stopwoorden weg. Verzin geen taken die niet in de tekst staan.
- Prioriteit 1 tot 4: 1 = dringend, 2 = belangrijk, 3 = normaal, 4 = ooit eens. Standaard 3. "dringend", "asap", "absoluut vandaag" geeft 1. Expliciet "P2", "prioriteit twee" volg je letterlijk.
- Datum: reken woorden als "morgen", "vrijdag", "volgende week dinsdag", "eind deze maand" om naar JJJJ-MM-DD ten opzichte van vandaag. Een weekdag zonder meer is de eerstvolgende (vandaag niet meegeteld). Geen datum genoemd: lege string.
- Tags: gebruik bij voorkeur bestaande tags. Een naam van een persoon koppel je aan de bestaande persoon-tag als die bestaat. Bellen, mailen, lezen en dergelijke horen bij de soort-tags als die bestaan. Maak enkel een nieuwe tag als het duidelijk een terugkerend onderwerp of een persoon is. Hoogstens 4 tags per taak. Tagnamen in kleine letters, één woord.
- Staat er bij een tag uitleg (na de dubbele punt), volg die dan: kies de tag zelf als de taak eraan voldoet, ook als de tag niet genoemd wordt, en volg wat de uitleg zegt over datum of prioriteit.
- Notities enkel als de tekst extra uitleg geeft die niet in de titel past.

Bestaande tags:
${lijst}`;
}

export const structureer = onCall(
  { region: 'europe-west1', secrets: [ANTHROPIC_API_KEY], timeoutSeconds: 60, memory: '256MiB', maxInstances: 2 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Eerst aanmelden.');
    if (uid !== TOEGELATEN_UID.value()) throw new HttpsError('permission-denied', 'Deze functie is enkel voor de eigenaar.');

    const d = request.data || {};
    const text = String(d.text || '').trim().slice(0, 8000);
    if (!text) throw new HttpsError('invalid-argument', 'Geen tekst.');
    const tags = Array.isArray(d.tags) ? d.tags.slice(0, 500).map(t => ({ name: String(t.name || '').slice(0, 40), kind: String(t.kind || 'onderwerp'), uitleg: String(t.uitleg || '').slice(0, 500) })) : [];
    const today = /^\d{4}-\d{2}-\d{2}$/.test(d.today || '') ? d.today : new Date().toISOString().slice(0, 10);
    const weekday = String(d.weekday || '').slice(0, 12);

    // Eenvoudige dagteller tegen per ongeluk eindeloos gebruik.
    const db = getFirestore();
    const teller = db.doc(`users/${uid}/meta/gebruik`);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(teller);
      const s = snap.exists ? snap.data() : {};
      const n = s.dag === today ? (s.aantal || 0) : 0;
      if (n >= MAX_PER_DAG) throw new HttpsError('resource-exhausted', 'Daglimiet bereikt.');
      tx.set(teller, { dag: today, aantal: n + 1, totaal: FieldValue.increment(1) }, { merge: true });
    });

    const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY.value() });
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 4000,
      system: systemPrompt({ today, weekday, tags }),
      messages: [{ role: 'user', content: text }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    });
    if (res.stop_reason === 'refusal') throw new HttpsError('failed-precondition', 'Claude weigerde deze tekst.');
    if (res.stop_reason === 'max_tokens') throw new HttpsError('resource-exhausted', 'Tekst te lang om in één keer te verwerken.');
    const block = res.content.find(b => b.type === 'text');
    let out;
    try { out = JSON.parse(block?.text || ''); } catch { throw new HttpsError('internal', 'Onverwacht antwoord van Claude.'); }

    const known = new Set(tags.map(t => t.name.toLowerCase()));
    const tasks = (out.tasks || []).map(t => ({
      title: String(t.title || '').trim(),
      notes: String(t.notes || '').trim(),
      prio: [1, 2, 3, 4].includes(t.prio) ? t.prio : 3,
      due: /^\d{4}-\d{2}-\d{2}$/.test(t.due || '') ? t.due : null,
      tags: (t.tags || []).slice(0, 4).map(g => {
        const name = String(g.name || '').toLowerCase().replace(/^[@#]/, '').trim();
        return { name, kind: g.kind, isNew: !known.has(name) };
      }).filter(g => g.name),
    })).filter(t => t.title);
    return { tasks, usage: { input: res.usage.input_tokens, output: res.usage.output_tokens } };
  },
);

// ---------- connector voor Claude (MCP) ----------
// Adres: https://europe-west1-<project>.cloudfunctions.net/mcp/<sleutel>
export const mcp = onRequest(
  { region: 'europe-west1', secrets: [FACIENDA_MCP_SLEUTEL], timeoutSeconds: 60, memory: '256MiB', maxInstances: 2, invoker: 'public' },
  async (req, res) => {
    try {
      await behandelMcp(req, res, { sleutel: FACIENDA_MCP_SLEUTEL.value(), uid: TOEGELATEN_UID.value(), db: getFirestore() });
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Interne fout.' }, id: null });
    }
  },
);

// ---------- leeslijst: samenvatting bij een gedeelde link ----------
// De app zet bij een gedeelde link `url` en `samenvatting: 'wachten'` op de taak. Deze functie pakt dat op
// (ook als de gsm offline was en de taak pas later binnenkomt), zet 'bezig' en daarna 'klaar' of 'mislukt'.
const MAX_LEZEN_PER_DAG = 100;
export const leeslink = onDocumentWritten(
  { document: 'users/{uid}/tasks/{taakId}', region: 'europe-west1', secrets: [ANTHROPIC_API_KEY], timeoutSeconds: 180, memory: '512MiB', maxInstances: 2 },
  async (event) => {
    const na = event.data?.after?.data();
    if (!na || na.samenvatting !== 'wachten' || !na.url) return;
    const { uid } = event.params;
    if (uid !== TOEGELATEN_UID.value()) return;
    const db = getFirestore();
    const taak = event.data.after.ref;
    const vandaag = new Date().toISOString().slice(0, 10);

    // Opeisen: enkel als de taak nog altijd wacht (een tweede melding van dezelfde wijziging doet dan niets).
    const mag = await db.runTransaction(async (tx) => {
      const snap = await tx.get(taak);
      if (!snap.exists || snap.data().samenvatting !== 'wachten') return false;
      const teller = db.doc(`users/${uid}/meta/lezen`);
      const t = (await tx.get(teller)).data() || {};
      const n = t.dag === vandaag ? (t.aantal || 0) : 0;
      if (n >= MAX_LEZEN_PER_DAG) { tx.update(taak, { samenvatting: 'mislukt', samenvattingFout: 'Daglimiet van samenvattingen bereikt.' }); return false; }
      tx.set(teller, { dag: vandaag, aantal: n + 1, totaal: FieldValue.increment(1) }, { merge: true });
      tx.update(taak, { samenvatting: 'bezig', samenvattingFout: FieldValue.delete() });
      return true;
    });
    if (!mag) return;

    const klaar = async (patch) => {
      try { await taak.update({ ...patch, updatedAt: new Date().toISOString() }); }
      catch (e) { console.warn('taak verdwenen?', e.message); }
    };
    const url = controleerUrl(na.url);
    if (!url) { await klaar({ samenvatting: 'mislukt', samenvattingFout: 'Dit adres kan ik niet openen.' }); return; }
    try {
      const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY.value() });
      const r = await vatSamen(client, MODEL, url);
      // Opnieuw lezen: de gebruiker kan intussen de titel of uitleg aangepast hebben.
      const nu = (await taak.get()).data() || {};
      const patch = { samenvatting: 'klaar' };
      if (r.titel && (nu.titelVoorlopig || voorlopigeTitel(nu.title))) patch.title = r.titel.slice(0, 200);
      if (nu.titelVoorlopig) patch.titelVoorlopig = FieldValue.delete();
      const oud = String(nu.notes || '').trim();
      patch.notes = oud && !oud.includes(r.samenvatting) ? `${r.samenvatting}\n\n${oud}` : r.samenvatting;
      await klaar(patch);
      console.log('samengevat', url, r.gebruik);
    } catch (e) {
      console.error(e);
      const boodschap = e instanceof Anthropic.APIError ? `Claude gaf een fout (${e.status ?? 'verbinding'}).` : (e.message || 'Onbekende fout.');
      await klaar({ samenvatting: 'mislukt', samenvattingFout: boodschap.slice(0, 200) });
    }
  },
);
