// Test van de leeslijst-hulpfuncties, zonder Claude: een nep-client en een kleine webserver.
import assert from 'node:assert/strict';
import http from 'node:http';
import { controleerUrl, leesHtml, ontcijfer, voorlopigeTitel, vatSamen } from '../lezen.js';

assert.equal(controleerUrl('https://nos.nl/artikel/1?x=1'), 'https://nos.nl/artikel/1?x=1');
for (const fout of ['ftp://a.be/x', 'http://localhost/x', 'http://10.0.0.1/', 'http://169.254.169.254/computeMetadata', 'http://metadata.google.internal/', 'geen adres', '']) assert.equal(controleerUrl(fout), null, fout);

assert.equal(ontcijfer('caf&eacute; &amp; &#8220;x&#x201D; &onbekend;'), 'café & “x” &onbekend;');
assert.ok(voorlopigeTitel('https://nos.nl/x'));
assert.ok(voorlopigeTitel('Artikel op nos.nl'));
assert.ok(!voorlopigeTitel('Klimaat: wat nu?'));

const lang = 'Dit is een zin uit het artikel. '.repeat(100);
const html = `<html><head><title>Oud | Site</title><meta property="og:title" content="Nieuwe &amp; betere titel">
<meta property="og:site_name" content="De Krant"><meta name="description" content="Korte beschrijving"><script>var geheim = 1;</script></head>
<body><nav>Menu Home Sport</nav><article><h1>Kop</h1><p>${lang}</p><ul><li>punt een</li></ul></article><footer>Cookies</footer></body></html>`;
const p = leesHtml(html);
assert.equal(p.titel, 'Nieuwe & betere titel');
assert.equal(p.site, 'De Krant');
assert.equal(p.beschrijving, 'Korte beschrijving');
assert.ok(p.tekst.startsWith('Kop'), p.tekst.slice(0, 40));
assert.ok(p.tekst.includes('• punt een'));
assert.ok(!/geheim|Menu|Cookies/.test(p.tekst));

// vatSamen met een nep-client tegen een lokale server (adres via 127.0.0.1 kan enkel in deze test, controleerUrl zit in index.js).
const srv = http.createServer((req, res) => {
  if (req.url === '/artikel') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); }
  else if (req.url === '/kort') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html><body>Abonneer je</body></html>'); }
  else { res.writeHead(403); res.end(); }
});
await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;
const oproepen = [];
const nep = (antwoord, fetch = { type: 'web_fetch_result', url: 'x', content: {} }) => ({ messages: { create: async (a) => { oproepen.push(a); return { stop_reason: 'end_turn', content: [{ type: 'web_fetch_tool_result', tool_use_id: 't', content: fetch }, { type: 'text', text: antwoord }], usage: { input_tokens: 1, output_tokens: 1 } }; } } });
try {
  let r = await vatSamen(nep('{"titel":"Betere titel","samenvatting":"Het gaat over iets."}'), 'm', `${base}/artikel`);
  assert.deepEqual([r.titel, r.samenvatting], ['Betere titel', 'Het gaat over iets.']);
  assert.ok(!oproepen[0].tools, 'eigen ophaling: geen web_fetch');
  assert.match(oproepen[0].messages[0].content, /<pagina>\nKop/);

  // Te weinig tekst: terugvallen op web_fetch.
  oproepen.length = 0;
  r = await vatSamen(nep('Hier is het: {"titel":"T","samenvatting":"S."}'), 'm', `${base}/kort`);
  assert.equal(oproepen[0].tools[0].type, 'web_fetch_20260318');
  assert.equal(r.samenvatting, 'S.');

  // Geblokkeerd en ook web_fetch vindt niets: duidelijke fout.
  await assert.rejects(vatSamen(nep('{"titel":"","samenvatting":""}'), 'm', `${base}/weg`), /403/);
  // web_fetch mislukte maar Claude gokt toch op het adres: niet aanvaarden.
  await assert.rejects(vatSamen(nep('{"titel":"Gok","samenvatting":"Op basis van het adres."}', { type: 'web_fetch_tool_error', error_code: 'url_not_accessible' }), 'm', `${base}/weg`), /url_not_accessible/);
} finally { srv.close(); }
console.log('lezen: alles in orde');
