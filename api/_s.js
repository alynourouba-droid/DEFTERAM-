// Module (pas une fonction à part) appelé par api/guides.js?a=share.
// Liens de partage courts avec aperçu (WhatsApp, Facebook, TikTok, Telegram…).
//   /s/<idTexte>     → aperçu du poème / douaou / livre, puis ouvre #/t/<id>
//   /s/c/<catégorie> → aperçu d'une liste (bibliothèque d'un guide), puis ouvre #/c/<cat>
//   /s/g/<idGuide>   → aperçu de la page d'un guide, puis ouvre #/g/<id>
//   /s/a/<idAudio>   → aperçu d'un audio (photo du guide), puis ouvre #/p/audios/i/<id> ; ?img=1 → la photo
//   /s/p/pratiques   → aperçu des pratiques spirituelles recommandées, puis ouvre #/p/pratiques
//   /s/k/<idKhatm>   → aperçu d'un khatm collectif (photo du Coran), puis ouvre #/p/khatm/<id>
// Les robots des réseaux lisent les balises og:* ; une personne est renvoyée tout de suite vers l'application.
const SHARE = require('./_share.json');
const BASE = 'https://defteram.com';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const auSlug = s => 'n-' + String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
const okId = x => /^[A-Za-z0-9_-]{1,40}$/.test(x || '');

async function guide(id) {
  try {
    const { P, cfg, redis } = require('./_lib');
    const c = cfg(); if (!c) return null;
    const [g] = await redis(c, [['HGET', P + 'guides', id]]);
    return g ? JSON.parse(g) : null;
  } catch (e) { return null; }
}

module.exports = async (req, res) => {
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const k = String(q.k || 't'), id = String(q.id || '');
  let o = null, hash = '#/';
  if (okId(id)) {
    if (k === 'c' && SHARE.c[id]) { const c = SHARE.c[id]; o = { title: c.t, ar: c.ar, sub: c.g, img: c.i }; hash = '#/c/' + id; }
    else if (k === 'p' && id === 'pratiques') {
      let r = null; try { const { P, cfg, redis } = require('./_lib'); const c = cfg(); if (c) { const [v] = await redis(c, [['GET', P + 'prs']]); r = v ? JSON.parse(v) : null; } } catch (e) { r = null; }
      const ti = (r && r.ti && r.ti.fr) || 'Pratiques spirituelles', by = (r && r.by) || 'Thierno Amadou Tidiane Ba';
      const li = r ? (r.items || []).map(x => (x.d && x.d.fr) || (x.t && x.t.fr)).filter(Boolean).join(' · ') : 'Réciter 141 fois Bismi-Llâhi-r-Rahmâni-r-Rahîm après chaque duah du Wazifa · Une récitation complète du Saint Coran chaque jour dans les daaras · Réciter le Sayfiyu 41 fois par jour';
      o = { title: ti + ' — Khalif ' + by, ar: '', sub: 'Sur recommandation du Khalif', img: r && !r.img ? '' : 'img/pr-share.jpg', line: li, pr: 1 }; hash = '#/p/pratiques';
    }
    else if (k === 'a') {
      let x = null, ph = '', gd = null;
      try { const { P, cfg, redis } = require('./_lib'); const c = cfg(); if (c) { const [v] = await redis(c, [['HGET', P + 'lib', id]]); x = v ? JSON.parse(v) : null;
        if (x) { const gk = x.g || auSlug(x.gn); const [p2] = await redis(c, [['HGET', P + 'auph', gk]]); ph = p2 || ''; if (x.g) gd = (SHARE.g && SHARE.g[x.g] && { name: SHARE.g[x.g].n, photos: [SHARE.g[x.g].i] }) || await guide(x.g); } } } catch (e) { x = null; }
      if (x) {
        const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(ph);
        if (q.img) { if (m) { res.statusCode = 200; res.setHeader('Content-Type', m[1]); res.setHeader('Cache-Control', 'public, max-age=3600'); return res.end(Buffer.from(m[2], 'base64')); } res.statusCode = 302; res.setHeader('Location', '/og.jpg'); return res.end(); }
        const PART = { pul: 'Waajuji Pulaar', wol: 'Waxtaan Wolof', jim: 'Jimɗi · Poèmes' };
        const img = m ? BASE + '/s/a/' + id + '?img=1' : (/^https?:|^\/?[\w-]/.test(ph) ? ph : ((gd && gd.photos && gd.photos[0]) || ''));
        o = { title: '🎧 ' + (x.t || 'Audio'), ar: '', sub: [x.gn || (gd && gd.name) || '', PART[x.part] || ''].filter(Boolean).join(' · '), img, au: 1 }; hash = '#/p/audios/i/' + id;
      }
    }
    else if (k === 'k' && /^[A-Za-z0-9]{8}$/.test(id)) {
      let x = null; try { const { P, cfg, redis } = require('./_lib'); const c = cfg(); if (c) { const [v] = await redis(c, [['GET', P + 'khatm:' + id]]); x = v ? JSON.parse(v) : null; } } catch (e) { x = null; }
      if (x) { o = { title: '🤝 ' + (x.t || 'Khatm collectif'), ar: 'خَتْمُ القُرْآنِ الكَرِيم', sub: x.w ? '🤲 ' + x.w : 'Khatm collectif', img: 'img/kt/notif.jpg', kt: 1 }; hash = '#/p/khatm/' + id; }
    }
    else if (k === 'g') { const g = await guide(id); if (g) { o = { title: g.name, ar: '', sub: g.role || '', img: (g.photos && g.photos[0]) || '' }; hash = '#/g/' + id; } }
    else if (k === 't' && SHARE.t[id]) { const t = SHARE.t[id]; o = { title: t.t, ar: t.ar !== t.a ? t.ar : '', sub: t.g || t.a, img: t.i, line: t.l }; hash = '#/t/' + id; }
  }
  const to = '/' + hash;
  if (!o) { res.statusCode = 302; res.setHeader('Location', '/'); return res.end(); }
  const img = !o.img ? BASE + '/og.jpg' : /^https?:/.test(o.img) ? o.img : BASE + '/' + o.img.replace(/^\.?\//, '');
  const title = o.title + ' · DEFTERAM';
  const desc = o.kt ? o.sub + ' · Lisons le Coran ensemble : prends un juz et lis-le sur DEFTERAM 🙋' : o.au ? o.sub + ' · Écoute l’audio en entier sur DEFTERAM.' : o.pr ? o.sub + ' : ' + o.line + '. Compteur, audio et rappel sur DEFTERAM.' : [o.ar, o.sub].filter(Boolean).join(' — ') + (o.line ? ' · « ' + o.line + ' »' : '') + ' · Texte et audio sur DEFTERAM, bibliothèque islamique.';
  const url = BASE + '/s/' + (k === 't' ? '' : k + '/') + id;
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=3600');
  res.end(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
<meta property="og:type" content="article"><meta property="og:site_name" content="DEFTERAM">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(img)}"><meta property="og:image:alt" content="${esc(o.sub || o.title)}"><meta property="og:url" content="${esc(url)}">
<meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#0f6b57">
<link rel="canonical" href="${esc(url)}"><meta http-equiv="refresh" content="0;url=${esc(to)}">
<script>location.replace(${JSON.stringify(to)})</script></head>
<body style="font-family:system-ui;background:#f6ecd4;color:#0a5c43;text-align:center;padding:40px">
<p><a href="${esc(to)}">${esc(o.title)} — ouvrir dans DEFTERAM</a></p></body></html>`);
};
