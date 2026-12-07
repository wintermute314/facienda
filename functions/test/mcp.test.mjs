// Test van de connector zonder Firebase: een nep-Firestore in het geheugen, express als webserver
// en de officiële MCP-client. Starten met: cd functions && npm test
import assert from 'node:assert/strict';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { behandelMcp, vandaag, leesTag } from '../mcp.js';

// ---- nep-Firestore: genoeg voor wat mcp.js gebruikt ----
function nepDb() {
  const data = new Map(); // pad -> object
  const docRef = (pad) => ({
    id: pad.split('/').pop(), pad,
    collection: (n) => collRef(`${pad}/${n}`),
    async get() { return snap(pad); },
    async update(d) { if (!data.has(pad)) throw new Error('bestaat niet'); data.set(pad, { ...data.get(pad), ...d }); },
    async set(d, o) { data.set(pad, o?.merge ? { ...(data.get(pad) || {}), ...d } : { ...d }); },
  });
  const snap = (pad) => ({ id: pad.split('/').pop(), exists: data.has(pad), data: () => data.get(pad) });
  const collRef = (pad) => ({
    doc: (id) => docRef(`${pad}/${id}`),
    async get() {
      const docs = [...data.keys()].filter(k => k.startsWith(pad + '/') && !k.slice(pad.length + 1).includes('/')).map(snap);
      return { docs };
    },
  });
  return {
    data,
    collection: (n) => collRef(n),
    batch() { const ops = []; return { set: (r, d) => ops.push(() => r.set(d)), async commit() { for (const o of ops) await o(); } }; },
    async runTransaction(fn) { return fn({ get: (r) => r.get(), set: (r, d, o) => r.set(d, o) }); },
  };
}

const SLEUTEL = 'x'.repeat(10) + 'geheim-sleutel-voor-de-test-1234567890';
const UID = 'bart';
const db = nepDb();
const now = new Date().toISOString();
db.data.set(`users/${UID}/tags/t1`, { name: 'griet', kind: 'persoon', schemaVersion: '1.0' });
db.data.set(`users/${UID}/tags/t2`, { name: 'huis', kind: 'onderwerp', schemaVersion: '1.0' });
db.data.set(`users/${UID}/tags/t3`, { name: 'fu', kind: 'onderwerp', uitleg: 'Opvolgen: pas later bekijken, altijd met datum.', schemaVersion: '1.1' });
db.data.set(`users/${UID}/lists/l1`, { name: 'Huis', order: 1, rule: { all: ['t2'], any: [], none: [], prio: [], when: null } });
db.data.set(`users/${UID}/tasks/a1`, { title: 'Dakgoot reinigen', notes: '', tagIds: ['t2'], prio: 4, due: null, done: false, links: [], createdAt: now });
db.data.set(`users/${UID}/tasks/a2`, { title: 'Oude taak', notes: '', tagIds: [], prio: 2, due: vandaag(-2), done: false, links: [], createdAt: now });

const app = express();
app.use(express.json());
app.all('/mcp{/*rest}', (req, res) => { req.url = req.url.replace(/^\/mcp/, '') || '/'; behandelMcp(req, res, { sleutel: SLEUTEL, uid: UID, db }).catch(e => { console.error(e); res.status(500).end(); }); });
const http = await new Promise(r => { const s = app.listen(0, () => r(s)); });
const base = `http://127.0.0.1:${http.address().port}/mcp`;

try {
  // eenheden
  assert.deepEqual(leesTag('@Griet'), { name: 'griet', kind: 'persoon' });
  assert.deepEqual(leesTag('#Laad paal'), { name: 'laad-paal', kind: 'onderwerp' });
  assert.equal(leesTag('  '), null);

  // foute of ontbrekende sleutel: 404, geen MCP
  for (const url of [base, `${base}/fout-${'y'.repeat(40)}`]) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
    assert.equal(r.status, 404, url);
  }
  const get = await fetch(`${base}/${SLEUTEL}`);
  assert.equal(get.status, 405);

  // echte MCP-client, sleutel in het adres
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/${SLEUTEL}`)));
  const lijstTools = (await client.listTools()).tools;
  assert.deepEqual(lijstTools.map(t => t.name).sort(), ['ster_zetten', 'taak_afvinken', 'tag_instellen', 'tags_en_lijsten', 'taken_opvragen', 'taken_toevoegen']);
  const toevoegDesc = lijstTools.find(t => t.name === 'taken_toevoegen').description;
  assert.match(toevoegDesc, /#fu: Opvolgen: pas later bekijken, altijd met datum\./, 'uitleg van tags zit in de beschrijving');
  assert.match(toevoegDesc, /@griet/);
  assert.match(client.getInstructions() || '', /#fu: Opvolgen/, 'uitleg zit ook in de serverinstructies');

  const add = await client.callTool({ name: 'taken_toevoegen', arguments: { taken: [
    { titel: 'Griet bellen over kerstmenu', prio: 2, datum: vandaag(1), tags: ['@Griet', '#kerst'] },
    { titel: 'Lampen kopen', tags: ['huis'] },
  ] } });
  assert.ok(!add.isError, JSON.stringify(add));
  console.log(add.content[0].text);
  const taken = [...db.data.entries()].filter(([k]) => k.startsWith(`users/${UID}/tasks/`)).map(([k, v]) => ({ id: k.split('/').pop(), ...v }));
  const griet = taken.find(t => t.title.startsWith('Griet'));
  assert.equal(griet.prio, 2); assert.equal(griet.due, vandaag(1)); assert.equal(griet.done, false);
  assert.equal(griet.schemaVersion, '1.3'); assert.deepEqual(griet.links, []);
  assert.equal(griet.tagIds[0], 't1', 'bestaande persoon-tag hergebruikt');
  const kerst = [...db.data.entries()].find(([k, v]) => k.includes('/tags/') && v.name === 'kerst');
  assert.ok(kerst && kerst[1].kind === 'onderwerp', 'nieuwe tag aangemaakt');
  assert.equal(griet.tagIds[1], kerst[0].split('/').pop());
  assert.equal(taken.find(t => t.title === 'Lampen kopen').prio, 3);
  assert.equal(griet.url, undefined, 'gewone taak: geen leeslijst-velden');

  // Link: leeslijst met samenvatting door de functie leeslink.
  const lees = await client.callTool({ name: 'taken_toevoegen', arguments: { taken: [{ titel: 'Artikel over AI lezen', link: 'https://www.anthropic.com/research/x' }] } });
  assert.ok(!lees.isError, JSON.stringify(lees));
  const lt = [...db.data.values()].find(v => v.title === 'Artikel over AI lezen');
  assert.equal(lt.url, 'https://www.anthropic.com/research/x'); assert.equal(lt.samenvatting, 'wachten'); assert.equal(lt.titelVoorlopig, true); assert.equal(lt.prio, 4);
  const lezenTag = [...db.data.entries()].find(([k, v]) => k.includes('/tags/') && v.name === 'lezen');
  assert.ok(lezenTag && lt.tagIds.includes(lezenTag[0].split('/').pop()), '#lezen erbij');

  const lijst = await client.callTool({ name: 'taken_opvragen', arguments: { lijst: 'huis' } });
  console.log(lijst.content[0].text);
  assert.match(lijst.content[0].text, /Lampen kopen/); assert.match(lijst.content[0].text, /Dakgoot/); assert.doesNotMatch(lijst.content[0].text, /Griet bellen/);
  const vd = await client.callTool({ name: 'taken_opvragen', arguments: { lijst: 'Vandaag' } });
  assert.match(vd.content[0].text, /Oude taak/); assert.doesNotMatch(vd.content[0].text, /Griet bellen/);
  const wk = await client.callTool({ name: 'taken_opvragen', arguments: { wanneer: 'week', tags: ['@griet'] } });
  assert.match(wk.content[0].text, /Griet bellen/);
  const onb = await client.callTool({ name: 'taken_opvragen', arguments: { tags: ['bestaatniet'] } });
  assert.ok(onb.isError);

  const ov = await client.callTool({ name: 'tags_en_lijsten', arguments: {} });
  console.log(ov.content[0].text);
  assert.match(ov.content[0].text, /@griet \(persoon, 1 open\)/);
  assert.match(ov.content[0].text, /#fu \(onderwerp, 0 open\): Opvolgen/);

  // tag_instellen: bestaande tag krijgt uitleg, onbekende tag wordt aangemaakt
  assert.ok(!(await client.callTool({ name: 'tag_instellen', arguments: { tag: '#huis', uitleg: 'Klussen in en rond het huis.' } })).isError);
  assert.equal(db.data.get(`users/${UID}/tags/t2`).uitleg, 'Klussen in en rond het huis.');
  const nieuw = await client.callTool({ name: 'tag_instellen', arguments: { tag: 'medisch', uitleg: 'Dokter, apotheek, ziekenhuis.' } });
  assert.match(nieuw.content[0].text, /Nieuwe tag #medisch/);
  assert.ok([...db.data.values()].some(v => v.name === 'medisch' && v.uitleg === 'Dokter, apotheek, ziekenhuis.' && v.kind === 'onderwerp'));
  const c3 = new Client({ name: 'test3', version: '1' });
  await c3.connect(new StreamableHTTPClientTransport(new URL(`${base}/${SLEUTEL}`)));
  assert.match((await c3.listTools()).tools.find(t => t.name === 'taken_toevoegen').description, /#medisch: Dokter, apotheek/, 'nieuwe uitleg meteen zichtbaar');
  await c3.close();

  // ster
  assert.ok(!(await client.callTool({ name: 'ster_zetten', arguments: { id: 'a1' } })).isError);
  assert.equal(db.data.get(`users/${UID}/tasks/a1`).star, true);
  const sterren = await client.callTool({ name: 'taken_opvragen', arguments: { ster: true } });
  assert.match(sterren.content[0].text, /met ster: 1/);
  assert.match(sterren.content[0].text, /Dakgoot reinigen \(P4, ★ ster/);
  await client.callTool({ name: 'ster_zetten', arguments: { id: 'a1', ster: false } });
  assert.equal(db.data.get(`users/${UID}/tasks/a1`).star, false);
  assert.ok((await client.callTool({ name: 'ster_zetten', arguments: { id: 'bestaatniet' } })).isError);
  const mst = await client.callTool({ name: 'taken_toevoegen', arguments: { taken: [{ titel: 'Belangrijke brief', ster: true }] } });
  assert.match(mst.content[0].text, /Belangrijke brief \(P3, ★ ster\)/);

  const af = await client.callTool({ name: 'taak_afvinken', arguments: { id: griet.id } });
  assert.ok(!af.isError);
  assert.equal(db.data.get(`users/${UID}/tasks/${griet.id}`).done, true);
  const nogOpen = await client.callTool({ name: 'taken_opvragen', arguments: {} });
  assert.doesNotMatch(nogOpen.content[0].text, /Griet bellen/);
  assert.ok((await client.callTool({ name: 'taak_afvinken', arguments: { id: 'bestaatniet' } })).isError);

  // ongeldige invoer wordt geweigerd
  const slecht = await client.callTool({ name: 'taken_toevoegen', arguments: { taken: [{ titel: 'x', datum: 'morgen' }] } });
  assert.ok(slecht.isError);

  // sleutel via Authorization-kop werkt ook
  const c2 = new Client({ name: 'test2', version: '1' });
  await c2.connect(new StreamableHTTPClientTransport(new URL(base), { requestInit: { headers: { Authorization: `Bearer ${SLEUTEL}` } } }));
  assert.equal((await c2.listTools()).tools.length, 6);
  await client.close(); await c2.close();
  assert.ok(db.data.get(`users/${UID}/meta/mcp`).aantal >= 4, 'dagteller loopt');
  console.log('\nAlle connectortests geslaagd.');
} finally {
  http.close();
}
