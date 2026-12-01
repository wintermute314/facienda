// Facienda: persoonlijke takenlijst. Vanilla JS, geen build-stap.
import * as store from './store.js';
import { state } from './store.js';
import { parseQuick, isoDate, addDays } from './parse.js';

export const APP_VERSION = '0.2.2';

const $ = (s, el = document) => el.querySelector(s);
const main = $('#main');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAYS = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const today = () => isoDate(new Date());

// ---------- instellingen per toestel ----------
const pref = {
  get(k, d) { try { return localStorage.getItem('facienda.' + k) ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('facienda.' + k, v); } catch (e) {} },
};
function applyPrefs() {
  document.documentElement.dataset.size = pref.get('size', 'groot');
  document.documentElement.dataset.style = pref.get('style', 'zon');
}
applyPrefs();

// ---------- filter (huidige selectie) ----------
// Prioriteiten: vier aan/uit-knoppen. Standaard P1-P3 aan; P4 (ooit eens) staat uit.
const PRIO_DEFAULT = [1, 2, 3];
const filter = { when: null, tags: [], exc: [], prio: [...PRIO_DEFAULT], q: '', showDone: false }; // tags = groen (moet erin), exc = rood (eruit)
const prioIsDefault = () => filter.prio.join() === PRIO_DEFAULT.join();
const filterEmpty = () => !filter.when && !filter.tags.length && !filter.exc.length && prioIsDefault() && !filter.q;
function clearFilter() { filter.when = null; filter.tags = []; filter.exc = []; filter.prio = [...PRIO_DEFAULT]; filter.q = ''; }

function matchWhen(t, when) {
  const d = today();
  if (!when) return true;
  if (when === 'te-laat') return !!t.due && t.due < d;
  if (when === 'vandaag') return !!t.due && t.due <= d;
  if (when === 'week') return !!t.due && t.due <= addDays(new Date(), 7);
  if (when === 'geen-datum') return !t.due;
  return true;
}
function matchRule(t, r) {
  const tg = t.tagIds || [];
  if ((r.all || []).some(x => !tg.includes(x))) return false;
  if ((r.any || []).length && !(r.any || []).some(x => tg.includes(x))) return false;
  if ((r.none || []).some(x => tg.includes(x))) return false;
  if ((r.prio || []).length && !r.prio.includes(t.prio || 4)) return false;
  return matchWhen(t, r.when);
}
function matchFilter(t) {
  if (!matchRule(t, { all: filter.tags, none: filter.exc, prio: filter.prio, when: filter.when })) return false;
  if (filter.q) {
    const q = filter.q.toLowerCase();
    const hay = (t.title + ' ' + (t.notes || '') + ' ' + (t.tagIds || []).map(tagLabel).join(' ')).toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

// ---------- weergavehulpjes ----------
function tagLabel(id) { const t = state.tags.get(id); if (!t) return ''; return (t.kind === 'persoon' ? '@' : '#') + t.name; }
function tagChip(id, extra = '') {
  const t = state.tags.get(id); if (!t) return '';
  return `<button class="tag ${t.kind === 'persoon' ? 'per' : ''} ${extra}" data-act="filter-tag" data-id="${esc(id)}">${esc(tagLabel(id))}</button>`;
}
function fmtDue(due) {
  if (!due) return '';
  const d = new Date(due + 'T00:00');
  const diff = Math.round((d - new Date(today() + 'T00:00')) / 864e5);
  if (diff === 0) return 'vandaag';
  if (diff === 1) return 'morgen';
  if (diff === -1) return 'gisteren';
  return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '');
}
const sortTasks = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || (a.prio || 4) - (b.prio || 4) || a.title.localeCompare(b.title);
const openTasks = () => [...state.tasks.values()].filter(t => !t.done);

let selecting = false; const selected = new Set();

function taskRow(t) {
  const late = t.due && t.due < today() && !t.done;
  const links = (t.links || []).filter(id => state.tasks.has(id)).length;
  const sel = selecting ? `<span class="sel ${selected.has(t.id) ? 'on' : ''}" aria-hidden="true">✓</span>` : `<button class="ck" data-act="toggle" data-id="${esc(t.id)}" aria-label="${t.done ? 'Terugzetten' : 'Afvinken'}"></button>`;
  return `<article class="task ${t.done ? 'done' : ''} ${selected.has(t.id) ? 'picked' : ''}" style="--pc:var(--p${t.prio || 4})" data-act="${selecting ? 'pick' : 'open'}" data-id="${esc(t.id)}">
    ${sel}
    <div class="tb">
      <span class="tt">${esc(t.title)}</span>
      ${t.notes ? `<span class="tn">${esc(t.notes)}</span>` : ''}
      <span class="tm">
        ${t.prio && t.prio < 4 ? `<span class="prio">P${t.prio}</span>` : ''}
        ${t.due ? `<span class="due ${late ? 'late' : ''}">${fmtDue(t.due)}</span>` : ''}
        ${(t.tagIds || []).map(id => tagChip(id)).join('')}
        ${links ? `<span class="lk">🔗 ${links}</span>` : ''}
      </span>
    </div>
  </article>`;
}

function groupedList(tasks) {
  const d = today();
  const open = tasks.filter(t => !t.done).sort(sortTasks);
  const groups = [
    ['Te laat', open.filter(t => t.due && t.due < d)],
    ['Vandaag', open.filter(t => t.due === d)],
    ['Binnenkort', open.filter(t => t.due && t.due > d)],
    ['Zonder datum', open.filter(t => !t.due)],
  ];
  if (filter.showDone) groups.push(['Afgevinkt', tasks.filter(t => t.done).sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || ''))]);
  const html = groups.filter(g => g[1].length).map(([n, items]) => `<h2>${n} <span class="cnt">${items.length}</span></h2>${items.map(taskRow).join('')}`).join('');
  return html || `<div class="empty"><p>Geen taken in deze selectie.</p>${filterEmpty() ? '' : '<button class="btn" data-act="clear-filter">Selectie wissen</button>'}</div>`;
}

// ---------- schermen ----------
function viewTasks(listId) {
  const list = listId ? state.lists.get(listId) : null;
  const pool = list ? [...state.tasks.values()].filter(t => matchRule(t, list.rule || {})) : [...state.tasks.values()];
  const tasks = pool.filter(matchFilter);
  const d = today();
  const dueToday = openTasks().filter(t => t.due && t.due <= d).sort(sortTasks);
  const late = dueToday.filter(t => t.due < d).length;
  const now = new Date();
  const hero = list ? `<div class="hero"><div class="k">Lijst</div><div class="t">${esc(list.name)}</div>
      <div class="s">${pool.filter(t => !t.done).length} open · ${esc(ruleText(list.rule))}</div></div>`
    : `<button class="hero" data-act="when" data-v="vandaag"><div class="k">Vandaag · ${DAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}</div>
      <div class="t">${dueToday.length ? `${dueToday.length} ${dueToday.length === 1 ? 'taak' : 'taken'}${late ? `, ${late} te laat` : ''}` : 'Niets gepland voor vandaag'}</div>
      ${dueToday[0] ? `<div class="s">Eerst: ${esc(dueToday[0].title)}</div>` : ''}</button>`;

  const usedTags = [...new Set(pool.filter(t => !t.done).flatMap(t => t.tagIds || []))].filter(id => state.tags.has(id))
    .sort((a, b) => tagLabel(a).localeCompare(tagLabel(b)));
  const whens = [['vandaag', 'Vandaag'], ['week', 'Deze week'], ['te-laat', 'Te laat'], ['geen-datum', 'Zonder datum']];
  main.innerHTML = `
    ${list ? '' : captureBox()}
    ${hero}
    <div class="filters">
      ${whens.map(([k, l]) => `<button class="chip ${filter.when === k ? 'on' : ''}" data-act="when" data-v="${k}">${l}</button>`).join('')}
      ${[1, 2, 3, 4].map(n => `<button class="chip ${filter.prio.includes(n) ? 'on' : ''}" data-act="prio-filter" data-v="${n}" aria-pressed="${filter.prio.includes(n)}" aria-label="P${n} ${filter.prio.includes(n) ? 'tonen' : 'verbergen'}">P${n}</button>`).join('')}
      <button class="chip ${filter.showDone ? 'on' : ''}" data-act="show-done">Afgevinkt</button>
    </div>
    <div class="filters tags">${[...new Set([...usedTags, ...filter.exc])].map(id => triChip(id, filter.tags.includes(id) ? 'inc' : filter.exc.includes(id) ? 'exc' : '', 'filter-tag')).join('')}</div>
    <div class="selbar">
      <input id="q" type="search" placeholder="Zoeken" value="${esc(filter.q)}" autocomplete="off">
      ${filterEmpty() ? '' : `<button class="btn sm ghost" data-act="clear-filter">Wissen</button>${list ? '' : '<button class="btn sm" data-act="save-list">Bewaar als lijst</button>'}`}
      <button class="btn sm ${selecting ? 'primary' : ''}" data-act="select-mode">${selecting ? 'Klaar' : 'Selecteren'}</button>
    </div>
    ${selecting ? bulkBar() : ''}
    <div id="list">${groupedList(tasks)}</div>`;
}

function captureBox() {
  return `<form class="capture" id="capture">
    <label for="cap" class="lbl">Nieuwe taak</label>
    <textarea id="cap" rows="2" placeholder="Dicteer of typ, bv. ‘Ives bellen over de laadpaal #laadpaal @ives morgen P1’"></textarea>
    <div id="cap-preview" class="cap-preview" hidden></div>
    <div class="row"><span class="hint">#tag · @persoon · P1–P4 · morgen, vrijdag, 15/12</span><button class="btn primary" type="submit">Toevoegen</button></div>
  </form>`;
}

function bulkBar() {
  const n = selected.size;
  return `<div class="bulk"><span class="muted">${n} geselecteerd</span>
    <div class="actions">
      <button class="btn sm" data-act="bulk" data-v="tag" ${n ? '' : 'disabled'}>+ tag</button>
      <button class="btn sm" data-act="bulk" data-v="today" ${n ? '' : 'disabled'}>Vandaag</button>
      <button class="btn sm" data-act="bulk" data-v="tomorrow" ${n ? '' : 'disabled'}>Morgen</button>
      <button class="btn sm" data-act="bulk" data-v="nodate" ${n ? '' : 'disabled'}>Geen datum</button>
      <button class="btn sm" data-act="bulk" data-v="link" ${n > 1 ? '' : 'disabled'}>Koppelen</button>
      <button class="btn sm" data-act="bulk" data-v="done" ${n ? '' : 'disabled'}>Afvinken</button>
    </div></div>`;
}

// Een reeks prioriteiten kort noteren: P1-P3, of P1, P4.
function prioText(list) {
  const a = [...list].sort();
  const consecutive = a.every((v, i) => i === 0 || v === a[i - 1] + 1);
  return consecutive && a.length > 1 ? `P${a[0]}-P${a[a.length - 1]}` : a.map(n => 'P' + n).join(', ');
}

function ruleText(r = {}) {
  const parts = [];
  if ((r.all || []).length) parts.push(r.all.map(tagLabel).join(' + '));
  if ((r.any || []).length) parts.push(r.any.map(tagLabel).join(' of '));
  if ((r.none || []).length) parts.push('zonder ' + r.none.map(tagLabel).join(', '));
  if ((r.prio || []).length) parts.push(prioText(r.prio));
  if (r.when) parts.push({ vandaag: 'tot vandaag', week: 'deze week', 'te-laat': 'te laat', 'geen-datum': 'zonder datum' }[r.when]);
  return parts.join(' · ') || 'alle taken';
}

function viewLists() {
  const lists = [...state.lists.values()].sort((a, b) => (a.order || 0) - (b.order || 0));
  main.innerHTML = `<h1>Lijsten</h1>
    <p class="lead">Een lijst is een bewaarde selectie van tags: groen hoort erbij, rood valt weg. Eén taak kan in meerdere lijsten tegelijk staan.</p>
    <div class="lists">${lists.map(l => {
      const n = openTasks().filter(t => matchRule(t, l.rule || {})).length;
      return `<a class="listcard" href="#/lijst/${esc(l.id)}"><span class="n">${esc(l.name)}</span><span class="c">${n} open</span><span class="r">${esc(ruleText(l.rule))}</span></a>`;
    }).join('') || '<p class="muted">Nog geen lijsten.</p>'}</div>
    <div class="actions col"><button class="btn primary" data-act="new-list">Nieuwe lijst</button></div>
    <p class="muted small">Tip: op het scherm Taken kan je tags ook groen of rood tikken en dan “Bewaar als lijst” kiezen.</p>`;
}

function viewTags() {
  const tags = [...state.tags.values()].sort((a, b) => (a.kind === 'persoon') - (b.kind === 'persoon') || a.name.localeCompare(b.name));
  const count = id => openTasks().filter(t => (t.tagIds || []).includes(id)).length;
  main.innerHTML = `<h1>Tags</h1>
    <p class="lead">Tik op een tag om hem te hernoemen, samen te voegen of te verwijderen. Taken passen vanzelf mee aan.</p>
    ${tags.map(t => `<button class="row" data-act="edit-tag" data-id="${esc(t.id)}">
      <span class="tag ${t.kind === 'persoon' ? 'per' : ''}">${esc(tagLabel(t.id))}</span>
      <span class="muted small grow">${esc(t.kind)}</span><span class="cnt">${count(t.id)} open</span></button>`).join('') || '<p class="muted">Nog geen tags. Typ #iets in een nieuwe taak.</p>'}
    <div class="actions col"><button class="btn" data-act="new-tag">Nieuwe tag</button></div>`;
}

function viewMore() {
  const size = pref.get('size', 'groot'), style = pref.get('style', 'zon');
  const opt = (k, cur, v, l) => `<button class="chip ${cur === v ? 'on' : ''}" data-act="pref" data-k="${k}" data-v="${v}">${l}</button>`;
  main.innerHTML = `<h1>Meer</h1>
    <h2>Lettergrootte</h2><div class="filters">${opt('size', size, 'normaal', 'Normaal')}${opt('size', size, 'groot', 'Groot')}${opt('size', size, 'extra', 'Extra groot')}</div>
    <h2>Stijl</h2><div class="filters">${opt('style', style, 'zon', 'Zon')}${opt('style', style, 'fjord', 'Fjord')}${opt('style', style, 'avond', 'Avond')}</div>
    <h2>Account</h2>
    ${state.mode === 'demo' ? `<p class="banner">Demomodus: de taken staan enkel op dit toestel. Na de koppeling met Firebase log je in met Google.</p>
      <div class="actions"><button class="btn" data-act="reset-demo">Voorbeeldtaken terugzetten</button></div>`
      : `<p>Ingelogd als <b>${esc(state.user?.email || '')}</b></p><div class="actions"><button class="btn" data-act="signout">Afmelden</button></div>`}
    <h2>Reservekopie</h2>
    <p class="muted small">Alles staat in de cloud en ook op dit toestel. Een exportbestand is een extra kopie voor jezelf.</p>
    <div class="actions"><button class="btn" data-act="export">Exporteren (JSON)</button></div>
    <h2>Over</h2>
    <p class="muted small">Facienda ${APP_VERSION} · schema ${store.SCHEMA_VERSION}<br>${esc(diag())}</p>`;
}

function viewLogin() {
  main.innerHTML = `<div class="welcome"><h1>Facienda</h1><p class="lead">Wat gedaan moet worden.</p>
    <button class="btn primary" data-act="signin">Inloggen met Google</button>
    <p class="muted small">Je taken worden bewaard in je eigen Firebase-database en ook op dit toestel.</p></div>`;
}

// Tagknop met drie standen: uit, groen (✓ moet erin), rood (✕ eruit).
function triChip(id, st, act) {
  const t = state.tags.get(id); if (!t) return '';
  const label = st === 'inc' ? 'opgenomen' : st === 'exc' ? 'uitgesloten' : 'niet gekozen';
  return `<button class="chip tagchip tri ${st}" data-act="${act}" data-id="${esc(id)}" aria-label="${esc(tagLabel(id))}: ${label}">${st === 'inc' ? '✓ ' : st === 'exc' ? '✕ ' : ''}${esc(tagLabel(id))}</button>`;
}

// ---------- lijst maken of aanpassen ----------
let draft = null;
function openListEditor(lid, preset = {}) {
  const l = lid ? state.lists.get(lid) : null;
  const r = l?.rule || {};
  const any = (r.any || []).length > 0 && !(r.all || []).length;
  draft = l ? { id: lid, name: l.name, inc: [...(any ? r.any : r.all || [])], exc: [...(r.none || [])], mode: any ? 'any' : 'all',
      prio: (r.prio || []).length ? [...r.prio] : [1, 2, 3, 4], when: r.when || null }
    : { id: null, name: preset.name || '', inc: preset.inc || [], exc: preset.exc || [], mode: 'all', prio: preset.prio || [1, 2, 3, 4], when: preset.when || null };
  renderListEditor();
  $('#listsheet').hidden = false;
}
function draftRule() {
  return { all: draft.mode === 'all' ? [...draft.inc] : [], any: draft.mode === 'any' ? [...draft.inc] : [], none: [...draft.exc],
    prio: draft.prio.length === 4 ? [] : [...draft.prio], when: draft.when };
}
function renderListEditor() {
  const panel = $('#listsheet .panel');
  const name = $('#le-name')?.value; if (name !== undefined) draft.name = name;
  const tags = [...state.tags.values()].sort((a, b) => (a.kind === 'persoon') - (b.kind === 'persoon') || a.name.localeCompare(b.name));
  const rule = draftRule();
  const hits = openTasks().filter(t => matchRule(t, rule)).sort(sortTasks);
  const whens = [['', 'Altijd'], ['vandaag', 'Tot vandaag'], ['week', 'Deze week'], ['te-laat', 'Te laat'], ['geen-datum', 'Zonder datum']];
  panel.innerHTML = `
    <div class="sheet-head"><button class="btn sm ghost" data-close>Annuleren</button><button class="btn sm primary" data-act="le-save">Bewaren</button></div>
    <h1>${draft.id ? 'Lijst aanpassen' : 'Nieuwe lijst'}</h1>
    <label class="lbl" for="le-name">Naam</label>
    <input id="le-name" value="${esc(draft.name)}" placeholder="bv. Laadpaal, Werk zonder telefoontjes" autocomplete="off">
    <span class="lbl">Tags</span>
    <p class="muted small le-help">Tik één keer: <span class="tagchip-demo inc">✓ groen</span> taken met die tag horen erbij. Nog eens: <span class="tagchip-demo exc">✕ rood</span> taken met die tag vallen weg. Nog eens: uit.</p>
    <div class="filters">${tags.map(t => triChip(t.id, draft.inc.includes(t.id) ? 'inc' : draft.exc.includes(t.id) ? 'exc' : '', 'le-tag')).join('') || '<span class="muted small">Nog geen tags.</span>'}</div>
    ${draft.inc.length > 1 ? `<span class="lbl">Bij meerdere groene tags</span>
    <div class="filters"><button class="chip ${draft.mode === 'all' ? 'on' : ''}" data-act="le-mode" data-v="all">Taak heeft ze allemaal</button>
      <button class="chip ${draft.mode === 'any' ? 'on' : ''}" data-act="le-mode" data-v="any">Minstens één ervan</button></div>` : ''}
    <span class="lbl">Prioriteit</span>
    <div class="filters">${[1, 2, 3, 4].map(n => `<button class="chip ${draft.prio.includes(n) ? 'on' : ''}" data-act="le-prio" data-v="${n}">P${n}</button>`).join('')}</div>
    <span class="lbl">Datum</span>
    <div class="filters">${whens.map(([v, l]) => `<button class="chip ${(draft.when || '') === v ? 'on' : ''}" data-act="le-when" data-v="${v}">${l}</button>`).join('')}</div>
    <div class="le-result">
      <div class="le-count"><b>${hits.length}</b> open ${hits.length === 1 ? 'taak past' : 'taken passen'} · <span class="muted">${esc(ruleText(rule))}</span></div>
      ${hits.slice(0, 5).map(t => `<div class="le-hit">${esc(t.title)}</div>`).join('')}
      ${hits.length > 5 ? `<div class="muted small">en nog ${hits.length - 5}</div>` : ''}
    </div>
    ${draft.id ? '<div class="actions col"><button class="btn danger" data-act="le-delete">Lijst verwijderen</button></div>' : ''}`;
}
function saveListEditor() {
  draft.name = $('#le-name').value.trim();
  if (!draft.name) { toast('Geef de lijst eerst een naam.'); $('#le-name').focus(); return; }
  const rule = draftRule();
  let lid = draft.id;
  if (lid) store.updateList(lid, { name: draft.name, rule, tagId: null });
  else lid = store.addList({ name: draft.name, rule, tagId: null });
  $('#listsheet').hidden = true; draft = null;
  clearFilter(); location.hash = '#/lijst/' + lid; render(); toast('Lijst bewaard');
}

// ---------- taakfiche (onderblad) ----------
let editing = null;
function openTask(id) {
  const t = state.tasks.get(id); if (!t) return;
  editing = id;
  const sheet = $('#sheet');
  const others = [...state.tasks.values()].filter(x => x.id !== id && !x.done && !(t.links || []).includes(x.id)).sort(sortTasks);
  sheet.querySelector('.panel').innerHTML = `
    <div class="sheet-head"><button class="btn sm ghost" data-close>Sluiten</button>
      <button class="btn sm ${t.done ? '' : 'primary'}" data-act="sheet-done">${t.done ? 'Terugzetten' : 'Afvinken'}</button></div>
    <label class="lbl" for="e-title">Taak</label>
    <textarea id="e-title" rows="2">${esc(t.title)}</textarea>
    <label class="lbl" for="e-notes">Uitleg</label>
    <textarea id="e-notes" rows="3" placeholder="Meer uitleg, een link…">${esc(t.notes || '')}</textarea>
    <span class="lbl">Prioriteit</span>
    <div class="filters">${[1, 2, 3, 4].map(p => `<button class="chip prio-${p} ${(t.prio || 4) === p ? 'on' : ''}" data-act="set-prio" data-v="${p}">P${p}</button>`).join('')}</div>
    <span class="lbl">Datum</span>
    <div class="filters">
      <button class="chip ${t.due === today() ? 'on' : ''}" data-act="set-due" data-v="${today()}">Vandaag</button>
      <button class="chip ${t.due === addDays(new Date(), 1) ? 'on' : ''}" data-act="set-due" data-v="${addDays(new Date(), 1)}">Morgen</button>
      <input type="date" id="e-due" value="${esc(t.due || '')}">
      <button class="chip ${!t.due ? 'on' : ''}" data-act="set-due" data-v="">Geen</button>
    </div>
    <span class="lbl">Tags</span>
    <div class="filters">${(t.tagIds || []).map(tid => `<button class="tag ${state.tags.get(tid)?.kind === 'persoon' ? 'per' : ''}" data-act="untag" data-id="${esc(tid)}">${esc(tagLabel(tid))} ✕</button>`).join('')}</div>
    <div class="row"><input id="e-tag" list="taglist" placeholder="#tag of @persoon toevoegen" autocomplete="off"><button class="btn sm" data-act="add-tag">Toevoegen</button></div>
    <datalist id="taglist">${[...state.tags.values()].map(x => `<option value="${esc(tagLabel(x.id))}">`).join('')}</datalist>
    <span class="lbl">Gekoppelde taken</span>
    ${(t.links || []).filter(l => state.tasks.has(l)).map(l => `<div class="linkrow"><button class="linkto" data-act="open" data-id="${esc(l)}">${esc(state.tasks.get(l).title)}</button><button class="btn sm ghost" data-act="unlink" data-id="${esc(l)}" aria-label="Ontkoppelen">✕</button></div>`).join('') || '<p class="muted small">Geen.</p>'}
    ${others.length ? `<input id="e-link" type="search" placeholder="Zoek een taak om te koppelen" autocomplete="off"><div id="e-link-res" class="linkres"></div>` : ''}
    <div class="actions col"><button class="btn danger" data-act="delete-task">Taak verwijderen</button></div>`;
  sheet.hidden = false;
}
// Zoeken naar een taak om te koppelen: elk woord dat je typt moet ergens in de taak voorkomen (titel, uitleg of tags).
function linkSearch(q) {
  const box = $('#e-link-res'); if (!box || !editing) return;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) { box.innerHTML = ''; return; }
  const t = state.tasks.get(editing);
  const hits = [...state.tasks.values()].filter(x => x.id !== editing && !(t.links || []).includes(x.id)).filter(x => {
    const hay = (x.title + ' ' + (x.notes || '') + ' ' + (x.tagIds || []).map(tagLabel).join(' ')).toLowerCase();
    return words.every(w => hay.includes(w));
  }).sort((a, b) => a.done - b.done || sortTasks(a, b)).slice(0, 8);
  box.innerHTML = hits.map(x => `<button class="linkto ${x.done ? 'done' : ''}" data-act="link" data-id="${esc(x.id)}"><span>${esc(x.title)}</span>
    <span class="tm">${x.due ? `<span class="due">${fmtDue(x.due)}</span>` : ''}${(x.tagIds || []).map(tagLabel).map(l => `<span class="muted">${esc(l)}</span>`).join(' ')}</span></button>`).join('')
    || '<p class="muted small">Geen taak gevonden.</p>';
}

function saveSheetText() {
  if (!editing) return;
  const t = state.tasks.get(editing); if (!t) return;
  const title = $('#e-title')?.value.trim(), notes = $('#e-notes')?.value.trim() ?? '';
  const patch = {};
  if (title && title !== t.title) patch.title = title;
  if (notes !== (t.notes || '')) patch.notes = notes;
  if (Object.keys(patch).length) store.updateTask(editing, patch);
}
function closeSheet() { saveSheetText(); editing = null; $('#sheet').hidden = true; render(); }

// ---------- eenvoudige dialogen in de pagina ----------
function ask({ title, body = '', fields = [], buttons }) {
  return new Promise((resolve) => {
    const d = $('#dialog');
    d.querySelector('.panel').innerHTML = `<h2>${esc(title)}</h2>${body}
      ${fields.map(f => f.type === 'select'
        ? `<label class="lbl" for="d-${f.k}">${esc(f.label)}</label><select id="d-${f.k}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${v === f.value ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
        : `<label class="lbl" for="d-${f.k}">${esc(f.label)}</label><input id="d-${f.k}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}" autocomplete="off">`).join('')}
      <div class="actions">${buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div>`;
    d.hidden = false;
    setTimeout(() => d.querySelector('input,select')?.focus(), 50);
    d.onclick = (e) => {
      const btn = e.target.closest('button[data-i]'); if (!btn) return;
      const vals = {}; fields.forEach(f => vals[f.k] = $('#d-' + f.k).value.trim());
      d.hidden = true; d.onclick = null;
      resolve({ action: buttons[+btn.dataset.i].v, ...vals });
    };
  });
}

// Melding onderaan. Met `undo` erbij komt er een knop "Ongedaan maken" en blijft ze langer staan.
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = esc(msg) + (undo ? ' <button class="undo" type="button">Ongedaan maken</button>' : '');
  t.hidden = false;
  if (undo) t.querySelector('.undo').onclick = (e) => { e.stopPropagation(); undo(); t.hidden = true; };
  clearTimeout(toast.h); toast.h = setTimeout(() => t.hidden = true, undo ? 6000 : 2600);
}

function tagFromInput(raw) {
  raw = raw.trim(); if (!raw) return null;
  const kind = raw.startsWith('@') ? 'persoon' : 'onderwerp';
  const name = raw.replace(/^[#@]/, '').trim().toLowerCase().replace(/\s+/g, '-');
  if (!name) return null;
  return store.ensureTag(name, kind);
}

// ---------- acties ----------
async function act(a, el, e) {
  const id = el.dataset.id;
  switch (a) {
    case 'toggle': e.stopPropagation(); { const wasDone = state.tasks.get(id).done; store.setDone(id, !wasDone);
      toast(wasDone ? 'Teruggezet' : 'Afgevinkt', () => store.setDone(id, wasDone)); } break;
    case 'open': openTask(id); break;
    case 'pick': selected.has(id) ? selected.delete(id) : selected.add(id); render(); break;
    case 'filter-tag': e.stopPropagation();
      if (editing) closeSheet();
      if (location.hash.startsWith('#/tags') || location.hash.startsWith('#/lijsten')) { clearFilter(); filter.tags = [id]; location.hash = '#/taken'; return; }
      if (el.classList.contains('tri')) { // groen → rood → uit
        if (filter.tags.includes(id)) { filter.tags = filter.tags.filter(x => x !== id); filter.exc = [...filter.exc, id]; }
        else if (filter.exc.includes(id)) filter.exc = filter.exc.filter(x => x !== id);
        else filter.tags = [...filter.tags, id];
      } else if (!filter.tags.includes(id)) { filter.exc = filter.exc.filter(x => x !== id); filter.tags = [...filter.tags, id]; } // tag op een taak: toevoegen
      render(); break;
    case 'when': filter.when = filter.when === el.dataset.v ? null : el.dataset.v; render(); break;
    case 'prio-filter': { const n = +el.dataset.v; filter.prio = filter.prio.includes(n) ? filter.prio.filter(x => x !== n) : [...filter.prio, n].sort(); render(); } break;
    case 'show-done': filter.showDone = !filter.showDone; render(); break;
    case 'clear-filter': clearFilter(); render(); break;
    case 'select-mode': selecting = !selecting; selected.clear(); render(); break;
    case 'bulk': await bulk(el.dataset.v); break;
    case 'save-list': openListEditor(null, { inc: [...filter.tags], exc: [...filter.exc], prio: [...filter.prio], when: filter.when,
      name: filter.tags.length ? state.tags.get(filter.tags[0])?.name.replace(/^./, c => c.toUpperCase()) : '' }); break;
    case 'new-list': openListEditor(null); break;
    case 'list-menu': openListEditor(el.dataset.id); break;
    case 'le-tag': { const d = draft; if (d.inc.includes(id)) { d.inc = d.inc.filter(x => x !== id); d.exc.push(id); }
      else if (d.exc.includes(id)) d.exc = d.exc.filter(x => x !== id); else d.inc.push(id); renderListEditor(); } break;
    case 'le-mode': draft.mode = el.dataset.v; renderListEditor(); break;
    case 'le-prio': { const n = +el.dataset.v; draft.prio = draft.prio.includes(n) ? draft.prio.filter(x => x !== n) : [...draft.prio, n].sort(); renderListEditor(); } break;
    case 'le-when': draft.when = el.dataset.v || null; renderListEditor(); break;
    case 'le-save': saveListEditor(); break;
    case 'le-delete': {
      const r = await ask({ title: 'Lijst verwijderen?', body: '<p>De taken zelf blijven bestaan.</p>', buttons: [{ label: 'Annuleren', v: 'no' }, { label: 'Verwijderen', v: 'ok', cls: 'danger' }] });
      if (r.action === 'ok') { store.deleteList(draft.id); $('#listsheet').hidden = true; draft = null; location.hash = '#/lijsten'; toast('Lijst verwijderd'); } } break;
    case 'edit-tag': await tagMenu(id); break;
    case 'new-tag': { const r = await ask({ title: 'Nieuwe tag', fields: [{ k: 'name', label: 'Naam (#tag of @persoon)' }], buttons: [{ label: 'Annuleren', v: 'no' }, { label: 'Maken', v: 'ok', cls: 'primary' }] });
      if (r.action === 'ok') tagFromInput(r.name); } break;
    case 'pref': pref.set(el.dataset.k, el.dataset.v); applyPrefs(); render(); break;
    case 'reset-demo': store.resetDemo(); toast('Voorbeeldtaken teruggezet'); break;
    case 'signin': try { await store.signIn(); } catch (err) { showError(err); } break;
    case 'signout': await store.signOut(); break;
    case 'export': exportFile(); break;
    // in de taakfiche
    case 'sheet-done': { const t = state.tasks.get(editing); saveSheetText(); store.setDone(editing, !t.done); closeSheet(); } break;
    case 'set-prio': saveSheetText(); store.updateTask(editing, { prio: +el.dataset.v }); openTask(editing); break;
    case 'set-due': saveSheetText(); store.updateTask(editing, { due: el.dataset.v || null }); openTask(editing); break;
    case 'untag': saveSheetText(); store.updateTask(editing, { tagIds: state.tasks.get(editing).tagIds.filter(x => x !== id) }); openTask(editing); break;
    case 'add-tag': { saveSheetText(); const tid = tagFromInput($('#e-tag').value); if (tid) { const t = state.tasks.get(editing);
      store.updateTask(editing, { tagIds: [...new Set([...(t.tagIds || []), tid])] }); } openTask(editing); } break;
    case 'link': saveSheetText(); store.linkTasks(editing, id, true); openTask(editing); toast('Gekoppeld'); break;
    case 'unlink': saveSheetText(); store.linkTasks(editing, id, false); openTask(editing); break;
    case 'delete-task': {
      const r = await ask({ title: 'Taak verwijderen?', body: `<p>${esc(state.tasks.get(editing)?.title)}</p>`, buttons: [{ label: 'Annuleren', v: 'no' }, { label: 'Verwijderen', v: 'ok', cls: 'danger' }] });
      if (r.action === 'ok') { store.deleteTask(editing); editing = null; $('#sheet').hidden = true; render(); toast('Verwijderd'); } } break;
  }
}

async function bulk(kind) {
  const ids = [...selected];
  if (kind === 'tag') {
    const r = await ask({ title: `Tag toevoegen aan ${ids.length} ${ids.length === 1 ? 'taak' : 'taken'}`, fields: [{ k: 'name', label: '#tag of @persoon' }],
      buttons: [{ label: 'Annuleren', v: 'no' }, { label: 'Toevoegen', v: 'ok', cls: 'primary' }] });
    if (r.action !== 'ok') return;
    const tid = tagFromInput(r.name); if (!tid) return;
    ids.forEach(i => { const t = state.tasks.get(i); store.updateTask(i, { tagIds: [...new Set([...(t.tagIds || []), tid])] }); });
  }
  if (kind === 'today') ids.forEach(i => store.updateTask(i, { due: today() }));
  if (kind === 'tomorrow') ids.forEach(i => store.updateTask(i, { due: addDays(new Date(), 1) }));
  if (kind === 'nodate') ids.forEach(i => store.updateTask(i, { due: null }));
  if (kind === 'done') ids.forEach(i => store.setDone(i, true));
  if (kind === 'link') { for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) store.linkTasks(ids[a], ids[b], true); }
  toast('Aangepast'); selected.clear(); selecting = false; render();
}

async function tagMenu(tid) {
  const t = state.tags.get(tid); if (!t) return;
  const others = [...state.tags.values()].filter(x => x.id !== tid);
  const r = await ask({ title: 'Tag ' + tagLabel(tid), fields: [
    { k: 'name', label: 'Naam', value: t.name },
    { k: 'kind', label: 'Soort', type: 'select', value: t.kind, options: [['onderwerp', 'Onderwerp (#)'], ['persoon', 'Persoon (@)'], ['plaats', 'Plaats (#)'], ['soort', 'Soort werk (#)']] },
    { k: 'into', label: 'Samenvoegen met', type: 'select', value: '', options: [['', 'niet samenvoegen'], ...others.map(o => [o.id, tagLabel(o.id)])] },
  ], buttons: [{ label: 'Verwijderen', v: 'del', cls: 'danger' }, { label: 'Annuleren', v: 'no' }, { label: 'Bewaren', v: 'ok', cls: 'primary' }] });
  if (r.action === 'del') { store.deleteTag(tid); toast('Tag verwijderd'); }
  if (r.action === 'ok') {
    if (r.into) { store.mergeTag(tid, r.into); toast('Samengevoegd'); return; }
    const name = r.name.replace(/^[#@]/, '').toLowerCase().replace(/\s+/g, '-');
    const clash = store.findTag(name);
    if (clash && clash.id !== tid) { toast('Die naam bestaat al. Kies “Samenvoegen met”.'); return; }
    store.updateTag(tid, { name: name || t.name, kind: r.kind });
  }
}

function exportFile() {
  const blob = new Blob([JSON.stringify(store.exportAll(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `facienda-${today()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function addFromCapture() {
  const ta = $('#cap'); const text = ta.value.trim(); if (!text) return;
  // Meerdere regels = meerdere taken.
  const lines = text.split(/\n+/).map(s => s.trim()).filter(Boolean);
  let n = 0;
  for (const line of lines) {
    const p = parseQuick(line);
    if (!p.title) continue;
    const tagIds = p.tags.map(tg => store.ensureTag(tg.name, tg.kind));
    store.addTask({ title: p.title, tagIds, prio: p.prio, due: p.due, source: line });
    n++;
  }
  ta.value = '';
  toast(n === 1 ? 'Taak toegevoegd' : `${n} taken toegevoegd`);
}

function previewCapture() {
  const box = $('#cap-preview'); if (!box) return;
  const lines = $('#cap').value.split(/\n+/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) { box.hidden = true; return; }
  box.innerHTML = lines.map(l => { const p = parseQuick(l); return `<div><b>${esc(p.title || '…')}</b>
    ${p.prio < 4 ? `<span class="prio">P${p.prio}</span>` : ''}${p.due ? `<span class="due">${fmtDue(p.due)}</span>` : ''}
    ${p.tags.map(t => `<span class="tag ${t.kind === 'persoon' ? 'per' : ''}">${t.kind === 'persoon' ? '@' : '#'}${esc(t.name)}${store.findTag(t.name) ? '' : ' (nieuw)'}</span>`).join('')}</div>`; }).join('');
  box.hidden = false;
}

// ---------- diagnose en fouten ----------
function diag(e) {
  const ua = navigator.userAgent;
  const br = (ua.match(/(Chrome|Firefox|Safari|SamsungBrowser)\/[\d.]+/) || [''])[0];
  const andr = (ua.match(/Android [\d.]+/) || [''])[0];
  const standalone = matchMedia('(display-mode: standalone)').matches;
  return `Facienda ${APP_VERSION} · ${state.mode} · ${br}${andr ? ' · ' + andr : ''} · ${standalone ? 'app' : 'browser'}${e ? ' · ' + (e.code || e.name || 'Error') + ': ' + (e.message || e) : ''}`;
}
function showError(err) {
  console.error(err);
  toast('Er liep iets mis. Details staan onder Meer.');
  const r = $('#report'); r.querySelector('.panel').innerHTML = `<h2>Er liep iets mis</h2><p>${esc(err.message || err)}</p><p class="muted small">${esc(diag(err))}</p><button class="btn primary" data-close>OK</button>`;
  r.hidden = false;
}

// ---------- router en tekenen ----------
function setTab(tab) { document.querySelectorAll('.tabbar a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab)); }
function render() {
  if (!state.ready) { main.innerHTML = '<p class="muted pad">Laden…</p>'; return; }
  if (!state.user) { setTab(''); viewLogin(); return; }
  const h = location.hash || '#/taken';
  const keepFocus = document.activeElement?.id === 'q' ? $('#q').selectionStart : null;
  const capText = $('#cap')?.value;
  if (h.startsWith('#/lijst/')) { setTab('lijsten'); const lid = h.slice(8); if (!state.lists.has(lid)) { location.hash = '#/lijsten'; return; } viewTasks(lid);
    main.insertAdjacentHTML('afterbegin', `<div class="crumb"><a href="#/lijsten">‹ Lijsten</a><button class="btn sm ghost" data-act="list-menu" data-id="${esc(lid)}">Aanpassen</button></div>`); }
  else if (h.startsWith('#/lijsten')) { setTab('lijsten'); viewLists(); }
  else if (h.startsWith('#/tags')) { setTab('tags'); viewTags(); }
  else if (h.startsWith('#/meer')) { setTab('meer'); viewMore(); }
  else { setTab('taken'); viewTasks(null); }
  if (capText && $('#cap')) { $('#cap').value = capText; previewCapture(); }
  if (keepFocus !== null && $('#q')) { $('#q').focus(); $('#q').setSelectionRange(keepFocus, keepFocus); }
}

let lastHash = location.hash;
window.addEventListener('hashchange', () => {
  if (location.hash !== lastHash) { clearFilter(); selecting = false; selected.clear(); }
  $('#dialog').hidden = true; $('#listsheet').hidden = true; draft = null; if (editing) { saveSheetText(); editing = null; } $('#sheet').hidden = true;
  lastHash = location.hash; render(); window.scrollTo(0, 0);
});
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) { const o = e.target.closest('.overlay'); if (o?.id === 'sheet') closeSheet(); else if (o) o.hidden = true; return; }
  if (e.target.classList?.contains('overlay') && e.target.id === 'sheet') { closeSheet(); return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (el.tagName === 'A') return;
  e.preventDefault();
  act(el.dataset.act, el, e).catch(showError);
});
document.addEventListener('submit', (e) => { if (e.target.id === 'capture') { e.preventDefault(); addFromCapture(); } });
document.addEventListener('input', (e) => {
  if (e.target.id === 'q') { filter.q = e.target.value; $('#list').innerHTML = groupedList((location.hash.startsWith('#/lijst/') ? [...state.tasks.values()].filter(t => matchRule(t, state.lists.get(location.hash.slice(8))?.rule || {})) : [...state.tasks.values()]).filter(matchFilter)); }
  if (e.target.id === 'cap') previewCapture();
  if (e.target.id === 'e-link') linkSearch(e.target.value);
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'e-due' && editing) { saveSheetText(); store.updateTask(editing, { due: e.target.value || null }); openTask(editing); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'cap' && !e.shiftKey && !e.target.value.includes('\n')) { e.preventDefault(); addFromCapture(); }
  if (e.key === 'Escape') { if (!$('#sheet').hidden) closeSheet(); $('#dialog').hidden = true; $('#listsheet').hidden = true; }
});

store.onChange(() => {
  if (state.error) { const err = state.error; state.error = null; showError(err); }
  if (editing && !$('#sheet').hidden) return; // fiche niet onder de vingers vernieuwen
  if (draft && !$('#listsheet').hidden) { renderListEditor(); return; }
  render();
});

// ---------- service worker ----------
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(console.warn);
}

render();
store.start().catch(showError);
