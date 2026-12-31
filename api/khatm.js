// Lecture collective du Coran (khatm de groupe) : chacun réserve un juz, le lit, puis le marque comme lu.
// Aucun compte n'est nécessaire : le téléphone garde un identifiant secret (u) ; la base n'en garde
// qu'une empreinte. Seul le prénom choisi par le lecteur est visible des autres membres.
//   GET  /api/khatm?list=1            → khatms mis en avant par l'administrateur
//   GET  /api/khatm?id=XXXX           → un khatm et l'état de ses juz (en-tête X-K : identifiant pour « mine »)
//   POST /api/khatm {a:'new', t, n, h, nm, u, w} + Authorization admin → crée un khatm (visible de tous)
//   POST /api/khatm {a:'res', id, j, nm, u}          → réserve le juz j (1..30)
//   POST /api/khatm {a:'rel', id, j, r, u}           → libère sa réservation
//   POST /api/khatm {a:'done', id, j, r, u}          → marque son juz comme lu
//   POST /api/khatm {a:'feat'|'del', id, on} + Authorization admin (del : aussi le créateur avec u)
//   POST /api/khatm {a:'dua', id, who} + Authorization admin → choisit le lecteur qui fera le doua du khatm
//   POST /api/khatm {a:'ask', nm, tel, w, u}         → demande d'un khatm, envoyée à l'administrateur
// Le numéro de téléphone d'un lecteur n'est rendu qu'à l'administrateur.
const { P, cfg, redis, sha, readBody, adminFromToken } = require('./_lib');
const K = P + 'khatm:';
const KEEP = 150 * 24 * 3600;            // un khatm reste 150 jours après sa dernière activité
const ID = /^[A-Za-z0-9]{8}$/, UID = /^[A-Za-z0-9_-]{16,64}$/;
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const uh = u => sha('khatm:' + u).slice(0, 20);
const rid = () => { const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; const b = require('crypto').randomBytes(8); for (const x of b) s += a[x % a.length]; return s; };
const HOURS = 4;   // chaque lecteur a 4 h pour lire son juz, ensuite le juz redevient libre
const slot = (id, j, r) => K + id + ':s:' + j + ':' + r;
const telOk = t => /^\+?[0-9 ]{7,20}$/.test(t);
async function isAdm(c, req) { const hm = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || ''); return hm ? !!(await adminFromToken(c, hm[1])) : false; }
async function notify(c, n) { try { await require('./dn.js').notifyAdmin(c, Object.assign({ k: 'khatm' }, n)); } catch (e) {} }

async function load(c, id, me, adm) {
  const [m] = await redis(c, [['GET', K + id]]);
  if (!m) return null;
  const k = JSON.parse(m), keys = [];
  for (let j = 1; j <= 30; j++) for (let r = 0; r < k.n; r++) keys.push(slot(id, j, r));
  const [v] = await redis(c, [['MGET', ...keys]]);
  const now = Date.now(), s = [];
  let done = 0, i = 0;
  for (let j = 1; j <= 30; j++) {
    const row = [];
    for (let r = 0; r < k.n; r++, i++) {
      const x = v[i] ? JSON.parse(v[i]) : null;
      if (!x || (x.st === 1 && x.until < now)) { row.push(0); continue; }
      if (x.st === 2) done++;
      row.push({ st: x.st, nm: x.nm, until: x.st === 1 ? x.until : undefined, mine: me && x.u === me ? 1 : undefined, tel: adm ? x.tel : undefined, who: adm ? x.u : undefined });
    }
    s.push(row);
  }
  return { id, t: k.t, w: k.w || '', p: k.p || 1, n: k.n, h: HOURS, by: k.by, at: k.at, feat: !!k.feat, owner: me && k.u === me ? 1 : undefined, dua: k.dua ? { nm: k.dua.nm, mine: me && k.dua.u === me ? 1 : undefined, who: adm ? k.dua.u : undefined } : null, done, s };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const send = (st, o) => { res.statusCode = st; res.end(JSON.stringify(o)); };
  const c = cfg();
  if (!c) return send(503, { error: 'not_configured' });
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  try {
    if (req.method === 'GET') {
      if (q.list) {
        const [ids] = await redis(c, [['SMEMBERS', K + 'feat']]);
        if (!ids || !ids.length) return send(200, { list: [] });
        const [ms] = await redis(c, [['MGET', ...ids.map(x => K + x)]]);
        const list = [];
        ms.forEach((m, i) => { if (m) { const k = JSON.parse(m); list.push({ id: ids[i], t: k.t, p: k.p || 1, n: k.n, by: k.by, at: k.at }); } });
        list.sort((a, b) => b.at - a.at);
        return send(200, { list });
      }
      if (!ID.test(q.id || '')) return send(400, { error: 'bad_id' });
      const u = String(req.headers['x-k'] || '');
      const k = await load(c, q.id, UID.test(u) ? uh(u) : null, await isAdm(c, req));
      return k ? send(200, k) : send(404, { error: 'not_found' });
    }
    if (req.method !== 'POST') return send(405, { error: 'method' });
    const b = await readBody(req, 8000);
    if (!b) return send(400, { error: 'bad_body' });
    const a = b.a, u = String(b.u || ''), me = UID.test(u) ? uh(u) : null;

    if (a === 'feat' || a === 'del') {
      if (!ID.test(b.id || '')) return send(400, { error: 'bad_id' });
      const hm = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || '');
      const admin = hm ? await adminFromToken(c, hm[1]) : null;
      const [m] = await redis(c, [['GET', K + b.id]]);
      if (!m) return send(404, { error: 'not_found' });
      const k = JSON.parse(m);
      if (a === 'feat') {
        if (!admin) return send(403, { error: 'not_admin' });
        k.feat = !!b.on;
        await redis(c, [['SET', K + b.id, JSON.stringify(k), 'EX', KEEP], [k.feat ? 'SADD' : 'SREM', K + 'feat', b.id]]);
        return send(200, { ok: true });
      }
      if (!admin && !(me && k.u === me)) return send(403, { error: 'forbidden' });
      const keys = [K + b.id];
      for (let j = 1; j <= 30; j++) for (let r = 0; r < k.n; r++) keys.push(slot(b.id, j, r));
      await redis(c, [['DEL', ...keys], ['SREM', K + 'feat', b.id]]);
      return send(200, { ok: true });
    }

    if (!me) return send(400, { error: 'bad_user' });
    const nm = clean(b.nm, 30), tel = clean(b.tel, 20);

    if (a === 'ask') {
      const w = clean(b.w, 300);
      if (nm.length < 2 || !telOk(tel)) return send(400, { error: 'missing' });
      const ip = String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || 'x').split(',')[0].trim();
      const rk = K + 'ask:' + sha(ip).slice(0, 16);
      const [cnt] = await redis(c, [['INCR', rk], ['EXPIRE', rk, 86400]]);
      if (cnt > 3) return send(429, { error: 'too_many' });
      const text = '🤲 Demande de khatm\nNom : ' + nm + '\nTéléphone : ' + tel + (w ? '\nIntention : ' + w : '');
      await redis(c, [['LPUSH', P + 'msgs', JSON.stringify({ t: Date.now(), stars: 0, text, lang: 'fr', name: nm, user: null })], ['LTRIM', P + 'msgs', 0, 999], ['INCR', P + 'msgs_unread']]);
      await notify(c, { title: '🤲 Demande de khatm', body: nm + ' · ' + tel + (w ? ' · ' + w : '') });
      return send(200, { ok: true });
    }

    if (a === 'new') {
      // Seul l'administrateur de DEFTERAM peut créer un khatm.
      const hm2 = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || '');
      if (!(hm2 && await adminFromToken(c, hm2[1]))) return send(403, { error: 'not_admin' });
      const t = clean(b.t, 70), w = clean(b.w, 160), n = Math.max(1, Math.min(10, parseInt(b.n, 10) || 1)), h = HOURS, ph = Math.max(1, Math.min(3, parseInt(b.p, 10) || 1));
      if (t.length < 3 || nm.length < 2) return send(400, { error: 'missing' });
      const ip = String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || 'x').split(',')[0].trim();
      const rk = K + 'rl:' + sha(ip).slice(0, 16);
      const [cnt] = await redis(c, [['INCR', rk], ['EXPIRE', rk, 86400]]);
      if (cnt > 6) return send(429, { error: 'too_many' });
      const id = rid();
      await redis(c, [['SET', K + id, JSON.stringify({ t, w, p: ph, n, h, by: nm, u: me, at: Date.now(), feat: true }), 'EX', KEEP, 'NX'], ['SADD', K + 'feat', id]]);
      return send(200, { ok: true, id });
    }

    if (!ID.test(b.id || '')) return send(400, { error: 'bad_id' });
    const [m] = await redis(c, [['GET', K + b.id]]);
    if (!m) return send(404, { error: 'not_found' });
    const k = JSON.parse(m), j = parseInt(b.j, 10);

    if (a === 'dua') {
      if (!(await isAdm(c, req))) return send(403, { error: 'not_admin' });
      if (!b.who) { delete k.dua; }
      else {
        const cur = await load(c, b.id, null, true);
        let found = null;
        cur.s.forEach(row => row.forEach(x => { if (x && x.who === b.who) found = x; }));
        if (!found) return send(400, { error: 'bad_who' });
        k.dua = { nm: found.nm, u: found.who };
      }
      await redis(c, [['SET', K + b.id, JSON.stringify(k), 'EX', KEEP]]);
      return send(200, { ok: true });
    }
    if (!(j >= 1 && j <= 30)) return send(400, { error: 'bad_juz' });

    if (a === 'res') {
      if (nm.length < 2 || !telOk(tel)) return send(400, { error: 'missing' });
      const cur = await load(c, b.id, me);
      // Un seul juz réservé à la fois par lecteur.
      if (cur.s.some(row => row.some(x => x && x.st === 1 && x.mine))) return send(409, { error: 'has_one' });
      const until = Date.now() + HOURS * 3600 * 1000;
      for (let r = 0; r < k.n; r++) {
        if (cur.s[j - 1][r]) continue;
        const v = JSON.stringify({ st: 1, nm, tel, u: me, until });
        const key = slot(b.id, j, r);
        // Une réservation expirée peut encore exister : on la remplace seulement si elle a bien expiré.
        const [old] = await redis(c, [['GET', key]]);
        if (old) { const o = JSON.parse(old); if (o.st === 2 || o.until >= Date.now()) continue; await redis(c, [['DEL', key]]); }
        const [ok] = await redis(c, [['SET', key, v, 'NX', 'PX', HOURS * 3600 * 1000]]);
        if (ok === 'OK') { await redis(c, [['EXPIRE', K + b.id, KEEP]]); await notify(c, { title: '📖 Juz ' + j + ' pris · ' + k.t, body: nm + ' · ' + tel }); return send(200, { ok: true, r, until }); }
      }
      return send(409, { error: 'full' });
    }

    const r = parseInt(b.r, 10);
    if (!(r >= 0 && r < k.n)) return send(400, { error: 'bad_round' });
    const key = slot(b.id, j, r);
    const [old] = await redis(c, [['GET', key]]);
    const o = old ? JSON.parse(old) : null;
    if (!o || o.st !== 1 || o.u !== me) return send(409, { error: 'not_yours' });
    if (a === 'rel') { await redis(c, [['DEL', key]]); return send(200, { ok: true }); }
    if (a === 'done') {
      await redis(c, [['SET', key, JSON.stringify({ st: 2, nm: o.nm, tel: o.tel, u: me, at: Date.now() }), 'EX', KEEP], ['EXPIRE', K + b.id, KEEP]]);
      const after = await load(c, b.id, null);
      const fin = after && after.done >= after.n * 30;
      await notify(c, { title: (fin ? '🌙 Khatm terminé · ' : '✅ Juz ' + j + ' lu · ') + k.t, body: o.nm + (o.tel ? ' · ' + o.tel : '') + (fin ? ' · choisis la personne du doua' : '') });
      return send(200, { ok: true });
    }
    return send(400, { error: 'bad_action' });
  } catch (e) { return send(502, { error: 'storage' }); }
};
