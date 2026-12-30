// Espace administrateur DEFTERAM + messages des visiteurs.
// Même base Upstash Redis que /api/auth et /api/stats.
//
// Public :
//   POST /api/admin?a=msg  { stars, text, lang, name }  → enregistre un message / une note
//   GET  /api/admin?a=theme            → couleurs et style choisis par l'administrateur
//   (admin) POST /api/admin?a=theme_save { theme: { c, s, f } }
//   GET /api/admin?a=site → { site } (public) · (admin) POST /api/admin?a=site_save { site }
//   GET /api/admin?a=va → { va: { id, t, at, until, dur, n } | null }  annonce vocale de l'accueil (public)
//   POST /api/admin?a=va_play { id }  → +1 écoute (public)
//   (admin) POST /api/admin?a=va_save { id, t, days, dur }  ·  POST /api/admin?a=va_del
//   GET /api/admin?a=gj (calendrier des grands jours) · (admin) POST /api/admin?a=gj_save { ov:{ clé: AAAA-MM-JJ }, hide:{ clé: 1 }, x:[{ id, em, t, ar, d, lieu, cat }] }
//   GET /api/admin?a=prs (pratiques recommandées) · (admin) POST /api/admin?a=prs_save { id, s, e, by, ti, it, img, items }
//   POST /api/admin?a=ps_send { t, au, name, tx, pdf:{ size } } → { id, k, n }  « Ajoute un poème » (public)
//   POST /api/admin?a=ps_chunk { id, k, i, data } · ?a=ps_done { id, k }   (PDF en morceaux de 512 Ko, 3 Mo max)
//   GET  /api/admin?a=pp → { pp: [poème publié] }  poèmes publiés par l'administrateur (public)
//   (admin) GET ?a=ps_list · GET ?a=ps_pdf&id= · POST ?a=ps_del { id } · ?a=ps_pub { id, t, ar, au, cat, lang, lines } · ?a=pp_del { pid }
//     site = { f:{ fonction: false }, g:{ rubrique: { h, t } }, i:{ catégorie: { h, t } }, xt, x:[{ id, ic, t, d, body, url }] }
// Compte connecté (Authorization: Bearer <token>) :
//   POST /api/admin?a=claim { code }   → devient administrateur (une seule fois, code secret)
// Administrateur seulement :
//   GET  /api/admin?a=overview         → totaux, nombre de comptes, de messages
//   GET  /api/admin?a=items            → vues et partages de chaque texte
//   POST /api/admin?a=reset_item { id } / ?a=reset_all
//   GET  /api/admin?a=users            → liste des comptes
//   POST /api/admin?a=del_user { id }  / ?a=set_password { id, password }
//   GET  /api/admin?a=msgs             → messages reçus (les plus récents d'abord)
//   POST /api/admin?a=del_msg { i } / ?a=read_msgs
const crypto = require('crypto');
const P = 'defteram:';
const { blobToken, mediaDir, MEDIA_URL, rmMedia } = require('./_lib');
// Empreinte SHA-256 du code secret d'administration (le code lui-même n'est pas dans le code source).
const PS_CHUNK = 512 * 1024, PS_MAX = 3 * 1024 * 1024;   // PDF des poèmes envoyés : morceaux de 512 Ko, 3 Mo max
const CLAIM_HASH = 'bf4e4a9e0a9cfe47fa1c23ca8b6f6e9bf9a5deaa57885a9d13ccd20b9023965b';

function cfg() {
  const e = process.env;
  let url = e.KV_REST_API_URL || e.UPSTASH_REDIS_REST_URL, token = e.KV_REST_API_TOKEN || e.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    for (const k of Object.keys(e)) {
      const m = /^(.*)_REST_API_URL$/.exec(k) || /^(.*)_REDIS_REST_URL$/.exec(k);
      if (!m) continue;
      const t = e[m[1] + '_REST_API_TOKEN'] || e[m[1] + '_REDIS_REST_TOKEN'];
      if (e[k] && t) { url = e[k]; token = t; break; }
    }
  }
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}
async function redis(c, commands) {
  const r = await fetch(c.url + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + c.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).map(x => x.result);
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => e ? no(e) : ok(k)));
const toMap = a => { const m = {}; for (let i = 0; a && i < a.length; i += 2) m[a[i]] = +a[i + 1] || 0; return m; };
async function readBody(req, max) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (e) { return null; } }
    if (Buffer.isBuffer(req.body)) { try { return JSON.parse(req.body.toString('utf8')); } catch (e) { return null; } }
    return req.body;
  }
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > (max || 100000)) return null; }
  try { return raw ? JSON.parse(raw) : {}; } catch (e) { return null; }
}
async function scanKeys(c, pattern) {
  let cur = '0'; const keys = [];
  for (let n = 0; n < 50; n++) {
    const [r] = await redis(c, [['SCAN', cur, 'MATCH', pattern, 'COUNT', 500]]);
    cur = String(r[0]); keys.push(...r[1]);
    if (cur === '0') break;
  }
  return keys;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const send = (code, obj) => { res.statusCode = code; res.end(JSON.stringify(obj)); };
  const c = cfg();
  if (!c) return send(503, { error: 'not_configured' });
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const a = q.a;
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'x').split(',')[0].trim();
  async function limited(tag, max) {
    const rk = P + 'rl:' + tag + ':' + sha(ip).slice(0, 24) + ':' + Math.floor(Date.now() / 60000);
    const [n] = await redis(c, [['INCR', rk], ['EXPIRE', rk, 120]]);
    return n > max;
  }
  try {
    // ---- couleurs et style de l'application (public, lecture) ----
    if (a === 'theme' && req.method === 'GET') {
      const [t] = await redis(c, [['GET', P + 'theme']]);
      let th = null; try { th = t ? JSON.parse(t) : null; } catch (e) {}
      // rien d'enregistré (base neuve ou vide) : l'accueil habituel, 2 pages + grand livre en haut
      if (!th) th = { c: 1, s: 'classique', f: 'auto', p: 'nunito', n: 'flottant', h: 'tuiles', g: 'C', v: 'normal', e: 'livre' };
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=600');
      return send(200, { theme: th });
    }
    // ---- contenu de l'accueil modifié par l'administrateur (public, lecture) ----
    if (a === 'site' && req.method === 'GET') {
      const [t] = await redis(c, [['GET', P + 'site']]);
      let st = null; try { st = t ? JSON.parse(t) : null; } catch (e) {}
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20, stale-while-revalidate=120');
      return send(200, { site: st });
    }
    // ---- annonce vocale de l'accueil (public, lecture) : disparaît seule à la date de fin ----
    if (a === 'va' && req.method === 'GET') {
      const [v, n] = await redis(c, [['GET', P + 'va'], ['GET', P + 'va:n']]);
      let va = null; try { va = v ? JSON.parse(v) : null; } catch (e) {}
      if (va && va.until && Date.now() > va.until) va = null;
      if (va) va.n = +n || 0;
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=15, stale-while-revalidate=60');
      return send(200, { va });
    }
    // ---- pratiques spirituelles recommandées (public, lecture) : dates, textes, compteurs ----
    if (a === 'prs' && req.method === 'GET') {
      const [v] = await redis(c, [['GET', P + 'prs']]);
      let prs = null; try { prs = v ? JSON.parse(v) : null; } catch (e) {}
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20, stale-while-revalidate=120');
      return send(200, { prs });
    }
    // ---- calendrier des grands jours (public, lecture) : dates choisies par l'administrateur ----
    if (a === 'gj' && req.method === 'GET') {
      const [v] = await redis(c, [['GET', P + 'gj']]);
      let gj = null; try { gj = v ? JSON.parse(v) : null; } catch (e) {}
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20, stale-while-revalidate=120');
      return send(200, { gj });
    }
    if (a === 'va_play' && req.method === 'POST') {
      if (await limited('vaplay', 30)) return send(429, { error: 'rate_limit' });
      const b = await readBody(req) || {};
      const [v] = await redis(c, [['GET', P + 'va']]);
      let va = null; try { va = v ? JSON.parse(v) : null; } catch (e) {}
      if (!va || va.id !== String(b.id || '')) return send(200, { ok: false });
      const [n] = await redis(c, [['INCR', P + 'va:n']]);
      return send(200, { ok: true, n });
    }
    // ---- live vidéo / audio de l'administrateur (public, lecture) ----
    if (a === 'live' && req.method === 'GET') {
      const [l] = await redis(c, [['GET', P + 'live']]);
      let lv = null; try { lv = l ? JSON.parse(l) : null; } catch (e) {}
      if (lv && Date.now() - lv.t > 6 * 3600000) lv = null;
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20, stale-while-revalidate=60');
      return send(200, { live: lv });
    }
    // ---- message public ----
    if (a === 'msg' && req.method === 'POST') {
      if (await limited('msg', 5)) return send(429, { error: 'rate_limit' });
      const b = await readBody(req);
      if (!b) return send(400, { error: 'bad_request' });
      const stars = Math.max(0, Math.min(5, parseInt(b.stars, 10) || 0));
      const text = String(b.text || '').slice(0, 2000).trim();
      if (!stars && !text) return send(400, { error: 'empty' });
      let user = null;
      const h = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || '');
      if (h) { const [id] = await redis(c, [['GET', P + 'sess:' + sha(h[1])]]); user = id || null; }
      const m = { t: Date.now(), stars, text, lang: String(b.lang || '').slice(0, 5), name: String(b.name || '').slice(0, 40), user };
      await redis(c, [['LPUSH', P + 'msgs', JSON.stringify(m)], ['LTRIM', P + 'msgs', 0, 999], ['INCR', P + 'msgs_unread']]);
      return send(200, { ok: true });
    }

    // ---- « Ajoute un poème » : envoi public, vu seulement par l'administrateur ----
    if (a === 'pp' && req.method === 'GET') {
      const [h] = await redis(c, [['HVALS', P + 'pp']]);
      const pp = (h || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean).sort((x, y) => x.at - y.at);
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20, stale-while-revalidate=120');
      return send(200, { pp });
    }
    if (a === 'ps_send' && req.method === 'POST') {
      if (await limited('psend', 3)) return send(429, { error: 'rate_limit' });
      const b = await readBody(req, 300000);
      if (!b) return send(400, { error: 'bad_request' });
      const one = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
      const t = one(b.t, 120), au = one(b.au, 80), name = one(b.name, 60);
      const tx = String(b.tx || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, 60000);
      const size = b.pdf ? Math.round(+b.pdf.size || 0) : 0;
      if (!t) return send(400, { error: 'no_title' });
      if (!tx && !size) return send(400, { error: 'empty' });
      if (b.pdf && (size < 100 || size > PS_MAX)) return send(400, { error: 'pdf_size' });
      const [hl] = await redis(c, [['HLEN', P + 'ps']]);
      if (+hl >= 500) return send(503, { error: 'full' });
      const id = 's' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
      const rec = { id, t, au, name, tx, at: Date.now(), st: 'new' };
      let k = null, n = 0;
      if (size) { k = crypto.randomBytes(12).toString('hex'); n = Math.ceil(size / PS_CHUNK); rec.pdf = { size, n, ok: false }; rec.k = sha(k); }
      const cmds = [['HSET', P + 'ps', id, JSON.stringify(rec)]];
      if (!size) cmds.push(['SADD', P + 'ps:new', id]);
      await redis(c, cmds);
      return send(200, { ok: true, id, k, n });
    }
    if ((a === 'ps_chunk' || a === 'ps_done') && req.method === 'POST') {
      if (await limited('pschunk', 20)) return send(429, { error: 'rate_limit' });
      const b = await readBody(req, 1200000);
      if (!b) return send(400, { error: 'bad_request' });
      const id = String(b.id || '');
      if (!/^s[a-z0-9]{6,30}$/.test(id)) return send(400, { error: 'bad_id' });
      const [r] = await redis(c, [['HGET', P + 'ps', id]]);
      let rec = null; try { rec = r ? JSON.parse(r) : null; } catch (e) {}
      if (!rec || !rec.pdf || rec.pdf.ok || !rec.k || rec.k !== sha(String(b.k || ''))) return send(403, { error: 'bad_key' });
      if (a === 'ps_chunk') {
        const i = parseInt(b.i, 10), data = String(b.data || '');
        if (!(i >= 0 && i < rec.pdf.n)) return send(400, { error: 'bad_index' });
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length > Math.ceil(PS_CHUNK / 3) * 4) return send(400, { error: 'bad_data' });
        if (i === 0 && Buffer.from(data.slice(0, 8), 'base64').toString('latin1').slice(0, 4) !== '%PDF') return send(400, { error: 'not_pdf' });
        await redis(c, [['SET', P + 'ps:pdf:' + id + ':' + i, data, 'EX', 86400 * 120]]);
        return send(200, { ok: true });
      }
      const keys = []; for (let i = 0; i < rec.pdf.n; i++) keys.push(P + 'ps:pdf:' + id + ':' + i);
      const [ex] = await redis(c, [['EXISTS', ...keys]]);
      if (+ex !== rec.pdf.n) return send(400, { error: 'missing_parts' });
      rec.pdf.ok = true; delete rec.k;
      await redis(c, [['HSET', P + 'ps', id, JSON.stringify(rec)], ['SADD', P + 'ps:new', id]]);
      return send(200, { ok: true });
    }

    // ---- compte connecté ----
    const hm = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || '');
    if (!hm) return send(401, { error: 'not_signed_in' });
    const [me, admin] = await redis(c, [['GET', P + 'sess:' + sha(hm[1])], ['GET', P + 'admin']]);
    if (!me) return send(401, { error: 'not_signed_in' });

    if (a === 'claim' && req.method === 'POST') {
      if (await limited('claim', 5)) return send(429, { error: 'rate_limit' });
      const b = await readBody(req) || {};
      const code = String(b.code || '').trim().toUpperCase();
      if (sha(code) !== CLAIM_HASH) return send(403, { error: 'bad_code' });
      const [ok] = await redis(c, [['SET', P + 'admin', me, 'NX']]);
      if (ok !== 'OK') { const [cur] = await redis(c, [['GET', P + 'admin']]); return cur === me ? send(200, { ok: true }) : send(409, { error: 'admin_exists' }); }
      return send(200, { ok: true });
    }
    if (admin !== me) return send(403, { error: 'not_admin' });

    if (a === 'va_save' && req.method === 'POST') {
      const b = await readBody(req) || {};
      const id = String(b.id || ''), t = String(b.t || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120), days = Math.round(+b.days || 0), dur = Math.max(0, Math.min(3600, Math.round(+b.dur || 0)));
      if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) return send(400, { error: 'bad_audio' });
      if (![0, 1, 3, 7, 30].includes(days)) return send(400, { error: 'bad_days' });
      const [old] = await redis(c, [['GET', P + 'va']]);
      let o = null; try { o = old ? JSON.parse(old) : null; } catch (e) {}
      const now = Date.now(), va = { id, t, at: now, until: days ? now + days * 86400000 : 0, days, dur };
      const cmds = [['SET', P + 'va', JSON.stringify(va)]];
      if (!o || o.id !== id) cmds.push(['SET', P + 'va:n', 0]);
      await redis(c, cmds);
      return send(200, { ok: true, va });
    }
    if (a === 'va_del' && req.method === 'POST') {
      await redis(c, [['DEL', P + 'va', P + 'va:n']]);
      return send(200, { ok: true });
    }
    if (a === 'prs_save' && req.method === 'POST') {
      const b = await readBody(req, 40000) || {};
      const clean = (v, n) => String(v || '').replace(/[\u0000-\u0009\u000b-\u001f<>]/g, ' ').trim().slice(0, n);
      const tri = (o, n) => { o = o && typeof o === 'object' ? o : {}; const r = {}; ['fr', 'en', 'ar'].forEach(l => { const v = clean(o[l], n); if (v) r[l] = v; }); return r; };
      const day = v => /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(v || '')) ? String(v) : '';
      const id = String(b.id || ''), st = day(b.s), en = day(b.e);
      if (!/^[a-z0-9]{3,20}$/.test(id)) return send(400, { error: 'bad_id' });
      if (!st || !en || en < st) return send(400, { error: 'bad_dates' });
      const items = (Array.isArray(b.items) ? b.items : []).slice(0, 6).map(x => ({
        k: String(x && x.k || ''), n: Math.max(0, Math.min(100000, Math.round(+(x && x.n) || 0))),
        t: tri(x && x.t, 80), d: tri(x && x.d, 400), ar: clean(x && x.ar, 40), arx: clean(x && x.arx, 300)
      })).filter(x => /^[a-z0-9]{1,8}$/.test(x.k) && x.t.fr);
      if (!items.length) return send(400, { error: 'no_items' });
      const prs = { id, s: st, e: en, by: clean(b.by, 80), ti: tri(b.ti, 80), it: tri(b.it, 600), img: b.img ? 1 : 0, items, at: Date.now() };
      await redis(c, [['SET', P + 'prs', JSON.stringify(prs)]]);
      return send(200, { ok: true, prs });
    }
    if (a === 'gj_save' && req.method === 'POST') {
      const b = await readBody(req, 30000) || {};
      const clean = (v, n) => String(v || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);
      const day = v => /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(v || '')) ? String(v) : '';
      const KEYS = ['ramadan', 'qadr', 'korite', 'tabaski', 'hijra', 'achoura', 'gamou', 'miraj'];
      const ov = {}, hide = {};
      KEYS.forEach(k => { const d = day(b.ov && b.ov[k]); if (d) ov[k] = d; if (b.hide && b.hide[k]) hide[k] = 1; });
      const x = (Array.isArray(b.x) ? b.x : []).slice(0, 40).map(e => ({
        id: /^[a-z0-9]{2,20}$/.test(String(e && e.id || '')) ? String(e.id) : 'e' + Date.now().toString(36),
        em: clean(e && e.em, 8) || '📅', t: clean(e && e.t, 80), ar: clean(e && e.ar, 60), d: day(e && e.d),
        lieu: clean(e && e.lieu, 120), cat: ['islam', 'ziara', 'tarikha', 'autre'].includes(e && e.cat) ? e.cat : 'ziara'
      })).filter(e => e.t && e.d);
      const gj = { ov, hide, x, auto: b.auto === 0 ? 0 : 1, at: Date.now() };
      await redis(c, [['SET', P + 'gj', JSON.stringify(gj)]]);
      return send(200, { ok: true, gj });
    }
    if (a === 'ps_list' && req.method === 'GET') {
      const [h, pp] = await redis(c, [['HVALS', P + 'ps'], ['HVALS', P + 'pp']]);
      const ps = (h || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(x => x && (!x.pdf || x.pdf.ok)).sort((x, y) => y.at - x.at);
      ps.forEach(x => { delete x.k; });
      const pl = (pp || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean).sort((x, y) => y.at - x.at);
      return send(200, { ps, pp: pl });
    }
    if (a === 'ps_pdf' && req.method === 'GET') {
      const id = String(q.id || '');
      if (!/^s[a-z0-9]{6,30}$/.test(id)) return send(400, { error: 'bad_id' });
      const [r] = await redis(c, [['HGET', P + 'ps', id]]);
      let rec = null; try { rec = r ? JSON.parse(r) : null; } catch (e) {}
      if (!rec || !rec.pdf || !rec.pdf.ok) return send(404, { error: 'not_found' });
      const keys = []; for (let i = 0; i < rec.pdf.n; i++) keys.push(P + 'ps:pdf:' + id + ':' + i);
      const [parts] = await redis(c, [['MGET', ...keys]]);
      if (!parts || parts.some(x => !x)) return send(404, { error: 'expired' });
      const buf = Buffer.concat(parts.map(x => Buffer.from(x, 'base64')));
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="poeme.pdf"');
      return res.end(buf);
    }
    if (a === 'ps_del' && req.method === 'POST') {
      const b = await readBody(req) || {}, id = String(b.id || '');
      if (!/^s[a-z0-9]{6,30}$/.test(id)) return send(400, { error: 'bad_id' });
      const [r] = await redis(c, [['HGET', P + 'ps', id]]);
      let rec = null; try { rec = r ? JSON.parse(r) : null; } catch (e) {}
      const cmds = [['HDEL', P + 'ps', id], ['SREM', P + 'ps:new', id]];
      if (rec && rec.pdf) for (let i = 0; i < rec.pdf.n; i++) cmds.push(['DEL', P + 'ps:pdf:' + id + ':' + i]);
      await redis(c, cmds);
      return send(200, { ok: true });
    }
    if (a === 'ps_pub' && req.method === 'POST') {
      const b = await readBody(req, 300000) || {};
      const one = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
      const t = one(b.t, 120), ar = one(b.ar, 160), au = one(b.au, 80), cat = String(b.cat || ''), lang = String(b.lang || '');
      const lines = (Array.isArray(b.lines) ? b.lines : []).map(x => one(x, 800)).filter(Boolean).slice(0, 3000);
      if (!t) return send(400, { error: 'no_title' });
      if (!lines.length) return send(400, { error: 'empty' });
      if (!/^[a-z0-9_-]{1,30}$/.test(cat)) return send(400, { error: 'bad_cat' });
      if (!['ar', 'fr', 'ff', 'wo', 'en'].includes(lang)) return send(400, { error: 'bad_lang' });
      const id = String(b.id || '');
      let rec = null;
      if (id) {
        if (!/^s[a-z0-9]{6,30}$/.test(id)) return send(400, { error: 'bad_id' });
        const [r] = await redis(c, [['HGET', P + 'ps', id]]);
        try { rec = r ? JSON.parse(r) : null; } catch (e) {}
        if (!rec) return send(404, { error: 'not_found' });
      }
      const pid0 = String(b.pid || (rec && rec.pid) || '');
      const pid = /^u[a-z0-9]{4,14}$/.test(pid0) ? pid0 : 'u' + Date.now().toString(36);
      const [old] = await redis(c, [['HGET', P + 'pp', pid]]);
      let o = null; try { o = old ? JSON.parse(old) : null; } catch (e) {}
      const poem = { id: pid, cat, lang, title: t, au, lines, at: o ? o.at : Date.now(), from: rec ? rec.id : (o && o.from) || '' };
      if (ar) poem.ar = ar;
      const cmds = [['HSET', P + 'pp', pid, JSON.stringify(poem)]];
      if (rec) { rec.st = 'pub'; rec.pid = pid; cmds.push(['HSET', P + 'ps', rec.id, JSON.stringify(rec)], ['SREM', P + 'ps:new', rec.id]); }
      await redis(c, cmds);
      return send(200, { ok: true, poem });
    }
    if (a === 'pp_del' && req.method === 'POST') {
      const b = await readBody(req) || {}, pid = String(b.pid || '');
      if (!/^u[a-z0-9]{4,14}$/.test(pid)) return send(400, { error: 'bad_id' });
      const [old] = await redis(c, [['HGET', P + 'pp', pid]]);
      let o = null; try { o = old ? JSON.parse(old) : null; } catch (e) {}
      const cmds = [['HDEL', P + 'pp', pid]];
      if (o && o.from) {
        const [r] = await redis(c, [['HGET', P + 'ps', o.from]]);
        let rec = null; try { rec = r ? JSON.parse(r) : null; } catch (e) {}
        if (rec) { rec.st = 'ret'; delete rec.pid; cmds.push(['HSET', P + 'ps', rec.id, JSON.stringify(rec)]); }
      }
      await redis(c, cmds);
      return send(200, { ok: true });
    }
    if (a === 'site_save' && req.method === 'POST') {
      const b = await readBody(req) || {}, x = b.site || {};
      const txt = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, n);
      const KEY = /^[a-z0-9_-]{1,30}$/;
      const map = (o, lim) => { const r = {}; Object.keys(o && typeof o === 'object' ? o : {}).slice(0, lim).forEach(k => { if (!KEY.test(k)) return; const v = o[k] || {}, e = {}; if (v.h) e.h = 1; const t = txt(v.t, 80); if (t) e.t = t; if (e.h || e.t) r[k] = e; }); return r; };
      const st = { f: {}, g: map(x.g, 40), i: map(x.i, 120), xt: txt(x.xt, 60), x: [] };
      Object.keys(x.f && typeof x.f === 'object' ? x.f : {}).slice(0, 30).forEach(k => { if (KEY.test(k) && typeof x.f[k] === 'boolean') st.f[k] = x.f[k]; });
      (Array.isArray(x.x) ? x.x : []).slice(0, 30).forEach(r => {
        const id = String((r && r.id) || ''); if (!/^x[a-z0-9]{1,12}$/.test(id)) return;
        const t = txt(r.t, 80); if (!t) return;
        const url = txt(r.url, 300);
        st.x.push({ id, ic: txt(r.ic, 8) || '📌', t, d: txt(r.d, 160), body: String(r.body || '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').slice(0, 6000), url: /^(https:\/\/|#\/)/.test(url) ? url : '', h: r.h ? 1 : 0 });
      });
      if (JSON.stringify(st).length > 60000) return send(413, { error: 'too_large' });
      await redis(c, [['SET', P + 'site', JSON.stringify(st)]]);
      return send(200, { ok: true, site: st });
    }

    if (a === 'theme_save' && req.method === 'POST') {
      const b = await readBody(req) || {}, t = b.theme || {};
      const th = {
        c: Math.max(1, Math.min(7, parseInt(t.c, 10) || 1)),
        s: ['classique', 'moderne', 'arrondi', 'elegant', 'simple', 'verre', 'emeraude', 'affiche'].includes(t.s) ? t.s : 'classique',
        f: ['auto', 'light', 'dark'].includes(t.f) ? t.f : 'auto',
        p: ['nunito', 'poppins', 'lora', 'cairo', 'tajawal', 'amiri'].includes(t.p) ? t.p : 'nunito',
        n: ['flottant', 'plein', 'fonce', 'icones', 'bulle'].includes(t.n) ? t.n : 'flottant',
        h: ['tuiles', 'liste', 'grandes', 'compact', 'defile', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10'].includes(t.h) ? t.h : 'tuiles',
        g: ['A', 'B', 'C'].includes(t.g) ? t.g : '',
        v: ['normal', 'papier'].includes(t.v) ? t.v : 'normal', e: ['normal', 'livre'].includes(t.e) ? t.e : 'normal',
        ph: (Array.isArray(t.ph) ? t.ph : []).filter(x => x && (/^img\/[A-Za-z0-9._-]{1,80}$/.test(x.u) || MEDIA_URL.test(x.u) || /^https:\/\/[a-z0-9.-]+\.public\.blob\.vercel-storage\.com\/[^\s"'<>]{1,300}$/.test(x.u))).slice(0, 12).map(x => ({ u: x.u, t: String(x.t || '').slice(0, 80), a: String(x.a || '').slice(0, 80) })),
        pt: (() => { const q = t.pt || {}, o = {}, x = {}; ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'].forEach(k => {
          const n = parseInt((q.o || {})[k], 10); if (n && Math.abs(n) <= 240) o[k] = n;
          const f = String((q.x || {})[k] || ''); if (/^([01]\d|2[0-3]):[0-5]\d$/.test(f)) x[k] = f; }); return { o, x }; })(),
        u: Date.now(),
      };
      await redis(c, [['SET', P + 'theme', JSON.stringify(th)]]);
      return send(200, { ok: true, theme: th });
    }
    if (a === 'live_start' && req.method === 'POST') {
      const b = await readBody(req) || {};
      const lv = { room: 'DEFTERAM-Live-' + crypto.randomBytes(6).toString('hex'), mode: b.mode === 'audio' ? 'audio' : 'video',
        title: String(b.title || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120), t: Date.now() };
      await redis(c, [['SET', P + 'live', JSON.stringify(lv), 'EX', 6 * 3600]]);
      return send(200, { ok: true, live: lv });
    }
    if (a === 'live_stop' && req.method === 'POST') {
      await redis(c, [['DEL', P + 'live']]);
      return send(200, { ok: true });
    }
    if (a === 'overview') {
      const users = await scanKeys(c, P + 'user:*');
      const r = await redis(c, [['MGET', P + 'visitors', P + 'visits', P + 'shares', P + 'installs'], ['LLEN', P + 'msgs'], ['GET', P + 'msgs_unread'], ['HLEN', P + 'guides'], ['SCARD', P + 'ps:new']]);
      const v = r[0] || [];
      return send(200, { visitors: +v[0] || 0, visits: +v[1] || 0, shares: +v[2] || 0, installs: +v[3] || 0, users: users.length, msgs: +r[1] || 0, unread: +r[2] || 0, guides: +r[3] || 0, psn: +r[4] || 0, blob: !!blobToken(), disk: !!mediaDir(), admin: me });
    }
    if (a === 'items') {
      const [views, sh] = await redis(c, [['HGETALL', P + 'views'], ['HGETALL', P + 'ishares']]);
      return send(200, { views: toMap(views), ishares: toMap(sh) });
    }
    if (a === 'users') {
      const keys = await scanKeys(c, P + 'user:*');
      const vals = keys.length ? await redis(c, keys.map(k => ['GET', k])) : [];
      const users = keys.map((k, i) => { let t = 0; try { t = JSON.parse(vals[i]).t || 0; } catch (e) {} return { id: k.slice((P + 'user:').length), t }; })
        .sort((x, y) => y.t - x.t);
      return send(200, { users });
    }
    if (a === 'msgs') {
      const [list] = await redis(c, [['LRANGE', P + 'msgs', 0, 999]]);
      return send(200, { msgs: (list || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean) });
    }
    if (req.method !== 'POST') return send(400, { error: 'bad_action' });
    const b = await readBody(req) || {};
    if (a === 'read_msgs') { await redis(c, [['SET', P + 'msgs_unread', 0]]); return send(200, { ok: true }); }
    if (a === 'del_msg') {
      const i = parseInt(b.i, 10);
      if (!(i >= 0)) return send(400, { error: 'bad_request' });
      const mark = '__deleted__' + crypto.randomBytes(6).toString('hex');
      await redis(c, [['LSET', P + 'msgs', i, mark], ['LREM', P + 'msgs', 1, mark]]);
      return send(200, { ok: true });
    }
    if (a === 'reset_item') {
      const id = String(b.id || '');
      if (!/^[a-z0-9]{1,16}$/.test(id)) return send(400, { error: 'bad_id' });
      await redis(c, [['HDEL', P + 'views', id], ['HDEL', P + 'ishares', id]]);
      return send(200, { ok: true });
    }
    if (a === 'reset_all') {
      await redis(c, [['DEL', P + 'views', P + 'ishares', P + 'visitors', P + 'visits', P + 'shares', P + 'installs']]);
      return send(200, { ok: true });
    }
    if (a === 'guide_save') {
      const g = b.guide || {};
      const isUrl = u => typeof u === 'string' && (/^img\/[A-Za-z0-9._-]{1,80}$/.test(u) || MEDIA_URL.test(u) || /^https:\/\/[a-z0-9.-]+\.public\.blob\.vercel-storage\.com\/[^\s"'<>]{1,300}$/.test(u));
      const gid = /^[a-z0-9-]{3,24}$/.test(g.id || '') ? g.id : 'g' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
      const name = String(g.name || '').trim().slice(0, 120);
      if (!name) return send(400, { error: 'name_required' });
      const clean = {
        id: gid, name, role: String(g.role || '').trim().slice(0, 200), story: String(g.story || '').slice(0, 30000),
        photos: (Array.isArray(g.photos) ? g.photos : []).filter(isUrl).slice(0, 40),
        audios: (Array.isArray(g.audios) ? g.audios : []).filter(x => x && isUrl(x.url)).map(x => ({ url: x.url, title: String(x.title || '').slice(0, 120) })).slice(0, 30),
        // vidéos YouTube : seulement l'identifiant (11 caractères), jamais une URL libre
        videos: (Array.isArray(g.videos) ? g.videos : []).filter(x => x && /^[A-Za-z0-9_-]{11}$/.test(x.id || '')).map(x => ({ id: x.id, title: String(x.title || '').slice(0, 120) })).slice(0, 30),
        order: Number.isFinite(+g.order) ? +g.order : 0, t: +g.t || Date.now(), u: Date.now(),
      };
      const ych = String(g.ytch || '').trim();   // lien de la chaîne YouTube (facultatif)
      if (/^https:\/\/(www\.|m\.)?youtube\.com\/[A-Za-z0-9@._\/-]{2,100}$/.test(ych)) clean.ytch = ych;
      for (const l of ['ar', 'ff', 'wo']) {   // traductions (arabe, pulaar, wolof)
        const n = String(g['name_' + l] || '').trim().slice(0, 120), r = String(g['role_' + l] || '').trim().slice(0, 200), st = String(g['story_' + l] || '').slice(0, 30000);
        if (n) clean['name_' + l] = n; if (r) clean['role_' + l] = r; if (st.trim()) clean['story_' + l] = st;
      }
      const [old] = await redis(c, [['HGET', P + 'guides', gid]]);
      await redis(c, [['HSET', P + 'guides', gid, JSON.stringify(clean)]]);
      if (old) {   // supprime du stockage les fichiers retirés de la fiche
        try {
          const o = JSON.parse(old), keep = new Set(clean.photos.concat(clean.audios.map(x => x.url)));
          const all = (o.photos || []).concat((o.audios || []).map(x => x.url)).filter(u => !keep.has(u));
          all.forEach(rmMedia);
          const gone = all.filter(u => /^https:/.test(u));
          if (gone.length && blobToken()) await require('@vercel/blob').del(gone, { token: blobToken() });
        } catch (e) {}
      }
      return send(200, { ok: true, guide: clean });
    }
    if (a === 'guide_del') {
      const gid = String(b.id || '');
      if (!/^[a-z0-9-]{3,24}$/.test(gid)) return send(400, { error: 'bad_id' });
      const [old] = await redis(c, [['HGET', P + 'guides', gid]]);
      await redis(c, [['HDEL', P + 'guides', gid]]);
      if (old) {
        try { const o = JSON.parse(old); const all = (o.photos || []).concat((o.audios || []).map(x => x.url)); all.forEach(rmMedia); const urls = all.filter(u => /^https:/.test(u)); if (urls.length && blobToken()) await require('@vercel/blob').del(urls, { token: blobToken() }); } catch (e) {}
      }
      return send(200, { ok: true });
    }
    const id = String(b.id || '').toLowerCase();
    if (!/^[^\s]{3,120}$/.test(id)) return send(400, { error: 'bad_id' });
    if (a === 'del_user') {
      if (id === me) return send(400, { error: 'cannot_delete_self' });
      const [sess] = await redis(c, [['SMEMBERS', P + 'usess:' + id]]);
      const cmds = [['DEL', P + 'user:' + id, P + 'data:' + id, P + 'usess:' + id]];
      (sess || []).forEach(h => cmds.push(['DEL', P + 'sess:' + h]));
      await redis(c, cmds);
      return send(200, { ok: true });
    }
    if (a === 'set_password') {
      const pw = String(b.password || '');
      if (pw.length < 6 || pw.length > 200) return send(400, { error: 'weak_password' });
      const [raw, sess] = await redis(c, [['GET', P + 'user:' + id], ['SMEMBERS', P + 'usess:' + id]]);
      if (!raw) return send(404, { error: 'no_user' });
      const rec = JSON.parse(raw); const salt = crypto.randomBytes(16);
      rec.s = salt.toString('base64'); rec.h = (await scrypt(pw, salt)).toString('base64');
      const cmds = [['SET', P + 'user:' + id, JSON.stringify(rec)], ['DEL', P + 'usess:' + id]];
      (sess || []).forEach(h => cmds.push(['DEL', P + 'sess:' + h]));
      await redis(c, cmds);
      return send(200, { ok: true });
    }
    return send(400, { error: 'bad_action' });
  } catch (err) {
    return send(502, { error: 'storage' });
  }
};
