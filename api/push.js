// Notifications des nouveautés de DEFTERAM (Web Push).
// GET  /api/push?a=key            → { key }  clé publique (créée au premier appel, gardée dans Redis)
// POST /api/push?a=sub   { sub }  → abonner ce téléphone / navigateur
// POST /api/push?a=unsub { endpoint }
// GET  /api/push?a=count          → { n }  (administrateur)
// POST /api/push?a=send  { title, body, url, image, snd }  → envoie à tous les abonnés (administrateur seul)
const webpush = require('web-push');
const { P, cfg, redis, sha, readBody } = require('./_lib');

const HK = P + 'push:subs';
async function keys(c) {
  const [v] = await redis(c, [['GET', P + 'push:vapid']]);
  if (v) { try { return JSON.parse(v); } catch (e) { /* recréer */ } }
  const k = webpush.generateVAPIDKeys();
  const [ok] = await redis(c, [['SET', P + 'push:vapid', JSON.stringify(k), 'NX']]);
  if (ok !== 'OK') { const [v2] = await redis(c, [['GET', P + 'push:vapid']]); return JSON.parse(v2); }
  return k;
}
const okUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' && x.hostname.length < 120; } catch (e) { return false; } };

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
      const image = /^img\/[A-Za-z0-9._-]{1,80}$/.test(b.image || '') ? b.image : '';
      const snd = [1, 2, 3, 4].includes(b.snd) ? b.snd : 1;
      if (!title) return send(400, { error: 'empty' });
      const k = await keys(c);
      webpush.setVapidDetails('https://defteram.vercel.app', k.publicKey, k.privateKey);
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
