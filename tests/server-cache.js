// Test du serveur Node (server.js) : cache des réponses publiques.
// Lancer depuis la racine du dépôt :  node tests/server-cache.js
// Démarre une fausse base Upstash en mémoire, puis server.js, et vérifie :
//  - qu'une réponse publique est lue une seule fois dans la base (HIT ensuite) ;
//  - qu'une écriture vide le cache de la même fonction ;
//  - qu'une réponse personnelle (compte) n'est jamais donnée à quelqu'un d'autre.
'use strict';
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');

const REDIS = {};
let CMDS = 0;
function run([op, k, ...a]) {
  CMDS++;
  const rng = (L, x, y) => { x = +x; y = +y; if (x < 0) x = Math.max(0, L.length + x); if (y < 0) y = L.length + y; return L.slice(x, y + 1); };
  switch (op) {
    case 'GET': return REDIS[k] == null ? null : String(REDIS[k]);
    case 'SET': if (a.includes('NX') && REDIS[k] != null) return null; REDIS[k] = a[0]; return 'OK';
    case 'INCR': return (REDIS[k] = (+REDIS[k] || 0) + 1);
    case 'EXPIRE': case 'PERSIST': return 1;
    case 'DEL': { let n = 0; for (const x of [k, ...a]) if (REDIS[x] != null) { n++; delete REDIS[x]; } return n; }
    case 'MGET': return [k, ...a].map(x => REDIS[x] == null ? null : String(REDIS[x]));
    case 'SADD': { const S = REDIS[k] = REDIS[k] || new Set(); a.forEach(x => S.add(x)); return 1; }
    case 'SREM': { const S = REDIS[k]; if (S) a.forEach(x => S.delete(x)); return 1; }
    case 'SMEMBERS': return REDIS[k] ? [...REDIS[k]] : [];
    case 'SCARD': return REDIS[k] ? REDIS[k].size : 0;
    case 'LRANGE': return rng(REDIS[k] || [], a[0], a[1]);
    case 'HVALS': return Object.values(REDIS[k] || {}).map(String);
    case 'HGETALL': return Object.entries(REDIS[k] || {}).flat().map(String);
    case 'HGET': return REDIS[k] && REDIS[k][a[0]] != null ? String(REDIS[k][a[0]]) : null;
    case 'HLEN': return Object.keys(REDIS[k] || {}).length;
    default: return null;
  }
}
const fake = http.createServer((q, r) => {
  let d = ''; q.on('data', c => d += c);
  q.on('end', () => { const out = JSON.parse(d).map(c => ({ result: run(c) })); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(out)); });
});

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

fake.listen(0, async () => {
  const FP = fake.address().port, PORT = 18000 + Math.floor(Math.random() * 2000);
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT: String(PORT), KV_REST_API_URL: 'http://127.0.0.1:' + FP, KV_REST_API_TOKEN: 'test' }),
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise(r => srv.stdout.on('data', r));
  const B = 'http://127.0.0.1:' + PORT;
  const get = (u, h) => fetch(B + u, { headers: h || {} });
  const post = (u, body, h) => fetch(B + u, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, h || {}), body: JSON.stringify(body) });
  try {
    console.log('Cache des réponses publiques');
    REDIS['defteram:theme'] = JSON.stringify({ c: 2 });
    let r = await get('/api/admin?a=theme'); let j = await r.json();
    ok(r.headers.get('x-cache') === 'MISS' && j.theme && j.theme.c === 2, '1re lecture : lue dans la base');
    const n0 = CMDS;
    r = await get('/api/admin?a=theme'); j = await r.json();
    ok(r.headers.get('x-cache') === 'HIT' && j.theme.c === 2 && CMDS === n0, '2e lecture : servie par le cache, aucune commande envoyée à la base');
    r = await get('/api/admin?a=theme', { Authorization: 'Bearer ' + 'x'.repeat(30) });
    ok(r.headers.get('x-cache') === 'HIT' && CMDS === n0, 'un visiteur connecté reçoit aussi la version publique du cache');
    await Promise.all([1, 2, 3, 4, 5].map(() => get('/api/edits?a=list')));
    const n1 = CMDS; await get('/api/edits?a=list');
    ok(CMDS === n1, 'plusieurs visiteurs en même temps : une seule lecture');
    REDIS['defteram:theme'] = JSON.stringify({ c: 3 });
    await post('/api/admin?a=va_play', {});
    r = await get('/api/admin?a=theme'); j = await r.json();
    ok(r.headers.get('x-cache') === 'MISS' && j.theme.c === 3, 'après une écriture, le cache de la fonction est vidé (changements visibles tout de suite)');
    r = await get('/api/guides', { 'Accept-Encoding': 'gzip' });
    ok(r.status === 200 && Array.isArray((await r.json()).guides), 'réponse compressée correcte');
    r = await fetch(B + '/api/admin?a=theme', { method: 'HEAD' });
    ok(r.status < 500, 'HEAD ne casse rien (' + r.status + ')');

    console.log('Données personnelles jamais partagées');
    const a = await (await post('/api/auth?a=signup', { id: 'awa.test', password: 'secret1' })).json();
    const b = await (await post('/api/auth?a=signup', { id: 'binta.test', password: 'secret2' })).json();
    ok(a.token && b.token, 'deux comptes créés');
    const [ma, mb] = await Promise.all([
      get('/api/auth?a=me', { Authorization: 'Bearer ' + a.token }).then(x => x.json()),
      get('/api/auth?a=me', { Authorization: 'Bearer ' + b.token }).then(x => x.json()),
    ]);
    ok(ma.user && mb.user && ma.user.name === 'awa.test' && mb.user.name === 'binta.test', 'chaque compte reçoit ses propres informations (même au même moment)');
    const ma2 = await (await get('/api/auth?a=me', { Authorization: 'Bearer ' + b.token })).json();
    ok(ma2.user && ma2.user.name === 'binta.test', 'aucune réponse personnelle gardée en cache');
    const r3 = await get('/api/auth?a=me');
    ok(r3.status === 401, 'sans connexion : refusé (pas de réponse d’un autre compte)');
  } catch (e) { fail++; console.log('  ✗ erreur : ' + (e && e.stack || e)); }
  srv.kill(); fake.close();
  console.log('\nRésultat : ' + pass + ' réussis, ' + fail + ' échoués');
  process.exit(fail ? 1 : 0);
});
