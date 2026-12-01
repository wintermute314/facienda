// Snelle notatie herkennen in een ingevoerde zin: #tag, @persoon, P1-P4 (ook "prioriteit 1"), "dringend", datums.
// Pure functies zonder afhankelijkheden, zodat ze ook in Node getest kunnen worden.

// Een nieuwe taak zonder aangegeven prioriteit krijgt P3. P4 is voor 'ooit eens' en staat standaard uit de filter.
export const DEFAULT_PRIO = 3;

export const WEEKDAYS = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];

export function isoDate(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
export function addDays(today, n) { const d = new Date(today); d.setDate(d.getDate() + n); return isoDate(d); }

// Geeft {title, tags:[{name, kind}], prio, due} terug.
export function parseQuick(text, today = new Date()) {
  let s = ' ' + text.trim() + ' ';
  const tags = [];
  s = s.replace(/(^|\s)([#@])([\p{L}\p{N}_-]+)/gu, (m, pre, sign, name) => {
    tags.push({ name: name.toLowerCase(), kind: sign === '@' ? 'persoon' : 'onderwerp' });
    return pre;
  });
  let prio = DEFAULT_PRIO;
  // P1-P4, ook zoals dicteren het kan schrijven: "p1", "P 1", "prioriteit 1", "prioriteit één". Oude notatie !1-!4 werkt nog stil.
  const NUM = { 'een': 1, 'één': 1, 'twee': 2, 'drie': 3, 'vier': 4 };
  const prioRe = /(^|[\s,;])(?:p\s?([1-4])|prioriteit\s+([1-4]|één|een|twee|drie|vier)|!([1-4]))(?=[\s,.;:]|$)/i;
  s = s.replace(prioRe, (m, pre, a, b, c) => { const v = a || c || b; prio = NUM[String(v).toLowerCase()] || +v; return pre; });
  if (/\b(dringend|urgent)\b/i.test(s)) { prio = Math.min(prio, 1); s = s.replace(/,?\s*\b(dringend|urgent)\b,?/i, ' '); }

  let due = null;
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dateRules = [
    [/\b(tegen\s+|voor\s+|op\s+)?overmorgen\b/i, () => addDays(t0, 2)],
    [/\b(tegen\s+|voor\s+|op\s+)?morgen\b/i, () => addDays(t0, 1)],
    [/\b(tegen\s+|voor\s+|op\s+)?vandaag\b/i, () => addDays(t0, 0)],
    [new RegExp('\\b(tegen\\s+|voor\\s+|op\\s+|volgende\\s+)?(' + WEEKDAYS.join('|') + ')\\b', 'i'), (m) => {
      const target = WEEKDAYS.indexOf(m[2].toLowerCase());
      let diff = (target - t0.getDay() + 7) % 7;
      if (diff === 0) diff = 7;
      if (m[1] && /volgende/i.test(m[1]) && diff < 7) diff += 7;
      return addDays(t0, diff);
    }],
    [/\b(tegen\s+|voor\s+|op\s+)?(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?\b/, (m) => {
      let y = m[4] ? +m[4] : t0.getFullYear();
      if (y < 100) y += 2000;
      const d = new Date(y, +m[3] - 1, +m[2]);
      if (!m[4] && d < t0) d.setFullYear(y + 1);
      return isoDate(d);
    }],
  ];
  for (const [re, fn] of dateRules) {
    const m = s.match(re);
    if (m) { due = fn(m); s = s.replace(re, ' '); break; }
  }
  let title = s.replace(/\s+/g, ' ').replace(/\s+([,.;:])/g, '$1');
  while (/[,;:]\s*[,.;:]/.test(title)) title = title.replace(/[,;:]\s*([,.;:])/g, '$1'); // losse leestekens van weggehaalde stukjes
  title = title.replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, '').trim(); // dicteren zet vaak een punt achteraan
  if (title) title = title.charAt(0).toUpperCase() + title.slice(1);
  return { title, tags, prio, due };
}

// Bestaande tags herkennen aan een gewoon woord in de tekst ("griet" -> tag griet), ook enkel- of meervoud
// ("offerte" -> tag offertes). Nieuwe tags ontstaan enkel met # of @. Geeft de gevonden tags terug, zonder dubbels
// en zonder de tags in `skip` (namen die al met # of @ vermeld zijn).
export function matchExistingTags(text, tags, skip = []) {
  const words = new Set((text.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) || []));
  const skipSet = new Set(skip.map(s => s.toLowerCase()));
  const found = [];
  for (const t of tags) {
    const n = (t.name || '').toLowerCase();
    if (n.length < 3 || skipSet.has(n) || found.includes(t)) continue;
    const variants = [n, n + 's', n + 'en'];
    if (n.endsWith('en') && n.length > 4) variants.push(n.slice(0, -2));
    if (n.endsWith('s') && n.length > 3) variants.push(n.slice(0, -1));
    if (variants.some(v => words.has(v))) found.push(t);
  }
  return found;
}
