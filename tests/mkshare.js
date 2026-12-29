// Génère api/_share.json : titre, nom arabe, auteur/guide, image et premier vers de chaque texte et catégorie.
// Sert à l'aperçu des liens partagés (/s/<id>) sur WhatsApp, Facebook, TikTok…
// Usage : node tests/mkshare.js   (lance un petit serveur local, lit les données de index.html)
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..');
const srv = http.createServer((q, r) => {
  const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.statusCode = 404; return r.end(); }
  r.end(fs.readFileSync(f));
});
srv.listen(0, async () => {
  const b = await chromium.launch(), p = await b.newPage();
  await p.route('**/api/**', r => r.fulfill({ status: 404, body: '{}' }));
  await p.addInitScript(() => { sessionStorage.setItem('defteram_seen', '1'); localStorage.setItem('defteram_welcome', JSON.stringify(new Date().toDateString())); });
  await p.goto('http://localhost:' + srv.address().port + '/index.html');
  await p.waitForTimeout(800);
  const data = await p.evaluate(() => {
    const out = { t: {}, c: {}, g: {} }, cut = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
    // même choix de guide que la photo du lecteur (libAv)
    const libOf = b => { const ks = Object.keys(LIBS).filter(x => { try { return LIBS[x].img && LIBS[x].has(b); } catch (e) { return false; } }), big = ['tivaouane', 'fassgounass'];
      return (b.lib && ks.indexOf(b.lib) >= 0 ? b.lib : 0) || ks.filter(x => x === b.cat)[0] || ks.filter(x => big.indexOf(x) < 0)[0] || ks[0]; };
    const face = L => L ? (L.face || L.img.replace('.jpg', '-face.jpg')) : '';
    BOOKS.concat(SUR).forEach(b => {
      const k = libOf(b), L = k ? LIBS[k] : null, img = b.cover && /^img\//.test(b.cover) ? b.cover : L ? L.img : '';
      out.t[b.id] = { t: cut(b.title, 90), ar: cut(b.ar, 90), a: cut(b.au || '', 80), g: cut(L ? L.name : '', 80), i: img, f: face(L), l: cut((b.lines || [])[0] || (b.items && b.items[0] ? (b.items[0].rs || b.items[0].ff || b.items[0].wo || b.items[0].fr || '') : ''), 140), c: b.cat };
    });
    Object.keys(NAME).forEach(k => { const n = NAME[k]; if (!n) return; const L = LIBS[k]; out.c[k] = { t: cut(n.fr, 90), ar: cut(n.ar, 90), g: L && L.name ? cut(L.name, 80) : '', i: L && L.img ? L.img : '', f: L && L.img ? face(L) : '' }; });
    out.g = {}; GBUILT.forEach(g => { out.g[g.id] = { n: cut(g.name, 80), i: (APH[g.id] && !/^data:/.test(APH[g.id]) ? APH[g.id] : '') || (g.photos && g.photos[0]) || '' }; });  // guides intégrés : aperçu des audios (/s/a/…)
    return out;
  });
  const file = path.join(ROOT, 'api', '_share.json');
  const txt = JSON.stringify(data) + '\n';
  if (process.argv.includes('--check')) {
    const ok = fs.existsSync(file) && fs.readFileSync(file, 'utf8') === txt;
    console.log(ok ? 'api/_share.json à jour' : 'api/_share.json PAS à jour : lance node tests/mkshare.js');
    process.exitCode = ok ? 0 : 1;
  } else { fs.writeFileSync(file, txt); console.log('écrit', file, Object.keys(data.t).length, 'textes', Object.keys(data.c).length, 'catégories'); }
  await b.close(); srv.close();
});
