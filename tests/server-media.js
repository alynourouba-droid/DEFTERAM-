// Test du serveur Node (server.js) : audios gardés sur le disque du serveur (Hostinger).
// Lancer depuis la racine du dépôt :  node tests/server-media.js
'use strict';
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { spawn } = require('child_process');
const REDIS = {};
const fake = http.createServer((q, r) => { let d = ''; q.on('data', c => d += c); q.on('end', () => { const cmds = JSON.parse(d);
const out=cmds.map(([op,k,...a]) => {
      if(op==='INCR') return {result:(REDIS[k]=(REDIS[k]||0)+1)};
      if(op==='EXPIRE') return {result:1};
      if(op==='SET'){ if(a.includes('NX')&&REDIS[k]!=null) return {result:null}; REDIS[k]=a[0]; return {result:'OK'}; }
      if(op==='GET') return {result:REDIS[k]==null?null:String(REDIS[k])};
      if(op==='DEL'){ let n=0; for(const x of [k,...a]){ if(REDIS[x]!=null){n++; delete REDIS[x];} } return {result:n}; }
      if(op==='SADD'){ const S=REDIS[k]=REDIS[k]||new Set(); a.forEach(x=>S.add(x)); return {result:1}; }
      if(op==='SREM'){ const S=REDIS[k]; if(S) a.forEach(x=>S.delete(x)); return {result:1}; }
      if(op==='SCARD') return {result:REDIS[k]&&REDIS[k].size||0};
      if(op==='SMEMBERS') return {result:REDIS[k]?[...REDIS[k]]:[]};
      if(op==='SISMEMBER') return {result:REDIS[k]&&REDIS[k].has&&REDIS[k].has(a[0])?1:0};
      if(op==='LPUSH'){ const L=REDIS[k]=REDIS[k]||[]; L.unshift(...a); return {result:L.length}; }
      const rng=(L,x,y)=>{ x=+x; y=+y; if(x<0) x=Math.max(0,L.length+x); if(y<0) y=L.length+y; return L.slice(x,y+1); };
      if(op==='LTRIM'){ if(REDIS[k]) REDIS[k]=rng(REDIS[k],a[0],a[1]); return {result:'OK'}; }
      if(op==='LRANGE') return {result:rng(REDIS[k]||[],a[0],a[1])};
      if(op==='RPUSH'){ const L=REDIS[k]=REDIS[k]||[]; L.push(...a); return {result:L.length}; }
      if(op==='EXISTS') return {result:[k,...a].filter(x=>REDIS[x]!=null).length};
      if(op==='STRLEN') return {result:REDIS[k]==null?0:String(REDIS[k]).length};
      if(op==='PERSIST') return {result:1};
      if(op==='HVALS') return {result:Object.values(REDIS[k]||{}).map(String)};
      if(op==='LLEN') return {result:(REDIS[k]||[]).length};
      if(op==='LSET'){ REDIS[k][+a[0]]=a[1]; return {result:'OK'}; }
      if(op==='LREM'){ const L=REDIS[k]||[]; const i=L.indexOf(a[1]); if(i>-1) L.splice(i,1); return {result:i>-1?1:0}; }
      if(op==='HSET'){ const H=REDIS[k]=REDIS[k]||{}; for(let i=0;i+1<a.length;i+=2) H[a[i]]=a[i+1]; return {result:1}; }
      if(op==='HEXISTS') return {result:REDIS[k]&&typeof REDIS[k]==='object'&&REDIS[k][a[0]]!=null?1:0};
      if(op==='HLEN') return {result:Object.keys(REDIS[k]||{}).length};
      if(op==='HDEL'){ const H=REDIS[k]; if(H&&typeof H==='object') a.forEach(x=>delete H[x]); return {result:1}; }
      if(op==='SCAN'){ const pre=a[1].replace(/\*$/,''); return {result:['0',Object.keys(REDIS).filter(x=>x.startsWith(pre))]}; }
      if(op==='MGET') return {result:[k,...a].map(x=>REDIS[x]==null?null:String(REDIS[x]))};
      const H=REDIS[k]=REDIS[k]||{};
      if(op==='HINCRBY') return {result:(H[a[0]]=(H[a[0]]||0)+a[1])};
      if(op==='HGET') return {result:H[a[0]]==null?null:String(H[a[0]])};
      if(op==='HGETALL') return {result:Object.entries(H).flat().map(String)};
    });
r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(out)); }); });
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m + ' ' + JSON.stringify(x || '')); } };
const MEDIA = fs.mkdtempSync(path.join(os.tmpdir(), 'defteram-media-'));
fake.listen(0, async () => {
  const FP = fake.address().port, PORT = 20000 + Math.floor(Math.random() * 2000);
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT: String(PORT), KV_REST_API_URL: 'http://127.0.0.1:' + FP, KV_REST_API_TOKEN: 'test', DEFTERAM_MEDIA_DIR: MEDIA }),
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise(r => srv.stdout.on('data', r));
  const B = 'http://127.0.0.1:' + PORT + '/api/', ROOT = 'http://127.0.0.1:' + PORT + '/';
  try {
    console.log('Audios sur le disque du serveur');

const j=await (await fetch(B+'auth?a=signup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'audadm'+Date.now()%1e5,password:'123456'})})).json();
REDIS['defteram:admin']=j.user.id||j.user.name;
const H={'Content-Type':'application/json',Authorization:'Bearer '+j.token};
const A=async(a,b)=>{const r=await fetch(B+'audio?a='+a,{method:'POST',headers:H,body:JSON.stringify(b)});return {s:r.status,j:await r.json().catch(()=>null)}};
async function up(item,size){const data=crypto.randomBytes(size);let r=await A('begin',{item,mime:'audio/mpeg',size});if(r.s!==200)return r;const {id,chunk,n}=r.j;
 for(let i=0;i<n;i++){const x=await A('chunk',{id,i,data:data.subarray(i*chunk,(i+1)*chunk).toString('base64')});if(x.s!==200)return x}
 const f=await A('finish',{id,item});f.data=data;return f}
let r=await up('lb_atest001',2*1024*1024+123);ok(r.s===200&&/^media\/audios\/.+\.mp3$/.test(r.j.audio.url),'petit audio rangé sur le disque',r);
const url=r.j.audio.url;let g=await fetch(ROOT+url);const buf=Buffer.from(await g.arrayBuffer());ok(g.status===200&&buf.equals(r.data),'fichier servi identique');
g=await fetch(ROOT+url,{headers:{Range:'bytes=10-19'}});ok(g.status===206&&(await g.arrayBuffer()).byteLength===10,'lecture par morceaux (Range)');
let l=await A('libset',{x:{id:'atest001',t:'Essai',part:'pul',g:'',gn:'Guide test',th:'',lang:'ff'}});ok(l.s===200&&l.j.x.src.url===url,'bibliothèque : source = fichier du disque',l);
let u=await A('usage',{});ok(u.j.disk&&u.j.disk.n===1&&u.j.nd===0,'usage : disque',u.j);
let big=await up('lb_atest002',20*1024*1024);ok(big.s===200&&/^media\//.test(big.j.audio.url),'gros fichier (20 Mo) sur le disque',big.s);
let tl=await A('begin',{item:'x1',mime:'audio/mpeg',size:301*1024*1024});ok(tl.s===413&&tl.j.error==='too_large','plus de 300 Mo refusé');
let r2=await up('lb_atest001',50000);ok(r2.s===200,'remplacer l’audio');
ok(!fs.existsSync(MEDIA+'/audios/'+url.split('/').pop()),'ancien fichier supprimé');
await A('libset',{x:{id:'atest001',t:'Essai',part:'pul',g:'',gn:'Guide test',th:'',lang:'ff'}});
const f2=r2.j.audio.url.split('/').pop();let d=await A('libdel',{id:'atest001'});ok(d.s===200&&!fs.existsSync(MEDIA+'/audios/'+f2),'supprimer : fichier effacé');
g=await fetch(ROOT+'media/audios/../../server.js');ok(g.status===404,'pas d’accès hors du dossier');
let bad=await A('chunk',{id:'AAAAAAAAAAAAAAAAAAAA',i:0,data:'AAAA'});ok(bad.s===404,'id inconnu refusé',bad);
const vis=await fetch(B+'audio?a=begin',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"item":"x","mime":"audio/mpeg","size":10}'});ok(vis.status===403,'visiteur refusé');
{ const c=await fetch(ROOT+'cours'),t=await c.text();ok(c.status===200&&/<title>DEFTERAM/.test(t)&&c.headers.get('cache-control')==='no-cache','« Mes cours » : /cours sert l’application');
  const m=await fetch(ROOT+'cours.webmanifest');ok(m.status===200&&(await m.json()).short_name==='Mes cours','« Mes cours » : manifeste servi');
  const x=await fetch(ROOT+'cours/index.html');ok(x.status===404,'« Mes cours » : rien d’autre sous /cours/'); }

    console.log('Photos des guides et Maqâmât sur le disque');
    const U = async (a, b, h) => { const r = await fetch(B + 'upload?a=' + a, { method: 'POST', headers: h || H, body: JSON.stringify(b) }); return { s: r.status, j: await r.json().catch(() => null) }; };
    async function upk(kind, size, mime, name) { const data = crypto.randomBytes(size); let r = await U('dbegin', { kind, mime, name, size }); if (r.s !== 200) return r;
      const { id, chunk, n } = r.j; for (let i = 0; i < n; i++) { const x = await U('dchunk', { id, i, data: data.subarray(i * chunk, (i + 1) * chunk).toString('base64') }); if (x.s !== 200) return x; }
      const f = await U('dfinish', { id }); f.data = data; return f; }
    let ph = await upk('guides', 900000, 'image/jpeg', 'photo.jpg');
    ok(ph.s === 200 && /^media\/guides\/[A-Za-z0-9_-]+\.jpg$/.test(ph.j.url), 'photo envoyée sur le disque', ph);
    let gr = await fetch(ROOT + ph.j.url); ok(gr.status === 200 && gr.headers.get('content-type') === 'image/jpeg' && Buffer.from(await gr.arrayBuffer()).equals(ph.data), 'photo servie');
    let ph2 = await upk('guides', 5000, '', 'image.png'); ok(ph2.s === 200 && /\.png$/.test(ph2.j.url), 'type trouvé par le nom du fichier', ph2);
    const A2 = async (a, b) => { const r = await fetch(B + 'admin?a=' + a, { method: 'POST', headers: H, body: JSON.stringify(b) }); return { s: r.status, j: await r.json().catch(() => null) }; };
    let gs = await A2('guide_save', { guide: { id: 'test-guide', name: 'Guide', photos: [ph.j.url, ph2.j.url], audios: [] } });
    ok(gs.s === 200 && gs.j.guide.photos.length === 2, 'fiche du guide : photos acceptées', gs);
    gs = await A2('guide_save', { guide: { id: 'test-guide', name: 'Guide', photos: [ph.j.url], audios: [] } });
    ok(gs.s === 200 && !fs.existsSync(path.join(MEDIA, ph2.j.url.slice(6))) && fs.existsSync(path.join(MEDIA, ph.j.url.slice(6))), 'photo retirée de la fiche : fichier effacé');
    gs = await A2('guide_del', { id: 'test-guide' }); ok(gs.s === 200 && !fs.existsSync(path.join(MEDIA, ph.j.url.slice(6))), 'guide supprimé : photos effacées');
    let mq = await upk('maqama', 1500000, 'audio/mpeg', 'mq1.mp3'); ok(mq.s === 200 && /^media\/maqama\//.test(mq.j.url), 'audio de Maqâma sur le disque', mq);
    let ms = await A('mqset', { n: 1, url: mq.j.url, size: 1500000 }); ok(ms.s === 200, 'Maqâma : adresse acceptée', ms);
    let md = await A('mqdel', { n: 1 }); ok(md.s === 200 && !fs.existsSync(path.join(MEDIA, mq.j.url.slice(6))), 'Maqâma supprimée : fichier effacé');
    let bk = await U('dbegin', { kind: 'autre', mime: 'image/jpeg', size: 10 }); ok(bk.s === 400, 'dossier inconnu refusé');
    let bt = await U('dbegin', { kind: 'guides', mime: 'text/html', name: 'x.html', size: 10 }); ok(bt.s === 400 && bt.j.error === 'bad_type', 'type interdit refusé');
    let tg = await U('dbegin', { kind: 'guides', mime: 'image/jpeg', size: 61 * 1024 * 1024 }); ok(tg.s === 413, 'photo trop lourde refusée');
    let vv = await U('dbegin', { kind: 'guides', mime: 'image/jpeg', size: 10 }, { 'Content-Type': 'application/json' }); ok(vv.s === 403, 'visiteur : envoi refusé');
    let bu = await A2('guide_save', { guide: { id: 'test-g2', name: 'G', photos: ['media/guides/../../x.jpg', 'http://evil/x.jpg'], audios: [] } }); ok(bu.s === 200 && bu.j.guide.photos.length === 0, 'adresses invalides ignorées');
  } catch (e) { fail++; console.log('  ✗ erreur : ' + (e && e.stack || e)); }
  srv.kill(); fake.close(); fs.rmSync(MEDIA, { recursive: true, force: true });
  console.log('\nRésultat : ' + pass + ' réussis, ' + fail + ' échoués');
  process.exit(fail ? 1 : 0);
});
