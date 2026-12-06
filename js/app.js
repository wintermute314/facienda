// Facienda: persoonlijke takenlijst. Vanilla JS, geen build-stap.
import * as store from './store.js';
import { state } from './store.js';
import { parseQuick, matchExistingTags, isoDate, addDays } from './parse.js';

export const APP_VERSION = '0.4.0';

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
// Kerstperiode: 1 december tot en met 6 januari. Bij de eerste start in die periode schakelt de app één keer naar Kerst
// (tenzij uitgezet onder Meer) en onthoudt de vorige stijl. Daarna kies je vrij; na 6 januari komt de vorige stijl terug.
function kerstSeizoen(d = new Date()) {
  const m = d.getMonth(), day = d.getDate();
  if (m === 11) return String(d.getFullYear());
  if (m === 0 && day <= 6) return String(d.getFullYear() - 1);
  return null;
}
function kerstAuto() {
  const seizoen = kerstSeizoen();
  if (seizoen) {
    if (pref.get('kerstAuto', 'aan') === 'aan' && pref.get('kerstGedaan', '') !== seizoen) {
      const vorige = pref.get('style', 'zon');
      if (vorige !== 'kerst') { pref.set('stijlVoorKerst', vorige); pref.set('style', 'kerst'); }
      pref.set('kerstGedaan', seizoen);
    }
  } else if (pref.get('stijlVoorKerst', '')) {
    if (pref.get('style', 'zon') === 'kerst') pref.set('style', pref.get('stijlVoorKerst', 'zon'));
    try { localStorage.removeItem('facienda.stijlVoorKerst'); } catch (e) {}
  }
}
kerstAuto();
function applyPrefs() {
  document.documentElement.dataset.size = pref.get('size', 'groot');
  document.documentElement.dataset.style = pref.get('style', 'zon');
  const kleur = pref.get('style', 'zon') === 'kerst' ? '#173f2c' : '#e2603f'; // statusbalk volgt de groene kerstkop
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', kleur);
}
applyPrefs();

// ---------- filter (huidige selectie) ----------
// Prioriteiten: vier aan/uit-knoppen. Standaard P1-P3 aan; P4 (ooit eens) staat uit.
const PRIO_DEFAULT = [1, 2, 3];
// when: één keuze (vandaag, week, te-laat, geen-datum, afgevinkt). tags = groen (moet erin), exc = rood (eruit).
// mode: bij meerdere groene tags 'all' (taak heeft ze allemaal) of 'any' (minstens één).
// star: alleen taken met een ster.
const filter = { when: null, tags: [], exc: [], mode: 'all', prio: [...PRIO_DEFAULT], q: '', star: false };
const prioIsDefault = () => filter.prio.join() === PRIO_DEFAULT.join();
const listOwnsPrio = () => !!(currentList()?.rule?.prio || []).length;
const filterEmpty = () => !filter.when && !filter.tags.length && !filter.exc.length && prioIsDefault() && !filter.q && !filter.star;
function clearFilter() { filter.when = null; filter.tags = []; filter.exc = []; filter.mode = 'all'; filter.prio = [...PRIO_DEFAULT]; filter.q = ''; filter.star = false; }
const WHEN_OPTS = [['', 'Alles', 'Alles'], ['vandaag', 'Vandaag (ook te laat)', 'Vandaag'], ['week', 'Deze week', 'Week'], ['te-laat', 'Te laat', 'Te laat'],
  ['geen-datum', 'Zonder datum', 'Geen datum'], ['afgevinkt', 'Afgevinkt', 'Afgevinkt']];
const PRIO_NAMES = { 1: 'dringend', 2: 'belangrijk', 3: 'normaal', 4: 'ooit eens' };
let openPop = null, showSearch = false; // open keuzemenu in de filterbalk, zoekveld zichtbaar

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
  if (r.star && !t.star) return false;
  return matchWhen(t, r.when);
}
function matchFilter(t) {
  const doneView = filter.when === 'afgevinkt';
  if (!!t.done !== doneView) return false;
  const green = filter.mode === 'any' ? { any: filter.tags } : { all: filter.tags };
  // P4 staat standaard uit, maar een P4-taak die vandaag of vroeger moest gebeuren toont de app toch.
  // Een lijst met een eigen prioriteit (bv. een P4-lijst) beslist daar zelf over, zolang je de knop niet aanraakt.
  const prio = prioIsDefault() && (listOwnsPrio() || (!t.done && t.due && t.due <= today())) ? [] : filter.prio;
  if (!matchRule(t, { ...green, none: filter.exc, prio, star: filter.star, when: doneView ? null : filter.when })) return false;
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
        ${t.url ? `<span class="lk">🌐 ${esc(hostOf(t.url))}</span>${leesStatus(t)}` : ''}
        ${t.prio && t.prio < 4 ? `<span class="prio">P${t.prio}</span>` : ''}
        ${t.due ? `<span class="due ${late ? 'late' : ''}">${fmtDue(t.due)}</span>` : ''}
        ${(t.tagIds || []).map(id => tagChip(id)).join('')}
        ${links ? `<span class="lk">🔗 ${links}</span>` : ''}
      </span>
    </div>
    ${selecting ? '' : starBtn(t)}
  </article>`;
}
// Ster: tik om een taak te markeren; filteren kan via de trechter (“Met ster”).
function starBtn(t) {
  return `<button class="star ${t.star ? 'on' : ''}" data-act="star" data-id="${esc(t.id)}" aria-pressed="${!!t.star}" aria-label="${t.star ? 'Ster weghalen' : 'Ster geven'}">${t.star ? '★' : '☆'}</button>`;
}

function groupedList(tasks) {
  const d = today();
  const open = tasks.filter(t => !t.done).sort(sortTasks);
  const groups = filter.when === 'afgevinkt' ? [['Afgevinkt', tasks.filter(t => t.done).sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || ''))]] : [
    ['Te laat', open.filter(t => t.due && t.due < d)],
    ['Vandaag', open.filter(t => t.due === d)],
    ['Binnenkort', open.filter(t => t.due && t.due > d)],
    ['Zonder datum', open.filter(t => !t.due)],
  ];
  const html = groups.filter(g => g[1].length).map(([n, items]) => `<h2>${n} <span class="cnt">${items.length}</span></h2>${items.map(taskRow).join('')}`).join('');
  return html || `<div class="empty"><p>Geen taken in deze selectie.</p>${filterEmpty() ? '' : '<button class="btn" data-act="clear-filter">Selectie wissen</button>'}</div>`;
}

// ---------- schermen ----------
// Vaste lijsten: zitten in de app zelf, staan altijd bovenaan bij Lijsten en kunnen niet gewist of aangepast worden.
const BUILTIN = {
  vandaag: { id: 'vandaag', name: 'Vandaag', builtin: true, rule: { when: 'vandaag' },
    uitleg: ['Alle taken die nog niet afgevinkt zijn en waarvan de datum vandaag is of al voorbij (te laat).',
      'Taken zonder datum staan er niet in.',
      'Alle prioriteiten tellen mee, ook P4.',
      'Met de filterbalk kun je de lijst tijdelijk verder beperken, bijvoorbeeld tot één tag. Kies je met ⚑ zelf prioriteiten, dan geldt alleen jouw keuze.'] },
};
const getList = (id) => BUILTIN[id] || state.lists.get(id) || null;
const currentList = () => { const h = location.hash; return h.startsWith('#/lijst/') ? getList(h.slice(8)) : null; };
const poolFor = (list) => list ? [...state.tasks.values()].filter(t => matchRule(t, list.rule || {})) : [...state.tasks.values()];
const isPerson = (id) => state.tags.get(id)?.kind === 'persoon';

function viewTasks(listId) {
  const list = listId ? getList(listId) : null;
  const pool = poolFor(list);
  const tasks = pool.filter(matchFilter);
  const d = today();
  const dueToday = openTasks().filter(t => t.due && t.due <= d);
  const late = dueToday.filter(t => t.due < d).length;
  const slim = list
    ? `<div class="slim"><span>${esc(list.name)} · ${pool.filter(t => !t.done).length} open</span><span>${esc(ruleText(list.rule))}</span></div>`
    : `<button class="slim" data-act="when" data-v="vandaag" aria-pressed="${filter.when === 'vandaag'}"><span>${dueToday.length
        ? `Vandaag: ${dueToday.length} ${dueToday.length === 1 ? 'taak' : 'taken'}${late ? ` · ${late} te laat` : ''}` : 'Vandaag: niets gepland'}</span>
        <span>${filter.when === 'vandaag' ? 'tik voor alles' : dueToday.length ? 'tik om te tonen' : ''}</span></button>`;
  main.innerHTML = `
    ${slim}
    <div class="fwrap">
      <div class="fbar">
        ${dd('when', '📅', WHEN_OPTS.find(o => o[0] === (filter.when || ''))[2], !!filter.when)}
        ${dd('prio', '⚑', prioIsDefault() && listOwnsPrio() ? prioText(currentList().rule.prio) : filter.prio.length ? prioText(filter.prio) : 'geen', !prioIsDefault())}
        ${dd('tags', '🏷', tagSummary(false), [...filter.tags, ...filter.exc].some(id => !isPerson(id)), true)}
        ${dd('pers', '👤', tagSummary(true), [...filter.tags, ...filter.exc].some(isPerson), true)}
        <button class="dd ico star-f ${filter.star ? 'act' : ''}" data-act="star-toggle" aria-pressed="${filter.star}" aria-label="${filter.star ? 'Alle taken tonen' : 'Alleen taken met ster'}">${filter.star ? '★' : '☆'}</button>
        <button class="dd all ${filterEmpty() ? '' : 'act'}" data-act="filter-screen" aria-label="Volledige filter"><svg class="ic" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M3 4.5h18l-7 8.2v5.6l-4 2.2v-7.8z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg></button>
      </div>
      ${openPop ? popMenu(openPop, pool) : ''}
    </div>
    ${showSearch || filter.q ? `<div class="searchrow"><input id="q" type="search" placeholder="Zoeken in taken" value="${esc(filter.q)}" autocomplete="off">
      <button class="btn sm ghost" data-act="search" aria-label="Zoeken sluiten">✕</button></div>` : ''}
    ${selecting ? bulkBar() : ''}
    <div id="list">${groupedList(tasks)}</div>`;
}

// Eén knop van de filterbalk.
// iconOnly: alleen het icoontje (tags, personen), om plaats te winnen; bij een actieve keuze een klein getal.
function dd(key, icon, value, active, iconOnly = false) {
  const names = { when: 'Datum', prio: 'Prioriteit', tags: 'Tags', pers: 'Personen' };
  return `<button class="dd ${iconOnly ? 'ico' : ''} ${active ? 'act' : ''} ${openPop === key ? 'open' : ''}" data-act="pop" data-v="${key}" aria-expanded="${openPop === key}" aria-label="${names[key]}: ${esc(value)}">
    <i aria-hidden="true">${icon}</i>${iconOnly ? (active ? `<span class="n" aria-hidden="true">${tagCount(key === 'pers')}</span>` : '')
      : `<span class="v">${esc(value)}</span><span class="ar" aria-hidden="true">▾</span>`}</button>`;
}
const tagCount = persons => [...filter.tags, ...filter.exc].filter(id => isPerson(id) === persons).length;
function tagSummary(persons) {
  const inc = filter.tags.filter(id => isPerson(id) === persons), exc = filter.exc.filter(id => isPerson(id) === persons);
  const all = [...inc.map(tagLabel), ...exc.map(id => '✕' + tagLabel(id))];
  return all.length ? all[0] + (all.length > 1 ? ' +' + (all.length - 1) : '') : 'Alle';
}
// Uitklapmenu onder de filterbalk.
function popMenu(key, pool) {
  if (key === 'when') return `<div class="pop" role="menu"><div class="hint">Eén keuze</div>
    ${WHEN_OPTS.map(([v, l]) => `<button class="opt ${(filter.when || '') === v ? 'chosen' : ''}" data-act="pick-when" data-v="${v}"><span class="rd"></span>${l}</button>`).join('')}</div>`;
  if (key === 'prio') return `<div class="pop" role="menu"><div class="hint">Meerdere keuzes</div>
    ${[1, 2, 3, 4].map(n => `<button class="opt ${filter.prio.includes(n) ? 'chosen' : ''}" data-act="prio-filter" data-v="${n}" aria-pressed="${filter.prio.includes(n)}">
      <span class="bx ${filter.prio.includes(n) ? 'on' : ''}">${filter.prio.includes(n) ? '✓' : ''}</span><b style="color:var(--p${n})">P${n}</b>&nbsp;${PRIO_NAMES[n]}</button>`).join('')}
    <div class="popfoot"><button class="btn sm ghost" data-act="prio-default">Standaard P1–P3</button><button class="btn sm primary" data-act="pop-close">Klaar</button></div></div>`;
  const persons = key === 'pers';
  const count = id => pool.filter(t => !t.done && (t.tagIds || []).includes(id)).length;
  const ids = [...state.tags.values()].filter(t => (t.kind === 'persoon') === persons && (count(t.id) || filter.tags.includes(t.id) || filter.exc.includes(t.id)))
    .sort((a, b) => a.name.localeCompare(b.name)).map(t => t.id);
  return `<div class="pop" role="menu"><div class="hint">Meerdere keuzes · tik: groen erin, nog eens: rood eruit</div>
    ${ids.map(id => { const st = filter.tags.includes(id) ? 'inc' : filter.exc.includes(id) ? 'exc' : '';
      return `<button class="opt ${st ? 'chosen' : ''}" data-act="tri-tag" data-id="${esc(id)}" aria-label="${esc(tagLabel(id))}: ${st === 'inc' ? 'opgenomen' : st === 'exc' ? 'uitgesloten' : 'niet gekozen'}">
        <span class="bx ${st}">${st === 'inc' ? '✓' : st === 'exc' ? '✕' : ''}</span><span class="grow ${st === 'exc' ? 'strike' : ''}">${esc(tagLabel(id))}</span><span class="cnt">${count(id)}</span></button>`; }).join('')
      || `<p class="muted small">${persons ? 'Nog geen personen. Typ @naam in een taak.' : 'Nog geen tags.'}</p>`}
    <div class="popfoot"><button class="btn sm ghost" data-act="pop-clear" data-v="${key}">Wissen</button><button class="btn sm primary" data-act="pop-close">Klaar</button></div></div>`;
}

// ---------- volledige filter (trechter) ----------
let fsName = '';
function openFilterScreen() { openPop = null; fsName = ''; renderFilterScreen(); $('#filtersheet').hidden = false; }
function renderFilterScreen() {
  const panel = $('#filtersheet .panel');
  const list = currentList();
  const n = poolFor(list).filter(matchFilter).length;
  const tags = [...state.tags.values()].sort((a, b) => a.name.localeCompare(b.name));
  const st = id => filter.tags.includes(id) ? 'inc' : filter.exc.includes(id) ? 'exc' : '';
  const greens = filter.tags.length;
  panel.innerHTML = `
    <div class="sheet-head"><button class="btn" data-close>✕ Sluiten</button><button class="btn primary" id="fs-show" data-close>${showCount(n)}</button></div>
    <h1>Filter</h1>
    <span class="lbl">🔍 Zoektekst · in titel, uitleg en tags</span>
    <div class="searchrow"><input id="fs-q" type="search" placeholder="Geen zoektekst" value="${esc(filter.q)}" autocomplete="off">
      ${filter.q ? '<button class="btn sm ghost" data-act="fs-q-clear" aria-label="Zoektekst wissen">✕</button>' : ''}</div>
    <span class="lbl">📅 Datum · één keuze</span>
    <div class="filters">${WHEN_OPTS.map(([v, , s]) => `<button class="chip ${(filter.when || '') === v ? 'on' : ''}" data-act="pick-when" data-v="${v}">${s}</button>`).join('')}</div>
    <span class="lbl">★ Ster</span>
    <div class="filters"><button class="chip ${filter.star ? '' : 'on'}" data-act="star-filter" data-v="">Alle taken</button>
      <button class="chip ${filter.star ? 'on' : ''}" data-act="star-filter" data-v="1">★ Met ster</button></div>
    <span class="lbl">⚑ Prioriteit · meerdere</span>
    <div class="filters">${[1, 2, 3, 4].map(p => `<button class="chip ${filter.prio.includes(p) ? 'on' : ''}" data-act="prio-filter" data-v="${p}" aria-pressed="${filter.prio.includes(p)}">P${p}</button>`).join('')}</div>
    <span class="lbl">🏷 Tags · groen erin, rood eruit</span>
    <div class="filters">${tags.filter(t => t.kind !== 'persoon').map(t => triChip(t.id, st(t.id), 'tri-tag')).join('') || '<span class="muted small">Nog geen tags.</span>'}</div>
    <span class="lbl">👤 Personen · groen erin, rood eruit</span>
    <div class="filters">${tags.filter(t => t.kind === 'persoon').map(t => triChip(t.id, st(t.id), 'tri-tag')).join('') || '<span class="muted small">Nog geen personen.</span>'}</div>
    ${greens > 1 ? `<span class="lbl">Bij meerdere groene tags</span>
    <div class="filters"><button class="chip ${filter.mode === 'all' ? 'on' : ''}" data-act="fs-mode" data-v="all">Taak heeft ze allemaal</button>
      <button class="chip ${filter.mode === 'any' ? 'on' : ''}" data-act="fs-mode" data-v="any">Minstens één</button></div>` : ''}
    ${list ? '' : `<div class="fs-save"><label class="lbl" for="fs-name">Bewaren als lijst</label>
      <div class="row"><input id="fs-name" value="${esc(fsName)}" placeholder="Naam, bv. Huis zonder werk" autocomplete="off"><button class="btn" data-act="fs-save">Bewaar als lijst</button></div>
      ${filter.q ? '<p class="muted small">De zoektekst wordt niet mee bewaard in de lijst.</p>' : ''}</div>`}
    <div class="actions"><button class="btn" data-act="clear-filter">Alles wissen</button></div>`;
}
const showCount = n => `Toon ${n} ${n === 1 ? 'taak' : 'taken'}`;
// Na het typen van een zoektekst: lijst, telling en trechter bijwerken zonder het invoerveld opnieuw te tekenen.
function updateSearchResults() {
  $('#list') && ($('#list').innerHTML = groupedList(poolFor(currentList()).filter(matchFilter)));
  $('.dd.all')?.classList.toggle('act', !filterEmpty());
  const b = $('#fs-show'); if (b && !$('#filtersheet').hidden) b.textContent = showCount(poolFor(currentList()).filter(matchFilter).length);
}
function saveFilterAsList() {
  const name = ($('#fs-name')?.value || '').trim();
  if (!name) { toast('Geef de lijst eerst een naam.'); $('#fs-name')?.focus(); return; }
  const when = filter.when && filter.when !== 'afgevinkt' ? filter.when : null;
  const rule = { all: filter.mode === 'all' ? [...filter.tags] : [], any: filter.mode === 'any' ? [...filter.tags] : [], none: [...filter.exc],
    prio: filter.prio.length === 4 ? [] : [...filter.prio], when, star: filter.star };
  const lid = store.addList({ name, rule, tagId: null });
  $('#filtersheet').hidden = true; clearFilter(); location.hash = '#/lijst/' + lid; toast('Lijst bewaard');
}

function bulkBar() {
  const n = selected.size;
  return `<div class="bulk"><span class="muted">${n} geselecteerd</span>
    <div class="actions">
      <button class="btn sm" data-act="bulk" data-v="tag" ${n ? '' : 'disabled'}>+ tag</button>
      <button class="btn sm" data-act="bulk" data-v="today" ${n ? '' : 'disabled'}>Vandaag</button>
      <button class="btn sm" data-act="bulk" data-v="tomorrow" ${n ? '' : 'disabled'}>Morgen</button>
      ${n ? `<label class="btn sm datechip">📅 Datum…<input type="date" class="bulk-due" aria-label="Datum kiezen voor de geselecteerde taken"></label>` : '<button class="btn sm" disabled>📅 Datum…</button>'}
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
  if (r.star) parts.push('met ster');
  if (r.when) parts.push({ vandaag: 'tot vandaag', week: 'deze week', 'te-laat': 'te laat', 'geen-datum': 'zonder datum' }[r.when]);
  return parts.join(' · ') || 'alle taken';
}

function viewLists() {
  const lists = [...state.lists.values()].sort((a, b) => (a.order || 0) - (b.order || 0));
  main.innerHTML = `<h1>Lijsten</h1>
    <p class="lead">Een lijst is een bewaarde selectie van tags: groen hoort erbij, rood valt weg. Eén taak kan in meerdere lijsten tegelijk staan.</p>
    <div class="lists">${[...Object.values(BUILTIN), ...lists].map(l => {
      const n = openTasks().filter(t => matchRule(t, l.rule || {})).length;
      return `<a class="listcard" href="#/lijst/${esc(l.id)}"><span class="n">${esc(l.name)}</span><span class="c">${n} open</span><span class="r">${l.builtin ? 'vaste lijst · ' : ''}${esc(ruleText(l.rule))}</span></a>`;
    }).join('') || '<p class="muted">Nog geen lijsten.</p>'}</div>
    <div class="actions col"><button class="btn primary" data-act="new-list">Nieuwe lijst</button></div>
    <p class="muted small">Tip: op het scherm Taken stel je met de trechter een filter samen en kies je “Bewaar als lijst”.</p>`;
}

function viewTags() {
  const tags = [...state.tags.values()].sort((a, b) => (a.kind === 'persoon') - (b.kind === 'persoon') || a.name.localeCompare(b.name));
  const count = id => openTasks().filter(t => (t.tagIds || []).includes(id)).length;
  main.innerHTML = `<h1>Tags</h1>
    <p class="lead">Tik op een tag om hem te hernoemen, samen te voegen of te verwijderen. Taken passen vanzelf mee aan.</p>
    ${tags.map(t => `<button class="row" data-act="edit-tag" data-id="${esc(t.id)}">
      <span class="tag ${t.kind === 'persoon' ? 'per' : ''}">${esc(tagLabel(t.id))}</span>
      <span class="muted small grow">${esc(t.kind)}${t.uitleg ? ` · ${esc(t.uitleg)}` : ''}</span><span class="cnt">${count(t.id)} open</span></button>`).join('') || '<p class="muted">Nog geen tags. Typ #iets in een nieuwe taak.</p>'}
    <div class="actions col"><button class="btn" data-act="new-tag">Nieuwe tag</button></div>`;
}

function viewMore() {
  const size = pref.get('size', 'groot'), style = pref.get('style', 'zon'), kerstAan = pref.get('kerstAuto', 'aan');
  const opt = (k, cur, v, l) => `<button class="chip ${cur === v ? 'on' : ''}" data-act="pref" data-k="${k}" data-v="${v}">${l}</button>`;
  main.innerHTML = `<h1>Meer</h1>
    <h2>Lettergrootte</h2><div class="filters">${opt('size', size, 'normaal', 'Normaal')}${opt('size', size, 'groot', 'Groot')}${opt('size', size, 'extra', 'Extra groot')}</div>
    <h2>Stijl</h2><div class="filters">${opt('style', style, 'zon', 'Zon')}${opt('style', style, 'fjord', 'Fjord')}${opt('style', style, 'avond', 'Avond')}${opt('style', style, 'kerst', 'Kerst')}</div>
    <h2>Kerst in december</h2><div class="filters">${opt('kerstAuto', kerstAan, 'aan', 'Automatisch')}${opt('kerstAuto', kerstAan, 'uit', 'Nee')}</div>
    <p class="muted small">In december schakelt de app één keer vanzelf naar Kerst; na Driekoningen komt je vorige stijl terug. Je kunt hierboven altijd een andere stijl kiezen.</p>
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
      prio: (r.prio || []).length ? [...r.prio] : [1, 2, 3, 4], when: r.when || null, star: !!r.star }
    : { id: null, name: preset.name || '', inc: preset.inc || [], exc: preset.exc || [], mode: 'all', prio: preset.prio || [1, 2, 3, 4], when: preset.when || null };
  renderListEditor();
  $('#listsheet').hidden = false;
}
function draftRule() {
  return { all: draft.mode === 'all' ? [...draft.inc] : [], any: draft.mode === 'any' ? [...draft.inc] : [], none: [...draft.exc],
    prio: draft.prio.length === 4 ? [] : [...draft.prio], when: draft.when, star: !!draft.star };
}
function renderListEditor() {
  const panel = $('#listsheet .panel');
  const name = $('#le-name')?.value; if (name !== undefined) draft.name = name;
  const tags = [...state.tags.values()].sort((a, b) => (a.kind === 'persoon') - (b.kind === 'persoon') || a.name.localeCompare(b.name));
  const rule = draftRule();
  const hits = openTasks().filter(t => matchRule(t, rule)).sort(sortTasks);
  const whens = [['', 'Altijd'], ['vandaag', 'Tot vandaag'], ['week', 'Deze week'], ['te-laat', 'Te laat'], ['geen-datum', 'Zonder datum']];
  panel.innerHTML = `
    <div class="sheet-head"><button class="btn" data-close>✕ Annuleren</button><button class="btn primary" data-act="le-save">Bewaren</button></div>
    <h1>${draft.id ? 'Lijst aanpassen' : 'Nieuwe lijst'}</h1>
    <label class="lbl" for="le-name">Naam</label>
    <input id="le-name" value="${esc(draft.name)}" placeholder="bv. Laadpaal, Werk zonder telefoontjes" autocomplete="off">
    <span class="lbl">Tags</span>
    <p class="muted small le-help">Tik één keer: <span class="tagchip-demo inc">✓ groen</span> taken met die tag horen erbij. Nog eens: <span class="tagchip-demo exc">✕ rood</span> taken met die tag vallen weg. Nog eens: uit.</p>
    <div class="filters">${tags.map(t => triChip(t.id, draft.inc.includes(t.id) ? 'inc' : draft.exc.includes(t.id) ? 'exc' : '', 'le-tag')).join('') || '<span class="muted small">Nog geen tags.</span>'}</div>
    ${draft.inc.length > 1 ? `<span class="lbl">Bij meerdere groene tags</span>
    <div class="filters"><button class="chip ${draft.mode === 'all' ? 'on' : ''}" data-act="le-mode" data-v="all">Taak heeft ze allemaal</button>
      <button class="chip ${draft.mode === 'any' ? 'on' : ''}" data-act="le-mode" data-v="any">Minstens één ervan</button></div>` : ''}
    <span class="lbl">Ster</span>
    <div class="filters"><button class="chip ${draft.star ? '' : 'on'}" data-act="le-star" data-v="">Alle taken</button>
      <button class="chip ${draft.star ? 'on' : ''}" data-act="le-star" data-v="1">★ Enkel met ster</button></div>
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
    <div class="sheet-head"><button class="btn primary" data-close>💾 Bewaar</button>
      <button class="btn outline" data-act="sheet-done">${t.done ? '↺ Terugzetten' : '✓ Afvinken'}</button>
      <button class="btn outline star-btn ${t.star ? 'on' : ''}" data-act="sheet-star" aria-pressed="${!!t.star}" aria-label="${t.star ? 'Ster weghalen' : 'Ster geven'}">${t.star ? '★' : '☆'}</button></div>
    <label class="lbl" for="e-title">Taak</label>
    <textarea id="e-title" rows="2">${esc(t.title)}</textarea>
    ${t.url ? leesBlok(t) : ''}
    <label class="lbl" for="e-notes">Uitleg</label>
    <textarea id="e-notes" rows="3" placeholder="Meer uitleg, een link…">${esc(t.notes || '')}</textarea>
    <span class="lbl">Prioriteit</span>
    <div class="filters">${[1, 2, 3, 4].map(p => `<button class="chip prio-${p} ${(t.prio || 4) === p ? 'on' : ''}" data-act="set-prio" data-v="${p}">P${p}</button>`).join('')}</div>
    <span class="lbl">Datum</span>
    <div class="filters">
      <button class="chip ${t.due === today() ? 'on' : ''}" data-act="set-due" data-v="${today()}">Vandaag</button>
      <button class="chip ${t.due === addDays(new Date(), 1) ? 'on' : ''}" data-act="set-due" data-v="${addDays(new Date(), 1)}">Morgen</button>
      ${dateChip('id="e-due"', t.due && t.due !== today() && t.due !== addDays(new Date(), 1) ? t.due : '', 'Andere datum')}
      <button class="chip ${!t.due ? 'on' : ''}" data-act="set-due" data-v="">Geen</button>
    </div>
    ${tagPicker(t, false)}
    ${tagPicker(t, true)}
    <span class="lbl">Gekoppelde taken</span>
    ${(t.links || []).filter(l => state.tasks.has(l)).map(l => `<div class="linkrow"><button class="linkto" data-act="open" data-id="${esc(l)}">${esc(state.tasks.get(l).title)}</button><button class="btn sm ghost" data-act="unlink" data-id="${esc(l)}" aria-label="Ontkoppelen">✕</button></div>`).join('') || '<p class="muted small">Geen.</p>'}
    ${others.length ? `<input id="e-link" type="search" placeholder="Zoek een taak om te koppelen" autocomplete="off"><div id="e-link-res" class="linkres"></div>` : ''}
    <div class="actions col"><button class="btn danger" data-act="delete-task">Taak verwijderen</button></div>`;
  sheet.hidden = false;
}
// Tags of personen op de fiche: wat er al op staat (✕ haalt weg), suggesties om met één tik toe te voegen,
// en een zoekveld dat ook een nieuwe tag of persoon kan maken.
function tagPicker(t, persons) {
  const on = (t.tagIds || []).filter(id => state.tags.has(id) && isPerson(id) === persons);
  const k = persons ? 'per' : 'tag';
  return `<span class="lbl">${persons ? '👤 Personen' : '🏷 Tags'}</span>
    <div class="filters">${on.map(tid => `<button class="tag ${persons ? 'per' : ''}" data-act="untag" data-id="${esc(tid)}" aria-label="${esc(tagLabel(tid))} weghalen">${esc(tagLabel(tid))} ✕</button>`).join('')
      || `<span class="muted small">${persons ? 'Nog geen personen.' : 'Nog geen tags.'}</span>`}</div>
    <div class="filters sugg" id="sugg-${k}">${suggHtml(t, persons, '')}</div>
    <div class="row"><input class="e-tag" id="e-${k}" data-kind="${k}" placeholder="${persons ? 'Zoek of maak een persoon' : 'Zoek of maak een tag'}" autocomplete="off" enterkeyhint="done">
      <button class="btn sm" data-act="add-tag" data-kind="${k}">+ Nieuw</button></div>`;
}
function tagSuggestions(t, persons, q) {
  q = q.trim().toLowerCase().replace(/^[#@]/, '');
  const use = id => openTasks().filter(x => (x.tagIds || []).includes(id)).length;
  return [...state.tags.values()].filter(g => (g.kind === 'persoon') === persons && !(t.tagIds || []).includes(g.id) && (!q || g.name.includes(q)))
    .sort((a, b) => (q ? a.name.startsWith(q) ? -1 : b.name.startsWith(q) ? 1 : 0 : 0) || use(b.id) - use(a.id) || a.name.localeCompare(b.name));
}
function suggHtml(t, persons, q) {
  const list = tagSuggestions(t, persons, q), max = q ? 12 : 8;
  return list.slice(0, max).map(g => `<button class="tag add ${persons ? 'per' : ''}" data-act="tag-on" data-id="${esc(g.id)}">+ ${esc(tagLabel(g.id))}</button>`).join('')
    + (list.length > max ? `<span class="muted small">en nog ${list.length - max}, typ om te zoeken</span>` : '')
    + (q.trim() && !list.length ? `<span class="muted small">Nog niet bestaand: tik op “+ Nieuw”.</span>` : '');
}
function addTagToTask(tid) { const t = state.tasks.get(editing); if (!t || !tid) return; saveSheetText();
  store.updateTask(editing, { tagIds: [...new Set([...(t.tagIds || []), tid])] }); openTask(editing); }
function addTagFromField(kind) {
  const inp = $('#e-' + kind); const raw = (inp?.value || '').trim(); if (!raw) { inp?.focus(); return; }
  const t = state.tasks.get(editing); const persons = kind === 'per';
  const exact = tagSuggestions(t, persons, raw).find(g => g.name === raw.toLowerCase().replace(/^[#@]/, ''));
  const name = raw.replace(/^[#@]/, '').trim().toLowerCase().replace(/\s+/g, '-');
  const existed = exact || store.findTag(name);
  addTagToTask(existed ? existed.id : store.ensureTag(name, persons ? 'persoon' : 'onderwerp'));
  toast(existed ? 'Toegevoegd' : (persons ? 'Nieuwe persoon @' : 'Nieuwe tag #') + name);
}

// Datumknop met kalendericoon en leesbare datum. Het echte datumveld ligt onzichtbaar over de knop,
// zodat een tik de datumkiezer van de telefoon opent.
function dateChip(attrs, value, empty) {
  return `<label class="chip datechip ${value ? 'on' : ''}"><span aria-hidden="true">📅 ${value ? fmtDue(value) : empty}</span>
    <input type="date" ${attrs} value="${esc(value)}" aria-label="Datum kiezen"></label>`;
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
  if (title && title !== t.title) { patch.title = title; if (t.titelVoorlopig) patch.titelVoorlopig = false; } // zelf aangepast: Claude laat de titel staan
  if (notes !== (t.notes || '')) patch.notes = notes;
  if (Object.keys(patch).length) store.updateTask(editing, patch);
}
function closeSheet() { saveSheetText(); editing = null; $('#sheet').hidden = true; render(); }

// ---------- eenvoudige dialogen in de pagina ----------
function ask({ title, body = '', fields = [], buttons }) {
  return new Promise((resolve) => {
    const d = $('#dialog');
    d.querySelector('.panel').innerHTML = `<h2>${esc(title)}</h2>${body}
      ${fields.map(f => f.type === 'textarea'
        ? `<label class="lbl" for="d-${f.k}">${esc(f.label)}</label><textarea id="d-${f.k}" rows="3" placeholder="${esc(f.placeholder || '')}">${esc(f.value || '')}</textarea>${f.hint ? `<p class="muted small">${esc(f.hint)}</p>` : ''}`
        : f.type === 'select'
        ? `<label class="lbl" for="d-${f.k}">${esc(f.label)}</label><select id="d-${f.k}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${v === f.value ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
        : `<label class="lbl" for="d-${f.k}">${esc(f.label)}</label><input id="d-${f.k}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}" autocomplete="off">`).join('')}
      <div class="actions">${buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div>`;
    d.hidden = false;
    setTimeout(() => d.querySelector('input,select,textarea')?.focus(), 50);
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
    case 'star': e.stopPropagation(); store.updateTask(id, { star: !state.tasks.get(id).star }); break;
    case 'open': openTask(id); break;
    case 'pick': selected.has(id) ? selected.delete(id) : selected.add(id); render(); break;
    case 'filter-tag': e.stopPropagation();
      if (selecting) { const tid = el.closest('.task')?.dataset.id; if (tid) { selected.has(tid) ? selected.delete(tid) : selected.add(tid); render(); } return; }
      if (editing) closeSheet();
      if (location.hash.startsWith('#/tags') || location.hash.startsWith('#/lijsten')) { clearFilter(); filter.tags = [id]; location.hash = '#/taken'; return; }
      if (!filter.tags.includes(id)) { filter.exc = filter.exc.filter(x => x !== id); filter.tags = [...filter.tags, id]; } // tag op een taak: groen erbij
      render(); break;
    case 'when': filter.when = filter.when === el.dataset.v ? null : el.dataset.v; render(); break;
    case 'pop': openPop = openPop === el.dataset.v ? null : el.dataset.v; render(); break;
    case 'pop-close': openPop = null; render(); break;
    case 'pop-clear': { const persons = el.dataset.v === 'pers'; filter.tags = filter.tags.filter(x => isPerson(x) !== persons); filter.exc = filter.exc.filter(x => isPerson(x) !== persons); refresh(); } break;
    case 'pick-when': filter.when = el.dataset.v || null; openPop = null; refresh(); break;
    case 'prio-filter': { const n = +el.dataset.v; filter.prio = filter.prio.includes(n) ? filter.prio.filter(x => x !== n) : [...filter.prio, n].sort(); refresh(); } break;
    case 'prio-default': filter.prio = [...PRIO_DEFAULT]; refresh(); break;
    case 'tri-tag': // uit → groen → rood → uit
      if (filter.tags.includes(id)) { filter.tags = filter.tags.filter(x => x !== id); filter.exc = [...filter.exc, id]; }
      else if (filter.exc.includes(id)) filter.exc = filter.exc.filter(x => x !== id);
      else filter.tags = [...filter.tags, id];
      refresh(); break;
    case 'star-toggle': filter.star = !filter.star; openPop = null; refresh(); break;
    case 'star-filter': filter.star = !!el.dataset.v; refresh(); break;
    case 'fs-mode': filter.mode = el.dataset.v; refresh(); break;
    case 'fs-save': saveFilterAsList(); break;
    case 'filter-screen': openFilterScreen(); break;
    case 'clear-filter': clearFilter(); refresh(); break;
    case 'fs-q-clear': filter.q = ''; showSearch = false; refresh(); break;
    case 'search': showSearch = !(showSearch || filter.q); if (!showSearch) filter.q = ''; render(); if (showSearch) $('#q')?.focus(); break;
    case 'select-mode': selecting = !selecting; selected.clear(); render(); break;
    case 'bulk': await bulk(el.dataset.v); break;
    case 'add': openAdd(); break;
    case 'cap-add': addFromCapture(); break;
    case 'cap-skip': capSkip.add(id); previewCapture(); break;
    case 'cap-restore': $('#cap').value = capDraft; el.remove(); previewCapture(); $('#cap').focus(); break;
    case 'structure': await structureCapture(); break;
    case 'rv-back': capReview = null; renderAdd(); break;
    case 'rv-del': capReview.splice(+el.dataset.i, 1); if (!capReview.length) capReview = null; renderAdd(); break;
    case 'rv-prio': { const r = capReview[+el.dataset.i]; r.prio = r.prio % 4 + 1; renderAdd(); } break;
    case 'rv-untag': { const r = capReview[+el.dataset.i]; r.tags = r.tags.filter(g => g.name !== el.dataset.n); renderAdd(); } break;
    case 'rv-add': addReviewed(); break;
    case 'new-list': openListEditor(null); break;
    case 'list-menu': openListEditor(el.dataset.id); break;
    case 'list-info': { const l = BUILTIN[el.dataset.id]; await ask({ title: 'Lijst ' + l.name, body: `<p class="muted small">Vaste lijst, zit in de app zelf.</p>${l.uitleg.map(x => `<p>${esc(x)}</p>`).join('')}`, buttons: [{ label: 'OK', v: 'ok', cls: 'primary' }] }); } break;
    case 'le-tag': { const d = draft; if (d.inc.includes(id)) { d.inc = d.inc.filter(x => x !== id); d.exc.push(id); }
      else if (d.exc.includes(id)) d.exc = d.exc.filter(x => x !== id); else d.inc.push(id); renderListEditor(); } break;
    case 'le-star': draft.star = !!el.dataset.v; renderListEditor(); break;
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
    case 'pref':
      pref.set(el.dataset.k, el.dataset.v);
      // Kerst automatisch uitzetten terwijl het automatisch aanstond: meteen terug naar de vorige stijl.
      if (el.dataset.k === 'kerstAuto' && el.dataset.v === 'uit' && pref.get('style') === 'kerst' && pref.get('stijlVoorKerst', '')) {
        pref.set('style', pref.get('stijlVoorKerst', 'zon')); try { localStorage.removeItem('facienda.stijlVoorKerst'); } catch (e) {}
      }
      if (el.dataset.k === 'style' && el.dataset.v !== 'kerst') { try { localStorage.removeItem('facienda.stijlVoorKerst'); } catch (e) {} }
      applyPrefs(); render(); break;
    case 'reset-demo': store.resetDemo(); toast('Voorbeeldtaken teruggezet'); break;
    case 'signin': try { await store.signIn(); } catch (err) { showError(err); } break;
    case 'signout': await store.signOut(); break;
    case 'export': exportFile(); break;
    // in de taakfiche
    case 'sheet-done': { const t = state.tasks.get(editing); saveSheetText(); store.setDone(editing, !t.done); closeSheet(); } break;
    case 'sheet-star': saveSheetText(); store.updateTask(editing, { star: !state.tasks.get(editing).star }); openTask(editing); break;
    case 'set-prio': saveSheetText(); store.updateTask(editing, { prio: +el.dataset.v }); openTask(editing); break;
    case 'set-due': saveSheetText(); store.updateTask(editing, { due: el.dataset.v || null }); openTask(editing); break;
    case 'untag': saveSheetText(); store.updateTask(editing, { tagIds: state.tasks.get(editing).tagIds.filter(x => x !== id) }); openTask(editing); break;
    case 'add-tag': addTagFromField(el.dataset.kind); break;
    case 'tag-on': addTagToTask(id); break;
    case 'link': saveSheetText(); store.linkTasks(editing, id, true); openTask(editing); toast('Gekoppeld'); break;
    case 'unlink': saveSheetText(); store.linkTasks(editing, id, false); openTask(editing); break;
    case 'resummarize': store.requestSummary(editing); openTask(editing); toast('Samenvatting wordt gemaakt'); break;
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
    { k: 'uitleg', label: 'Wanneer gebruiken (voor Claude)', type: 'textarea', value: t.uitleg || '',
      placeholder: 'bv. Iets wat pas later aandacht vraagt. Altijd met een datum.',
      hint: 'Claude leest dit bij Structureer en in de connector, en kiest de tag dan zelf als hij past.' },
    { k: 'into', label: 'Samenvoegen met', type: 'select', value: '', options: [['', 'niet samenvoegen'], ...others.map(o => [o.id, tagLabel(o.id)])] },
  ], buttons: [{ label: 'Verwijderen', v: 'del', cls: 'danger' }, { label: 'Annuleren', v: 'no' }, { label: 'Bewaren', v: 'ok', cls: 'primary' }] });
  if (r.action === 'del') { store.deleteTag(tid); toast('Tag verwijderd'); }
  if (r.action === 'ok') {
    if (r.into) { store.mergeTag(tid, r.into); toast('Samengevoegd'); return; }
    const name = r.name.replace(/^[#@]/, '').toLowerCase().replace(/\s+/g, '-');
    const clash = store.findTag(name);
    if (clash && clash.id !== tid) { toast('Die naam bestaat al. Kies “Samenvoegen met”.'); return; }
    store.updateTag(tid, { name: name || t.name, kind: r.kind, uitleg: r.uitleg.slice(0, 500) });
  }
}

function exportFile() {
  const blob = new Blob([JSON.stringify(store.exportAll(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `facienda-${today()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// Na een wijziging van de filter: scherm en (als het open staat) het filterscherm opnieuw tekenen.
function refresh() { render(); if (!$('#filtersheet').hidden) renderFilterScreen(); }

// ---------- taak toevoegen (onderblad met +) ----------
let capText = '', capSkip = new Set(), capReview = null; // tekst in het invoerveld, weggetikte herkende tags, voorstel van Claude
let capDraft = ''; // tekst die je wegdeed zonder toe te voegen: terug te halen met een knop
const tagRef = (id) => state.tags.get(id);
// Een nieuwe taak begint altijd met een leeg veld. (Vroeger las renderAdd de tekst uit het verborgen oude veld terug.)
function openAdd() { capSkip = new Set(); capReview = null; capText = ''; if ($('#cap')) $('#cap').value = ''; renderAdd(); $('#addsheet').hidden = false; setTimeout(() => $('#cap')?.focus(), 60); }
function closeAdd() { const v = ($('#cap')?.value || capText).trim(); if (v) capDraft = v; $('#addsheet').hidden = true; }
function listTagIds() { const l = currentList(); return (l?.rule?.all || []).filter(id => state.tags.has(id)); }
function renderAdd() {
  const panel = $('#addsheet .panel');
  if ($('#cap')) capText = $('#cap').value;
  if (capReview) { renderReview(panel); return; }
  const canAi = state.mode === 'demo' || state.mode === 'firebase';
  panel.innerHTML = `
    <div class="sheet-head"><button class="btn" data-close>✕ Sluiten</button><button class="btn primary" data-act="cap-add">Toevoegen</button></div>
    <label class="lbl" for="cap">Nieuwe taak</label>
    <textarea id="cap" rows="3" placeholder="Dicteer of typ, bv. ‘Griet bellen over kerst #huis morgen P1’">${esc(capText)}</textarea>
    ${!capText && capDraft ? `<button class="btn sm ghost" data-act="cap-restore">↺ Vorige tekst terugzetten</button>` : ''}
    <div id="cap-preview" class="cap-preview" hidden></div>
    <p class="hint">#tag · @persoon · P1–P4 · morgen, vrijdag, 15/12 · elke regel wordt een taak. Bestaande tags herkent de app ook zonder # of @.</p>
    ${canAi ? `<button class="btn ai" data-act="structure">✨ Structureer met Claude</button>
    <p class="hint">Voor een langere, gedicteerde tekst: Claude maakt er taken van met datum, prioriteit en tags. Je ziet ze eerst na voor ze erbij komen.</p>` : ''}`;
  previewCapture();
}
// Elke regel: snelle notatie + bestaande tags die als gewoon woord voorkomen (+ de groene tags van de open lijst).
function parseCapture(text) {
  const tags = [...state.tags.values()];
  return text.split(/\n+/).map(s => s.trim()).filter(Boolean).map(line => {
    const p = parseQuick(line);
    const named = p.tags.map(t => t.name);
    const auto = matchExistingTags(p.title, tags, named).map(t => t.id);
    const extra = [...new Set([...auto, ...listTagIds()])].filter(id => !capSkip.has(id) && !named.includes(tagRef(id)?.name));
    return { line, p, extra };
  }).filter(x => x.p.title);
}
function previewCapture() {
  const box = $('#cap-preview'); if (!box) return;
  const rows = parseCapture($('#cap').value);
  if (!rows.length) { box.hidden = true; return; }
  box.innerHTML = rows.map(({ p, extra }) => `<div><b>${esc(p.title)}</b>
    <span class="prio" style="--pc:var(--p${p.prio})">P${p.prio}</span>${p.due ? `<span class="due">${fmtDue(p.due)}</span>` : ''}
    ${p.tags.map(t => `<span class="tag ${t.kind === 'persoon' ? 'per' : ''}">${t.kind === 'persoon' ? '@' : '#'}${esc(t.name)}${store.findTag(t.name) ? '' : ' (nieuw)'}</span>`).join('')}
    ${extra.map(id => `<button class="tag auto ${tagRef(id).kind === 'persoon' ? 'per' : ''}" data-act="cap-skip" data-id="${esc(id)}" aria-label="${esc(tagLabel(id))} niet toevoegen">${esc(tagLabel(id))} ✕</button>`).join('')}</div>`).join('');
  box.hidden = false;
}
function addFromCapture() {
  const raw = ($('#cap')?.value || '').trim();
  // Enkel een link geplakt: op de leeslijst, met samenvatting.
  if (/^https?:\/\/\S+$/i.test(raw)) { capText = ''; capDraft = ''; $('#cap').value = ''; $('#addsheet').hidden = true; addShared({ link: raw }); return; }
  const rows = parseCapture(raw);
  if (!rows.length) { toast('Typ of dicteer eerst een taak.'); $('#cap')?.focus(); return; }
  for (const { line, p, extra } of rows) {
    const tagIds = [...new Set([...p.tags.map(tg => store.ensureTag(tg.name, tg.kind)), ...extra])];
    store.addTask({ title: p.title, tagIds, prio: p.prio, due: p.due, source: line });
  }
  capText = ''; capDraft = ''; $('#cap').value = ''; $('#addsheet').hidden = true;
  toast(rows.length === 1 ? 'Taak toegevoegd' : `${rows.length} taken toegevoegd`);
}

// ---------- structureren met Claude ----------
function structError(err) {
  const code = String(err?.code || '').replace('functions/', '');
  if (!navigator.onLine || code === 'unavailable') return 'Geen verbinding. Gewoon Toevoegen werkt wel.';
  if (code === 'not-found') return 'De Claude-functie is nog niet geïnstalleerd.';
  if (code === 'permission-denied' || code === 'unauthenticated') return 'Claude mag enkel voor jouw account werken.';
  if (code === 'deadline-exceeded') return 'Claude antwoordde niet op tijd. Probeer nog eens.';
  return 'Structureren lukte niet: ' + (err?.message || err);
}
async function structureCapture() {
  const text = ($('#cap')?.value || '').trim();
  if (!text) { toast('Typ of dicteer eerst iets.'); $('#cap')?.focus(); return; }
  capText = text;
  const btn = $('#addsheet [data-act="structure"]'); if (btn) { btn.disabled = true; btn.textContent = '✨ Claude leest mee…'; }
  try {
    const tasks = await store.structure(text, [...state.tags.values()].map(t => ({ name: t.name, kind: t.kind, uitleg: t.uitleg || '' })));
    if ($('#addsheet').hidden) return;
    if (!tasks.length) { toast('Claude vond geen taken in deze tekst.'); renderAdd(); return; }
    const listTags = listTagIds().map(id => ({ name: tagRef(id).name, kind: tagRef(id).kind, isNew: false }));
    capReview = tasks.map(t => ({ ...t, tags: [...t.tags, ...listTags.filter(g => !t.tags.some(x => x.name === g.name))] }));
    renderAdd();
  } catch (err) { console.warn(err); toast(structError(err)); renderAdd(); }
}
function renderReview(panel) {
  const n = capReview.length;
  panel.innerHTML = `
    <div class="sheet-head"><button class="btn" data-act="rv-back">‹ Tekst</button><button class="btn primary" data-act="rv-add">Voeg ${n} toe</button></div>
    <h1>Voorstel van Claude</h1>
    <p class="muted small">Pas aan waar nodig. Tik op P om de prioriteit te wijzigen, op ✕ om iets weg te halen.</p>
    ${capReview.map((t, i) => `<div class="rv">
      <div class="row"><textarea class="rv-title" data-i="${i}" rows="1" aria-label="Taak ${i + 1}">${esc(t.title)}</textarea>
        <button class="btn sm ghost" data-act="rv-del" data-i="${i}" aria-label="Taak weghalen">✕</button></div>
      ${t.notes ? `<p class="muted small rv-notes">${esc(t.notes)}</p>` : ''}
      <div class="tm"><button class="chip prio-chip" style="--pc:var(--p${t.prio})" data-act="rv-prio" data-i="${i}" aria-label="Prioriteit P${t.prio}, tik om te wijzigen">P${t.prio}</button>
        ${dateChip(`class="rv-due" data-i="${i}"`, t.due || '', 'Geen datum')}
        ${t.tags.map(g => `<button class="tag ${g.kind === 'persoon' ? 'per' : ''}" data-act="rv-untag" data-i="${i}" data-n="${esc(g.name)}">${g.kind === 'persoon' ? '@' : '#'}${esc(g.name)}${g.isNew && !store.findTag(g.name) ? ' (nieuw)' : ''} ✕</button>`).join('')}</div>
    </div>`).join('')}`;
}
function addReviewed() {
  const items = capReview.filter(t => t.title.trim());
  for (const t of items) {
    const tagIds = [...new Set(t.tags.map(g => store.ensureTag(g.name, g.kind === 'persoon' ? 'persoon' : g.kind || 'onderwerp')))];
    store.addTask({ title: t.title.trim(), notes: t.notes || '', tagIds, prio: t.prio, due: t.due || null, source: 'claude: ' + capText.slice(0, 500) });
  }
  capReview = null; capText = ''; capDraft = ''; if ($('#cap')) $('#cap').value = ''; $('#addsheet').hidden = true;
  toast(items.length === 1 ? 'Taak toegevoegd' : `${items.length} taken toegevoegd`);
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

// ---------- leeslijst: links delen vanuit de browser ----------
// Het manifest (share_target) opent de app als ./?titel=…&tekst=…&link=… . Chrome op Android zet de link meestal in "tekst".
// De taak krijgt #lezen en P4 (zo blijft ze uit de gewone takenlijst) en komt in de lijst "Leeslijst".
// De Firebase-functie "leeslink" zet daarna een samenvatting van Claude in de uitleg.
const SHARE_KEY = 'facienda.gedeeld';
const LEES_UITLEG = 'Artikels en links om later te lezen, gedeeld vanuit de browser. Claude zet er een korte samenvatting bij.';
let pendingShare = (() => {
  const q = new URLSearchParams(location.search);
  if (q.has('titel') || q.has('tekst') || q.has('link')) {
    const d = { titel: q.get('titel') || '', tekst: q.get('tekst') || '', link: q.get('link') || '' };
    try { sessionStorage.setItem(SHARE_KEY, JSON.stringify(d)); } catch (e) {} // bewaard voor als je je eerst nog moet aanmelden
    history.replaceState(null, '', location.pathname + '#/taken');
    return d;
  }
  try { return JSON.parse(sessionStorage.getItem(SHARE_KEY)) || null; } catch (e) { return null; }
})();
function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return url; } }
function leesStatus(t) {
  if (t.samenvatting === 'wachten' || t.samenvatting === 'bezig') return '<span class="lk lees-bezig">✨ samenvatting…</span>';
  if (t.samenvatting === 'mislukt') return '<span class="lk">⚠ geen samenvatting</span>';
  return '';
}
function leesBlok(t) {
  const bezig = t.samenvatting === 'wachten' || t.samenvatting === 'bezig';
  return `<div class="lees">
    <a class="btn outline" href="${esc(t.url)}" target="_blank" rel="noopener">🌐 Artikel openen · ${esc(hostOf(t.url))}</a>
    ${bezig ? `<p class="hint">✨ Claude maakt een samenvatting. Die verschijnt zo in de uitleg.</p>` : ''}
    ${t.samenvatting === 'mislukt' ? `<p class="hint">⚠ Geen samenvatting: ${esc(t.samenvattingFout || 'onbekende fout')}</p>` : ''}
    ${!bezig && t.samenvatting !== 'klaar' ? `<button class="btn sm ai" data-act="resummarize">✨ ${t.samenvatting === 'mislukt' ? 'Opnieuw proberen' : 'Samenvatting maken'}</button>` : ''}
  </div>`;
}
function addShared(d) {
  d = { titel: '', tekst: '', link: '', ...d };
  const all = `${d.link} ${d.tekst} ${d.titel}`;
  const url = (all.match(/https?:\/\/[^\s<>"]+/i)?.[0] || '').replace(/[).,;!?]+$/, '');
  if (!url) { // geen link: gewoon een taak van de tekst maken
    const title = (d.titel || d.tekst).trim().slice(0, 200);
    if (title) { store.addTask({ title, notes: d.titel && d.tekst ? d.tekst : '', source: 'gedeeld' }); toast('Taak toegevoegd'); }
    location.hash = '#/taken'; render(); return;
  }
  const dup = [...state.tasks.values()].find(t => t.url === url && !t.done);
  if (dup) { location.hash = '#/taken'; render(); openTask(dup.id); toast('Stond al op je leeslijst'); return; }
  const tagId = store.ensureTag('lezen', 'soort', { uitleg: LEES_UITLEG });
  let list = [...state.lists.values()].find(l => (l.rule?.all || []).length === 1 && l.rule.all[0] === tagId);
  const listId = list ? list.id : store.addList({ name: 'Leeslijst', rule: { all: [tagId], any: [], none: [], prio: [1, 2, 3, 4], when: null } });
  const extra = d.tekst.replace(url, '').trim();
  const title = (d.titel || (extra && extra.length < 150 ? extra : '') || `Artikel op ${hostOf(url)}`).replace(/\s+/g, ' ').trim().slice(0, 200);
  const notes = extra && extra !== title ? extra.slice(0, 2000) : '';
  store.addTask({ title, notes, tagIds: [tagId], prio: 4, url, titelVoorlopig: true, source: 'gedeeld: ' + url });
  location.hash = '#/lijst/' + listId; render();
  toast(state.mode === 'firebase' && !navigator.onLine ? 'Op je leeslijst. De samenvatting volgt als je weer online bent.' : 'Op je leeslijst gezet. De samenvatting volgt zo.');
}

// ---------- router en tekenen ----------
function setTab(tab) { document.querySelectorAll('.tabbar a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab)); }
function render() {
  if (!state.ready) { main.innerHTML = '<p class="muted pad">Laden…</p>'; return; }
  if (!state.user) { setTab(''); viewLogin(); return; }
  const h = location.hash || '#/taken';
  const keepFocus = document.activeElement?.id === 'q' ? $('#q').selectionStart : null;
  document.body.dataset.screen = h.startsWith('#/lijst/') ? 'lijst' : h.startsWith('#/lijsten') ? 'lijsten' : h.startsWith('#/tags') ? 'tags' : h.startsWith('#/meer') ? 'meer' : 'taken';
  $('.top [data-act="select-mode"]')?.classList.toggle('on', selecting);
  $('.top [data-act="search"]')?.classList.toggle('on', showSearch || !!filter.q);
  if (h.startsWith('#/lijst/')) { setTab('lijsten'); const lid = h.slice(8); if (!getList(lid)) { location.hash = '#/lijsten'; return; } viewTasks(lid);
    main.insertAdjacentHTML('afterbegin', `<div class="crumb"><a href="#/lijsten">‹ Lijsten</a>${BUILTIN[lid]
      ? `<button class="btn sm ghost" data-act="list-info" data-id="${esc(lid)}">ⓘ Uitleg</button>`
      : `<button class="btn sm ghost" data-act="list-menu" data-id="${esc(lid)}">Aanpassen</button>`}</div>`); }
  else if (h.startsWith('#/lijsten')) { setTab('lijsten'); viewLists(); }
  else if (h.startsWith('#/tags')) { setTab('tags'); viewTags(); }
  else if (h.startsWith('#/meer')) { setTab('meer'); viewMore(); }
  else { setTab('taken'); viewTasks(null); }
  if (keepFocus !== null && $('#q')) { $('#q').focus(); $('#q').setSelectionRange(keepFocus, keepFocus); }
}

let lastHash = location.hash;
window.addEventListener('hashchange', () => {
  if (location.hash !== lastHash) { clearFilter(); selecting = false; selected.clear(); showSearch = false; }
  openPop = null; $('#dialog').hidden = true; $('#listsheet').hidden = true; $('#filtersheet').hidden = true; if (!$('#addsheet').hidden) closeAdd();
  draft = null; if (editing) { saveSheetText(); editing = null; } $('#sheet').hidden = true;
  lastHash = location.hash; render(); window.scrollTo(0, 0);
});
document.addEventListener('click', (e) => {
  const dc = e.target.closest('.datechip'); if (dc) { const inp = dc.querySelector('input'); try { inp.showPicker(); e.preventDefault(); } catch (err) {} return; }
  const closeOverlay = (o) => { if (o.id === 'sheet') closeSheet(); else if (o.id === 'addsheet') closeAdd(); else { o.hidden = true; if (o.id === 'filtersheet') render(); } };
  if (e.target.closest('[data-close]')) { const o = e.target.closest('.overlay'); if (o) closeOverlay(o); return; }
  if (e.target.classList?.contains('overlay') && ['sheet', 'addsheet', 'filtersheet'].includes(e.target.id)) { closeOverlay(e.target); return; }
  if (openPop && !e.target.closest('.pop, .dd')) { openPop = null; render(); if (!e.target.closest('[data-act]')) return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (el.tagName === 'A') return;
  e.preventDefault();
  act(el.dataset.act, el, e).catch(showError);
});
// ---------- vegen op een taak: naar rechts = verwijderen (na bevestiging) ----------
// Het gebaar start op de taak zelf, niet op de schermrand (daar zit Android-terug).
// touch-action: pan-y laat verticaal scrollen aan de browser; tikken blijft gewoon werken.
let swipe = null, swallowClick = null;
const SWIPE_EDGE = 24, SWIPE_START = 12;
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const el = e.target.closest('#list .task'); if (!el || selecting) return;
  if (e.clientX < SWIPE_EDGE || e.clientX > window.innerWidth - SWIPE_EDGE) return;
  swipe = { el, id: el.dataset.id, x: e.clientX, y: e.clientY, dx: 0, on: false, pid: e.pointerId };
});
document.addEventListener('pointermove', (e) => {
  if (!swipe || e.pointerId !== swipe.pid) return;
  const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
  if (!swipe.on) {
    if (Math.abs(dy) > SWIPE_START && Math.abs(dy) > Math.abs(dx)) { swipe = null; return; } // verticaal: scrollen
    if (dx < -SWIPE_START) { swipe = null; return; } // naar links: (nog) geen actie
    if (dx < SWIPE_START || !swipe.el.isConnected) return;
    swipe.on = true;
    const bg = document.createElement('div'); bg.className = 'swipe-bg'; bg.innerHTML = '<span>🗑 Verwijderen</span>';
    bg.style.top = swipe.el.offsetTop + 'px'; bg.style.height = swipe.el.offsetHeight + 'px';
    swipe.el.before(bg); swipe.bg = bg; swipe.el.classList.add('swiping');
    try { swipe.el.setPointerCapture(e.pointerId); } catch (err) {}
  }
  swipe.dx = Math.max(0, dx);
  swipe.el.style.transform = `translateX(${swipe.dx}px)`;
  swipe.bg.classList.toggle('armed', swipe.dx > swipe.el.offsetWidth * 0.35);
});
async function endSwipe(e, cancelled) {
  if (!swipe || e.pointerId !== swipe.pid) return;
  const s = swipe; swipe = null; if (!s.on) return;
  swallowClick = s.el; setTimeout(() => { swallowClick = null; }, 400); // de klik die op het vegen volgt mag de fiche niet openen
  const reset = () => { s.el.classList.remove('swiping'); s.el.style.transform = ''; setTimeout(() => s.bg.remove(), 200); };
  const t = state.tasks.get(s.id);
  if (cancelled || !t || s.dx <= s.el.offsetWidth * 0.35) { reset(); return; }
  s.el.style.transform = `translateX(${s.el.offsetWidth}px)`;
  const r = await ask({ title: 'Taak verwijderen?', body: `<p>${esc(t.title)}</p>`, buttons: [{ label: 'Annuleren', v: 'no' }, { label: 'Verwijderen', v: 'ok', cls: 'danger' }] });
  if (r.action === 'ok') { store.deleteTask(s.id); s.bg.remove(); render(); toast('Verwijderd'); } else reset();
}
document.addEventListener('pointerup', (e) => endSwipe(e, false).catch(showError));
document.addEventListener('pointercancel', (e) => endSwipe(e, true).catch(showError));
document.addEventListener('click', (e) => { if (swallowClick && swallowClick.contains(e.target)) { swallowClick = null; e.stopPropagation(); e.preventDefault(); } }, true);

document.addEventListener('input', (e) => {
  if (e.target.id === 'q') { filter.q = e.target.value; updateSearchResults(); }
  if (e.target.id === 'fs-q') {
    const had = !!filter.q; filter.q = e.target.value; updateSearchResults();
    if (had !== !!filter.q) { renderFilterScreen(); const i = $('#fs-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); } // wisknop tonen/verbergen
  }
  if (e.target.id === 'cap') { $('#addsheet [data-act="cap-restore"]')?.remove(); previewCapture(); }
  if (e.target.id === 'fs-name') fsName = e.target.value;
  if (e.target.classList.contains('rv-title')) capReview[+e.target.dataset.i].title = e.target.value;
  if (e.target.id === 'e-link') linkSearch(e.target.value);
  if (e.target.classList.contains('e-tag') && editing) { const k = e.target.dataset.kind; $('#sugg-' + k).innerHTML = suggHtml(state.tasks.get(editing), k === 'per', e.target.value); }
});
document.addEventListener('change', (e) => {
  if (e.target.classList.contains('bulk-due') && e.target.value) {
    const ids = [...selected], due = e.target.value; ids.forEach(i => store.updateTask(i, { due }));
    toast(`${ids.length} ${ids.length === 1 ? 'taak' : 'taken'} op ${fmtDue(due)}`); selected.clear(); selecting = false; render(); }
  if (e.target.classList.contains('rv-due')) { capReview[+e.target.dataset.i].due = e.target.value || null; renderAdd(); }
  if (e.target.id === 'e-due' && editing) { saveSheetText(); store.updateTask(editing, { due: e.target.value || null }); openTask(editing); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'cap' && !e.shiftKey && !e.target.value.includes('\n')) { e.preventDefault(); addFromCapture(); }
  if (e.key === 'Enter' && e.target.classList?.contains('e-tag')) { e.preventDefault();
    const k = e.target.dataset.kind, hits = tagSuggestions(state.tasks.get(editing), k === 'per', e.target.value);
    if (hits.length === 1 && e.target.value.trim()) addTagToTask(hits[0].id); else addTagFromField(k); }
  if (e.key === 'Escape') { if (!$('#sheet').hidden) closeSheet(); if (!$('#addsheet').hidden) closeAdd(); if (openPop) { openPop = null; render(); }
    $('#dialog').hidden = true; $('#listsheet').hidden = true; if (!$('#filtersheet').hidden) { $('#filtersheet').hidden = true; render(); } }
});

store.onChange(() => {
  if (state.error) { const err = state.error; state.error = null; showError(err); }
  if (pendingShare && state.ready && state.user) { const d = pendingShare; pendingShare = null; try { sessionStorage.removeItem(SHARE_KEY); } catch (e) {} addShared(d); return; }
  if (editing && !$('#sheet').hidden) return; // fiche niet onder de vingers vernieuwen
  if (draft && !$('#listsheet').hidden) { renderListEditor(); return; }
  render();
  if (!$('#filtersheet').hidden) renderFilterScreen();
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
