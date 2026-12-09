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
//   (admin) POST /api/audio?a=phset { k, data } photo de profil d'un guide (JPEG en data:, 200 Ko max ; data vide = photo d'origine)
//   (admin) POST /api/audio?a=libset { x } (le son est envoyé avant, sous l'item « lb_<id> ») · POST ?a=libdel { id }
// Maqâmât (fichiers sur Vercel Blob) :
//   GET  /api/audio?a=mqlist → { map: { n: { url, size, t } } }
//   POST /api/audio?a=mqset { n, url, size }   ·   POST /api/audio?a=mqdel { n }
const crypto = require('crypto');
const { P, cfg, redis, readBody, adminFromToken } = require('./_lib');

const CHUNK = 700 * 1024;              // octets par morceau
const MAX = 15 * 1024 * 1024;          // 15 Mo par audio
const PART = 2 * 1024 * 1024;          // 2 Mo maximum par réponse (limite des fonctions Vercel : 4,5 Mo)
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
      for (let i = 0; h && i < h.length; i += 2) { const v = parse(h[i + 1]); if (v) map[h[i]] = v.yt ? { yt: v.yt, title: v.title || '', t: v.t } : v.url ? { url: v.url, title: v.title || '', size: v.size, m: v.m, t: v.t } : { id: v.id, title: v.title || '', size: v.size, m: v.m, t: v.t }; }
      for (let i = 0; hp && i < hp.length; i += 2) pul[hp[i]] = hp[i + 1];
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20, stale-while-revalidate=120');
      res.statusCode = 200; res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ map, pul }));
    }
    if (a === 'lib') {
      const [h, hp] = await redis(c, [['HVALS', P + 'lib'], ['HGETALL', P + 'auph']]);
      const lib = (h || []).map(parse).filter(Boolean).sort((x, y) => (x.ord || x.at) - (y.ord || y.at));
      const ph = {}; for (let i = 0; hp && i < hp.length; i += 2) ph[hp[i]] = hp[i + 1];
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20, stale-while-revalidate=120');
      res.statusCode = 200; res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ lib, ph }));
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
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.end(buf);
    }

    const hm = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || '');
    const admin = hm ? await adminFromToken(c, hm[1]) : null;
    if (!admin) return send(403, { error: 'not_admin' });
    if (req.method !== 'POST') return send(400, { error: 'bad_action' });
    const b = await readBody(req, 1200000);
    if (b === null) return send(413, { error: 'too_large' });
    const item = String(b.item || '');
    const okItem = /^[A-Za-z0-9_-]{1,40}$/.test(item);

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
        const o = parse(old), cmds = [['HDEL', P + 'lib', id], ['HDEL', P + 'audios', 'lb_' + id]];
        if (o && o.id) { cmds.push(['DEL', P + 'aum:' + o.id]); for (let i = 0; i < (o.n || 0); i++) cmds.push(['DEL', P + 'auc:' + o.id + ':' + i]); }
        await redis(c, cmds);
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
      if (!/^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/audios\/[A-Za-z0-9._-]+$/.test(url)) return send(400, { error: 'bad_url' });
      const title = String(b.title || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 120);
      const mime = String(b.mime || 'audio/mpeg');
      const v = { url, title, size: Math.max(0, Math.round(+b.size || 0)), m: MIME.test(mime) ? mime : 'audio/mpeg', t: Date.now() };
      const [old] = await redis(c, [['HGET', P + 'audios', item]]);
      const o = parse(old), cmds = [['HSET', P + 'audios', item, JSON.stringify(v)]];
      if (o && o.id) { cmds.push(['DEL', P + 'aum:' + o.id]); for (let i = 0; i < (o.n || 0); i++) cmds.push(['DEL', P + 'auc:' + o.id + ':' + i]); }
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
      if (o && o.id) { cmds.push(['DEL', P + 'aum:' + o.id]); for (let i = 0; i < (o.n || 0); i++) cmds.push(['DEL', P + 'auc:' + o.id + ':' + i]); }
      await redis(c, cmds);
      return send(200, { ok: true, audio: v });
    }
    if (a === 'mqset' || a === 'mqdel') {
      const n = Math.round(+b.n);
      if (!(n >= 1 && n <= 200)) return send(400, { error: 'bad_n' });
      if (a === 'mqdel') { await redis(c, [['HDEL', P + 'mqaudio', String(n)]]); return send(200, { ok: true }); }
      const url = String(b.url || '');
      if (!/^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/maqama\/[A-Za-z0-9._-]+$/.test(url)) return send(400, { error: 'bad_url' });
      const v = { url, size: Math.max(0, Math.round(+b.size || 0)), t: Date.now() };
      await redis(c, [['HSET', P + 'mqaudio', String(n), JSON.stringify(v)]]);
      return send(200, { ok: true, audio: v });
    }
    if (a === 'begin') {
      const size = Math.round(+b.size), mime = String(b.mime || '');
      if (!okItem) return send(400, { error: 'bad_item' });
      if (!(size > 0 && size <= MAX)) return send(413, { error: 'too_large' });
      if (!MIME.test(mime)) return send(400, { error: 'bad_type' });
      const id = crypto.randomBytes(15).toString('base64url');
      const meta = { id, item, m: mime.split(';')[0].replace('audio/mp3', 'audio/mpeg'), size, n: Math.ceil(size / CHUNK), title: String(b.title || '').trim().slice(0, 120), t: Date.now(), done: false };
      await redis(c, [['SET', P + 'aum:' + id, JSON.stringify(meta), 'EX', 86400]]);
      return send(200, { id, chunk: CHUNK, n: meta.n });
    }
    const id = String(b.id || '');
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
      if (o && o.id) { cmds.push(['DEL', P + 'aum:' + o.id]); for (let i = 0; i < (o.n || 0); i++) cmds.push(['DEL', P + 'auc:' + o.id + ':' + i]); }
      await redis(c, cmds);
      return send(200, { ok: true });
    }
    return send(400, { error: 'bad_action' });
  } catch (err) {
    return send(502, { error: 'storage' });
  }
};
