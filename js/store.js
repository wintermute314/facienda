// Gegevenslaag. Twee varianten met dezelfde functies:
// - Firestore (met Google-login en offline-kopie op het toestel)
// - demo (voorbeeldtaken in localStorage, zolang er geen Firebase-config is)
import { firebaseConfig } from './config.js';
import { addDays, isoDate, DEFAULT_PRIO, WEEKDAYS, parseQuick, matchExistingTags } from './parse.js';

export const SCHEMA_VERSION = '1.3';
export const state = { tasks: new Map(), tags: new Map(), lists: new Map(), user: null, mode: firebaseConfig ? 'firebase' : 'demo', ready: false };

let listeners = [];
export function onChange(fn) { listeners.push(fn); }
function emit() { listeners.forEach(fn => fn()); }

const newId = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '').slice(0, 20) : String(Date.now()) + Math.random().toString(36).slice(2, 10));
const now = () => new Date().toISOString();

// ---------- backend: Firestore ----------
let fb = null, db = null, auth = null, app = null, unsubs = [];

async function startFirebase() {
  fb = await import('../vendor/firebase.js');
  app = fb.initializeApp(firebaseConfig);
  auth = fb.getAuth(app);
  db = fb.initializeFirestore(app, { localCache: fb.persistentLocalCache({ tabManager: fb.persistentMultipleTabManager() }) });
  try { await fb.getRedirectResult(auth); } catch (e) { console.warn(e); }
  fb.onAuthStateChanged(auth, (user) => {
    unsubs.forEach(u => u()); unsubs = [];
    state.user = user ? { uid: user.uid, name: user.displayName, email: user.email } : null;
    state.tasks.clear(); state.tags.clear(); state.lists.clear();
    if (!user) { state.ready = true; emit(); return; }
    let pending = 3;
    for (const [name, map] of [['tasks', state.tasks], ['tags', state.tags], ['lists', state.lists]]) {
      unsubs.push(fb.onSnapshot(fb.collection(db, 'users', user.uid, name), (snap) => {
        snap.docChanges().forEach(ch => { if (ch.type === 'removed') map.delete(ch.doc.id); else map.set(ch.doc.id, { id: ch.doc.id, ...ch.doc.data() }); });
        if (pending > 0) pending--;
        state.ready = pending === 0;
        emit();
      }, (err) => { console.error(err); state.error = err; emit(); }));
    }
  });
}

const ref = (coll, id) => fb.doc(db, 'users', state.user.uid, coll, id);

// ---------- backend: demo ----------
const DEMO_KEY = 'facienda.demo';
function demoSave() {
  try { localStorage.setItem(DEMO_KEY, JSON.stringify({ tasks: [...state.tasks.values()], tags: [...state.tags.values()], lists: [...state.lists.values()] })); } catch (e) {}
}
function demoLoad() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem(DEMO_KEY)); } catch (e) {}
  if (!data) data = demoSeed();
  data.tasks.forEach(t => state.tasks.set(t.id, t));
  data.tags.forEach(t => state.tags.set(t.id, t));
  data.lists.forEach(l => state.lists.set(l.id, l));
  state.user = { uid: 'demo', name: 'Demo', email: '' };
  state.ready = true;
}
function demoSeed() {
  const t0 = new Date();
  const tg = (id, name, kind = 'onderwerp') => ({ id, name, kind, schemaVersion: SCHEMA_VERSION });
  const tags = [tg('huis', 'huis'), tg('werk', 'werk'), tg('laadpaal', 'laadpaal'), tg('bellen', 'bellen', 'soort'), tg('lezen', 'lezen', 'soort'),
    tg('ives', 'ives', 'persoon'), tg('griet', 'griet', 'persoon'), tg('offertes', 'offertes')];
  const tk = (id, title, tagIds, prio, due, extra = {}) => ({ id, title, notes: '', tagIds, prio, due, done: false, doneAt: null, links: [], schemaVersion: SCHEMA_VERSION, createdAt: now(), updatedAt: now(), ...extra });
  const tasks = [
    tk('t1', 'Thesis Laurence lezen', ['werk', 'lezen'], 3, addDays(t0, -3), { notes: 'Link naar de mail van de promotor.' }),
    tk('t2', 'Ives bellen over de laadpaal', ['laadpaal', 'bellen', 'ives'], 1, addDays(t0, 0), { links: ['t3'] }),
    tk('t3', 'Offerte Opteco nakijken', ['laadpaal', 'offertes'], 2, addDays(t0, 0), { links: ['t2'] }),
    tk('t4', 'Tandarts bellen voor afspraak', ['bellen'], 2, addDays(t0, 1)),
    tk('t5', 'Kerstmenu kiezen met Griet', ['huis', 'griet'], 3, addDays(t0, 6), { star: true }),
    tk('t6', 'Dakgoot laten reinigen', ['huis'], 4, null),
    tk('t7', 'Boek terugbrengen naar de bib', ['lezen'], 4, addDays(t0, -1), { done: true, doneAt: now() }),
  ];
  const lists = [
    { id: 'l1', name: 'Laadpaal', order: 1, rule: { all: ['laadpaal'], any: [], none: [], prio: [], when: null }, tagId: 'laadpaal', schemaVersion: SCHEMA_VERSION },
    { id: 'l2', name: 'Telefoontjes', order: 2, rule: { all: ['bellen'], any: [], none: [], prio: [], when: null }, tagId: 'bellen', schemaVersion: SCHEMA_VERSION },
    { id: 'l3', name: 'Belangrijk', order: 3, rule: { all: [], any: [], none: [], prio: [1, 2], when: null }, tagId: null, schemaVersion: SCHEMA_VERSION },
  ];
  return { tasks, tags, lists };
}

// ---------- publieke functies ----------
export async function start() {
  if (state.mode === 'firebase') await startFirebase();
  else { demoLoad(); emit(); }
}

export async function signIn() {
  if (state.mode !== 'firebase') return;
  const provider = new fb.GoogleAuthProvider();
  try { await fb.signInWithPopup(auth, provider); }
  catch (e) {
    if (e && /popup-blocked|operation-not-supported/.test(e.code || '')) await fb.signInWithRedirect(auth, provider);
    else throw e;
  }
}
export async function signOut() { if (state.mode === 'firebase') await fb.signOut(auth); }
export function resetDemo() { try { localStorage.removeItem(DEMO_KEY); } catch (e) {} state.tasks.clear(); state.tags.clear(); state.lists.clear(); demoLoad(); emit(); }

// Eén schrijfoperatie, of een reeks in één batch.
async function write(ops) {
  // ops: [{coll, id, data, op:'set'|'update'|'delete'}]
  if (state.mode === 'demo') {
    for (const o of ops) {
      const map = state[o.coll];
      if (o.op === 'delete') map.delete(o.id);
      else map.set(o.id, { ...(o.op === 'update' ? map.get(o.id) : {}), ...o.data, id: o.id });
    }
    demoSave(); emit(); return;
  }
  // Optimistisch: Firestore past de lokale kopie meteen aan en synchroniseert later.
  const b = fb.writeBatch(db);
  for (const o of ops) {
    if (o.op === 'delete') b.delete(ref(o.coll, o.id));
    else if (o.op === 'update') b.update(ref(o.coll, o.id), o.data);
    else b.set(ref(o.coll, o.id), o.data);
  }
  b.commit().catch(err => { console.error(err); state.error = err; emit(); });
}

export function addTask(t) {
  const id = newId();
  // Leeslijst (sinds 1.3): url, samenvatting ('wachten' laat de Firebase-functie het artikel samenvatten) en titelVoorlopig.
  const lees = t.url ? { url: t.url, samenvatting: t.samenvatting || 'wachten', titelVoorlopig: !!t.titelVoorlopig } : {};
  write([{ coll: 'tasks', id, op: 'set', data: { title: t.title, notes: t.notes || '', tagIds: t.tagIds || [], prio: t.prio || DEFAULT_PRIO, due: t.due || null,
    done: false, doneAt: null, links: [], source: t.source || '', ...lees, schemaVersion: SCHEMA_VERSION, createdAt: now(), updatedAt: now() } }]);
  if (t.url && state.mode === 'demo') demoSummary(id);
  return id;
}
// Demomodus: geen Claude, enkel een voorbeeldtekst na een paar seconden.
function demoSummary(id) {
  setTimeout(() => { if (state.tasks.has(id)) updateTask(id, { samenvatting: 'bezig' }); }, 800);
  setTimeout(() => {
    const t = state.tasks.get(id); if (!t) return;
    const notes = ['(Voorbeeld) Hier zet Claude in de echte app een samenvatting van twee tot vier zinnen: waarover het artikel gaat en wat de kern is.', t.notes].filter(Boolean).join('\n\n');
    updateTask(id, { samenvatting: 'klaar', notes, ...(t.titelVoorlopig ? { titelVoorlopig: false } : {}) });
  }, 3000);
}
// Samenvatting (opnieuw) laten maken voor een taak met een link.
export function requestSummary(id) {
  const t = state.tasks.get(id); if (!t?.url) return;
  updateTask(id, { samenvatting: 'wachten', samenvattingFout: '' });
  if (state.mode === 'demo') demoSummary(id);
}
export function updateTask(id, patch) { write([{ coll: 'tasks', id, op: 'update', data: { ...patch, updatedAt: now() } }]); }
export function setDone(id, done) { updateTask(id, { done, doneAt: done ? now() : null }); }
export function deleteTask(id) {
  const t = state.tasks.get(id); if (!t) return;
  const ops = (t.links || []).filter(o => state.tasks.has(o)).map(o => ({ coll: 'tasks', id: o, op: 'update', data: { links: (state.tasks.get(o).links || []).filter(x => x !== id), updatedAt: now() } }));
  ops.push({ coll: 'tasks', id, op: 'delete' });
  write(ops);
}
export function linkTasks(a, b, on = true) {
  if (a === b) return;
  const ta = state.tasks.get(a), tb = state.tasks.get(b); if (!ta || !tb) return;
  const upd = (t, other) => { const s = new Set(t.links || []); on ? s.add(other) : s.delete(other); return [...s]; };
  write([{ coll: 'tasks', id: a, op: 'update', data: { links: upd(ta, b), updatedAt: now() } },
    { coll: 'tasks', id: b, op: 'update', data: { links: upd(tb, a), updatedAt: now() } }]);
}

export function findTag(name) { name = name.toLowerCase(); return [...state.tags.values()].find(t => t.name === name) || null; }
export function ensureTag(name, kind = 'onderwerp', extra = {}) {
  const found = findTag(name); if (found) return found.id;
  const id = newId();
  write([{ coll: 'tags', id, op: 'set', data: { name: name.toLowerCase(), kind, ...extra, schemaVersion: SCHEMA_VERSION, createdAt: now(), updatedAt: now() } }]);
  return id;
}
export function updateTag(id, patch) {
  if (patch.name) patch.name = patch.name.toLowerCase();
  write([{ coll: 'tags', id, op: 'update', data: { ...patch, updatedAt: now() } }]);
}
// Samenvoegen: alle taken met tag `from` krijgen tag `into`, daarna verdwijnt `from`.
export function mergeTag(from, into) {
  const ops = [];
  for (const t of state.tasks.values()) if ((t.tagIds || []).includes(from)) {
    ops.push({ coll: 'tasks', id: t.id, op: 'update', data: { tagIds: [...new Set(t.tagIds.map(x => x === from ? into : x))], updatedAt: now() } });
  }
  for (const l of state.lists.values()) {
    const r = l.rule || {}; const sw = a => [...new Set((a || []).map(x => x === from ? into : x))];
    ops.push({ coll: 'lists', id: l.id, op: 'update', data: { rule: { ...r, all: sw(r.all), any: sw(r.any), none: sw(r.none) }, tagId: l.tagId === from ? into : (l.tagId || null) } });
  }
  ops.push({ coll: 'tags', id: from, op: 'delete' });
  write(ops);
}
export function deleteTag(id) {
  const ops = [];
  for (const t of state.tasks.values()) if ((t.tagIds || []).includes(id)) ops.push({ coll: 'tasks', id: t.id, op: 'update', data: { tagIds: t.tagIds.filter(x => x !== id), updatedAt: now() } });
  for (const l of state.lists.values()) {
    const r = l.rule || {}; const rm = a => (a || []).filter(x => x !== id);
    ops.push({ coll: 'lists', id: l.id, op: 'update', data: { rule: { ...r, all: rm(r.all), any: rm(r.any), none: rm(r.none) }, tagId: l.tagId === id ? null : (l.tagId || null) } });
  }
  ops.push({ coll: 'tags', id, op: 'delete' });
  write(ops);
}

export function addList(l) {
  const id = newId();
  const order = Math.max(0, ...[...state.lists.values()].map(x => x.order || 0)) + 1;
  write([{ coll: 'lists', id, op: 'set', data: { name: l.name, order, rule: l.rule, tagId: l.tagId || null, schemaVersion: SCHEMA_VERSION, createdAt: now(), updatedAt: now() } }]);
  return id;
}
export function updateList(id, patch) { write([{ coll: 'lists', id, op: 'update', data: { ...patch, updatedAt: now() } }]); }
export function deleteList(id) { write([{ coll: 'lists', id, op: 'delete' }]); }

// Tekst laten omzetten in taken door Claude (Firebase-functie "structureer").
// Geeft [{title, notes, prio, due, tags:[{name, kind, isNew}]}] terug, om eerst na te lezen.
export async function structure(text, tags) {
  const d = new Date();
  if (state.mode === 'demo') return demoStructure(text, d);
  const call = fb.httpsCallable(fb.getFunctions(app, 'europe-west1'), 'structureer', { timeout: 70000 });
  const res = await call({ text, tags, today: isoDate(d), weekday: WEEKDAYS[d.getDay()] });
  return res.data?.tasks || [];
}
// Demomodus: geen Claude, enkel zinnen splitsen en de snelle notatie toepassen, zodat het nalezen te proberen valt.
async function demoStructure(text, d) {
  await new Promise(r => setTimeout(r, 400));
  const known = [...state.tags.values()];
  return text.split(/\n+|(?<=[.!?])\s+/).map(x => x.trim()).filter(Boolean).map(line => {
    const p = parseQuick(line, d);
    const tags = [...p.tags.map(t => ({ ...t, isNew: !findTag(t.name) })),
      ...matchExistingTags(p.title, known, p.tags.map(t => t.name)).map(t => ({ name: t.name, kind: t.kind, isNew: false }))];
    return { title: p.title, notes: '', prio: p.prio, due: p.due, tags };
  }).filter(t => t.title);
}

export function exportAll() {
  return { format: 'facienda', schemaVersion: SCHEMA_VERSION, exportedAt: now(),
    tasks: [...state.tasks.values()], tags: [...state.tags.values()], lists: [...state.lists.values()] };
}
