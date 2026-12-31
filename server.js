// Serveur Node.js de DEFTERAM (Hostinger ou tout hébergeur Node).
// Sert les fichiers du site et appelle les mêmes fonctions que sur Vercel (api/*.js).
// Démarrage : node server.js  (le port vient de la variable PORT, 3000 par défaut)
'use strict';
const http = require('http');
// Compteur des commandes envoyées à la base Upstash (pour trouver ce qui coûte cher). Seulement des nombres,
// regroupés par commande et début de clé, sans aucune donnée. Lecture : /__rstat
const RSTAT = { since: Date.now(), calls: 0, cmds: 0, by: {} };
(function () {
  const f0 = global.fetch; if (!f0) return;
  global.fetch = function (u, o) {
    try {
      if (/upstash\.io/.test(String(u)) && o && typeof o.body === 'string') {
        const b = JSON.parse(o.body), list = Array.isArray(b[0]) ? b : [b];
        RSTAT.calls++; RSTAT.cmds += list.length;
        for (const c of list) {
          const k = String(c[0] || '').toUpperCase() + ' ' + String(c[1] || '').split(':').slice(0, 2).join(':').replace(/[0-9a-f]{12,}/gi, '*');
          RSTAT.by[k] = (RSTAT.by[k] || 0) + 1;
        }
      }
    } catch (e) {}
    return f0.apply(this, arguments);
  };
})();
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;
// Fichiers audio envoyés par l'administrateur : gardés HORS du dossier du site (un redéploiement
// remplace le dossier du site, pas celui-ci). Modifiable avec la variable DEFTERAM_MEDIA_DIR.
if (!process.env.DEFTERAM_MEDIA_DIR) process.env.DEFTERAM_MEDIA_DIR = path.join(require('os').homedir(), 'defteram-media');
const MEDIA = process.env.DEFTERAM_MEDIA_DIR;

// Fonctions serveur autorisées (les fichiers commençant par _ sont des aides internes).
const API = new Set(fs.readdirSync(path.join(ROOT, 'api'))
  .filter(f => f.endsWith('.js') && !f.startsWith('_')).map(f => f.slice(0, -3)));

// Seuls ces fichiers et dossiers sont publics (jamais api/, android/, tests/, .env, etc.).
const PUBLIC_FILES = new Set(['index.html', '404.html', 'sw.js', 'manifest.webmanifest', 'cours.webmanifest', 'privacy.html',
  'robots.txt', 'sitemap.xml', 'og.jpg', 'sahi-imtati.mp3',
  'favicon.ico', 'apple-touch-icon.png', 'apple-touch-icon-precomposed.png', 'llms.txt']);  // demandés tout seuls par les navigateurs et les iPhone (sinon : erreurs 404)
const PUBLIC_DIRS = new Set(['.well-known', 'audio', 'b', 'icons', 'img', 'm', 'maq', 'pub', 'q', 'txt', 'videos']);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
  '.aac': 'audio/aac', '.wav': 'audio/wav', '.amr': 'audio/amr', '.3gp': 'audio/3gpp',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf', '.woff2': 'font/woff2'
};
const COMPRESS = /\.(html|js|json|webmanifest|css|txt|xml|svg)$/;

// Mêmes règles de cache que vercel.json.
function cacheFor(p) {
  if (p === '/' || p === '/index.html' || p === '/sw.js' || p === '/cours') return 'no-cache';
  if (p === '/manifest.webmanifest' || p === '/cours.webmanifest') return 'public, max-age=3600';
  if (p.startsWith('/media/')) return 'public, max-age=31536000, immutable';
  if (p.startsWith('/m/')) return 'public, max-age=31536000, immutable';
  if (p.startsWith('/b/') || p.startsWith('/videos/')) return 'public, max-age=604800';
  if (p.startsWith('/icons/') || /\.(mp3|jpg)$/.test(p) || p === '/robots.txt' || p === '/sitemap.xml') return 'public, max-age=86400';
  return 'public, max-age=0, must-revalidate';
}
function common(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
}

function publicPath(p) {
  if (p.includes('\0') || p.includes('..')) return null;
  const rel = p.replace(/^\/+/, '');
  if (!rel) return path.join(ROOT, 'index.html');
  const top = rel.split('/')[0];
  if (rel.includes('/') ? !PUBLIC_DIRS.has(top) : !PUBLIC_FILES.has(rel)) return null;
  const f = path.join(ROOT, rel);
  return f.startsWith(ROOT + path.sep) ? f : null;
}

const zcache = new Map(); // fichier compressé gardé en mémoire : clé = chemin + date + encodage
function compressed(f, st, enc) {
  const k = f + '|' + st.mtimeMs + '|' + enc;
  let b = zcache.get(k);
  if (!b) {
    const raw = fs.readFileSync(f);
    b = enc === 'br' ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : zlib.gzipSync(raw, { level: 9 });
    zcache.set(k, b);
  }
  return b;
}

function sendFile(req, res, f, p, status) {
  let st;
  try { st = fs.statSync(f); } catch (e) { st = null; }
  if (!st || !st.isFile()) return notFound(req, res);
  const ext = path.extname(f).toLowerCase();
  common(res);
  res.setHeader('Content-Type', TYPES[ext] || 'application/octet-stream');
  if (p === '/sw.js') res.setHeader('Service-Worker-Allowed', '/');
  if (p.startsWith('/.well-known/')) { res.setHeader('Content-Type', 'application/json'); res.setHeader('Access-Control-Allow-Origin', '*'); }
  res.setHeader('Cache-Control', status === 404 ? 'no-store' : cacheFor(p));
  const etag = '"' + st.size.toString(36) + '-' + Math.floor(st.mtimeMs).toString(36) + '"';
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', st.mtime.toUTCString());
  if (!status && req.headers['if-none-match'] === etag) { res.statusCode = 304; return res.end(); }
  const head = req.method === 'HEAD';
  if (COMPRESS.test(f)) {
    res.setHeader('Vary', 'Accept-Encoding');
    const ae = String(req.headers['accept-encoding'] || '');
    const enc = /\bbr\b/.test(ae) ? 'br' : /\bgzip\b/.test(ae) ? 'gzip' : '';
    if (enc && st.size > 1024) {
      const b = compressed(f, st, enc);
      res.statusCode = status || 200;
      res.setHeader('Content-Encoding', enc);
      res.setHeader('Content-Length', b.length);
      return res.end(head ? undefined : b);
    }
  }
  res.setHeader('Accept-Ranges', 'bytes');
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (range && !status && (range[1] || range[2])) {
    let a = range[1] ? Number(range[1]) : st.size - Number(range[2]);
    let z = range[1] && range[2] ? Number(range[2]) : st.size - 1;
    if (a < 0) a = 0;
    if (z >= st.size) z = st.size - 1;
    if (a > z) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + st.size); return res.end(); }
    res.statusCode = 206;
    res.setHeader('Content-Range', 'bytes ' + a + '-' + z + '/' + st.size);
    res.setHeader('Content-Length', z - a + 1);
    if (head) return res.end();
    return fs.createReadStream(f, { start: a, end: z }).pipe(res);
  }
  res.statusCode = status || 200;
  res.setHeader('Content-Length', st.size);
  if (head) return res.end();
  fs.createReadStream(f).pipe(res);
}

function notFound(req, res) {
  const f = path.join(ROOT, '404.html');
  if (fs.existsSync(f) && !req.url.startsWith('/api/')) return sendFile(req, res, f, '/404.html', 404);
  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end('Introuvable');
}

async function runApi(name, req, res, query) {
  req.query = query;
  try {
    const fn = require('./api/' + name + '.js');
    await (fn.default || fn)(req, res);
  } catch (e) {
    console.error('[api/' + name + ']', e && e.stack || e);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: 'server_error' }));
    } else res.end();
  }
}

// ---- Cache des réponses publiques (remplace le cache CDN de Vercel) ----
// Une réponse GET marquée « public, s-maxage » est gardée en mémoire : la base Upstash n'est relue
// qu'une fois par période, quel que soit le nombre de visiteurs. Toute écriture (POST…) vers la même
// fonction vide son cache, donc les changements de l'administrateur apparaissent tout de suite.
const ACACHE = new Map();            // clé → { name, status, headers, body, gz, exp, imm }
const AFLIGHT = new Map();           // clé → promesse (une seule lecture à la fois pour la même clé)
const ACACHE_MAX = 64 * 1024 * 1024; // mémoire maximale du cache
const ACACHE_ITEM = 4 * 1024 * 1024; // taille maximale d'une réponse gardée
const ATTL_MIN = 60 * 60;            // durée minimale (s) des réponses publiques (1 h : économie de la base Upstash ;
                                     // toute écriture vide le cache, donc les changements restent immédiats)
let acacheBytes = 0;
const NO_INVALIDATE = new Set(['stats']);   // compteurs de visites : ne changent aucune donnée gardée

function cacheKey(name, query) {
  return name + '?' + Object.keys(query).sort().map(k => k + '=' + query[k]).join('&');
}
function cacheDrop(k) { const e = ACACHE.get(k); if (e) { acacheBytes -= e.size; ACACHE.delete(k); } }
const ALSO = { admin: ['guides'] };   // l'administration écrit aussi la liste des guides
function cacheInvalidate(name) {
  const names = [name].concat(ALSO[name] || []);
  for (const [k, e] of ACACHE) if (names.includes(e.name) && !e.imm) cacheDrop(k);
}
// Réponse « capturée » : mêmes méthodes que celles utilisées par les fonctions api/*.js.
function capture() {
  const h = {};
  const r = {
    statusCode: 200, headersSent: false, chunks: [],
    setHeader(k, v) { h[k.toLowerCase()] = v; return r; },
    getHeader(k) { return h[k.toLowerCase()]; },
    hasHeader(k) { return k.toLowerCase() in h; },
    removeHeader(k) { delete h[k.toLowerCase()]; },
    writeHead(code, hd) { r.statusCode = code; if (hd) for (const k in hd) r.setHeader(k, hd[k]); return r; },
    write(c) { if (c != null) r.chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); return true; },
    end(c) { if (c != null) r.write(c); r.headersSent = true; },
  };
  r.headers = h;
  return r;
}
function cacheable(cap) {
  const cc = String(cap.headers['cache-control'] || '');
  if (cap.statusCode !== 200 || !/\bpublic\b/.test(cc)) return 0;
  if (/\bimmutable\b/.test(cc)) return { ttl: 24 * 3600, imm: true };
  const m = /s-maxage=(\d+)/.exec(cc);
  if (!m) return 0;
  return { ttl: Math.max(+m[1], ATTL_MIN), imm: false };
}
function sendCached(req, res, e) {
  for (const k in e.headers) res.setHeader(k, e.headers[k]);
  res.setHeader('X-Cache', e.hit ? 'HIT' : 'MISS');
  res.statusCode = e.status;
  if (e.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', e.gz.length);
    return res.end(req.method === 'HEAD' ? undefined : e.gz);
  }
  res.setHeader('Content-Length', e.body.length);
  res.end(req.method === 'HEAD' ? undefined : e.body);
}
async function fetchEntry(name, req, query, key) {
  const cap = capture();
  await runApi(name, req, cap, query);
  const body = Buffer.concat(cap.chunks);
  const c = cacheable(cap);
  const headers = Object.assign({}, cap.headers); delete headers['content-length'];
  const e = { name, status: cap.statusCode, headers, body, gz: null, exp: 0, imm: false, size: body.length };
  if (body.length > 1024 && !headers['content-encoding'] && /json|text|javascript|xml/.test(String(headers['content-type'] || ''))) {
    try { e.gz = zlib.gzipSync(body); e.size += e.gz.length; } catch (er) {}
  }
  if (c && e.size <= ACACHE_ITEM) {
    e.exp = Date.now() + c.ttl * 1000; e.imm = c.imm;
    cacheDrop(key); ACACHE.set(key, e); acacheBytes += e.size;
    for (const k of ACACHE.keys()) { if (acacheBytes <= ACACHE_MAX) break; cacheDrop(k); }  // les plus anciennes d'abord
  }
  return e;
}
const PUBLIC_KEYS = new Set();   // adresses dont la réponse s'est déjà révélée publique
async function callApi(name, req, res, query) {
  if (req.method !== 'GET') {
    if (req.method === 'HEAD') return runApi(name, req, res, query);
    if (!NO_INVALIDATE.has(name)) cacheInvalidate(name);
    await runApi(name, req, res, query);
    if (!NO_INVALIDATE.has(name)) cacheInvalidate(name);   // et encore après l'écriture
    return;
  }
  const key = cacheKey(name, query);
  const e = ACACHE.get(key);
  if (e && e.exp > Date.now()) { ACACHE.delete(key); ACACHE.set(key, e); return sendCached(req, res, Object.assign({}, e, { hit: true })); }
  try {
    // Lecture partagée seulement pour une adresse déjà connue comme publique :
    // une réponse personnelle (compte, messages…) n'est jamais donnée à quelqu'un d'autre.
    if (!PUBLIC_KEYS.has(key)) {
      const r = await fetchEntry(name, req, query, key);
      if (r.exp) { PUBLIC_KEYS.add(key); if (PUBLIC_KEYS.size > 20000) PUBLIC_KEYS.clear(); }
      return sendCached(req, res, r);
    }
    let p = AFLIGHT.get(key), own = false;
    if (!p) { own = true; p = fetchEntry(name, req, query, key).finally(() => AFLIGHT.delete(key)); AFLIGHT.set(key, p); }
    let r = await p;
    if (r.status >= 500 && e && !e.imm) { e.exp = Date.now() + 10 * 60 * 1000; return sendCached(req, res, Object.assign({}, e, { hit: true })); }  // base en panne : dernière bonne réponse
    if (!r.exp) { PUBLIC_KEYS.delete(key); if (!own) r = await fetchEntry(name, req, query, key); }
    sendCached(req, res, r);
  } catch (er) { console.error('[cache]', er); if (!res.headersSent) { res.statusCode = 500; res.end(); } }
}

const server = http.createServer((req, res) => {
  let u;
  try { u = new URL(req.url, 'http://localhost'); } catch (e) { res.statusCode = 400; return res.end(); }
  let p;
  try { p = decodeURIComponent(u.pathname); } catch (e) { res.statusCode = 400; return res.end(); }
  const query = Object.fromEntries(u.searchParams);

  // Liens courts de partage (mêmes règles que vercel.json).
  let m;
  if (p === '/__rstat') {
    const min = (Date.now() - RSTAT.since) / 60000, top = Object.entries(RSTAT.by).sort((x, y) => y[1] - x[1]).slice(0, 40);
    res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
    return res.end(JSON.stringify({ minutes: Math.round(min), calls: RSTAT.calls, cmds: RSTAT.cmds, perDay: Math.round(RSTAT.cmds / Math.max(min, 1) * 1440), top }, null, 1));
  }
  if ((m = /^\/s\/a\/([^/]+)$/.exec(p))) return callApi('guides', req, res, Object.assign(query, { a: 'share', k: 'a', id: m[1] }));
  if ((m = /^\/s\/p\/([^/]+)$/.exec(p))) return callApi('guides', req, res, Object.assign(query, { a: 'share', k: 'p', id: m[1] }));
  if ((m = /^\/s\/c\/([^/]+)$/.exec(p))) return callApi('guides', req, res, Object.assign(query, { a: 'share', k: 'c', id: m[1] }));
  if ((m = /^\/s\/k\/([^/]+)$/.exec(p))) return callApi('guides', req, res, Object.assign(query, { a: 'share', k: 'k', id: m[1] }));
  if ((m = /^\/s\/g\/([^/]+)$/.exec(p))) return callApi('guides', req, res, Object.assign(query, { a: 'share', k: 'g', id: m[1] }));
  if ((m = /^\/s\/([^/]+)$/.exec(p))) return callApi('guides', req, res, Object.assign(query, { a: 'share', k: 't', id: m[1] }));

  if ((m = /^\/api\/([a-z0-9-]+)\/?$/i.exec(p))) {
    if (!API.has(m[1])) return notFound(req, res);
    return callApi(m[1], req, res, query);
  }
  // Statistiques Vercel : n'existent pas ici, on répond un script vide.
  if (p.startsWith('/_vercel/')) {
    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.end('');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return res.end(); }
  // Photos et audios gardés sur le disque (nom aléatoire, jamais modifié : cache d'un an)
  if ((m = /^\/media\/(audios|guides|maqama)\/([A-Za-z0-9_-]{16,40}\.(mp3|m4a|aac|ogg|webm|wav|amr|3gp|jpg|png|webp))$/.exec(p))) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    return sendFile(req, res, path.join(MEDIA, m[1], m[2]), p);
  }
  // « Mes cours » sur l'écran d'accueil : la même application, ouverte directement sur les cours (voir cours.webmanifest)
  if (p === '/cours' || p === '/cours/') return sendFile(req, res, path.join(ROOT, 'index.html'), '/cours');
  // Pages simples pour Google (sans application), une par sujet
  if ((m = /^\/(tariqa|cheikh-tidiane)\/?$/.exec(p))) return sendFile(req, res, path.join(ROOT, 'pub', m[1] + '.html'), '/' + m[1]);
  const f = publicPath(p);
  if (!f) return notFound(req, res);
  sendFile(req, res, f, p === '/' ? '/' : p);
});
server.requestTimeout = 130000;
server.listen(PORT, () => console.log('DEFTERAM en ligne sur le port ' + PORT));
// Rappels des heures de prière : toutes les 30 secondes, envoie les notifications dues (un verrou dans Redis évite les doublons)
// Retiré le 25/12/2026 à la demande de l'administrateur (économie de la base Upstash). Pour le remettre : PT_TICK=1.
if (process.env.PT_TICK) setTimeout(function tick() {
  try { const { cfg } = require('./api/_lib'), c = cfg(); if (c) require('./api/push.js').ptTick(c).catch(e => console.error('[pttick]', e && e.message)); } catch (e) { console.error('[pttick]', e && e.message); }
  setTimeout(tick, 30000).unref();
}, 15000).unref();
// Rappels automatiques du calendrier des grands jours : vérifie une fois par heure, n'agit qu'une fois par jour (vers 9 h UTC).
setTimeout(function gjt() {
  try { const { cfg } = require('./api/_lib'), c = cfg(); if (c) require('./api/push.js').gjTick(c).catch(e => console.error('[gjtick]', e && e.message)); } catch (e) { console.error('[gjtick]', e && e.message); }
  setTimeout(gjt, 3600000).unref();
}, 60000).unref();
