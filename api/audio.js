// Audios des poèmes et des textes, ajoutés par l'administrateur depuis l'application.
// Les fichiers sont gardés dans la base Upstash, découpés en morceaux de 700 Ko (aucun service en plus).
//   GET  /api/audio?a=list                       → { map: { idDuTexte: { id, title, size, m, t } }, pul: { motArabe: "pulaar" } }
//   GET  /api/audio?a=get&id=<id>                → le son (par morceaux : en-têtes Range acceptés)
// Administrateur (Authorization: Bearer <token>) :
//   POST /api/audio?a=begin  { item, mime, size, title } → { id }
//   POST /api/audio?a=chunk  { id, i, data }             (base64, 700 Ko max par morceau)
//   POST /api/audio?a=finish { id, item }                → l'audio remplace l'ancien
//   POST /api/audio?a=del    { item }
//   POST /api/audio?a=blobset { item, url, size, mime, title } (gros fichier déjà envoyé sur Vercel Blob, dossier audios/)
//   POST /api/audio?a=ytset  { item, url, title }         (lien YouTube : le son se joue dans l'application)
//   POST /api/audio?a=pulset { k, v }                    (mot pulaar d'une leçon d'arabe ; v vide = effacer)
// Partie « 🎧 Audios » (waajuji pulaar, waxtaan wolof, jimɗi), rangée par partie, guide et thème :
//   GET  /api/audio?a=lib → { lib: [{ id, t, part, g, gn, th, lang, src:{ id | url, size, m }, dur, lines, sync, at }] }
//   GET  /api/audio?a=cm&id=<audio>&d=<appareil> → { cm:[{ i, n, t, at, r:{ t, at } }], lk, liked }   commentaires et j'aime (public)
//   POST /api/audio?a=like { id, d, on } · POST ?a=cmadd { id, n, t }   (public, limités)
//   (admin) POST ?a=cmall → tous les commentaires · ?a=cmrep { id, i, t } · ?a=cmdel { id, i } · ?a=cmread
//   (admin) POST /api/audio?a=phset { k, data } photo de profil d'un guide (JPEG en data:, 200 Ko max ; data vide = photo d'origine)
//   (admin) POST /api/audio?a=poauset { k:'<poème>:<chapitre>', id } audio d'un chapitre (la liste revient dans a=lib → po)
//   (admin) POST /api/audio?a=libset { x } (le son est envoyé avant, sous l'item « lb_<id> ») · POST ?a=libdel { id }
// Audios réservés aux élèves (chapitres des livres en pages : item « <livre>_f<n> ») :
//   la liste ne donne ni l'adresse ni le lien ; le fichier est gardé dans media/priv (jamais servi directement).
//   GET  /api/audio?a=purl&item=<item>  (Authorization : administrateur ou élève accepté et à jour) → { url } ou { yt }
//   GET  /api/audio?a=pget&item=<item>&e=<expire>&s=<signature> → le son (Range accepté), adresse valable 6 heures
// Maqâmât (fichiers sur Vercel Blob) :
//   GET  /api/audio?a=mqlist → { map: { n: { url, size, t } } }
//   POST /api/audio?a=mqset { n, url, size }   ·   POST /api/audio?a=mqdel { n }
const crypto = require('crypto');
const fs = require('fs'), path = require('path');
const { P, cfg, redis, sha, readBody, adminFromToken, blobToken, mediaDir, MEDIA_URL, rmMedia } = require('./_lib');

const CHUNK = 700 * 1024;              // octets par morceau
const MAX = 15 * 1024 * 1024;          // 15 Mo par audio
const PART = 2 * 1024 * 1024;          // 2 Mo maximum par réponse (limite des fonctions Vercel : 4,5 Mo)
const DMAX = 300 * 1024 * 1024;       // 300 Mo par audio quand le fichier est gardé sur le disque du serveur
const EXT = { 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg',
  'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/3gpp': '3gp', 'audio/amr': 'amr' };
// Fichier sur le disque du serveur correspondant à une adresse « media/audios/… » (sinon null)
function localFile(url) {
  const d = mediaDir(), m = /^media\/(audios|priv)\/([A-Za-z0-9_-]{16,40}\.[a-z0-9]{2,4})$/.exec(url || '');
  return d && m ? path.join(d, m[1], m[2]) : null;
}
// Audio réservé aux élèves : chapitre d'un livre en pages (« k1_f3 »)
const PRIV = it => /^[A-Za-z0-9-]{1,30}_f\d{1,3}$/.test(String(it || ''));
const pSig = (c, item, e) => crypto.createHmac('sha256', 'defteram-priv:' + c.token).update(item + ':' + e).digest('base64url').slice(0, 32);
const pOk = (c, item, e, sg) => { e = +e; if (!(e > Date.now() && e < Date.now() + 7 * 3600000)) return false; const w = pSig(c, item, e); return typeof sg === 'string' && sg.length === w.length && crypto.timingSafeEqual(Buffer.from(sg), Buffer.from(w)); };
// Range : envoie une partie d'un fichier du disque (2 Mo au plus par réponse)
function sendRange(req, res, file, mime) {
  let st; try { st = fs.statSync(file); } catch (e) { res.statusCode = 404; return res.end(); }
  const size = st.size; let start = 0, end = size - 1, partial = false;
  const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (r) { partial = true; if (r[1] === '') start = Math.max(0, size - (+r[2] || 0)); else { start = +r[1]; if (r[2] !== '') end = Math.min(+r[2], size - 1); }
    if (start >= size || start > end) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + size); return res.end(); } }
  if (end - start + 1 > PART) { end = start + PART - 1; partial = true; }
  res.statusCode = partial ? 206 : 200; res.setHeader('Content-Type', mime || 'audio/mpeg'); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Content-Length', end - start + 1);
  if (partial) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  res.setHeader('Cache-Control', 'private, max-age=21600'); res.setHeader('X-Robots-Tag', 'noindex');
  if (req.method === 'HEAD') return res.end();
  const buf = Buffer.alloc(end - start + 1), fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
  return res.end(buf);
}
// Déplace un fichier d'un audio réservé vers media/priv (s'il est encore dans media/audios)
function toPriv(v) {
  const m = /^media\/audios\/([A-Za-z0-9_-]{16,40}\.[a-z0-9]{2,4})$/.exec((v && v.url) || ''), d = mediaDir();
  if (!m || !d) return false;
  try { fs.mkdirSync(path.join(d, 'priv'), { recursive: true }); fs.renameSync(path.join(d, 'audios', m[1]), path.join(d, 'priv', m[1])); v.url = 'media/priv/' + m[1]; return true; } catch (e) { return false; }
}
function rmLocal(o) { const f = o && localFile(o.url); if (f) { try { fs.unlinkSync(f); } catch (e) {} } }
function tmpMeta(id) {
  const d = mediaDir(); if (!d || !/^[A-Za-z0-9_-]{16,40}$/.test(id)) return null;
  try { return JSON.parse(fs.readFileSync(path.join(d, 'tmp', id + '.json'), 'utf8')); } catch (e) { return null; }
}
const MIME = /^audio\/(mpeg|mp3|mp4|x-m4a|m4a|aac|ogg|webm|wav|x-wav|3gpp|amr)(;[ a-z0-9=.,-]*)?$/i;
// Identifiant d'une vidéo YouTube (11 caractères) à partir d'un lien youtube.com, youtu.be, shorts, live ou music
const ytId = u => {
  u = u.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(u)) return u;
  let x; try { x = new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u); } catch (e) { return null; }
  const h = x.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, '');
  let id = null;
  if (h === 'youtu.be') id = x.pathname.split('/')[1];
  else if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
    id = x.searchParams.get('v');
    const m = /^\/(shorts|live|embed|v)\/([^/?#]+)/.exec(x.pathname);
    if (!id && m) id = m[2];
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
};
const parse = x => { try { return x ? JSON.parse(x) : null; } catch (e) { return null; } };

const CN = { at: 0, m: {} };   // compteurs des audios en mémoire
module.exports = async (req, res) => {
  const send = (code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(obj)); };
  const c = cfg();
  if (!c) return send(503, { error: 'not_configured' });
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const a = q.a;
  try {
    if (a === 'list') {
      const [h, hp] = await redis(c, [['HGETALL', P + 'audios'], ['HGETALL', P + 'alpul']]);
      const map = {}, pul = {};
      for (let i = 0; h && i < h.length; i += 2) { const v = parse(h[i + 1]); if (v && PRIV(h[i])) map[h[i]] = { priv: 1, title: v.title || '', t: v.t }; else if (v) map[h[i]] = v.yt ? { yt: v.yt, title: v.title || '', t: v.t } : v.url ? { url: v.url, title: v.title || '', size: v.size, m: v.m, t: v.t } : { id: v.id, title: v.title || '', size: v.size, m: v.m, t: v.t }; }
      for (let i = 0; hp && i < hp.length; i += 2) pul[hp[i]] = hp[i + 1];
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20, stale-while-revalidate=120');
      res.statusCode = 200; res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ map, pul }));
    }
    if (a === 'lib') {
      const [h, hp, hq] = await redis(c, [['HVALS', P + 'lib'], ['HGETALL', P + 'auph'], ['HGETALL', P + 'poau']]);
      const lib = (h || []).map(parse).filter(Boolean).sort((x, y) => (x.ord || x.at) - (y.ord || y.at));
      const ph = {}; for (let i = 0; hp && i < hp.length; i += 2) ph[hp[i]] = hp[i + 1];
      const po = {}; for (let i = 0; hq && i < hq.length; i += 2) po[hq[i]] = hq[i + 1];
      // Compteurs j'aime / commentaires gardés en mémoire (6 h) : avant, chaque liste coûtait 2 commandes par audio.
      if (Date.now() - CN.at > 6 * 3600000) { CN.m = {}; CN.at = Date.now(); }
      const miss = lib.filter(x => !CN.m[x.id]);
      if (miss.length) { const cn = await redis(c, miss.flatMap(x => [['SCARD', P + 'aulk:' + x.id], ['HLEN', P + 'aucm:' + x.id]])); miss.forEach((x, i) => { CN.m[x.id] = { lk: +cn[2 * i] || 0, cn: +cn[2 * i + 1] || 0 }; }); }
      lib.forEach(x => { x.lk = CN.m[x.id].lk; x.cn = CN.m[x.id].cn; });
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20, stale-while-revalidate=120');
      res.statusCode = 200; res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ lib, ph, po }));
    }
    if (a === 'mqlist') {
      const [h] = await redis(c, [['HGETALL', P + 'mqaudio']]);
      const map = {};
      for (let i = 0; h && i < h.length; i += 2) { const v = parse(h[i + 1]); if (v) map[h[i]] = v; }
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20, stale-while-revalidate=120');
      res.statusCode = 200; res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ map }));
    }
    if (a === 'get') {
      const id = String(q.id || '');
      if (!/^[A-Za-z0-9_-]{16,40}$/.test(id)) return send(400, { error: 'bad_id' });
      const [raw] = await redis(c, [['GET', P + 'aum:' + id]]);
      const m = parse(raw);
      if (!m || !m.done) return send(404, { error: 'not_found' });
      if (PRIV(m.item) && !pOk(c, m.item, q.e, q.s)) return send(403, { error: 'students_only' });
      const size = m.size;
      let start = 0, end = size - 1, partial = false;
      const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (r) {
        partial = true;
        if (r[1] === '') { start = Math.max(0, size - (+r[2] || 0)); }
        else { start = +r[1]; if (r[2] !== '') end = Math.min(+r[2], size - 1); }
        if (start >= size || start > end) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + size); return res.end(); }
      }
      if (end - start + 1 > PART) { end = start + PART - 1; partial = true; }
      const first = Math.floor(start / CHUNK), last = Math.floor(end / CHUNK);
      const keys = []; for (let i = first; i <= last; i++) keys.push(P + 'auc:' + id + ':' + i);
      const [vals] = await redis(c, [['MGET', ...keys]]);
      if (!vals || vals.some(v => !v)) return send(404, { error: 'not_found' });
      const buf = Buffer.concat(vals.map(v => Buffer.from(v, 'base64'))).subarray(start - first * CHUNK, end - first * CHUNK + 1);
      res.statusCode = partial ? 206 : 200;
      res.setHeader('Content-Type', m.m);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Length', buf.length);
      if (partial) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
      res.setHeader('Cache-Control', PRIV(m.item) ? 'private, max-age=21600' : 'public, max-age=31536000, immutable');
      return res.end(buf);
    }
    if (a === 'pget') {
      const item = String(q.item || '');
      if (!PRIV(item) || !pOk(c, item, q.e, q.s)) return send(403, { error: 'students_only' });
      const [raw] = await redis(c, [['HGET', P + 'audios', item]]);
      const v = parse(raw), f = v && /^media\/priv\//.test(v.url || '') ? localFile(v.url) : null;
      if (!f) return send(404, { error: 'not_found' });
      return sendRange(req, res, f, v.m);
    }
    if (a === 'purl') {
      const item = String(q.item || '');
      if (!PRIV(item)) return send(400, { error: 'bad_item' });
      const tm = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || '');
      if (!tm) return send(401, { error: 'login' });
      const [uid, adm] = await redis(c, [['GET', P + 'sess:' + sha(tm[1])], ['GET', P + 'admin']]);
      if (!uid) return send(401, { error: 'login' });
      if (uid !== adm) {
        const [ri] = await redis(c, [['HGET', P + 'eins', uid]]);
        const ins = parse(ri);
        if (!ins || ins.s !== 'a') return send(403, { error: 'students_only' });
        if ((ins.until || 0) < Date.now()) return send(403, { error: 'expired' });
      }
      const [raw] = await redis(c, [['HGET', P + 'audios', item]]);
      const v = parse(raw);
      if (!v) return send(404, { error: 'not_found' });
      if (v.yt) return send(200, { yt: v.yt, title: v.title || '' });
      if (toPriv(v)) await redis(c, [['HSET', P + 'audios', item, JSON.stringify(v)]]);
      const e = Date.now() + 6 * 3600000, sg = pSig(c, item, e);
      if (v.id) return send(200, { url: 'api/audio?a=get&id=' + encodeURIComponent(v.id) + '&e=' + e + '&s=' + sg, title: v.title || '' });
      if (/^media\/priv\//.test(v.url || '')) return send(200, { url: 'api/audio?a=pget&item=' + encodeURIComponent(item) + '&e=' + e + '&s=' + sg, title: v.title || '' });
      return send(200, { url: v.url, title: v.title || '' });
    }

    // ---- j'aime et commentaires des audios (public) ----
    const ip = String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || 'x').split(',')[0].trim();
    const lim = async (tag, max, win) => { const k = P + 'rl:' + tag + ':' + sha(ip).slice(0, 24) + ':' + Math.floor(Date.now() / (win || 60000)); const [n] = await redis(c, [['INCR', k], ['EXPIRE', k, Math.ceil((win || 60000) / 1000) * 2]]); return n > max; };
    const okId = v => /^a[a-z0-9]{6,14}$/.test(String(v || ''));
    const okDev = v => /^[A-Za-z0-9_-]{8,40}$/.test(String(v || ''));
    const cmList = async id => { const [h] = await redis(c, [['HVALS', P + 'aucm:' + id]]); return (h || []).map(parse).filter(Boolean).sort((x, y) => y.at - x.at); };
    if (a === 'cm' && req.method === 'GET') {
      const id = String(q.id || ''), d = String(q.d || '');
      if (!okId(id)) return send(400, { error: 'bad_id' });
      const [lk, me] = await redis(c, [['SCARD', P + 'aulk:' + id], okDev(d) ? ['SISMEMBER', P + 'aulk:' + id, d] : ['SCARD', P + 'x']]);
      const cm = (await cmList(id)).slice(0, 300).map(x => ({ i: x.i, n: x.n, t: x.t, at: x.at, r: x.r || null }));
      return send(200, { cm, lk: +lk || 0, liked: okDev(d) ? !!+me : false });
    }
    if (a === 'like' && req.method === 'POST') {
      if (await lim('aulike', 40)) return send(429, { error: 'rate_limit' });
      const b = await readBody(req) || {}, id = String(b.id || ''), d = String(b.d || '');
      if (!okId(id) || !okDev(d)) return send(400, { error: 'bad_request' });
      const [ex] = await redis(c, [['HEXISTS', P + 'lib', id]]);
      if (!+ex) return send(404, { error: 'not_found' });
      const [, n] = await redis(c, [[b.on ? 'SADD' : 'SREM', P + 'aulk:' + id, d], ['SCARD', P + 'aulk:' + id]]);
      if (CN.m[id]) CN.m[id].lk = +n || 0;
      return send(200, { ok: true, lk: +n || 0, liked: !!b.on });
    }
    if (a === 'view' && req.method === 'POST') {   // une écoute ; un même téléphone compte au plus une fois toutes les 6 heures
      if (await lim('auview', 60)) return send(429, { error: 'rate_limit' });
      const b = await readBody(req) || {}, id = String(b.id || ''), d = String(b.d || '');
      if (!okId(id) || !okDev(d)) return send(400, { error: 'bad_request' });
      const [ex, fresh] = await redis(c, [['HEXISTS', P + 'lib', id], ['SET', P + 'auv1:' + id + ':' + sha(d).slice(0, 16), '1', 'EX', 21600, 'NX']]);
      if (!+ex) return send(404, { error: 'not_found' });
      if (fresh) await redis(c, [['HINCRBY', P + 'auvw', id, 1]]);
      return send(200, { ok: true });
    }
    if (a === 'cmadd' && req.method === 'POST') {
      if (await lim('aucm', 4) || await lim('aucmh', 30, 3600000)) return send(429, { error: 'rate_limit' });
      const b = await readBody(req) || {}, id = String(b.id || '');
      const t = String(b.t || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f<>]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 500);
      const n = String(b.n || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 40) || 'Anonyme';
      if (!okId(id)) return send(400, { error: 'bad_id' });
      if (t.length < 2) return send(400, { error: 'empty' });
      const [ex, hl] = await redis(c, [['HEXISTS', P + 'lib', id], ['HLEN', P + 'aucm:' + id]]);
      if (!+ex) return send(404, { error: 'not_found' });
      if (+hl >= 1000) return send(503, { error: 'full' });
      const x = { i: crypto.randomBytes(6).toString('hex'), n, t, at: Date.now() };
      await redis(c, [['HSET', P + 'aucm:' + id, x.i, JSON.stringify(x)], ['SADD', P + 'aucm:new', id + ':' + x.i]]);
      if (CN.m[id]) CN.m[id].cn = +hl + 1;
      return send(200, { ok: true, cm: x });
    }

    const hm = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || '');
    const admin = hm ? await adminFromToken(c, hm[1]) : null;
    if (!admin) return send(403, { error: 'not_admin' });
    if (req.method !== 'POST') return send(400, { error: 'bad_action' });
    const b = await readBody(req, 1200000);
    if (b === null) return send(413, { error: 'too_large' });
    const item = String(b.item || '');
    const okItem = /^[A-Za-z0-9_-]{1,40}$/.test(item);

    if (a === 'cmall') {
      const [h, nw] = await redis(c, [['HVALS', P + 'lib'], ['SMEMBERS', P + 'aucm:new']]);
      const lib = (h || []).map(parse).filter(Boolean), isNew = new Set(nw || []), out = [];
      for (const x of lib) (await cmList(x.id)).forEach(m => out.push(Object.assign({ id: x.id, au: x.t, nw: isNew.has(x.id + ':' + m.i) }, m)));
      out.sort((u, v) => v.at - u.at);
      return send(200, { cm: out.slice(0, 500), nw: isNew.size });
    }
    if (a === 'cmread') { await redis(c, [['DEL', P + 'aucm:new']]); return send(200, { ok: true }); }
    if (a === 'cmrep' || a === 'cmdel') {
      const id = String(b.id || ''), i = String(b.i || '');
      if (!okId(id) || !/^[a-f0-9]{12}$/.test(i)) return send(400, { error: 'bad_request' });
      if (a === 'cmdel') { await redis(c, [['HDEL', P + 'aucm:' + id, i], ['SREM', P + 'aucm:new', id + ':' + i]]); return send(200, { ok: true }); }
      const [raw] = await redis(c, [['HGET', P + 'aucm:' + id, i]]);
      const x = parse(raw); if (!x) return send(404, { error: 'not_found' });
      const t = String(b.t || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f<>]/g, ' ').trim().slice(0, 800);
      if (t) x.r = { t, at: Date.now() }; else delete x.r;
      await redis(c, [['HSET', P + 'aucm:' + id, i, JSON.stringify(x)], ['SREM', P + 'aucm:new', id + ':' + i]]);
      if (CN.m[id]) CN.m[id].cn = +hl + 1;
      return send(200, { ok: true, cm: x });
    }
    if (a === 'views') { const [h] = await redis(c, [['HGETALL', P + 'auvw']]); const v = {}; if (Array.isArray(h)) for (let i = 0; i < h.length; i += 2) v[h[i]] = +h[i + 1] || 0; else Object.assign(v, h || {}); return send(200, { v }); }
    if (a === 'usage') {   // place utilisée : gros fichiers (Vercel Blob) et petits fichiers (base Redis)
      const [h] = await redis(c, [['HVALS', P + 'audios']]);
      let blob = 0, nb = 0, db = 0, nd = 0, dk = 0, nk = 0;
      (h || []).map(parse).filter(Boolean).forEach(x => { const z = +x.size || 0; if (localFile(x.url)) { dk += z; nk++; } else if (x.url) { blob += z; nb++; } else if (x.id) { db += Math.ceil(z * 4 / 3); nd++; } });
      let disk = null; const md = mediaDir();
      if (md) { disk = { bytes: dk, n: nk, free: null }; try { const st = fs.statfsSync(md); disk.free = st.bavail * st.bsize; } catch (e) {} }
      return send(200, { blob, nb, db, nd, blobOn: !!blobToken(), disk });
    }
    if (a === 'poauset') {   // audio d'un chapitre de poème (ex. « p18:3 » → audio de la partie Audios ; id vide = retirer)
      const k = String(b.k || ''), id = String(b.id || '');
      if (!/^[A-Za-z0-9_-]{1,20}:\d{1,3}$/.test(k)) return send(400, { error: 'bad_key' });
      if (id && !/^a[a-z0-9]{6,14}$/.test(id)) return send(400, { error: 'bad_id' });
      if (id) { const [ex] = await redis(c, [['HEXISTS', P + 'lib', id]]); if (!+ex) return send(404, { error: 'not_found' }); }
      await redis(c, [id ? ['HSET', P + 'poau', k, id] : ['HDEL', P + 'poau', k]]);
      return send(200, { ok: true });
    }
    if (a === 'phset') {
      const k = String(b.k || ''), d = String(b.data || '');
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(k)) return send(400, { error: 'bad_guide' });
      if (d && (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(d) || d.length > 200000)) return send(400, { error: 'bad_image' });
      await redis(c, [d ? ['HSET', P + 'auph', k, d] : ['HDEL', P + 'auph', k]]);
      return send(200, { ok: true });
    }
    if (a === 'libset' || a === 'libdel') {
      const x = b.x || b, id = String(x.id || '');
      if (!/^a[a-z0-9]{6,14}$/.test(id)) return send(400, { error: 'bad_id' });
      if (a === 'libdel') {
        const [old] = await redis(c, [['HGET', P + 'audios', 'lb_' + id]]);
        const o = parse(old), cmds = [['HDEL', P + 'lib', id], ['HDEL', P + 'audios', 'lb_' + id], ['DEL', P + 'aulk:' + id, P + 'aucm:' + id], ['HDEL', P + 'auvw', id]];
        rmLocal(o); if (o && o.id) { cmds.push(['DEL', P + 'aum:' + o.id]); for (let i = 0; i < (o.n || 0); i++) cmds.push(['DEL', P + 'auc:' + o.id + ':' + i]); }
        await redis(c, cmds);
        if (o && /^https:/.test(o.url || '') && blobToken()) { try { await require('@vercel/blob').del([o.url], { token: blobToken() }); } catch (e) {} }   // libère la place dans le stockage
        return send(200, { ok: true });
      }
      const one = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);
      const part = String(x.part || ''), lang = String(x.lang || '');
      if (!['pul', 'wol', 'jim'].includes(part)) return send(400, { error: 'bad_part' });
      if (!['ff', 'wo', 'ar', 'fr'].includes(lang)) return send(400, { error: 'bad_lang' });
      const t = one(x.t, 120), g = String(x.g || ''), gn = one(x.gn, 80), th = one(x.th, 40);
      if (!t) return send(400, { error: 'no_title' });
      if (g && !/^[A-Za-z0-9_-]{1,40}$/.test(g)) return send(400, { error: 'bad_guide' });
      if (!g && !gn) return send(400, { error: 'no_guide' });
      const lines = (Array.isArray(x.lines) ? x.lines : []).map(v => one(v, 600)).filter(Boolean).slice(0, 2000);
      let sync = (Array.isArray(x.sync) ? x.sync : []).slice(0, lines.length).map(v => Math.max(0, Math.round((+v || 0) * 10) / 10));
      for (let i = 1; i < sync.length; i++) if (sync[i] < sync[i - 1]) return send(400, { error: 'bad_sync' });
      const [src0, old0] = await redis(c, [['HGET', P + 'audios', 'lb_' + id], ['HGET', P + 'lib', id]]);
      const sv = parse(src0), o = parse(old0);
      if (!sv || !(sv.id || sv.url)) return send(400, { error: 'no_audio' });
      const src = sv.url ? { url: sv.url, size: sv.size || 0, m: sv.m || 'audio/mpeg' } : { id: sv.id, size: sv.size || 0, m: sv.m || 'audio/mpeg' };
      const v = { id, t, part, g, gn: g ? '' : gn, th, lang, src, dur: Math.max(0, Math.min(36000, Math.round(+x.dur || 0))), lines, sync, at: o ? o.at : Date.now() };
      if (+x.ord) v.ord = +x.ord;
      await redis(c, [['HSET', P + 'lib', id, JSON.stringify(v)]]);
      return send(200, { ok: true, x: v });
    }
    if (a === 'pulset') {
      const k = String(b.k || ''), v = String(b.v || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 80);
      if (!/^al-[a-z0-9]{1,15}-[a-z0-9]{1,15}$/.test(k)) return send(400, { error: 'bad_item' });
      await redis(c, [v ? ['HSET', P + 'alpul', k, v] : ['HDEL', P + 'alpul', k]]);
      return send(200, { ok: true });
    }
    if (a === 'blobset') {
      if (!okItem) return send(400, { error: 'bad_item' });
      const url = String(b.url || '');
      if (!/^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/audios\/[A-Za-z0-9._-]+$/.test(url) && !/^media\/audios\//.test(url)) return send(400, { error: 'bad_url' });
      if (/^media\//.test(url) && !MEDIA_URL.test(url)) return send(400, { error: 'bad_url' });
      const title = String(b.title || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 120);
      const mime = String(b.mime || 'audio/mpeg');
      const v = { url, title, size: Math.max(0, Math.round(+b.size || 0)), m: MIME.test(mime) ? mime : 'audio/mpeg', t: Date.now() };
      const [old] = await redis(c, [['HGET', P + 'audios', item]]);
      const o = parse(old), cmds = [['HSET', P + 'audios', item, JSON.stringify(v)]];
      rmLocal(o); if (o && o.id) { cmds.push(['DEL', P + 'aum:' + o.id]); for (let i = 0; i < (o.n || 0); i++) cmds.push(['DEL', P + 'auc:' + o.id + ':' + i]); }
      await redis(c, cmds);
      return send(200, { ok: true, audio: v });
    }
    if (a === 'ytset') {
      if (!okItem) return send(400, { error: 'bad_item' });
      const vid = ytId(String(b.url || ''));
      if (!vid) return send(400, { error: 'bad_url' });
      const title = String(b.title || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 120);
      const v = { yt: vid, title, t: Date.now() };
      const [old] = await redis(c, [['HGET', P + 'audios', item]]);
      const o = parse(old), cmds = [['HSET', P + 'audios', item, JSON.stringify(v)]];
      rmLocal(o); if (o && o.id) { cmds.push(['DEL', P + 'aum:' + o.id]); for (let i = 0; i < (o.n || 0); i++) cmds.push(['DEL', P + 'auc:' + o.id + ':' + i]); }
      await redis(c, cmds);
      return send(200, { ok: true, audio: v });
    }
    if (a === 'mqset' || a === 'mqdel') {
      const n = Math.round(+b.n);
      if (!(n >= 1 && n <= 200)) return send(400, { error: 'bad_n' });
      const [mqo] = await redis(c, [['HGET', P + 'mqaudio', String(n)]]);
      const mqOld = parse(mqo);
      if (a === 'mqdel') { await redis(c, [['HDEL', P + 'mqaudio', String(n)]]); if (mqOld) rmMedia(mqOld.url); return send(200, { ok: true }); }
      const url = String(b.url || '');
      if (!/^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/maqama\/[A-Za-z0-9._-]+$/.test(url) && !(MEDIA_URL.test(url) && /^media\/maqama\//.test(url))) return send(400, { error: 'bad_url' });
      const v = { url, size: Math.max(0, Math.round(+b.size || 0)), t: Date.now() };
      await redis(c, [['HSET', P + 'mqaudio', String(n), JSON.stringify(v)]]);
      if (mqOld && mqOld.url !== url) rmMedia(mqOld.url);
      return send(200, { ok: true, audio: v });
    }
    if (a === 'begin') {
      const size = Math.round(+b.size), mime = String(b.mime || '');
      if (!okItem) return send(400, { error: 'bad_item' });
      const md = mediaDir();
      if (md) {   // serveur avec disque (Hostinger) : le fichier va sur le disque, pas dans la base
        if (!(size > 0 && size <= DMAX)) return send(413, { error: 'too_large' });
        const m0 = mime.split(';')[0].trim().toLowerCase().replace('audio/mp3', 'audio/mpeg'), ext = EXT[m0];
        if (!MIME.test(mime) || !ext) return send(400, { error: 'bad_type' });
        const td = path.join(md, 'tmp');
        try { const now = Date.now(); for (const f of fs.readdirSync(td)) { const fp = path.join(td, f); if (now - fs.statSync(fp).mtimeMs > 86400000) fs.unlinkSync(fp); } } catch (e) {}
        const id = crypto.randomBytes(15).toString('base64url');
        const meta = { id, item, m: m0, ext, size, n: Math.ceil(size / CHUNK), got: [], title: String(b.title || '').trim().slice(0, 120), t: Date.now(), disk: 1 };
        fs.writeFileSync(path.join(td, id + '.part'), Buffer.alloc(0));
        fs.writeFileSync(path.join(td, id + '.json'), JSON.stringify(meta));
        return send(200, { id, chunk: CHUNK, n: meta.n, disk: 1 });
      }
      if (!(size > 0 && size <= MAX)) return send(413, { error: 'too_large' });
      if (!MIME.test(mime)) return send(400, { error: 'bad_type' });
      const id = crypto.randomBytes(15).toString('base64url');
      const meta = { id, item, m: mime.split(';')[0].replace('audio/mp3', 'audio/mpeg'), size, n: Math.ceil(size / CHUNK), title: String(b.title || '').trim().slice(0, 120), t: Date.now(), done: false };
      await redis(c, [['SET', P + 'aum:' + id, JSON.stringify(meta), 'EX', 86400]]);
      return send(200, { id, chunk: CHUNK, n: meta.n });
    }
    const id = String(b.id || '');
    const dm = (a === 'chunk' || a === 'finish') ? tmpMeta(id) : null;
    if (dm) {
      const td = path.join(mediaDir(), 'tmp'), part = path.join(td, id + '.part');
      if (a === 'chunk') {
        const i = +b.i, d = String(b.data || '');
        if (!(Number.isInteger(i) && i >= 0 && i < dm.n)) return send(400, { error: 'bad_chunk' });
        if (!/^[A-Za-z0-9+/=]+$/.test(d) || d.length > Math.ceil(CHUNK / 3) * 4) return send(400, { error: 'bad_chunk' });
        const buf = Buffer.from(d, 'base64');
        const want = i < dm.n - 1 ? CHUNK : dm.size - i * CHUNK;
        if (buf.length !== want) return send(400, { error: 'bad_chunk' });
        const fd = fs.openSync(part, 'r+'); try { fs.writeSync(fd, buf, 0, buf.length, i * CHUNK); } finally { fs.closeSync(fd); }
        if (dm.got.indexOf(i) < 0) dm.got.push(i);
        fs.writeFileSync(path.join(td, id + '.json'), JSON.stringify(dm));
        return send(200, { ok: true });
      }
      // finish : le fichier complet est rangé dans media/audios et remplace l'ancien audio
      if (dm.got.length !== dm.n) return send(400, { error: 'missing_chunks' });
      let st = null; try { st = fs.statSync(part); } catch (e) {}
      if (!st || st.size !== dm.size) return send(400, { error: 'bad_size' });
      const name = id + '.' + dm.ext, pv = PRIV(dm.item);
      if (pv) fs.mkdirSync(path.join(mediaDir(), 'priv'), { recursive: true });
      fs.renameSync(part, path.join(mediaDir(), pv ? 'priv' : 'audios', name));
      try { fs.unlinkSync(path.join(td, id + '.json')); } catch (e) {}
      const v = { url: 'media/' + (pv ? 'priv' : 'audios') + '/' + name, title: dm.title, size: dm.size, m: dm.m, t: dm.t };
      const [old] = await redis(c, [['HGET', P + 'audios', dm.item]]);
      const o = parse(old), cmds = [['HSET', P + 'audios', dm.item, JSON.stringify(v)]];
      if (o && o.url !== v.url) rmLocal(o);
      if (o && o.id) { cmds.push(['DEL', P + 'aum:' + o.id]); for (let i = 0; i < (o.n || 0); i++) cmds.push(['DEL', P + 'auc:' + o.id + ':' + i]); }
      await redis(c, cmds);
      return send(200, { ok: true, audio: v });
    }
    if (a === 'chunk' || a === 'finish') {
      if (!/^[A-Za-z0-9_-]{16,40}$/.test(id)) return send(400, { error: 'bad_id' });
      const [raw] = await redis(c, [['GET', P + 'aum:' + id]]);
      const m = parse(raw);
      if (!m || m.done) return send(404, { error: 'not_found' });
      if (a === 'chunk') {
        const i = +b.i, d = String(b.data || '');
        if (!(Number.isInteger(i) && i >= 0 && i < m.n)) return send(400, { error: 'bad_chunk' });
        if (!/^[A-Za-z0-9+/=]+$/.test(d) || d.length > Math.ceil(CHUNK / 3) * 4) return send(400, { error: 'bad_chunk' });
        await redis(c, [['SET', P + 'auc:' + id + ':' + i, d, 'EX', 86400]]);
        return send(200, { ok: true });
      }
      // finish : tous les morceaux sont là → l'audio devient permanent et remplace l'ancien
      const keys = []; for (let i = 0; i < m.n; i++) keys.push(P + 'auc:' + id + ':' + i);
      const r = await redis(c, keys.map(k => ['STRLEN', k]));
      const bytes = r.reduce((s, x) => s + Math.floor((x || 0) * 3 / 4), 0);
      if (r.some(x => !x)) return send(400, { error: 'missing_chunks' });
      if (Math.abs(bytes - m.size) > m.n * 3) return send(400, { error: 'bad_size' });
      m.done = true;
      const [old] = await redis(c, [['HGET', P + 'audios', m.item]]);
      const cmds = [['SET', P + 'aum:' + id, JSON.stringify(m)], ['HSET', P + 'audios', m.item, JSON.stringify(m)]].concat(keys.map(k => ['PERSIST', k]));
      const o = parse(old);
      if (o && o.id && o.id !== id) { cmds.push(['DEL', P + 'aum:' + o.id]); for (let i = 0; i < (o.n || 0); i++) cmds.push(['DEL', P + 'auc:' + o.id + ':' + i]); }
      await redis(c, cmds);
      return send(200, { ok: true, audio: { id, title: m.title, size: m.size, m: m.m, t: m.t } });
    }
    if (a === 'del') {
      if (!okItem) return send(400, { error: 'bad_item' });
      const [old] = await redis(c, [['HGET', P + 'audios', item]]);
      const o = parse(old), cmds = [['HDEL', P + 'audios', item]];
      rmLocal(o); if (o && o.id) { cmds.push(['DEL', P + 'aum:' + o.id]); for (let i = 0; i < (o.n || 0); i++) cmds.push(['DEL', P + 'auc:' + o.id + ':' + i]); }
      await redis(c, cmds);
      return send(200, { ok: true });
    }
    return send(400, { error: 'bad_action' });
  } catch (err) {
    return send(502, { error: 'storage' });
  }
};
