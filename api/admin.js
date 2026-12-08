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
const { blobToken } = require('./_lib');
// Empreinte SHA-256 du code secret d'administration (le code lui-même n'est pas dans le code source).
const CLAIM_HASH = '75fb5d14b1fb4fc24d8fc2286c868f3edc5fdff3c6d2a02cd68b7e30bee3c628';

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
async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (e) { return null; } }
    if (Buffer.isBuffer(req.body)) { try { return JSON.parse(req.body.toString('utf8')); } catch (e) { return null; } }
    return req.body;
  }
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 100000) return null; }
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
    if (a === 'site_save' && req.method === 'POST') {
      const b = await readBody(req) || {}, x = b.site || {};
      const txt = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, n);
      const KEY = /^[a-z0-9_-]{1,30}$/;
      const map = (o, lim) => { const r = {}; Object.keys(o && typeof o === 'object' ? o : {}).slice(0, lim).forEach(k => { if (!KEY.test(k)) return; const v = o[k] || {}, e = {}; if (v.h) e.h = 1; const t = txt(v.t, 80); if (t) e.t = t; if (e.h || e.t) r[k] = e; }); return r; };
      const st = { f: {}, g: map(x.g, 40), i: map(x.i, 120), xt: txt(x.xt, 60), x: [] };
      Object.keys(x.f && typeof x.f === 'object' ? x.f : {}).slice(0, 30).forEach(k => { if (KEY.test(k) && x.f[k] === false) st.f[k] = false; });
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
        ph: (Array.isArray(t.ph) ? t.ph : []).filter(x => x && (/^img\/[A-Za-z0-9._-]{1,80}$/.test(x.u) || /^https:\/\/[a-z0-9.-]+\.public\.blob\.vercel-storage\.com\/[^\s"'<>]{1,300}$/.test(x.u))).slice(0, 12).map(x => ({ u: x.u, t: String(x.t || '').slice(0, 80), a: String(x.a || '').slice(0, 80) })),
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
      const r = await redis(c, [['MGET', P + 'visitors', P + 'visits', P + 'shares', P + 'installs'], ['LLEN', P + 'msgs'], ['GET', P + 'msgs_unread'], ['HLEN', P + 'guides']]);
      const v = r[0] || [];
      return send(200, { visitors: +v[0] || 0, visits: +v[1] || 0, shares: +v[2] || 0, installs: +v[3] || 0, users: users.length, msgs: +r[1] || 0, unread: +r[2] || 0, guides: +r[3] || 0, blob: !!blobToken(), admin: me });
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
      const isUrl = u => typeof u === 'string' && (/^img\/[A-Za-z0-9._-]{1,80}$/.test(u) || /^https:\/\/[a-z0-9.-]+\.public\.blob\.vercel-storage\.com\/[^\s"'<>]{1,300}$/.test(u));
      const gid = /^[a-z0-9-]{3,24}$/.test(g.id || '') ? g.id : 'g' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
      const name = String(g.name || '').trim().slice(0, 120);
      if (!name) return send(400, { error: 'name_required' });
      const clean = {
        id: gid, name, role: String(g.role || '').trim().slice(0, 200), story: String(g.story || '').slice(0, 30000),
        photos: (Array.isArray(g.photos) ? g.photos : []).filter(isUrl).slice(0, 40),
        audios: (Array.isArray(g.audios) ? g.audios : []).filter(x => x && isUrl(x.url)).map(x => ({ url: x.url, title: String(x.title || '').slice(0, 120) })).slice(0, 30),
        order: Number.isFinite(+g.order) ? +g.order : 0, t: +g.t || Date.now(), u: Date.now(),
      };
      for (const l of ['ar', 'ff', 'wo']) {   // traductions (arabe, pulaar, wolof)
        const n = String(g['name_' + l] || '').trim().slice(0, 120), r = String(g['role_' + l] || '').trim().slice(0, 200), st = String(g['story_' + l] || '').slice(0, 30000);
        if (n) clean['name_' + l] = n; if (r) clean['role_' + l] = r; if (st.trim()) clean['story_' + l] = st;
      }
      const [old] = await redis(c, [['HGET', P + 'guides', gid]]);
      await redis(c, [['HSET', P + 'guides', gid, JSON.stringify(clean)]]);
      if (old && blobToken()) {   // supprime du stockage les fichiers retirés de la fiche
        try {
          const o = JSON.parse(old), keep = new Set(clean.photos.concat(clean.audios.map(x => x.url)));
          const gone = (o.photos || []).concat((o.audios || []).map(x => x.url)).filter(u => !keep.has(u) && /^https:/.test(u));
          if (gone.length) await require('@vercel/blob').del(gone, { token: blobToken() });
        } catch (e) {}
      }
      return send(200, { ok: true, guide: clean });
    }
    if (a === 'guide_del') {
      const gid = String(b.id || '');
      if (!/^[a-z0-9-]{3,24}$/.test(gid)) return send(400, { error: 'bad_id' });
      const [old] = await redis(c, [['HGET', P + 'guides', gid]]);
      await redis(c, [['HDEL', P + 'guides', gid]]);
      if (old && blobToken()) {
        try { const o = JSON.parse(old); const urls = (o.photos || []).concat((o.audios || []).map(x => x.url)).filter(u => /^https:/.test(u)); if (urls.length) await require('@vercel/blob').del(urls, { token: blobToken() }); } catch (e) {}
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
