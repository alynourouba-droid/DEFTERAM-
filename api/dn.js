// « Diine e Needi » : espace privé des femmes et des hommes (leçons, conseils, questions).
// Chaque côté (f = femmes, h = hommes) a un groupe où seuls les enseignant(e)s publient, et une conversation
// privée par membre avec les enseignant(e)s de son côté. L'administrateur voit tout et peut écrire à chacun.
// Les hommes ne voient jamais l'espace des femmes, et inversement.
// Inscription : nom complet, contact et selfie restent privés (selfie vu seulement par l'administrateur,
// supprimé dès qu'il accepte ou refuse). Le membre peut supprimer son compte à tout moment.
//
// Compte connecté (Authorization: Bearer <token>) :
//   GET  ?a=me                                  → { role, side, reg, teachers }
//   POST ?a=register { s, name, disp, contact, age, consent, selfie }
//   POST ?a=leave                               → supprime mon inscription et mes conversations
//   GET  ?a=feed&s=                             → leçons du groupe (membre / enseignant(e) / administrateur)
//   GET  ?a=info&s=                             → { members, posts, teachers:[nom] } (mêmes personnes que feed)
//   POST ?a=post { s, text, media:[id] }        (enseignant(e) ou administrateur) · POST ?a=delpost { s, i }
//   GET  ?a=thread&u=&k=t|a                     → messages (k=t : avec les enseignant(e)s · k=a : avec l'administrateur)
//   POST ?a=send { u, k, text, media:[id] }
//   GET  ?a=inbox                               → conversations (enseignant(e) : son côté · administrateur : tout)
//   POST ?a=mbegin { mime, size, scope } → { id, chunk, n } · ?a=mchunk { id, i, data } · ?a=mfin { id }
//   GET  ?a=m&id=                               → le fichier (lien secret, en-têtes Range acceptés)
// Public : POST ?a=visit { v } → compte un appareil une seule fois (page 2)
// Administrateur : GET ?a=counts → { visitors, today, members:{f,h}, pending }
// Public : GET ?a=prog → { items:[{ i, s, d (0 = lundi), t 'HH:MM', m (minutes), ti, who }] } (programme de la semaine)
// Enseignant(e) de ce côté ou administrateur : POST ?a=padd { s, d, t, m, ti, who } · POST ?a=pdel { i }
// Administrateur : POST ?a=model { k: 'h' (page 2) | 's' (espaces), v: 'A' | 'B' | 'C' }
// Public : GET ?a=status → { on } (l'administrateur active ou désactive l'espace : POST ?a=toggle { on })
// Administrateur :
//   GET  ?a=reqs                                → demandes en attente (avec selfie)
//   POST ?a=decide { u, ok }                    → accepter / refuser (le selfie est supprimé)
//   GET  ?a=members&s=                          · POST ?a=remove { u }
//   GET  ?a=teachers                            · POST ?a=tadd { s, c, user, name } · POST ?a=tdel { s, user }
// Sections : c = 'j' (Jàng · cours en ligne, 4 enseignant(e)s au plus) ou 'l' (Laaj sa diine, 3 répondant(e)s au plus).
// Langues : g = 'p' (Pulaar), 'w' (Wolof), 'f' (Français) ou 'a' (Arabe).
// Chaque enseignant(e) indique ses langues (tadd { l:[...] }). L'administrateur principal enseigne et répond partout
// (POST ?a=aname { name } : son nom affiché). Les cours se font par messages écrits et vocaux (pas de direct).
// Tableau de bord (administrateur) : GET ?a=stats · notifications : GET ?a=notifs · POST ?a=asub { sub } (ce téléphone
// reçoit une notification quand un élève s'inscrit, quand une question arrive ou quand un cours est programmé).
// Traduction pour l'élève : POST ?a=xlate { to:'p'|'w'|'f'|'a', s, c, g, i } (cours du groupe) ou { to, u, k, i } (message privé)
//   → { text, auto, ok } (gardée en mémoire ; l'administrateur la corrige : POST ?a=xlfix { h, to, text }).
// Annonces : post { ann:true }. Documents PDF acceptés (8 Mo). Chaque côté a un groupe par section et par langue (feed&s=&c=&g=).
// Le membre choisit sa section et sa langue à l'inscription (register { c, g }) et peut changer : POST ?a=pref { c, g }.
// Il voit seulement le groupe de sa section et de sa langue ; l'enseignant(e) voit les deux langues de sa section.
const crypto = require('crypto');
const { P, cfg, redis, sha, readBody } = require('./_lib');

const D = P + 'dn:';
const SIDES = ['f', 'h'];
const CHUNK = 700 * 1024;
const MAXM = { image: 2 * 1024 * 1024, audio: 4 * 1024 * 1024, video: 12 * 1024 * 1024, application: 8 * 1024 * 1024 };
const MIME = /^(application\/pdf|image\/(jpeg|png|webp)|audio\/(webm|ogg|mp4|mpeg|aac|x-m4a|wav)|video\/(mp4|webm|quicktime|3gpp))(;[ a-z0-9=.,-]*)?$/i;
const ID_RE = /^[a-z0-9._@-]{3,90}$/;
const parse = x => { try { return x ? JSON.parse(x) : null; } catch (e) { return null; } };
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').trim().slice(0, n);
const SECS = ['j', 'l'], LANGS = ['p', 'w', 'f', 'a'], TMAX = { j: 4, l: 3 };
// Groupe d'une section et d'une langue (Jàng · Pulaar garde l'ancienne clé feed:<s>)
const fkey = (s, c, g) => 'feed:' + s + (c === 'j' && g === 'p' ? '' : ':' + c + ':' + g);
const secOf = x => (x && SECS.includes(x.c) ? x.c : 'j');
const lngOf = x => (x && LANGS.includes(x.g) ? x.g : 'p');
const langsOf = x => (x && Array.isArray(x.l) ? x.l.filter(g => LANGS.includes(g)) : []);
const rid = () => crypto.randomBytes(15).toString('base64url');

// Notification pour l'administrateur : gardée dans la liste du tableau de bord + envoyée sur ses téléphones abonnés
async function notifyAdmin(c, n) {
  const rec = Object.assign({ t: Date.now() }, n);
  await redis(c, [['LPUSH', D + 'notif', JSON.stringify(rec)], ['LTRIM', D + 'notif', 0, 59]]);
  try {
    const [kv, vals] = await redis(c, [['GET', P + 'push:vapid'], ['HVALS', D + 'apush']]);
    const k = parse(kv), subs = (vals || []).map(parse).filter(Boolean);
    if (!k || !subs.length) return;
    const webpush = require('web-push');
    webpush.setVapidDetails('https://defteram.com', k.publicKey, k.privateKey);
    const payload = JSON.stringify({ title: rec.title, body: rec.body || '', url: '#/p/admin', icon: 'icons/notif-256.png', t: rec.t });
    await Promise.race([Promise.all(subs.slice(0, 5).map(x => webpush.sendNotification(x, payload, { TTL: 86400 }).catch(() => null))), new Promise(ok => setTimeout(ok, 4000))]);
  } catch (e) { /* la notification reste dans la liste */ }
}

module.exports = async (req, res) => {
  const send = (code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json; charset=utf-8'); if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(obj)); };
  const c = cfg();
  if (!c) return send(503, { error: 'not_configured' });
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const a = q.a;
  try {
    // Fichier (lien secret : l'identifiant n'est donné qu'aux personnes autorisées)
    if (a === 'm') {
      const id = String(q.id || '');
      if (!/^[A-Za-z0-9_-]{16,40}$/.test(id)) return send(400, { error: 'bad_id' });
      const [raw] = await redis(c, [['GET', D + 'med:' + id]]);
      const m = parse(raw);
      if (!m || !m.done) return send(404, { error: 'not_found' });
      const size = m.size;
      let start = 0, end = size - 1, partial = false;
      const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (r) {
        partial = true;
        if (r[1] === '') start = Math.max(0, size - (+r[2] || 0)); else { start = +r[1]; if (r[2] !== '') end = Math.min(+r[2], size - 1); }
        if (start >= size || start > end) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + size); return res.end(); }
      }
      if (end - start + 1 > 2 * 1024 * 1024) { end = start + 2 * 1024 * 1024 - 1; partial = true; }
      const first = Math.floor(start / CHUNK), last = Math.floor(end / CHUNK), keys = [];
      for (let i = first; i <= last; i++) keys.push(D + 'mc:' + id + ':' + i);
      const [vals] = await redis(c, [['MGET', ...keys]]);
      if (!vals || vals.some(v => !v)) return send(404, { error: 'not_found' });
      const buf = Buffer.concat(vals.map(v => Buffer.from(v, 'base64'))).subarray(start - first * CHUNK, end - first * CHUNK + 1);
      res.statusCode = partial ? 206 : 200;
      res.setHeader('Content-Type', m.mime); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Content-Length', buf.length);
      if (partial) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      return res.end(buf);
    }

    if (a === 'prog' && req.method === 'GET') {
      const [r] = await redis(c, [['GET', D + 'prog']]);
      const L = parse(r);
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20');
      return send(200, { items: Array.isArray(L) ? L : [] });
    }
    if (a === 'status') { const [on, th, mh, ms, sf] = await redis(c, [['GET', D + 'on'], ['GET', D + 'th'], ['GET', D + 'mh'], ['GET', D + 'ms'], ['GET', D + 'sf']]); res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=20'); return send(200, { on: on !== '0', th: +th || 1, mh: /^[ABC]$/.test(mh || '') ? mh : 'C', ms: /^[ABC]$/.test(ms || '') ? ms : 'A', sf: sf === '1' }); }
    if (a === 'visit' && req.method === 'POST') {
      const b = await readBody(req);
      const v = String((b && b.v) || '');
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(v)) return send(400, { error: 'bad_id' });
      const ip = String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || 'x').split(',')[0].trim();
      const rk = D + 'vrl:' + sha(ip);
      const [n] = await redis(c, [['INCR', rk], ['EXPIRE', rk, 3600]]);
      if (n > 40) return send(429, { error: 'rate_limited' });
      const day = new Date().toISOString().slice(0, 10), h = sha('v:' + v);
      await redis(c, [['SADD', D + 'vis', h], ['SADD', D + 'visd:' + day, h], ['EXPIRE', D + 'visd:' + day, 3 * 86400]]);
      return send(200, { ok: true });
    }
    const hm = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || '');
    if (!hm) return send(401, { error: 'not_signed_in' });
    const [me, admin, onv] = await redis(c, [['GET', P + 'sess:' + sha(hm[1])], ['GET', P + 'admin'], ['GET', D + 'on']]);
    if (!me) return send(401, { error: 'not_signed_in' });
    const isAdmin = admin === me;
    if (onv === '0' && !isAdmin && a !== 'leave' && a !== 'me') return send(403, { error: 'closed' });
    const [regRaw, tf, th, tiRaw] = await redis(c, [['GET', D + 'u:' + me], ['SISMEMBER', D + 'teach:f', me], ['SISMEMBER', D + 'teach:h', me], ['GET', D + 'tinfo:' + me]]);
    const reg = parse(regRaw);
    const tSide = tf ? 'f' : th ? 'h' : null;
    const tSec = tSide ? secOf(parse(tiRaw)) : null;
    const role = isAdmin ? 'admin' : tSide ? 'teacher' : reg && reg.st === 'a' ? 'member' : reg && reg.st === 'p' ? 'pending' : reg && reg.st === 'r' ? 'refused' : 'none';
    const side = tSide || (reg && reg.s) || null;
    const canSide = s => isAdmin || (SIDES.includes(s) && s === side && (role === 'teacher' || role === 'member'));
    const isTeacherOf = (s, sc) => isAdmin || (role === 'teacher' && tSide === s && (!sc || sc === tSec));
    // Section et langue demandées (par défaut : celles du membre)
    const room = (o) => {
      const s = String(o.s || side || ''), cc = SECS.includes(o.c) ? o.c : (role === 'teacher' ? tSec : secOf(reg)), g = LANGS.includes(o.g) ? o.g : lngOf(reg);
      return { s, c: cc, g, k: fkey(s, cc, g) };
    };
    // Lire le groupe : administrateur, enseignant(e) de la section, ou membre de cette section et de cette langue
    const canRoom = r => SIDES.includes(r.s) && (isAdmin || (role === 'teacher' && tSide === r.s && tSec === r.c) || (role === 'member' && side === r.s && secOf(reg) === r.c && lngOf(reg) === r.g));
    // Qui peut voir la conversation d'un membre u (k = 't' enseignant(e)s, 'a' administrateur)
    async function threadAccess(u, k) {
      if (!ID_RE.test(u) || (k !== 't' && k !== 'a')) return null;
      if (isAdmin) return true;
      if (u === me) return role === 'member' ? true : null;
      if (k === 't' && role === 'teacher') { const [r] = await redis(c, [['GET', D + 'u:' + u]]); const x = parse(r); return x && x.st === 'a' && x.s === tSide && secOf(x) === tSec ? true : null; }
      return null;
    }
    async function tname(u) { const [r] = await redis(c, [['GET', D + 'tinfo:' + u]]); const x = parse(r); return x ? x.name : null; }
    async function myName() {
      if (role === 'teacher') return (await tname(me)) || me;
      if (isAdmin) { const [n] = await redis(c, [['GET', D + 'aname']]); return n || 'Administration DEFTERAM'; }
      return reg ? reg.disp : me;
    }
    async function mediaList(ids, scope) {
      const out = [];
      for (const id of (Array.isArray(ids) ? ids : []).slice(0, 6)) {
        if (!/^[A-Za-z0-9_-]{16,40}$/.test(String(id))) continue;
        const [r] = await redis(c, [['GET', D + 'med:' + id]]);
        const m = parse(r);
        if (m && m.done && m.owner === me && m.scope === scope) out.push({ id: m.id, mime: m.mime, size: m.size });
      }
      return out;
    }

    if (a === 'me') {
      const [tfl, thl] = await redis(c, [['SMEMBERS', D + 'teach:f'], ['SMEMBERS', D + 'teach:h']]);
      const list = isAdmin ? (tfl || []).concat(thl || []) : side === 'f' ? tfl : side === 'h' ? thl : [];
      const teachers = [];
      for (const u of list || []) { const [r] = await redis(c, [['GET', D + 'tinfo:' + u]]); const x = parse(r); teachers.push({ name: (x && x.name) || '…', s: (x && x.s) || side, c: secOf(x), l: langsOf(x) }); }
      const [an] = await redis(c, [['GET', D + 'aname']]);
      return send(200, { chief: an || null, tl: role === 'teacher' ? langsOf(parse(tiRaw)) : null, role, side, sec: role === 'teacher' ? tSec : reg ? secOf(reg) : null, lng: reg ? lngOf(reg) : null, reg: reg ? { st: reg.st, s: reg.s, disp: reg.disp, c: secOf(reg), g: lngOf(reg) } : null, teachers, me, on: onv === '1' });
    }

    if (req.method === 'GET' && a === 'info') {
      const r = room(q);
      if (!SIDES.includes(r.s) || !canSide(r.s)) return send(403, { error: 'forbidden' });
      const [nm, np, ids] = await redis(c, [['SCARD', D + 'mem:' + r.s], ['LLEN', D + r.k], ['SMEMBERS', D + 'teach:' + r.s]]);
      const teachers = [];
      for (const u of ids || []) { const [t] = await redis(c, [['GET', D + 'tinfo:' + u]]); const x = parse(t); if (secOf(x) === r.c) teachers.push((x && x.name) || u); }
      return send(200, { members: +nm || 0, posts: +np || 0, teachers, c: r.c, g: r.g });
    }
    if (req.method === 'GET' && a === 'feed') {
      const r = room(q);
      if (!canRoom(r)) return send(403, { error: 'forbidden' });
      const [l] = await redis(c, [['LRANGE', D + r.k, 0, 199]]);
      return send(200, { posts: (l || []).map(parse).filter(Boolean), c: r.c, g: r.g });
    }

    if (req.method === 'GET' && a === 'thread') {
      const u = String(q.u || me), k = q.k === 'a' ? 'a' : 't';
      if (!(await threadAccess(u, k))) return send(403, { error: 'forbidden' });
      // Le téléphone envoie l'identifiant du message le plus récent qu'il a déjà : si rien de neuf, réponse minuscule.
      const top = /^[A-Za-z0-9_-]{4,40}$/.test(q.top || '') ? q.top : '';
      if (top) { const [h] = await redis(c, [['LRANGE', D + 'th:' + k + ':' + u, 0, 0]]); const hm0 = parse((h || [])[0]); if (hm0 && hm0.i === top) return send(200, { msgs: [], same: 1 }); }
      const [l, r] = await redis(c, [['LRANGE', D + 'th:' + k + ':' + u, 0, 299], ['GET', D + 'u:' + u]]);
      const x = parse(r);
      return send(200, { msgs: (l || []).map(parse).filter(Boolean).reverse(), who: x ? { disp: x.disp, s: x.s } : null });
    }

    if (req.method === 'GET' && a === 'inbox') {
      if (!isAdmin && role !== 'teacher') return send(403, { error: 'forbidden' });
      const keys = isAdmin ? ['t:f', 't:h', 'a'] : ['t:' + tSide];
      const out = [];
      for (const k of keys) {
        const [h] = await redis(c, [['HGETALL', D + 'inbox:' + k]]);
        for (let i = 0; h && i < h.length; i += 2) { const v = parse(h[i + 1]); if (v && (isAdmin || secOf(v) === tSec)) out.push(Object.assign({ u: h[i], k: k.charAt(0), s: k.slice(2) || v.s }, v)); }
      }
      out.sort((x, y) => y.t - x.t);
      return send(200, { list: out.slice(0, 300) });
    }

    if (isAdmin && req.method === 'GET' && a === 'counts') {
      const day = new Date().toISOString().slice(0, 10);
      const [vis, td, mf, mh, rf, rh] = await redis(c, [['SCARD', D + 'vis'], ['SCARD', D + 'visd:' + day], ['SCARD', D + 'mem:f'], ['SCARD', D + 'mem:h'], ['SCARD', D + 'req:f'], ['SCARD', D + 'req:h']]);
      return send(200, { visitors: +vis || 0, today: +td || 0, members: { f: +mf || 0, h: +mh || 0 }, pending: (+rf || 0) + (+rh || 0) });
    }
    if (isAdmin && req.method === 'GET' && a === 'notifs') {
      const [l, n] = await redis(c, [['LRANGE', D + 'notif', 0, 39], ['HLEN', D + 'apush']]);
      return send(200, { list: (l || []).map(parse).filter(Boolean), phones: +n || 0 });
    }
    if (isAdmin && req.method === 'GET' && a === 'stats') {
      const out = { members: { f: 0, h: 0 }, pending: 0, teachers: { f: 0, h: 0 }, resp: { f: 0, h: 0 }, posts: 0, ann: 0, prog: 0, qWait: 0, qDone: 0, langs: { p: 0, w: 0, f: 0, a: 0 }, secs: { j: 0, l: 0 }, last: [] };
      const ppl = [];
      for (const s of SIDES) {
        const [mem, rq, tch, ib] = await redis(c, [['SMEMBERS', D + 'mem:' + s], ['SMEMBERS', D + 'req:' + s], ['SMEMBERS', D + 'teach:' + s], ['HGETALL', D + 'inbox:t:' + s]]);
        for (const u of (mem || []).concat(rq || [])) { const [r] = await redis(c, [['GET', D + 'u:' + u]]); const x = parse(r); if (x) ppl.push(x); }
        for (const u of tch || []) { const [r] = await redis(c, [['GET', D + 'tinfo:' + u]]); if (secOf(parse(r)) === 'l') out.resp[s]++; else out.teachers[s]++; }
        for (let i = 0; ib && i < ib.length; i += 2) { const v = parse(ib[i + 1]); if (v) { if (v.from === 'm') out.qWait++; else out.qDone++; } }
        for (const sc of SECS) for (const g of LANGS) {
          const [l] = await redis(c, [['LRANGE', D + fkey(s, sc, g), 0, 299]]);
          for (const x of l || []) { const p = parse(x); if (p) { out.posts++; if (p.ann) out.ann++; } }
        }
      }
      for (const x of ppl) {
        if (x.st === 'a') { out.members[x.s]++; out.langs[lngOf(x)]++; out.secs[secOf(x)]++; }
        if (x.st === 'p') out.pending++;
      }
      out.last = ppl.sort((x, y) => y.t - x.t).slice(0, 8).map(x => ({ disp: x.disp, s: x.s, c: secOf(x), g: lngOf(x), st: x.st, t: x.t }));
      const [pr] = await redis(c, [['GET', D + 'prog']]); const PL = parse(pr); out.prog = Array.isArray(PL) ? PL.length : 0;
      return send(200, out);
    }
    if (isAdmin && req.method === 'GET' && a === 'reqs') {
      const out = [];
      for (const s of SIDES) {
        const [ids] = await redis(c, [['SMEMBERS', D + 'req:' + s]]);
        for (const u of ids || []) {
          const [r, sf] = await redis(c, [['GET', D + 'u:' + u], ['GET', D + 'selfie:' + u]]);
          const x = parse(r);
          if (x && x.st === 'p') out.push({ u, s, c: secOf(x), g: lngOf(x), name: x.name, disp: x.disp, contact: x.contact, t: x.t, selfie: sf || null });
        }
      }
      out.sort((x, y) => x.t - y.t);
      return send(200, { reqs: out });
    }
    if (isAdmin && req.method === 'GET' && a === 'members') {
      const out = [];
      for (const s of SIDES) {
        const [ids] = await redis(c, [['SMEMBERS', D + 'mem:' + s]]);
        for (const u of ids || []) { const [r] = await redis(c, [['GET', D + 'u:' + u]]); const x = parse(r); if (x) out.push({ u, s, c: secOf(x), g: lngOf(x), name: x.name, disp: x.disp, contact: x.contact, t: x.t }); }
      }
      return send(200, { members: out });
    }
    if (isAdmin && req.method === 'GET' && a === 'teachers') {
      const out = [];
      for (const s of SIDES) { const [ids] = await redis(c, [['SMEMBERS', D + 'teach:' + s]]); for (const u of ids || []) { const [t] = await redis(c, [['GET', D + 'tinfo:' + u]]); const x = parse(t); out.push({ u, s, c: secOf(x), l: langsOf(x), name: (x && x.name) || u }); } }
      return send(200, { teachers: out });
    }

    if (req.method === 'GET' && ['reqs', 'members', 'teachers', 'stats', 'notifs'].includes(a)) return send(403, { error: 'not_admin' });
    if (req.method !== 'POST') return send(400, { error: 'bad_action' });
    const b = await readBody(req, 1200000);
    if (b === null) return send(413, { error: 'too_large' });

    if (a === 'register') {
      if (isAdmin || role === 'teacher') return send(400, { error: 'staff' });
      if (reg && (reg.st === 'a' || reg.st === 'p')) return send(400, { error: 'already' });
      const s = String(b.s || ''), name = clean(b.name, 80), disp = clean(b.disp, 30), contact = clean(b.contact, 80), selfie = String(b.selfie || '');
      if (!SIDES.includes(s)) return send(400, { error: 'bad_side' });
      const sc = b.c == null ? 'j' : String(b.c), g = b.g == null ? 'p' : String(b.g);
      if (!SECS.includes(sc) || !LANGS.includes(g)) return send(400, { error: 'bad_choice' });
      if (name.length < 3 || disp.length < 2 || contact.length < 5) return send(400, { error: 'missing' });
      if (b.age !== true || b.consent !== true) return send(400, { error: 'consent' });
      // Selfie : demandé seulement si l'administrateur l'a activé (désactivé par défaut).
      const [sfOn] = await redis(c, [['GET', D + 'sf']]);
      if ((sfOn === '1' || selfie) && !/^[A-Za-z0-9+/=]{1000,400000}$/.test(selfie)) return send(400, { error: 'bad_selfie' });
      const rk = P + 'rl:dnreg:' + Math.floor(Date.now() / 3600000);
      const [n] = await redis(c, [['INCR', rk], ['EXPIRE', rk, 7200]]);
      if (n > 200) return send(429, { error: 'rate_limit' });
      const x = { s, c: sc, g, name, disp, contact, st: 'p', t: Date.now() };
      await redis(c, [['SET', D + 'u:' + me, JSON.stringify(x)], ['SADD', D + 'req:' + s, me]].concat(selfie ? [['SET', D + 'selfie:' + me, selfie, 'EX', 30 * 86400]] : []));
      await notifyAdmin(c, { k: 'reg', title: '📝 Nouvelle inscription', body: disp + (s === 'f' ? ' (femmes)' : ' (hommes)') + ' · ' + (sc === 'l' ? 'Laaj sa diine' : 'Cours en ligne') + ' · ' + ({ p: 'Pulaar', w: 'Wolof', f: 'Français', a: 'Arabe' })[g] });
      return send(200, { ok: true });
    }

    if (a === 'pref') {
      if (!reg || reg.st !== 'a' || role !== 'member') return send(403, { error: 'forbidden' });
      const sc = String(b.c || secOf(reg)), g = String(b.g || lngOf(reg));
      if (!SECS.includes(sc) || !LANGS.includes(g)) return send(400, { error: 'bad_choice' });
      reg.c = sc; reg.g = g;
      const cmds = [['SET', D + 'u:' + me, JSON.stringify(reg)]];
      const [iv] = await redis(c, [['HGET', D + 'inbox:t:' + reg.s, me]]);
      const ix = parse(iv); if (ix) { ix.c = sc; ix.g = g; cmds.push(['HSET', D + 'inbox:t:' + reg.s, me, JSON.stringify(ix)]); }
      await redis(c, cmds);
      return send(200, { ok: true, c: sc, g });
    }

    if (a === 'leave') {
      if (!reg) return send(200, { ok: true });
      const cmds = [['DEL', D + 'u:' + me, D + 'selfie:' + me, D + 'th:t:' + me, D + 'th:a:' + me]];
      for (const s of SIDES) cmds.push(['SREM', D + 'req:' + s, me], ['SREM', D + 'mem:' + s, me], ['HDEL', D + 'inbox:t:' + s, me]);
      cmds.push(['HDEL', D + 'inbox:a', me]);
      await redis(c, cmds);
      return send(200, { ok: true });
    }

    // Fichiers : envoi en morceaux
    if (a === 'mbegin') {
      if (!(isAdmin || role === 'teacher' || role === 'member')) return send(403, { error: 'forbidden' });
      const mime = String(b.mime || '').split(';')[0].toLowerCase(), size = Math.round(+b.size), scope = String(b.scope || '');
      if (!MIME.test(mime)) return send(400, { error: 'bad_type' });
      const kind = mime.split('/')[0];
      if (!(size > 0 && size <= MAXM[kind])) return send(413, { error: 'too_large', max: MAXM[kind] });
      const fm = /^feed:([fh])(?::([jl]):([pwfa]))?$/.exec(scope);
      const ok = fm ? (fm[2] ? fkey(fm[1], fm[2], fm[3]) === scope && isTeacherOf(fm[1], fm[2]) : isTeacherOf(fm[1], 'j')) : /^th:[ta]:[a-z0-9._@-]{3,90}$/.test(scope) ? !!(await threadAccess(scope.slice(5), scope.charAt(3))) : false;
      if (!ok) return send(403, { error: 'forbidden' });
      const rk = P + 'rl:dnm:' + me + ':' + Math.floor(Date.now() / 3600000);
      const [n] = await redis(c, [['INCR', rk], ['EXPIRE', rk, 7200]]);
      if (n > 60) return send(429, { error: 'rate_limit' });
      const id = rid(), m = { id, mime, size, n: Math.ceil(size / CHUNK), owner: me, scope, t: Date.now(), done: false };
      await redis(c, [['SET', D + 'med:' + id, JSON.stringify(m), 'EX', 86400]]);
      return send(200, { id, chunk: CHUNK, n: m.n });
    }
    if (a === 'mchunk' || a === 'mfin') {
      const id = String(b.id || '');
      if (!/^[A-Za-z0-9_-]{16,40}$/.test(id)) return send(400, { error: 'bad_id' });
      const [raw] = await redis(c, [['GET', D + 'med:' + id]]);
      const m = parse(raw);
      if (!m || m.done || m.owner !== me) return send(404, { error: 'not_found' });
      if (a === 'mchunk') {
        const i = +b.i, d = String(b.data || '');
        if (!(Number.isInteger(i) && i >= 0 && i < m.n) || !/^[A-Za-z0-9+/=]+$/.test(d) || d.length > Math.ceil(CHUNK / 3) * 4) return send(400, { error: 'bad_chunk' });
        await redis(c, [['SET', D + 'mc:' + id + ':' + i, d, 'EX', 86400]]);
        return send(200, { ok: true });
      }
      const keys = []; for (let i = 0; i < m.n; i++) keys.push(D + 'mc:' + id + ':' + i);
      const r = await redis(c, keys.map(k => ['STRLEN', k]));
      if (r.some(x => !x)) return send(400, { error: 'missing_chunks' });
      m.done = true;
      await redis(c, [['SET', D + 'med:' + id, JSON.stringify(m)]].concat(keys.map(k => ['PERSIST', k])));
      return send(200, { ok: true, id });
    }

    if (a === 'xlate' || a === 'xlfix') {
      const to = String(b.to || '');
      if (!LANGS.includes(to)) return send(400, { error: 'bad_lang' });
      if (a === 'xlfix') {
        if (!isAdmin) return send(403, { error: 'not_admin' });
        const h = String(b.h || ''), text = clean(b.text, 6000);
        if (!/^[0-9a-f]{20,64}$/.test(h)) return send(400, { error: 'bad_id' });
        if (!text) { await redis(c, [['DEL', D + 'xl:' + h + ':' + to]]); return send(200, { ok: true }); }
        await redis(c, [['SET', D + 'xl:' + h + ':' + to, JSON.stringify({ text, ok: 1, t: Date.now() })]]);
        return send(200, { ok: true });
      }
      let src = null;
      if (b.u) {
        const u = String(b.u), k = b.k === 'a' ? 'a' : 't';
        if (!(await threadAccess(u, k))) return send(403, { error: 'forbidden' });
        const [l] = await redis(c, [['LRANGE', D + 'th:' + k + ':' + u, 0, 499]]);
        const m = (l || []).map(parse).find(x => x && x.i === String(b.i));
        src = m && m.text;
      } else {
        const r = room(b);
        if (!canRoom(r)) return send(403, { error: 'forbidden' });
        const [l] = await redis(c, [['LRANGE', D + r.k, 0, 299]]);
        const p = (l || []).map(parse).find(x => x && x.i === String(b.i));
        src = p && p.text;
      }
      if (!src) return send(404, { error: 'not_found' });
      const h = sha('xl:' + src).slice(0, 40), key = D + 'xl:' + h + ':' + to;
      const [cached] = await redis(c, [['GET', key]]);
      const cx = parse(cached);
      if (cx) return send(200, { text: cx.text, ok: !!cx.ok, auto: !cx.ok, h });
      const rk = P + 'rl:dnxl:' + me + ':' + Math.floor(Date.now() / 3600000);
      const [n] = await redis(c, [['INCR', rk], ['EXPIRE', rk, 7200]]);
      if (n > 40 && !isAdmin) return send(429, { error: 'rate_limit' });
      let text;
      try { text = await require('./ai').translateText(src, to); } catch (e) { return send(e.code === 'no_api_key' ? 503 : 502, { error: e.code || 'ai_error' }); }
      if (!text) return send(502, { error: 'ai_error' });
      await redis(c, [['SET', key, JSON.stringify({ text, t: Date.now() }), 'EX', 90 * 86400]]);
      return send(200, { text, ok: false, auto: true, h });
    }

    if (a === 'editpost') {
      const r = room(b);
      if (!SIDES.includes(r.s) || !isTeacherOf(r.s, r.c)) return send(403, { error: 'forbidden' });
      const text = clean(b.text, 4000);
      const [l] = await redis(c, [['LRANGE', D + r.k, 0, 299]]);
      const idx = (l || []).findIndex(x => { const p = parse(x); return p && p.i === String(b.i) && (isAdmin || p.by === me); });
      if (idx < 0) return send(404, { error: 'not_found' });
      const p = parse(l[idx]);
      if (!text && !(p.media || []).length) return send(400, { error: 'empty' });
      p.text = text; p.ed = Date.now();
      if (b.ann != null) { if (b.ann) p.ann = 1; else delete p.ann; }
      await redis(c, [['LSET', D + r.k, idx, JSON.stringify(p)]]);
      return send(200, { ok: true, post: p });
    }

    if (a === 'post' || a === 'delpost') {
      const r = room(b), s = r.s;
      if (!SIDES.includes(s) || !isTeacherOf(s, r.c)) return send(403, { error: 'forbidden' });
      if (a === 'delpost') {
        const [l] = await redis(c, [['LRANGE', D + r.k, 0, 199]]);
        const it = (l || []).find(x => { const p = parse(x); return p && p.i === String(b.i) && (isAdmin || p.by === me); });
        if (it) await redis(c, [['LREM', D + r.k, 1, it]]);
        return send(200, { ok: true });
      }
      const text = clean(b.text, 4000), media = await mediaList(b.media, r.k);
      if (!text && !media.length) return send(400, { error: 'empty' });
      const p = { i: rid(), by: me, name: await myName(), t: Date.now(), text, media };
      if (b.ann === true) p.ann = 1;
      await redis(c, [['LPUSH', D + r.k, JSON.stringify(p)], ['LTRIM', D + r.k, 0, 299]]);
      return send(200, { ok: true, post: p });
    }

    if (a === 'padd' || a === 'pdel') {
      const [r] = await redis(c, [['GET', D + 'prog']]);
      let L = parse(r); if (!Array.isArray(L)) L = [];
      if (a === 'pdel') {
        const it = L.find(x => x.i === String(b.i || ''));
        if (!it) return send(404, { error: 'not_found' });
        if (!isTeacherOf(it.s)) return send(403, { error: 'forbidden' });
        L = L.filter(x => x !== it);
      } else {
        const s = String(b.s || '');
        if (!SIDES.includes(s) || !isTeacherOf(s)) return send(403, { error: 'forbidden' });
        const d = Math.round(+b.d), t = String(b.t || ''), m = Math.round(+b.m) || 30;
        if (!(d >= 0 && d <= 6)) return send(400, { error: 'bad_day' });
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) return send(400, { error: 'bad_time' });
        const ti = clean(b.ti, 80);
        if (!ti) return send(400, { error: 'empty' });
        if (L.length >= 60) return send(400, { error: 'full' });
        const it = { i: rid().slice(0, 12), s, d, t, m: Math.min(240, Math.max(5, m)), ti, who: clean(b.who, 60) || await myName() };
        if (SECS.includes(b.c)) it.c = b.c;
        if (LANGS.includes(b.g)) it.g = b.g;
        L.push(it);
        if (!isAdmin) await notifyAdmin(c, { k: 'prog', title: '📅 Cours programmé', body: it.ti + ' · ' + it.who + ' · ' + ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'][d] + ' ' + t });
      }
      L.sort((x, y) => x.d - y.d || (x.t < y.t ? -1 : x.t > y.t ? 1 : 0));
      await redis(c, [['SET', D + 'prog', JSON.stringify(L)]]);
      return send(200, { ok: true, items: L });
    }

    if (a === 'send') {
      const u = String(b.u || me), k = b.k === 'a' ? 'a' : 't';
      if (!(await threadAccess(u, k))) return send(403, { error: 'forbidden' });
      if (k === 'a' && !isAdmin && u !== me) return send(403, { error: 'forbidden' });
      const text = clean(b.text, 4000), media = await mediaList(b.media, 'th:' + k + ':' + u);
      if (!text && !media.length) return send(400, { error: 'empty' });
      const rk = P + 'rl:dnsend:' + me + ':' + Math.floor(Date.now() / 60000);
      const [n] = await redis(c, [['INCR', rk], ['EXPIRE', rk, 120]]);
      if (n > 30) return send(429, { error: 'rate_limit' });
      const [r] = await redis(c, [['GET', D + 'u:' + u]]);
      const x = parse(r);
      if (!x || x.st !== 'a') return send(400, { error: 'not_member' });
      const mine = u === me;
      const msg = { i: rid(), by: me, name: mine ? x.disp : await myName(), m: mine ? 1 : 0, t: Date.now(), text, media };
      const ik = k === 'a' ? 'a' : 't:' + x.s;
      const last = (text || (media[0] ? (/^audio/.test(media[0].mime) ? '🎤' : /^video/.test(media[0].mime) ? '🎬' : '🖼️') : '')).slice(0, 80);
      await redis(c, [['LPUSH', D + 'th:' + k + ':' + u, JSON.stringify(msg)], ['LTRIM', D + 'th:' + k + ':' + u, 0, 499],
        ['HSET', D + 'inbox:' + ik, u, JSON.stringify({ disp: x.disp, s: x.s, c: secOf(x), g: lngOf(x), last, t: msg.t, from: mine ? 'm' : 's' })]]);
      if (mine) {
        const nk = D + 'nq:' + u, [fresh] = await redis(c, [['SET', nk, '1', 'NX', 'EX', 1800]]);
        if (fresh === 'OK') await notifyAdmin(c, { k: 'q', title: k === 'a' ? '✉️ Message pour toi' : '❓ Nouvelle question', body: x.disp + ' : ' + last });
      }
      return send(200, { ok: true, msg });
    }

    if (!isAdmin) return send(403, { error: 'not_admin' });
    if (a === 'model') {
      const k = b.k === 's' ? 's' : 'h', v = String(b.v || '');
      if (!/^[ABC]$/.test(v)) return send(400, { error: 'bad_model' });
      await redis(c, [['SET', D + 'm' + k, v]]);
      return send(200, { ok: true, k, v });
    }
    if (a === 'asub') {
      const x = b.sub || {};
      if (!x.endpoint || !/^https:\/\//.test(x.endpoint) || String(x.endpoint).length > 600 || !x.keys || typeof x.keys.p256dh !== 'string' || typeof x.keys.auth !== 'string' || x.keys.p256dh.length > 200 || x.keys.auth.length > 100) return send(400, { error: 'bad_sub' });
      if (b.off) { await redis(c, [['HDEL', D + 'apush', sha(x.endpoint)]]); return send(200, { ok: true }); }
      await redis(c, [['HSET', D + 'apush', sha(x.endpoint), JSON.stringify({ endpoint: x.endpoint, keys: { p256dh: x.keys.p256dh, auth: x.keys.auth } })]]);
      return send(200, { ok: true });
    }
    if (a === 'aname') { const n = clean(b.name, 40); await redis(c, n ? [['SET', D + 'aname', n]] : [['DEL', D + 'aname']]); return send(200, { ok: true, name: n || null }); }
    if (a === 'theme') { const n = Math.round(+b.th); if (!(n >= 1 && n <= 5)) return send(400, { error: 'bad_theme' }); await redis(c, [['SET', D + 'th', String(n)]]); return send(200, { ok: true, th: n }); }
    if (a === 'selfie') { await redis(c, [['SET', D + 'sf', b.on ? '1' : '0']]); return send(200, { ok: true, sf: !!b.on }); }
    if (a === 'toggle') { await redis(c, [['SET', D + 'on', b.on ? '1' : '0']]); return send(200, { ok: true, on: !!b.on }); }
    if (a === 'decide') {
      const u = String(b.u || '');
      if (!ID_RE.test(u)) return send(400, { error: 'bad_user' });
      const [r] = await redis(c, [['GET', D + 'u:' + u]]);
      const x = parse(r);
      if (!x) return send(404, { error: 'not_found' });
      x.st = b.ok ? 'a' : 'r'; x.d = Date.now();
      const cmds = [['SET', D + 'u:' + u, JSON.stringify(x)], ['DEL', D + 'selfie:' + u], ['SREM', D + 'req:' + x.s, u]];
      if (b.ok) cmds.push(['SADD', D + 'mem:' + x.s, u]);
      await redis(c, cmds);
      return send(200, { ok: true, st: x.st });
    }
    if (a === 'medit') {
      const u = String(b.u || '');
      if (!ID_RE.test(u)) return send(400, { error: 'bad_user' });
      const [r] = await redis(c, [['GET', D + 'u:' + u]]);
      const x = parse(r);
      if (!x) return send(404, { error: 'not_found' });
      const name = clean(b.name, 80), disp = clean(b.disp, 30), contact = clean(b.contact, 80);
      if (name.length < 3 || disp.length < 2 || contact.length < 5) return send(400, { error: 'missing' });
      x.name = name; x.disp = disp; x.contact = contact;
      if (SECS.includes(b.c)) x.c = b.c;
      if (LANGS.includes(b.g)) x.g = b.g;
      await redis(c, [['SET', D + 'u:' + u, JSON.stringify(x)]]);
      return send(200, { ok: true });
    }
    if (a === 'remove') {
      const u = String(b.u || '');
      if (!ID_RE.test(u)) return send(400, { error: 'bad_user' });
      const cmds = [['DEL', D + 'u:' + u, D + 'selfie:' + u, D + 'th:t:' + u, D + 'th:a:' + u], ['HDEL', D + 'inbox:a', u]];
      for (const s of SIDES) cmds.push(['SREM', D + 'req:' + s, u], ['SREM', D + 'mem:' + s, u], ['HDEL', D + 'inbox:t:' + s, u]);
      await redis(c, cmds);
      return send(200, { ok: true });
    }
    if (a === 'tadd' || a === 'tdel') {
      const s = String(b.s || ''), u = String(b.user || '').trim().toLowerCase(), sc = b.c == null ? 'j' : String(b.c);
      if (!SIDES.includes(s) || !ID_RE.test(u) || !SECS.includes(sc)) return send(400, { error: 'bad_request' });
      if (a === 'tdel') { await redis(c, [['SREM', D + 'teach:' + s, u], ['DEL', D + 'tinfo:' + u]]); return send(200, { ok: true }); }
      const [exists, other, ids] = await redis(c, [['EXISTS', P + 'user:' + u], ['SISMEMBER', D + 'teach:' + (s === 'f' ? 'h' : 'f'), u], ['SMEMBERS', D + 'teach:' + s]]);
      if (!exists) return send(404, { error: 'no_user' });
      if (other) return send(400, { error: 'other_side' });
      let cnt = 0;
      for (const t of ids || []) { if (t === u) continue; const [r] = await redis(c, [['GET', D + 'tinfo:' + t]]); if (secOf(parse(r)) === sc) cnt++; }
      if (cnt >= TMAX[sc]) return send(400, { error: sc === 'j' ? 'max4' : 'max3' });
      const name = clean(b.name, 40) || u;
      const l = (Array.isArray(b.l) ? b.l : []).map(String).filter((g, i, A) => LANGS.includes(g) && A.indexOf(g) === i);
      await redis(c, [['SADD', D + 'teach:' + s, u], ['SET', D + 'tinfo:' + u, JSON.stringify({ s, c: sc, name, l })]]);
      return send(200, { ok: true });
    }
    return send(400, { error: 'bad_action' });
  } catch (err) {
    return send(502, { error: 'storage' });
  }
};
module.exports.config = { maxDuration: 30 };
module.exports.notifyAdmin = notifyAdmin;   // aussi utilisé par api/khatm.js
