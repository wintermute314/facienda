// MCP-server voor Facienda: laat Claude (claude.ai, als eigen connector) taken toevoegen,
// opzoeken en afvinken in Firestore. Volgt schema/SCHEMA.md (schema 1.2).
// index.js maakt er een Firebase-functie van; behandelMcp controleert de sleutel en beantwoordt één verzoek.
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

export const SCHEMA_VERSION = '1.3';
const TIJDZONE = 'Europe/Brussels';
const MAX_SCHRIJF_PER_DAG = 300;
const WANNEER = ['te-laat', 'vandaag', 'week', 'geen-datum'];

const newId = () => randomUUID().replace(/-/g, '').slice(0, 20);
const now = () => new Date().toISOString();

// Datum JJJJ-MM-DD in Belgische tijd, eventueel n dagen verder.
export function vandaag(n = 0, nu = new Date()) {
  const d = new Date(nu.getTime() + n * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIJDZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
const WEEKDAGEN = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const weekdag = (iso) => WEEKDAGEN[new Date(iso + 'T12:00:00Z').getUTCDay()];

// "@Griet" → persoon griet, "#huis" of "huis" → onderwerp huis. Kleine letters, geen spaties.
export function leesTag(tekst) {
  const s = String(tekst || '').trim();
  const kind = s.startsWith('@') ? 'persoon' : 'onderwerp';
  const name = s.replace(/^[#@]+/, '').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 40);
  return name ? { name, kind } : null;
}

// Zelfde regels als de app (js/app.js: matchWhen, matchRule).
export function matchWhen(t, when, d = vandaag()) {
  if (!when) return true;
  if (when === 'te-laat') return !!t.due && t.due < d;
  if (when === 'vandaag') return !!t.due && t.due <= d;
  if (when === 'week') return !!t.due && t.due <= vandaag(7);
  if (when === 'geen-datum') return !t.due;
  return true;
}
export function matchRule(t, r = {}) {
  const tg = t.tagIds || [];
  if ((r.all || []).some(x => !tg.includes(x))) return false;
  if ((r.any || []).length && !(r.any || []).some(x => tg.includes(x))) return false;
  if ((r.none || []).some(x => tg.includes(x))) return false;
  if ((r.prio || []).length && !r.prio.includes(t.prio || 4)) return false;
  if (r.star && !t.star) return false;
  return matchWhen(t, r.when);
}
const VASTE_LIJSTEN = { vandaag: { name: 'Vandaag', rule: { when: 'vandaag' } } };

// ---------- Firestore ----------
function opslag(db, uid) {
  const coll = (name) => db.collection('users').doc(uid).collection(name);
  const alles = async (name) => (await coll(name).get()).docs.map(d => ({ id: d.id, ...d.data() }));
  return {
    coll,
    tags: () => alles('tags'),
    lists: () => alles('lists'),
    tasks: () => alles('tasks'),
    // Eenvoudige dagteller tegen per ongeluk eindeloos schrijven.
    async tel(n) {
      const ref = db.collection('users').doc(uid).collection('meta').doc('mcp');
      const dag = vandaag();
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const s = snap.exists ? snap.data() : {};
        const al = s.dag === dag ? (s.aantal || 0) : 0;
        if (al + n > MAX_SCHRIJF_PER_DAG) throw new Error(`Daglimiet van ${MAX_SCHRIJF_PER_DAG} wijzigingen via Claude bereikt.`);
        tx.set(ref, { dag, aantal: al + n, laatst: now() }, { merge: true });
      });
    },
  };
}

const tagLabel = (t) => (t.kind === 'persoon' ? '@' : '#') + t.name;
function taakRegel(t, tagsById) {
  const delen = [`P${t.prio || 3}`];
  if (t.star) delen.push('★ ster');
  if (t.due) delen.push(`datum ${t.due}`);
  const tg = (t.tagIds || []).map(id => tagsById.get(id)).filter(Boolean).map(tagLabel);
  if (tg.length) delen.push(tg.join(' '));
  if (t.done) delen.push('afgevinkt');
  if (t.url) delen.push(`link ${t.url}`);
  return `- ${t.title} (${delen.join(', ')}) [id ${t.id}]${t.notes ? `\n  ${t.notes.replace(/\n/g, ' ').slice(0, 300)}` : ''}`;
}
const tekst = (s) => ({ content: [{ type: 'text', text: s }] });
const fout = (s) => ({ content: [{ type: 'text', text: s }], isError: true });

// Bestaande tags met hun uitleg, als tekst voor Claude.
export function tagGids(tags) {
  if (!tags.length) return '(nog geen tags)';
  const ts = [...tags].sort((x, y) => (x.kind === 'persoon') - (y.kind === 'persoon') || x.name.localeCompare(y.name));
  return ts.map(t => `- ${tagLabel(t)}${t.uitleg ? `: ${t.uitleg.replace(/\s+/g, ' ')}` : ''}`).join('\n');
}
const TAGREGELS = 'Kies de tags zelf, ook als de gebruiker ze niet noemt: neem elke bestaande tag waarvan de naam of de uitleg bij de taak past, '
  + 'en volg wat de uitleg zegt over datum of prioriteit (bv. een opvolgtag die altijd een datum vraagt). Een persoon die genoemd wordt koppel je aan zijn @tag. '
  + 'Maak enkel een nieuwe tag voor een duidelijk terugkerend onderwerp of een persoon. Twijfel je over een datum die de uitleg vereist, vraag het dan kort na.';

// ---------- de tools ----------
// Leest eerst de tags, zodat Claude ze met hun uitleg kent nog voor hij iets toevoegt.
export async function maakServer(db, uid) {
  const st = opslag(db, uid);
  const huidigeTags = await st.tags();
  const gids = tagGids(huidigeTags);
  const server = new McpServer({ name: 'facienda', version: '1.3.0' }, {
    instructions: 'Facienda is de persoonlijke takenlijst van de gebruiker (Nederlands). Taken hebben een titel, prioriteit P1 (dringend) tot P4 (ooit eens), '
      + 'een optionele datum, tags (#onderwerp, @persoon) en eventueel een ster (gemarkeerd). Lijsten zijn bewaarde selecties op tags, prioriteit en datum. '
      + `${TAGREGELS} Wil de gebruiker een artikel of link bewaren om later te lezen, geef de link dan mee in het veld link: Facienda maakt de samenvatting zelf. `
      + `Bevestig na het toevoegen kort wat er op de lijst kwam, met de gekozen tags en datum.\n\nBestaande tags:\n${gids}`,
  });

  server.registerTool('taken_toevoegen', {
    title: 'Taken toevoegen aan Facienda',
    description: 'Zet een of meer taken op de takenlijst van de gebruiker. Ze verschijnen meteen in de Facienda-app. '
      + `Vandaag is ${weekdag(vandaag())} ${vandaag()} (Belgische tijd); reken "morgen", "vrijdag", "over drie weken" enz. zelf om naar JJJJ-MM-DD.\n\n`
      + `${TAGREGELS}\n\nBestaande tags (met uitleg wanneer ze gebruikt worden):\n${gids}`,
    inputSchema: {
      taken: z.array(z.object({
        titel: z.string().min(1).max(200).describe('Korte titel in het Nederlands, beginnend met wat er moet gebeuren. Zonder tags, datum of prioriteit.'),
        notities: z.string().max(5000).optional().describe('Extra uitleg, links of context. Weglaten als er niets extra is.'),
        prio: z.number().int().min(1).max(4).optional().describe('1 = dringend, 2 = belangrijk, 3 = normaal (standaard), 4 = ooit eens.'),
        datum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Einddatum JJJJ-MM-DD. Weglaten als er geen datum is.'),
        ster: z.boolean().optional().describe('true = taak krijgt een ster (gemarkeerd). Enkel als de gebruiker dat vraagt.'),
        tags: z.array(z.string().max(41)).max(6).optional().describe('Tags: "@naam" voor een persoon, "#onderwerp" of gewoon "onderwerp" voor de rest. Bestaande tags worden hergebruikt, nieuwe aangemaakt. Liefst hoogstens 4.'),
        link: z.string().url().max(2000).optional().describe('Link van een artikel of webpagina om later te lezen (leeslijst). Facienda haalt de pagina dan zelf op en zet er een samenvatting van Claude bij: '
          + 'schrijf dan zelf geen samenvatting in notities en zet de link er niet nog eens in. De taak krijgt vanzelf #lezen en P4, tenzij je zelf een prio geeft.'),
      })).min(1).max(50),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ taken }) => {
    const bestaand = huidigeTags;
    const opNaam = new Map(bestaand.map(t => [t.name, t]));
    const nieuweTags = [];
    const tagId = (raw) => {
      const p = leesTag(raw); if (!p) return null;
      let t = opNaam.get(p.name);
      if (!t) {
        t = { id: newId(), name: p.name, kind: p.kind };
        opNaam.set(p.name, t); nieuweTags.push(t);
      }
      return t.id;
    };
    // Een link: leeslijst. De functie leeslink pikt samenvatting 'wachten' op en zet de samenvatting in de notities.
    const lees = (k) => k.link && /^https?:\/\//i.test(k.link) ? { url: k.link.trim(), samenvatting: 'wachten', titelVoorlopig: true } : {};
    const docs = taken.map(k => ({
      id: newId(),
      data: {
        title: k.titel.trim(), notes: (k.notities || '').trim(),
        tagIds: [...new Set([...(k.tags || []), ...(lees(k).url ? ['lezen'] : [])].map(tagId).filter(Boolean))],
        prio: k.prio || (lees(k).url ? 4 : 3), due: k.datum || null, ...(k.ster ? { star: true } : {}), done: false, doneAt: null, links: [], source: '',
        ...lees(k), schemaVersion: SCHEMA_VERSION, createdAt: now(), updatedAt: now(),
      },
    }));
    await st.tel(docs.length + nieuweTags.length);
    const b = db.batch();
    for (const t of nieuweTags) b.set(st.coll('tags').doc(t.id), { name: t.name, kind: t.kind, schemaVersion: SCHEMA_VERSION, createdAt: now(), updatedAt: now() });
    for (const d of docs) b.set(st.coll('tasks').doc(d.id), d.data);
    await b.commit();
    const byId = new Map([...opNaam.values()].map(t => [t.id, t]));
    return tekst(`${docs.length === 1 ? '1 taak' : `${docs.length} taken`} toegevoegd:\n`
      + docs.map(d => taakRegel({ id: d.id, ...d.data }, byId)).join('\n')
      + (nieuweTags.length ? `\nNieuwe tags: ${nieuweTags.map(tagLabel).join(' ')}` : ''));
  });

  server.registerTool('taken_opvragen', {
    title: 'Taken opvragen uit Facienda',
    description: 'Zoek taken op de takenlijst. Zonder filters: alle open taken. Filters worden gecombineerd. '
      + 'Geeft per taak titel, prioriteit, datum, tags en id (nodig voor taak_afvinken).',
    inputSchema: {
      lijst: z.string().max(80).optional().describe('Naam van een bewaarde lijst (bv. "Vandaag" of een eigen lijst).'),
      tags: z.array(z.string().max(41)).max(6).optional().describe('Enkel taken met al deze tags ("@griet", "huis").'),
      zoek: z.string().max(100).optional().describe('Tekst die in de titel of notities moet staan.'),
      wanneer: z.enum(WANNEER).optional().describe('te-laat, vandaag (vandaag of vroeger), week (binnen 7 dagen of vroeger), geen-datum.'),
      prio: z.array(z.number().int().min(1).max(4)).max(4).optional().describe('Enkel deze prioriteiten.'),
      ster: z.boolean().optional().describe('true = enkel taken met een ster.'),
      afgevinkt: z.boolean().optional().describe('true = enkel afgevinkte taken tonen. Standaard enkel open taken.'),
      max: z.number().int().min(1).max(300).optional().describe('Hoeveel taken hoogstens (standaard 100).'),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async (a) => {
    const [tags, lists, tasks] = await Promise.all([st.tags(), st.lists(), st.tasks()]);
    const byId = new Map(tags.map(t => [t.id, t]));
    let pool = tasks.filter(t => !!t.done === !!a.afgevinkt);
    let kop = a.afgevinkt ? 'Afgevinkte taken' : 'Open taken';
    if (a.lijst) {
      const naam = a.lijst.trim().toLowerCase();
      const l = lists.find(x => (x.name || '').toLowerCase() === naam) || Object.values(VASTE_LIJSTEN).find(x => x.name.toLowerCase() === naam);
      if (!l) return fout(`Geen lijst "${a.lijst}". Bestaande lijsten: ${['Vandaag', ...lists.map(x => x.name)].join(', ')}.`);
      pool = pool.filter(t => matchRule(t, l.rule || {}));
      kop += ` in lijst ${l.name}`;
    }
    if (a.tags?.length) {
      const opNaam = new Map(tags.map(t => [t.name, t.id]));
      const ids = a.tags.map(leesTag).filter(Boolean).map(p => opNaam.get(p.name));
      if (ids.some(x => !x)) return fout(`Onbekende tag. Bestaande tags: ${tags.map(tagLabel).sort().join(' ')}`);
      pool = pool.filter(t => ids.every(id => (t.tagIds || []).includes(id)));
    }
    if (a.zoek) { const q = a.zoek.toLowerCase(); pool = pool.filter(t => `${t.title} ${t.notes || ''}`.toLowerCase().includes(q)); }
    if (a.wanneer) pool = pool.filter(t => matchWhen(t, a.wanneer));
    if (a.prio?.length) pool = pool.filter(t => a.prio.includes(t.prio || 3));
    if (a.ster) { pool = pool.filter(t => t.star); kop += ' met ster'; }
    pool.sort((x, y) => (x.prio || 3) - (y.prio || 3) || (x.due || '9999').localeCompare(y.due || '9999') || (x.title || '').localeCompare(y.title || ''));
    const max = a.max || 100;
    const regels = pool.slice(0, max).map(t => taakRegel(t, byId));
    return tekst(`${kop}: ${pool.length} (vandaag is ${weekdag(vandaag())} ${vandaag()})${pool.length > max ? `, de eerste ${max} getoond` : ''}\n${regels.join('\n') || '(geen)'}`);
  });

  server.registerTool('tags_en_lijsten', {
    title: 'Tags en lijsten van Facienda',
    description: 'Toont alle bestaande tags (met aantal open taken) en alle bewaarde lijsten met hun regels.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    const [tags, lists, tasks] = await Promise.all([st.tags(), st.lists(), st.tasks()]);
    const open = tasks.filter(t => !t.done);
    const byId = new Map(tags.map(t => [t.id, t]));
    const telt = (id) => open.filter(t => (t.tagIds || []).includes(id)).length;
    const namen = (ids) => (ids || []).map(id => byId.get(id)).filter(Boolean).map(tagLabel).join(' ');
    const regel = (r = {}) => [r.all?.length && `moet: ${namen(r.all)}`, r.any?.length && `minstens één van: ${namen(r.any)}`,
      r.none?.length && `zonder: ${namen(r.none)}`, r.prio?.length && `prio ${r.prio.map(p => 'P' + p).join(' ')}`, r.star && 'met ster', r.when && `datum: ${r.when}`]
      .filter(Boolean).join('; ') || 'alle taken';
    const ts = [...tags].sort((x, y) => (x.kind === 'persoon') - (y.kind === 'persoon') || x.name.localeCompare(y.name));
    const ls = [{ name: 'Vandaag', rule: VASTE_LIJSTEN.vandaag.rule, vast: true }, ...[...lists].sort((x, y) => (x.order || 0) - (y.order || 0))];
    return tekst(`Tags (${tags.length}):\n${ts.map(t => `- ${tagLabel(t)} (${t.kind}, ${telt(t.id)} open)${t.uitleg ? `: ${t.uitleg}` : ''}`).join('\n') || '(geen)'}`
      + `\n\nLijsten:\n${ls.map(l => `- ${l.name}${l.vast ? ' (vaste lijst)' : ''}: ${regel(l.rule)} · ${open.filter(t => matchRule(t, l.rule || {})).length} open`).join('\n')}`
      + `\n\nIn totaal ${open.length} open taken.`);
  });

  server.registerTool('tag_instellen', {
    title: 'Uitleg van een tag instellen in Facienda',
    description: 'Leg vast wanneer een tag gebruikt moet worden, bv. "#fu: iets wat pas later aandacht vraagt; altijd met de datum waarop het weer opduikt". '
      + 'Claude volgt die uitleg voortaan bij het toevoegen van taken (ook bij Structureer in de app). Bestaat de tag nog niet, dan wordt hij aangemaakt. '
      + 'Gebruik dit enkel als de gebruiker zelf vraagt om een tag of zijn betekenis vast te leggen.',
    inputSchema: {
      tag: z.string().min(1).max(41).describe('"#naam" of "@persoon".'),
      uitleg: z.string().max(500).describe('Wanneer de tag past en wat er dan moet gebeuren (datum, prioriteit). Lege tekst wist de uitleg.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ tag, uitleg }) => {
    const p = leesTag(tag); if (!p) return fout('Geen geldige tagnaam.');
    const t = huidigeTags.find(x => x.name === p.name);
    await st.tel(1);
    const u = uitleg.trim();
    if (t) {
      await st.coll('tags').doc(t.id).update({ uitleg: u, updatedAt: now() });
      return tekst(`${tagLabel(t)}: ${u ? `uitleg bewaard ("${u}")` : 'uitleg gewist'}.`);
    }
    const id = newId();
    await st.coll('tags').doc(id).set({ name: p.name, kind: p.kind, uitleg: u, schemaVersion: SCHEMA_VERSION, createdAt: now(), updatedAt: now() });
    return tekst(`Nieuwe tag ${tagLabel(p)} gemaakt${u ? ` met uitleg "${u}"` : ''}.`);
  });

  server.registerTool('taak_afvinken', {
    title: 'Taak afvinken in Facienda',
    description: 'Vink een taak af (of zet ze terug open). Zoek eerst de id op met taken_opvragen.',
    inputSchema: {
      id: z.string().min(1).max(40).describe('De id van de taak, uit taken_opvragen.'),
      klaar: z.boolean().optional().describe('true = afvinken (standaard), false = terug open zetten.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ id, klaar = true }) => {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) return fout('Ongeldige id.');
    const ref = st.coll('tasks').doc(id);
    const snap = await ref.get();
    if (!snap.exists) return fout('Geen taak met die id. Vraag de taken eerst op met taken_opvragen.');
    await st.tel(1);
    await ref.update({ done: klaar, doneAt: klaar ? now() : null, updatedAt: now() });
    return tekst(`${klaar ? 'Afgevinkt' : 'Terug open gezet'}: ${snap.data().title}`);
  });

  server.registerTool('ster_zetten', {
    title: 'Ster geven of weghalen in Facienda',
    description: 'Geef een taak een ster (markeren) of haal de ster weg. Zoek eerst de id op met taken_opvragen.',
    inputSchema: {
      id: z.string().min(1).max(40).describe('De id van de taak, uit taken_opvragen.'),
      ster: z.boolean().optional().describe('true = ster geven (standaard), false = ster weghalen.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ id, ster = true }) => {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) return fout('Ongeldige id.');
    const ref = st.coll('tasks').doc(id);
    const snap = await ref.get();
    if (!snap.exists) return fout('Geen taak met die id. Vraag de taken eerst op met taken_opvragen.');
    await st.tel(1);
    await ref.update({ star: ster, updatedAt: now() });
    return tekst(`${ster ? 'Ster gegeven' : 'Ster weggehaald'}: ${snap.data().title}`);
  });

  return server;
}

// ---------- HTTP en beveiliging ----------
// De sleutel mag ook als "Authorization: Bearer <sleutel>" meekomen.
const hash = (s) => createHash('sha256').update(String(s)).digest();
export function sleutelKlopt(gegeven, juist) {
  if (!juist || juist.length < 32 || !gegeven) return false;
  return timingSafeEqual(hash(gegeven), hash(juist));
}
export function sleutelUit(req) {
  const pad = String(req.path || '').split('/').filter(Boolean)[0];
  if (pad) return decodeURIComponent(pad);
  const m = /^Bearer\s+(.+)$/i.exec(req.get?.('authorization') || req.headers?.authorization || '');
  return m ? m[1].trim() : '';
}

export async function behandelMcp(req, res, { sleutel, uid, db }) {
  if (!sleutelKlopt(sleutelUit(req), sleutel)) { res.status(404).send('Not found'); return; }
  if (req.method !== 'POST') {
    // Zonder sessies is er geen aparte meldingenstroom (GET) en niets af te sluiten (DELETE).
    res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
    return;
  }
  const server = await maakServer(db, uid);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}

