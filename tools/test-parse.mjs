// Test voor de snelle notatie: node tools/test-parse.mjs
import assert from 'node:assert/strict';
import { parseQuick, matchExistingTags } from '../js/parse.js';

const thu = new Date(2026, 10, 26); // donderdag 26 november 2026
const cases = [
  ['bel Ives @ives #laadpaal dringend', { title: 'Bel Ives', prio: 1, due: null, tags: ['ives', 'laadpaal'] }],
  ['offerte Opteco nakijken tegen vrijdag P2', { title: 'Offerte Opteco nakijken', prio: 2, due: '2026-11-27', tags: [] }],
  ['dakgoot morgen', { title: 'Dakgoot', prio: 3, due: '2026-11-27', tags: [] }],
  ['vergadering donderdag', { title: 'Vergadering', prio: 3, due: '2026-12-03', tags: [] }],
  ['kerstcadeaus kopen 15/12 #huis', { title: 'Kerstcadeaus kopen', prio: 3, due: '2026-12-15', tags: ['huis'] }],
  ['belasting 3/1', { title: 'Belasting', prio: 3, due: '2027-01-03', tags: [] }],
  ['tandarts bellen p1', { title: 'Tandarts bellen', prio: 1, due: null, tags: [] }],
  ['Dakgoot reinigen, P 3, morgen.', { title: 'Dakgoot reinigen', prio: 3, due: '2026-11-27', tags: [] }],
  ['belastingen prioriteit twee', { title: 'Belastingen', prio: 2, due: null, tags: [] }],
  ['oud formaat !4', { title: 'Oud formaat', prio: 4, due: null, tags: [] }],
  ['wifi P900 router', { title: 'Wifi P900 router', prio: 3, due: null, tags: [] }],
  ['gewoon iets', { title: 'Gewoon iets', prio: 3, due: null, tags: [] }],
];
for (const [input, want] of cases) {
  const got = parseQuick(input, thu);
  assert.equal(got.title, want.title, input);
  assert.equal(got.prio, want.prio, input);
  assert.equal(got.due, want.due, input);
  assert.deepEqual(got.tags.map(t => t.name), want.tags, input);
}
assert.equal(parseQuick('@griet bellen', thu).tags[0].kind, 'persoon');
const known = [{ name: 'griet', kind: 'persoon' }, { name: 'offertes', kind: 'onderwerp' }, { name: 'bellen', kind: 'soort' }, { name: 'huis', kind: 'onderwerp' }, { name: 'ai', kind: 'onderwerp' }];
const names = (text, skip) => matchExistingTags(text, known, skip).map(t => t.name);
assert.deepEqual(names('Kerstmenu kiezen met Griet'), ['griet']);
assert.deepEqual(names('offerte nakijken en Ives bellen'), ['offertes', 'bellen']);
assert.deepEqual(names('huizen bekijken, ai uitproberen'), []);
assert.deepEqual(names('griet bellen', ['griet']), ['bellen']);
assert.deepEqual(names('grietje bellen'), ['bellen']);
console.log(`OK: ${cases.length + 6} gevallen`);
