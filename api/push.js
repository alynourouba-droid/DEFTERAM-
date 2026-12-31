// Notifications des nouveautés de DEFTERAM (Web Push).
// GET  /api/push?a=key            → { key }  clé publique (créée au premier appel, gardée dans Redis)
// POST /api/push?a=sub   { sub }  → abonner ce téléphone / navigateur
// POST /api/push?a=unsub { endpoint }
// GET  /api/push?a=count          → { n }  (administrateur)
// POST /api/push?a=ptrem { sub, lat, lng, tz, city, p:[fajr…], b:0|5|10|15|30, lang } · POST ?a=ptremoff { endpoint }
// GET  /api/push?a=pttick  → envoie les rappels de prière de cette minute (le serveur le fait aussi tout seul, chaque 30 s)
// POST /api/push?a=send  { title, body, url, image, snd }  → envoie à tous les abonnés (administrateur seul)
const webpush = require('web-push');
const { P, cfg, redis, sha, readBody } = require('./_lib');

const HK = P + 'push:subs';
const XK = P + 'push:xs';
const PK = P + 'push:pr';
const TK = P + 'push:pt';   // rappel des heures de prière (Fajr, Tisbar, Takusaan, Timis, Guéwé)
const PTS = require('./_pt');   // rappel des pratiques spirituelles recommandées
const PMSG = {
  fr: ['🤲 Pratiques spirituelles', 'N’oublie pas les pratiques recommandées par le Khalif aujourd’hui.'],
  en: ['🤲 Spiritual practices', 'Don’t forget the practices recommended by the Khalif today.'],
  ar: ['🤲 أعمال روحية', 'لا تنس الأعمال التي أوصى بها الخليفة اليوم.']
};
const XMSG = {
  fr: ['📖 Xam sa diine', 'C’est l’heure d’étudier ta religion. Une leçon aujourd’hui ?'],
  en: ['📖 Know your religion', 'Time to learn about your religion. One lesson today?'],
  ar: ['📖 اعرف دينك', 'حان وقت تعلم دينك. درس واحد اليوم؟'],
  wo: ['📖 Xam sa diine', 'Jamonoy jàng sa diine jot na. Benn njàng tey ?'],
  ff: ['📖 Anndu diine maa', 'Waktu jaŋde diine maa yettii. Jaŋde wootere hannde ?']
};
async function keys(c) {
  const [v] = await redis(c, [['GET', P + 'push:vapid']]);
  if (v) { try { return JSON.parse(v); } catch (e) { /* recréer */ } }
  const k = webpush.generateVAPIDKeys();
  const [ok] = await redis(c, [['SET', P + 'push:vapid', JSON.stringify(k), 'NX']]);
  if (ok !== 'OK') { const [v2] = await redis(c, [['GET', P + 'push:vapid']]); return JSON.parse(v2); }
  return k;
}
const okUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' && x.hostname.length < 120; } catch (e) { return false; } };


const PTN = {
  fr: { fajr: 'Fajr', dhuhr: 'Dhuhr (Tisbar)', asr: 'Asr (Takusaan)', maghrib: 'Maghrib (Timis)', isha: 'Icha (Guéwé)' },
  en: { fajr: 'Fajr', dhuhr: 'Dhuhr', asr: 'Asr', maghrib: 'Maghrib', isha: 'Isha' },
  ar: { fajr: 'الفجر', dhuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', isha: 'العشاء' }
};
function ptMsg(lang, k, hm, city, b) {
  const L = lang === 'en' || lang === 'ar' ? lang : 'fr', n = PTN[L][k];
  if (L === 'ar') return ['🕌 ' + n + ' · ' + hm, b ? 'صلاة ' + n + ' بعد ' + b + ' دقائق (' + city + ')' : 'حان وقت صلاة ' + n + ' (' + city + ')'];
  if (L === 'en') return ['🕌 ' + n + ' · ' + hm, b ? n + ' prayer in ' + b + ' minutes (' + city + ')' : 'It is time for the ' + n + ' prayer (' + city + ')'];
  return ['🕌 ' + n + ' · ' + hm, b ? 'La prière de ' + n + ' est dans ' + b + ' minutes (' + city + ')' : 'C’est l’heure de la prière de ' + n + ' (' + city + ')'];
}
// Envoie les rappels de prière dus maintenant (une seule fois par personne, par prière et par jour)
const PTC = { vals: null, th: null, at: 0, dirty: true };   // liste des rappels en mémoire
async function ptTick(c, now) {
  now = now || new Date();
  // Économie de la base Upstash : la liste des rappels est gardée 10 minutes en mémoire, et la base n'est
  // touchée que lorsqu'un rappel est vraiment à envoyer (avant : 4 commandes toutes les 30 secondes ≈ 345 000 par mois).
  if (!PTC.vals || PTC.dirty || now.getTime() - PTC.at > 600000) {
    const [vals0, th0] = await redis(c, [['HVALS', TK], ['GET', P + 'theme'], ['SET', P + 'push:pt:last', String(now.getTime())]]);
    PTC.vals = vals0 || []; PTC.th = th0; PTC.at = now.getTime(); PTC.dirty = false;
  }
  const vals = PTC.vals, th = PTC.th;
  if (!vals || !vals.length) return { sent: 0 };
  let pt = null; try { pt = (JSON.parse(th) || {}).pt || null; } catch (e) {}
  const cache = {}, due = [];
  for (const v of vals) {
    let r; try { r = JSON.parse(v); } catch (e) { continue; }
    if (!r || !r.endpoint || !Array.isArray(r.p)) continue;
    const day = PTS.ptDay(now, r.tz), ck = r.lat + ',' + r.lng + ',' + r.tz + ',' + day.toISOString().slice(0, 10);
    const o = cache[ck] || (cache[ck] = PTS.ptAdj(PTS.ptCalc(day, r.lat, r.lng), day, r.tz, pt));
    for (const k of r.p) {
      if (!o[k]) continue;
      const at = o[k].getTime() - (r.b || 0) * 60000, late = now.getTime() - at;
      if (late >= 0 && late < 4 * 60000) due.push({ r, k, hm: PTS.ptFmt(o[k], r.tz), id: sha(r.endpoint).slice(0, 20) + ':' + k + ':' + day.toISOString().slice(0, 10) });
    }
  }
  if (!due.length) return { sent: 0 };
  const marks = await redis(c, due.map(d => ['SET', P + 'push:pt:sent:' + d.id, '1', 'NX', 'EX', 86400]));
  const go = due.filter((d, i) => marks[i] === 'OK');
  if (!go.length) return { sent: 0 };
  const k = await keys(c);
  webpush.setVapidDetails('https://defteram.com', k.publicKey, k.privateKey);
  let sent = 0; const gone = [];
  for (let i = 0; i < go.length; i += 50) {
    await Promise.all(go.slice(i, i + 50).map(d => {
      const m = ptMsg(d.r.lang, d.k, d.hm, d.r.city || '', d.r.b || 0);
      const payload = JSON.stringify({ title: m[0], body: m[1], url: '#/', snd: 1, icon: 'icons/notif-256.png', tag: 'pt-' + d.k, t: Date.now() });
      return webpush.sendNotification(d.r, payload, { TTL: 15 * 60, urgency: 'high' }).then(() => { sent++; }, e => { if (e && (e.statusCode === 404 || e.statusCode === 410)) gone.push(sha(d.r.endpoint)); });
    }));
  }
  if (gone.length) { await redis(c, [['HDEL', TK, ...gone]]); PTC.dirty = true; }
  return { sent, removed: gone.length };
}


// ---- Rappels automatiques du calendrier des grands jours ----
// Une seule vérification par jour (vers 9 h, heure du Sénégal) : 1 commande Upstash par jour, et l'envoi seulement
// quand une fête ou une Ziara arrive dans 3 jours ou demain. Un verrou (SET NX) évite d'envoyer 2 fois.
const GJ_DEF = [['ramadan', '🌙', 9, 1, 'Début du Ramadan'], ['qadr', '✨', 9, 27, 'Laylat al-Qadr (27ᵉ nuit)'], ['korite', '🕌', 10, 1, 'Korité'], ['tabaski', '🐑', 12, 10, 'Tabaski'], ['hijra', '📜', 1, 1, 'Nouvel an musulman'], ['achoura', '💧', 1, 10, 'Tamkharit (Achoura)'], ['gamou', '🌟', 3, 12, 'Gamou (Mawlid)'], ['miraj', '🌌', 7, 27, 'Laylat al-Miraj']];
const GJT = { day: '' };
const ymd = d => d.toISOString().slice(0, 10);
function gjEvents(gj, today) {   // today = minuit UTC du jour (heure du Sénégal = UTC)
  gj = gj || {}; const ov = gj.ov || {}, hide = gj.hide || {}, out = [], hm = {};
  let f = null; try { f = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { month: 'numeric', day: 'numeric', timeZone: 'UTC' }); } catch (e) {}
  if (f) for (let i = 0; i < 8; i++) {   // seulement les 8 prochains jours suffisent pour « dans 3 jours » et « demain »
    const d = new Date(today.getTime() + i * 86400000 + 43200000), o = {};
    f.formatToParts(d).forEach(p => { o[p.type] = p.value; });
    const k = (+o.month) + '/' + (+o.day); if (!hm[k]) hm[k] = ymd(d);
  }
  for (const e of GJ_DEF) {
    if (hide[e[0]]) continue;
    const real = /^\d{4}-\d\d-\d\d$/.test(ov[e[0]] || '') && ov[e[0]] >= ymd(today) ? ov[e[0]] : '';
    const d = real || hm[e[2] + '/' + e[3]]; if (d) out.push({ k: e[0], em: e[1], t: e[4], d, ap: !real });
  }
  for (const x of (gj.x || [])) if (x && x.t && /^\d{4}-\d\d-\d\d$/.test(x.d || '')) out.push({ k: x.id, em: x.em || '📅', t: x.t, d: x.d, ap: false, lieu: x.lieu || '' });
  return out;
}
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
function gjMsg(e, n) {
  const d = new Date(e.d + 'T12:00:00Z'), ds = JOURS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MOIS[d.getUTCMonth()];
  const title = n === 1 ? e.em + ' ' + e.t + ' : c’est demain' : e.em + ' ' + e.t + ' dans 3 jours';
  const body = (e.ap ? 'Vers le ' + ds + ', selon l’apparition de la lune.' : 'Le ' + ds + (e.lieu ? ' · ' + e.lieu : '') + '.') + ' Ouvrez le calendrier des grands jours dans DEFTERAM.';
  return { title: title.slice(0, 80), body: body.slice(0, 240) };
}
async function gjTick(c, now) {
  now = now || new Date();
  const day = ymd(now);
  if (now.getUTCHours() < 9 || GJT.day === day) return { sent: 0 };
  GJT.day = day;
  const [v] = await redis(c, [['GET', P + 'gj']]);
  let gj = null; try { gj = v ? JSON.parse(v) : null; } catch (e) {}
  if (gj && gj.auto === 0) return { sent: 0 };
  const today = new Date(day + 'T00:00:00Z');
  const due = [];
  for (const e of gjEvents(gj, today)) {
    const n = Math.round((new Date(e.d + 'T00:00:00Z') - today) / 86400000);
    if (n === 3 || n === 1) due.push({ e, n });
  }
  if (!due.length) return { sent: 0 };
  const marks = await redis(c, due.map(x => ['SET', P + 'push:gj:sent:' + x.e.k + ':' + x.e.d + ':' + x.n, '1', 'NX', 'EX', 10 * 86400]));
  const go = due.filter((x, i) => marks[i] === 'OK');
  if (!go.length) return { sent: 0 };
  const k = await keys(c);
  webpush.setVapidDetails('https://defteram.com', k.publicKey, k.privateKey);
  const [vals] = await redis(c, [['HVALS', HK]]);
  const subs = (vals || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean);
  let sent = 0; const gone = new Set(); const log = [];
  for (const x of go) {
    const m = gjMsg(x.e, x.n);
    const payload = JSON.stringify({ title: m.title, body: m.body, url: '#/p/grands-jours', snd: 1, icon: 'icons/notif-256.png', tag: 'gj-' + x.e.k, t: Date.now() });
    for (let i = 0; i < subs.length; i += 50) {
      await Promise.all(subs.slice(i, i + 50).map(s => webpush.sendNotification(s, payload, { TTL: 86400 })
        .then(() => { sent++; }, er => { if (er && (er.statusCode === 404 || er.statusCode === 410)) gone.add(sha(s.endpoint)); })));
    }
    log.push(['LPUSH', P + 'push:log', JSON.stringify({ title: m.title, body: m.body, url: '#/p/grands-jours', sent: subs.length, auto: 1, t: Date.now() })]);
  }
  const cmds = log.concat([['LTRIM', P + 'push:log', 0, 19]]);
  if (gone.size) cmds.push(['HDEL', HK, ...gone]);
  await redis(c, cmds);
  return { sent };
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const send = (code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); };
  const c = cfg();
  if (!c) return send(503, { error: 'not_configured' });
  const a = (req.query && req.query.a) || '';
  try {
    if (a === 'key') { const k = await keys(c); return send(200, { key: k.publicKey }); }

    if (a === 'sub' && req.method === 'POST') {
      const b = await readBody(req) || {}, s = b.sub || {};
      if (!s.endpoint || !okUrl(s.endpoint) || !s.keys || typeof s.keys.p256dh !== 'string' || typeof s.keys.auth !== 'string' || s.keys.p256dh.length > 200 || s.keys.auth.length > 100) return send(400, { error: 'bad_sub' });
      const rk = P + 'rl:push:' + Math.floor(Date.now() / 3600000);
      const [n] = await redis(c, [['INCR', rk], ['EXPIRE', rk, 7200]]);
      if (n > 5000) return send(429, { error: 'rate_limit' });
      const rec = { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, lang: String(b.lang || '').slice(0, 5), t: Date.now() };
      await redis(c, [['HSET', HK, sha(s.endpoint), JSON.stringify(rec)]]);
      return send(200, { ok: true });
    }
    if (a === 'unsub' && req.method === 'POST') {
      const b = await readBody(req) || {};
      if (b.endpoint) await redis(c, [['HDEL', HK, sha(String(b.endpoint))]]);
      return send(200, { ok: true });
    }

    // « Xam sa diine » : rappel d'étudier chaque jour à l'heure choisie (h = heure UTC 0-23)
    if (a === 'xsrem' && req.method === 'POST') {
      const b = await readBody(req) || {}, s = b.sub || {}, h = Number(b.h);
      if (!s.endpoint || !okUrl(s.endpoint) || !s.keys || typeof s.keys.p256dh !== 'string' || typeof s.keys.auth !== 'string' || s.keys.p256dh.length > 200 || s.keys.auth.length > 100 || !Number.isInteger(h) || h < 0 || h > 23) return send(400, { error: 'bad_sub' });
      const rk = P + 'rl:push:' + Math.floor(Date.now() / 3600000);
      const [n] = await redis(c, [['INCR', rk], ['EXPIRE', rk, 7200]]);
      if (n > 5000) return send(429, { error: 'rate_limit' });
      const rec = { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, lang: /^(fr|en|ar|ff|wo)$/.test(b.lang || '') ? b.lang : 'fr', h, t: Date.now() };
      await redis(c, [['HSET', XK, sha(s.endpoint), JSON.stringify(rec)]]);
      return send(200, { ok: true });
    }
    // Pratiques spirituelles : rappel chaque jour à l'heure choisie, jusqu'à la date de fin (e = AAAA-MM-JJ)
    if (a === 'prrem' && req.method === 'POST') {
      const b = await readBody(req) || {}, s = b.sub || {}, h = Number(b.h), e = String(b.e || '');
      if (!s.endpoint || !okUrl(s.endpoint) || !s.keys || typeof s.keys.p256dh !== 'string' || typeof s.keys.auth !== 'string' || s.keys.p256dh.length > 200 || s.keys.auth.length > 100 || !Number.isInteger(h) || h < 0 || h > 23 || !/^20\d\d-\d\d-\d\d$/.test(e)) return send(400, { error: 'bad_sub' });
      const rk = P + 'rl:push:' + Math.floor(Date.now() / 3600000);
      const [n] = await redis(c, [['INCR', rk], ['EXPIRE', rk, 7200]]);
      if (n > 5000) return send(429, { error: 'rate_limit' });
      const rec = { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, lang: /^(fr|en|ar|ff|wo)$/.test(b.lang || '') ? b.lang : 'fr', h, e, t: Date.now() };
      await redis(c, [['HSET', PK, sha(s.endpoint), JSON.stringify(rec)]]);
      return send(200, { ok: true });
    }
    if (a === 'prremoff' && req.method === 'POST') {
      const b = await readBody(req) || {};
      if (b.endpoint) await redis(c, [['HDEL', PK, sha(String(b.endpoint))]]);
      return send(200, { ok: true });
    }
    // Rappel des heures de prière : la ville (lat, lng, fuseau) et les prières choisies
    if (a === 'ptrem' && req.method === 'POST') {
      const b = await readBody(req) || {}, s = b.sub || {}, lat = Number(b.lat), lng = Number(b.lng), tz = String(b.tz || ''), bf = Number(b.b || 0);
      const pl = Array.isArray(b.p) ? [...new Set(b.p.filter(x => PTS.NAMES.includes(x)))] : [];
      if (!s.endpoint || !okUrl(s.endpoint) || !s.keys || typeof s.keys.p256dh !== 'string' || typeof s.keys.auth !== 'string' || s.keys.p256dh.length > 200 || s.keys.auth.length > 100) return send(400, { error: 'bad_sub' });
      if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 66 || Math.abs(lng) > 180 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz) || !PTS.okTz(tz) || !pl.length || ![0, 5, 10, 15, 30].includes(bf)) return send(400, { error: 'bad_req' });
      const rk = P + 'rl:push:' + Math.floor(Date.now() / 3600000);
      const [n] = await redis(c, [['INCR', rk], ['EXPIRE', rk, 7200]]);
      if (n > 5000) return send(429, { error: 'rate_limit' });
      const rec = { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, lang: /^(fr|en|ar|ff|wo)$/.test(b.lang || '') ? b.lang : 'fr', lat: Math.round(lat * 1000) / 1000, lng: Math.round(lng * 1000) / 1000, tz, city: String(b.city || '').replace(/[\u0000-\u001f<>]/g, '').slice(0, 40), p: pl, b: bf, t: Date.now() };
      await redis(c, [['HSET', TK, sha(s.endpoint), JSON.stringify(rec)]]);
      PTC.dirty = true;
      return send(200, { ok: true });
    }
    if (a === 'ptremoff' && req.method === 'POST') {
      const b = await readBody(req) || {};
      if (b.endpoint) await redis(c, [['HDEL', TK, sha(String(b.endpoint))]]);
      PTC.dirty = true;
      return send(200, { ok: true });
    }
    if (a === 'pttick') { const r = await ptTick(c); return send(200, { ok: true, sent: r.sent }); }
    if (a === 'ptstat') { const [l, n] = await redis(c, [['GET', P + 'push:pt:last'], ['HLEN', TK]]); return send(200, { last: +l || 0, n: +n || 0, now: Date.now() }); }
    if (a === 'xsremoff' && req.method === 'POST') {
      const b = await readBody(req) || {};
      if (b.endpoint) await redis(c, [['HDEL', XK, sha(String(b.endpoint))]]);
      return send(200, { ok: true });
    }
    // Appelé chaque heure (GitHub Actions) : envoie le rappel aux abonnés de cette heure, une seule fois par heure
    if (a === 'remind') {
      const now = new Date(), h = now.getUTCHours(), key = P + 'push:xs:sent:' + now.toISOString().slice(0, 13);
      const [first] = await redis(c, [['SET', key, '1', 'NX', 'EX', 7200]]);
      if (first !== 'OK') return send(200, { ok: true, skip: true });
      const [vals, pvals, pv] = await redis(c, [['HVALS', XK], ['HVALS', PK], ['GET', P + 'prs']]);
      const parse = x => { try { return JSON.parse(x); } catch (e) { return null; } };
      const subs = (vals || []).map(parse).filter(r => r && r.h === h);
      const prs = parse(pv), today = now.toISOString().slice(0, 10);
      const psubs = (pvals || []).map(parse).filter(r => r && r.h === h && (prs ? prs.s <= today && today <= prs.e : today <= r.e));
      if (!subs.length && !psubs.length) return send(200, { ok: true, sent: 0 });
      const k = await keys(c);
      webpush.setVapidDetails('https://defteram.com', k.publicKey, k.privateKey);
      let sent = 0; const gone = [], pgone = [];
      const go = (list, msg, url, out) => list.reduce((pr, _, i) => i % 50 ? pr : pr.then(() => Promise.all(list.slice(i, i + 50).map(s => {
        const m = msg[s.lang] || msg.fr;
        const payload = JSON.stringify({ title: m[0], body: m[1], url, snd: 1, icon: 'icons/notif-256.png', t: Date.now() });
        return webpush.sendNotification(s, payload, { TTL: 6 * 3600 }).then(() => { sent++; }, e => { if (e && (e.statusCode === 404 || e.statusCode === 410)) out.push(sha(s.endpoint)); });
      }))), Promise.resolve());
      await go(subs, XMSG, '#/p/xam-sa-diine', gone);
      await go(psubs, PMSG, '#/p/pratiques', pgone);
      if (gone.length) await redis(c, [['HDEL', XK, ...gone]]);
      if (pgone.length) await redis(c, [['HDEL', PK, ...pgone]]);
      return send(200, { ok: true, sent, removed: gone.length });
    }

    // Administrateur seulement
    const hm = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || '');
    if (!hm) return send(401, { error: 'not_signed_in' });
    const [me, admin] = await redis(c, [['GET', P + 'sess:' + sha(hm[1])], ['GET', P + 'admin']]);
    if (!me) return send(401, { error: 'not_signed_in' });
    if (admin !== me) return send(403, { error: 'not_admin' });

    if (a === 'count') { const [n] = await redis(c, [['HLEN', HK]]); return send(200, { n: n || 0 }); }

    if (a === 'send' && req.method === 'POST') {
      const b = await readBody(req) || {};
      const title = String(b.title || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80);
      const body = String(b.body || '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, 240);
      const url = /^#\/[A-Za-z0-9/_-]{0,80}$/.test(b.url || '') ? b.url : '#/';
      const image = /^img\/([A-Za-z0-9_-]{1,20}\/)?[A-Za-z0-9._-]{1,80}$/.test(b.image || '') ? b.image : '';
      const snd = [1, 2, 3, 4].includes(b.snd) ? b.snd : 1;
      if (!title) return send(400, { error: 'empty' });
      const k = await keys(c);
      webpush.setVapidDetails('https://defteram.com', k.publicKey, k.privateKey);
      const [vals] = await redis(c, [['HVALS', HK]]);
      const subs = (vals || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean);
      const payload = JSON.stringify({ title, body, url, image, snd, icon: 'icons/notif-256.png', t: Date.now() });
      let sent = 0, gone = [];
      for (let i = 0; i < subs.length; i += 50) {
        await Promise.all(subs.slice(i, i + 50).map(s => webpush.sendNotification(s, payload, { TTL: 3 * 86400 })
          .then(() => { sent++; }, e => { if (e && (e.statusCode === 404 || e.statusCode === 410)) gone.push(sha(s.endpoint)); })));
      }
      if (gone.length) await redis(c, [['HDEL', HK, ...gone]]);
      await redis(c, [['LPUSH', P + 'push:log', JSON.stringify({ title, body, url, sent, t: Date.now() })], ['LTRIM', P + 'push:log', 0, 19]]);
      return send(200, { ok: true, sent, total: subs.length, removed: gone.length });
    }
    if (a === 'log') { const [l] = await redis(c, [['LRANGE', P + 'push:log', 0, 19]]); return send(200, { log: (l || []).map(x => JSON.parse(x)) }); }
    return send(400, { error: 'bad_action' });
  } catch (e) {
    return send(502, { error: 'storage' });
  }
};
module.exports.config = { maxDuration: 60 };
module.exports.keys = keys;
module.exports.ptTick = ptTick;
module.exports.gjTick = gjTick;   // rappels du calendrier (server.js, une fois par heure)
module.exports.gjEvents = gjEvents;   // appelé par server.js toutes les 30 secondes   // aussi utilisé par api/ecole.js (notifications des messages des cours)
