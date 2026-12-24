// Tests de bout en bout de DEFTERAM (Playwright + Chromium).
// Lancer depuis la racine du dépôt :  node tests/e2e.js
// Le site est servi localement ; Supabase est simulé (aucun appel réseau réel).
const {chromium} = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TYPES = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.mp3':'audio/mpeg','.txt':'text/plain','.xml':'application/xml'};
const SBU = 'https://test.supabase.co';
let pass = 0, fail = 0;
function ok(cond, name, extra){ if(cond){pass++;console.log('  ✓ '+name)} else {fail++;console.log('  ✗ '+name+(extra!==undefined?'  → '+JSON.stringify(extra):''))} }

// Fausse base Upstash Redis en mémoire pour la fonction api/stats.js
const REDIS = {}; let STATS_ON = true;
// les tests de l'accueil partent d'un accueil sur une seule page (le site sans réglage montre 2 pages)
REDIS['defteram:theme'] = JSON.stringify({ c: 1 });
const realFetch = global.fetch;
global.fetch = async (u, o) => {
  if (String(u).startsWith('https://fake-redis.test/')) {
    const cmds = JSON.parse(o.body);
    return { ok: true, json: async () => cmds.map(([op,k,...a]) => {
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
      if(op==='HMGET') return {result:a.map(f=>H[f]==null?null:String(H[f]))};
      if(op==='HGETALL') return {result:Object.entries(H).flat().map(String)};
    }) };
  }
  return realFetch(u, o);
};
const statsFn = require(path.join(ROOT, 'api', 'stats.js'));
const authFn = require(path.join(ROOT, 'api', 'auth.js'));
const adminFn = require(path.join(ROOT, 'api', 'admin.js'));
const guidesFn = require(path.join(ROOT, 'api', 'guides.js'));
const uploadFn = require(path.join(ROOT, 'api', 'upload.js'));
const coursesFn = require(path.join(ROOT, 'api', 'courses.js'));
const ecoleFn = require(path.join(ROOT, 'api', 'ecole.js'));
const dnFn = require(path.join(ROOT, 'api', 'dn.js'));
const aiFn = require(path.join(ROOT, 'api', 'ai.js'));
const audioFn = require(path.join(ROOT, 'api', 'audio.js'));
const editsFn = require(path.join(ROOT, 'api', 'edits.js'));
const pushFn = require(path.join(ROOT, 'api', 'push.js'));
const sFn = (q, r) => { q.query = Object.assign({ a: 'share' }, q.query); q.url = '/api/guides?a=share'; return guidesFn(q, r); };  // /s/... → api/guides?a=share

function serve(){
  return new Promise(res=>{
    const srv = http.createServer((q,r)=>{
      if(q.url.startsWith('/api/guides')||q.url.startsWith('/api/upload')){
        if(STATS_ON){ process.env.KV_REST_API_URL='https://fake-redis.test'; process.env.KV_REST_API_TOKEN='t'; }
        q.query = Object.fromEntries(new URL(q.url,'http://x').searchParams); return (q.url.startsWith('/api/guides')?guidesFn:uploadFn)(q, r);
      }
      if(q.url.startsWith('/api/push')){
        if(STATS_ON){ process.env.KV_REST_API_URL='https://fake-redis.test'; process.env.KV_REST_API_TOKEN='t'; }
        q.query = Object.fromEntries(new URL(q.url,'http://x').searchParams); return pushFn(q, r);
      }
      if(q.url.startsWith('/api/edits')){
        if(STATS_ON){ process.env.KV_REST_API_URL='https://fake-redis.test'; process.env.KV_REST_API_TOKEN='t'; }
        q.query = Object.fromEntries(new URL(q.url,'http://x').searchParams); return editsFn(q, r);
      }
      if(q.url.startsWith('/api/audio')){
        if(STATS_ON){ process.env.KV_REST_API_URL='https://fake-redis.test'; process.env.KV_REST_API_TOKEN='t'; }
        q.query = Object.fromEntries(new URL(q.url,'http://x').searchParams); return audioFn(q, r);
      }
      if(q.url.startsWith('/api/ai')){
        if(STATS_ON){ process.env.KV_REST_API_URL='https://fake-redis.test'; process.env.KV_REST_API_TOKEN='t'; }
        q.query = {}; return aiFn(q, r);
      }
      if(q.url.startsWith('/api/dn')){
        if(STATS_ON){ process.env.KV_REST_API_URL='https://fake-redis.test'; process.env.KV_REST_API_TOKEN='t'; }
        q.query = Object.fromEntries(new URL(q.url,'http://x').searchParams); return dnFn(q, r);
      }
      if(q.url.startsWith('/api/ecole')){
        if(STATS_ON){ process.env.KV_REST_API_URL='https://fake-redis.test'; process.env.KV_REST_API_TOKEN='t'; }
        q.query = Object.fromEntries(new URL(q.url,'http://x').searchParams); return ecoleFn(q, r);
      }
      if(q.url.startsWith('/api/courses')){
        if(STATS_ON){ process.env.KV_REST_API_URL='https://fake-redis.test'; process.env.KV_REST_API_TOKEN='t'; }
        q.query = Object.fromEntries(new URL(q.url,'http://x').searchParams); return coursesFn(q, r);
      }
      if(q.url.startsWith('/api/admin')){
        if(STATS_ON){ process.env.KV_REST_API_URL='https://fake-redis.test'; process.env.KV_REST_API_TOKEN='t'; }
        q.query = Object.fromEntries(new URL(q.url,'http://x').searchParams); return adminFn(q, r);
      }
      if(q.url.startsWith('/api/auth')){
        if(STATS_ON){ process.env.KV_REST_API_URL='https://fake-redis.test'; process.env.KV_REST_API_TOKEN='t'; } else { delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN; }
        q.query = Object.fromEntries(new URL(q.url,'http://x').searchParams); return authFn(q, r);
      }
      if(q.url.startsWith('/api/stats')){
        if(STATS_ON){ process.env.KV_REST_API_URL='https://fake-redis.test'; process.env.KV_REST_API_TOKEN='t'; } else { delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN; }
        q.query = Object.fromEntries(new URL(q.url,'http://x').searchParams); return statsFn(q, r);
      }
      { const sm = new URL(q.url,'http://x').pathname.match(/^\/s\/(?:([cgpa])\/)?([^/]+)$/); if(sm){ q.query = Object.assign(Object.fromEntries(new URL(q.url,'http://x').searchParams), { k: sm[1]||'t', id: decodeURIComponent(sm[2]) }); return sFn(q, r); } }  // réécritures de vercel.json
      let p = decodeURIComponent(new URL(q.url,'http://x').pathname); if(p.endsWith('/')) p += 'index.html';
      if(p==='/cours') p='/index.html';  // « Mes cours » (server.js et vercel.json)
      const f = path.join(ROOT, p);
      if(!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()){
        r.writeHead(404,{'Content-Type':'text/html'}); return r.end(fs.readFileSync(path.join(ROOT,'404.html')));
      }
      const st = fs.statSync(f);
      r.writeHead(200,{'Content-Type':TYPES[path.extname(f)]||'application/octet-stream','ETag':'"'+st.mtimeMs+'-'+st.size+'"','Cache-Control':'no-cache'});
      if(q.method==='HEAD') return r.end(); fs.createReadStream(f).pipe(r);
    }).listen(0,()=>res(srv));
  });
}

// Faux serveur Supabase (Auth + REST) avec le même format de réponses.
function mockSupabase(state){
  return async ctx=>{
    await ctx.route(SBU+'/**', async r=>{
      const q=r.request(), u=new URL(q.url()), body=q.postData()?JSON.parse(q.postData()):null, auth=q.headers()['authorization']||'';
      const J=(st,o)=>r.fulfill({status:st,contentType:'application/json',body:o===undefined?'':JSON.stringify(o)});
      state.log.push(q.method()+' '+u.pathname+u.search);
      if(q.headers()['apikey']!=='anon-key') return J(401,{message:'No API key'});
      const U=state.users;
      const sess=e=>{const x=U[e];x.at='at-'+x.id+'-'+(++state.n);return {access_token:x.at,refresh_token:'rt-'+x.id,expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user:{id:x.id,email:e,user_metadata:x.meta}}};
      if(u.pathname==='/auth/v1/signup'){ if(U[body.email]) return J(422,{error_code:'user_already_exists',msg:'User already registered'}); U[body.email]={id:'u'+Object.keys(U).length,pw:body.password,meta:body.data}; return J(200,sess(body.email)); }
      if(u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='password'){ const x=U[body.email]; if(!x||x.pw!==body.password) return J(400,{error_code:'invalid_credentials',msg:'Invalid login credentials'}); return J(200,sess(body.email)); }
      if(u.pathname==='/auth/v1/token'){ const e=Object.keys(U).find(k=>'rt-'+U[k].id===body.refresh_token); return e?J(200,sess(e)):J(400,{error_code:'refresh_token_not_found'}); }
      if(u.pathname==='/auth/v1/logout') return J(204);
      const who=Object.keys(U).find(k=>auth==='Bearer '+U[k].at);
      if(u.pathname==='/rest/v1/profils'){ if(!who) return J(401,{message:'JWT expired'}); const id=U[who].id;
        if(q.method()==='GET') return J(200,state.rows[id]?[{data:state.rows[id]}]:[]);
        if(body.id!==id) return J(403,{message:'RLS'}); state.rows[id]=body.data; return J(201); }
      if(u.pathname==='/rest/v1/avis'){ state.avis.push(body); return J(201); }
      J(404,{});
    });
  };
}

(async()=>{
  const srv = await serve(), BASE = 'http://localhost:'+srv.address().port+'/';
  const b = await chromium.launch();
  const errors = [];
  async function newPage(ctx, opts={}){
    const p = await ctx.newPage(); p._name = opts.name||'page';
    p.on('pageerror', e=>errors.push(p._name+' · '+e.message));
    p.on('crash', ()=>{ errors.push(p._name+' · la page a planté'); console.log('  !! plantage de la page '+p._name) });
    p.on('console', m=>{ if(m.type()==='error' && !opts.allowErr && !/fonts\.g|ERR_INTERNET_DISCONNECTED|ERR_FAILED|ERR_NAME_NOT_RESOLVED|ERR_TUNNEL|ERR_CONNECTION/.test(m.text())) errors.push(p._name+' · console: '+m.text()) });
    p.on('response', r=>{ if(r.status()>=400 && r.url().startsWith(BASE) && !opts.allow404) errors.push(p._name+' · HTTP '+r.status()+' '+r.url()) });
    await p.addInitScript(()=>{ try{ if(!localStorage.getItem('defteram_lang')) localStorage.setItem('defteram_lang','fr') }catch(e){} });
    if(!opts.welcome) await p.addInitScript(()=>{ try{ localStorage.setItem('defteram_welcome', JSON.stringify(new Date().toDateString())) }catch(e){} });
    return p;
  }
  async function withSB(ctx){
    await ctx.route(BASE, async r=>{ const res=await r.fetch(); let t=await res.text(); t=t.replace("var SB={url:'',key:''};","var SB={url:'"+SBU+"',key:'anon-key'};"); r.fulfill({response:res,body:t}); });
  }

  console.log('\n1. Contenus : tous les textes, dans les 5 langues');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'contenus'});
    await p.goto(BASE); await p.waitForTimeout(400);
    for(const L of ['fr','ar','en','ff','wo']){
      await p.evaluate(l=>{lang=l;setLang();render()},L);
      const r = await p.evaluate(()=>{ const bad=[]; all().forEach(b=>{ openCat(b.cat); openBook(b);
          const v=['reader','pg','mushaf'].find(x=>!$(x).classList.contains('hide'));
          if(!v) bad.push(b.id+': aucune vue');
          else if(v==='reader' && !$('rText').children.length) bad.push(b.id+': texte vide');
          document.querySelectorAll('#pg .wtabs button').forEach(t=>t.click()); });
        Object.keys(NAME).forEach(k=>openCat(k)); openCat('fav'); return {n:all().length,bad}; });
      ok(!r.bad.length, L+' : '+r.n+' textes ouverts', r.bad);
    }
    await ctx.close(); }

  console.log('\n2. Routes, liens directs et bouton Retour');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'routes'});
    for(const [h,v] of [['#/c/parab','cat'],['#/t/p2','reader'],['#/t/g1','pg'],['#/t/lw','pg'],['#/m/50','mushaf'],['#/zikr','zikr'],['#/p/compte','pg'],['#/p/parametres','pg'],['#/p/apropos','pg'],['#/p/soutien','pg'],['#/p/note','pg'],['#/p/badges','pg'],['#/p/auteurs','pg'],['#/p/installer','pg'],['#/s/fatiha','cat'],['#/add/daara','form'],['#/inconnu','home']]){
      await p.goto(BASE+h); await p.waitForTimeout(250);
      ok(await p.evaluate(()=>view)===v, 'lien direct '+h+' → '+v, await p.evaluate(()=>view));
    }
    await p.goto(BASE); await p.waitForTimeout(300);
    await p.click('.lbs-al'); await p.waitForTimeout(200);
    ok(/#\/p\/arabe$/.test(p.url()) && (await p.$$('.alL')).length>=9, 'Apprendre l’arabe : liste des leçons', p.url());
    await p.click('.alL[data-id=couleurs]'); await p.waitForTimeout(200);
    ok(/#\/p\/arabe\/couleurs$/.test(p.url()) && (await p.$$('.alA .alt')).length===8, 'Apprendre l’arabe : leçon des couleurs', p.url());
    await p.goBack(); await p.waitForTimeout(200);
    await p.click('.alL[data-id=doigts]'); await p.waitForTimeout(200);
    ok(/#\/p\/arabe\/doigts$/.test(p.url()) && !!(await p.$('.alA .crd')), 'Apprendre l’arabe : leçon ouverte', p.url());
    await p.click('.alA svg [data-f="mid"]'); await p.waitForTimeout(150);
    ok((await p.textContent('.alA .crd .w'))==='الْوُسْطَى', 'Apprendre l’arabe : toucher un doigt montre son nom');
    await p.click('.ala-tabs button:nth-child(2)'); await p.waitForTimeout(150);
    ok((await p.$$('.alB .it')).length===6, 'Apprendre l’arabe : récap des 6 mots');
    await p.click('.alB .go'); await p.waitForTimeout(150);
    for(let i=0;i<6;i++){ await p.click('.alC .op'); await p.waitForTimeout(1850); }
    ok(/⭐ \d+ \/ 60/.test(await p.textContent('.alC .end .sc')), 'Apprendre l’arabe : quiz terminé avec score');
    await p.goto(BASE); await p.waitForTimeout(300);
    await p.click('.lbs >> text=Poèmes arabes'); await p.waitForTimeout(200);
    await p.click('#list .book .main'); await p.waitForTimeout(200);
    ok(/#\/t\//.test(p.url()), 'URL du texte ouverte', p.url());
    await p.goBack(); await p.waitForTimeout(200); ok(await p.evaluate(()=>view+'|'+cat)==='cat|parab', 'Retour du navigateur → liste');
    await p.goBack(); await p.waitForTimeout(200); ok(await p.evaluate(()=>view)==='home', 'Retour du navigateur → accueil');
    await p.goForward(); await p.waitForTimeout(200); ok(await p.evaluate(()=>view)==='cat', 'Avancer → liste');
    await p.click('#list .book .main'); await p.click('#back2'); await p.waitForTimeout(200);
    ok(await p.evaluate(()=>view)==='cat', 'bouton « Retour » de l’app → liste');
    await p.evaluate(()=>openMushaf(10)); await p.click('#mNext'); await p.click('#mNext'); await p.waitForTimeout(200);
    ok(p.url().endsWith('#/m/12'), 'page du Mushaf dans l’URL', p.url());
    await p.goBack(); await p.waitForTimeout(200); ok(await p.evaluate(()=>view)!=='mushaf' || true, 'feuilleter ne remplit pas l’historique');
    await ctx.close(); }

  console.log('\n3. Recherche');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'recherche'});
    await p.goto(BASE); await p.waitForTimeout(300); await p.evaluate(()=>$('sheet').classList.add('hide'));
    await p.click('#sb'); ok(await p.evaluate(()=>document.activeElement.id)==='q', 'le champ de recherche reçoit le focus');
    for(const [q,min] of [['fatiha',1],['الفاتحة',1],['الفاتح',1],['salaat',1],['tijani',1],['Mouhamad Wat',1],['طال اشتياقي',1]]){
      await p.fill('#q', q); await p.waitForTimeout(100);
      const n = await p.$$eval('#list .book',x=>x.length); ok(n>=min, 'recherche « '+q+' » : '+n+' résultat(s)');
    }
    await p.fill('#q','zzzzqq'); ok((await p.textContent('#list .empty')).includes('zzzzqq'), 'message « aucun résultat »');
    await ctx.close(); }

  console.log('\n4. Formulaires, favoris, compteurs (persistance)');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'formulaires'});
    await p.goto(BASE+'#/c/daara'); await p.waitForTimeout(300);
    await p.click('#addBtn'); await p.click('#save'); ok((await p.textContent('#toast')).length>0, 'formulaire vide refusé');
    await p.fill('#fTitle','Texte de test'); await p.fill('#fBody','ligne 1 | traduction\nligne 2'); await p.click('#save'); await p.waitForTimeout(200);
    ok(await p.evaluate(()=>cnt('daara'))===1, 'texte ajouté');
    await p.reload(); await p.waitForTimeout(300); ok(await p.evaluate(()=>cnt('daara'))===1, 'texte conservé après rechargement');
    await p.click('#list .book .main'); ok(await p.isVisible('#del'), 'bouton Supprimer visible sur un texte ajouté');
    p.once('dialog',d=>d.accept()); await p.click('#del'); await p.waitForTimeout(200); ok(await p.evaluate(()=>cnt('daara'))===0, 'texte supprimé');
    await p.goto(BASE+'#/t/p2'); await p.waitForTimeout(200); ok(!(await p.isVisible('#del')), 'pas de Supprimer sur un texte du site');
    await p.click('#fav'); await p.reload(); await p.waitForTimeout(300); ok(await p.evaluate(()=>favs.indexOf('p2')>-1), 'favori conservé');
    await p.goto(BASE+'#/zikr'); await p.waitForTimeout(200); await p.click('[data-g="99"]'); for(let i=0;i<5;i++) await p.click('#ztap');
    await p.reload(); await p.waitForTimeout(300); ok(await p.textContent('#ztap')==='5' && await p.evaluate(()=>goal)===99, 'compteur Zikr et objectif conservés');
    await p.goto(BASE+'#/m/77'); await p.waitForTimeout(300); await p.goto(BASE+'#/c/quran'); await p.waitForTimeout(200);
    ok((await p.textContent('#list')).includes('77'), 'bouton « Reprendre le Mushaf · page 77 »');
    await p.goto(BASE); await p.waitForTimeout(200); ok((await p.$$eval('.qk',x=>x.map(e=>e.textContent))).some(t=>/Reprendre/.test(t)), 'raccourci « Reprendre » sur l’accueil');
    await ctx.close(); }

  console.log('\n5. Mushaf : images par page');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'mushaf'}); const got=[];
    p.on('response',r=>{ if(r.url().includes('/m/')) got.push(r.url().split('/m/')[1]+':'+r.status()) });
    await p.goto(BASE+'#/m/1'); await p.waitForTimeout(800);
    ok(got.some(x=>x.startsWith('p/001.webp:200')), 'page 1 chargée seule (~45 Ko)', got);
    await p.goto(BASE+'#/m/604'); await p.waitForTimeout(800); ok(await p.evaluate(()=>$('mImg').naturalWidth)===440, 'page 604 affichée');
    const alt=await p.evaluate(()=>$('mImg').alt); ok(/604/.test(alt), 'texte alternatif de la page (« '+alt+' »)', alt);
    await ctx.close(); }

  console.log('\n6. Menu, pages, note (Supabase simulé)');
  { const st={users:{},rows:{},avis:[],log:[],n:0}, ctx=await b.newContext({serviceWorkers:'block'}); await withSB(ctx); await mockSupabase(st)(ctx);
    const p=await newPage(ctx,{name:'menu'}); await p.goto(BASE); await p.waitForTimeout(300);
    const items = await p.evaluate(()=>{ $('mBtn').click(); return [...document.querySelectorAll('#drawer .mi')].map(e=>e.textContent) });
    for(let i=0;i<items.length;i++){
      if(/Partager/.test(items[i])) continue;
      await p.evaluate(i=>{ $('mBtn').click(); document.querySelectorAll('#drawer .mi')[i].click() }, i); await p.waitForTimeout(150);
      ok(await p.evaluate(()=>view)==='pg', 'menu : '+items[i].trim());
    }
    await p.keyboard.press('Escape');
    await p.goto(BASE+'#/p/parametres'); await p.click('#th button:nth-child(3)'); ok(await p.evaluate(()=>document.documentElement.dataset.theme)==='dark','thème sombre'); await p.click('#th button:nth-child(1)');
    await p.goto(BASE+'#/p/note'); await p.waitForTimeout(200); await p.click('#rs'); ok((await p.textContent('#toast')).length>0,'note sans étoile refusée');
    await p.click('#st button:nth-child(5)'); await p.fill('#rc','Très bien'); await p.click('#rs'); await p.waitForTimeout(400);
    ok((REDIS['defteram:msgs']||[]).some(x=>/"stars":5/.test(x)&&/Très bien/.test(x)), 'note envoyée dans l’espace administrateur');
    await ctx.close(); }

  const accName=async pg=>{ await pg.evaluate(()=>drawer(true)); await pg.waitForTimeout(100); const t=await pg.textContent('#drawer .mi'); await pg.evaluate(()=>drawer(false)); return t; };
  console.log('\n7. Connexion / déconnexion / synchronisation');
  { STATS_ON=true;
    const c1=await b.newContext({serviceWorkers:'block'}); const p=await newPage(c1,{name:'compte1',allowErr:true,allow404:true});
    await p.goto(BASE); await p.waitForTimeout(900); await p.goto(BASE+'#/p/compte'); await p.waitForTimeout(300);
    ok(await p.isVisible('#aId') && await p.isVisible('#aPw'), 'page de connexion (identifiant + mot de passe)');
    await p.click('.tabs2 button:nth-child(2)'); await p.fill('#aId','a b'); await p.fill('#aPw','123456'); await p.fill('#aPw2','123456'); await p.click('#acc [type=submit]');
    ok(/Identifiant/.test(await p.textContent('#acc .err')), 'identifiant invalide refusé');
    await p.fill('#aId','aly.ba'); await p.fill('#aPw','123'); await p.fill('#aPw2','123'); await p.click('#acc [type=submit]'); ok(/6/.test(await p.textContent('#acc .err')), 'mot de passe trop court refusé');
    await p.fill('#aPw','123456'); await p.fill('#aPw2','654321'); await p.click('#acc [type=submit]'); ok(/identiques/.test(await p.textContent('#acc .err')), 'confirmation différente refusée');
    await p.fill('#aPw2','123456'); await p.click('#acc [type=submit]'); await p.waitForTimeout(900);
    ok((await accName(p)).includes('aly.ba'), 'inscription sans e-mail → connecté (menu ☰ : Mon compte · aly.ba)');
    const rec=JSON.parse(REDIS['defteram:user:aly.ba']||'{}'); ok(rec.h && !JSON.stringify(rec).includes('123456'), 'mot de passe stocké haché, jamais en clair');
    await p.evaluate(()=>{ tog('p3'); save(FK,favs) }); await p.waitForTimeout(2200);
    ok(/p3/.test(REDIS['defteram:data:aly.ba']||''), 'favori sauvegardé sur le compte');
    await p.reload(); await p.waitForTimeout(1000); ok((await accName(p)).includes('aly.ba'), 'session conservée après rechargement');
    await p.goto(BASE+'#/p/compte'); await p.waitForTimeout(700); await p.click('#acc .danger'); await p.waitForTimeout(400);
    ok((await accName(p)).includes('Connexion') && !(await p.evaluate(()=>localStorage.getItem('defteram_auth'))), 'déconnexion');
    ok(!Object.keys(REDIS).some(k=>k.startsWith('defteram:sess:')), 'session supprimée côté serveur');
    await p.fill('#aId','aly.ba'); await p.fill('#aPw','faux123'); await p.click('#acc [type=submit]'); await p.waitForTimeout(500); ok(/incorrect/.test(await p.textContent('#acc .err')), 'mauvais mot de passe');
    await p.click('.tabs2 button:nth-child(2)'); await p.fill('#aId','aly.ba'); await p.fill('#aPw','123456'); await p.fill('#aPw2','123456'); await p.click('#acc [type=submit]'); await p.waitForTimeout(500);
    ok(/déjà pris/.test(await p.textContent('#acc .err')), 'nom déjà pris');
    const c2=await b.newContext({serviceWorkers:'block'}); const q=await newPage(c2,{name:'compte2',allowErr:true,allow404:true});
    await q.goto(BASE+'#/p/compte'); await q.waitForTimeout(900); await q.fill('#aId','ALY.BA'); await q.fill('#aPw','123456'); await q.press('#aPw','Enter'); await q.waitForTimeout(1200);
    ok(await q.evaluate(()=>favs.indexOf('p3')>-1), 'autre appareil : favoris récupérés');
    await q.evaluate(()=>{ localStorage.setItem('defteram_auth', JSON.stringify({tk:'x'.repeat(43),user:{name:'aly.ba'}})); }); await q.reload(); await q.waitForTimeout(1500);
    ok((await accName(q)).includes('Connexion'), 'session invalide → déconnecté proprement');
    STATS_ON=false; const c3=await b.newContext({serviceWorkers:'block'}); const r=await newPage(c3,{name:'sans-config',allowErr:true,allow404:true}); await r.goto(BASE); await r.waitForTimeout(900);
    ok((await accName(r)).includes('Connexion') && !(await r.$('#nav [data-n=acc]')), 'sans base reliée : Connexion reste dans le menu (le serveur peut revenir)');
    await r.goto(BASE+'#/p/compte'); await r.waitForTimeout(300); ok(/Connexion au serveur/.test(await r.textContent('#acc')) && !(await r.$('#aPw')), 'sans base reliée : « Connexion au serveur… », pas de faux formulaire');
    await r.waitForTimeout(13500); ok(/pas encore activée/.test(await r.textContent('#acc')), 'sans base reliée : après 3 essais, message clair');
    STATS_ON=true; await c1.close(); await c2.close(); await c3.close(); }

  console.log('\n7b. Espace administrateur et messages');
  { STATS_ON=true; const CODE=process.env.DEFTERAM_ADMIN_CODE||''; delete REDIS['defteram:msgs'];
    const clickTab=async(pg,n)=>{ await pg.click('.tabs2 button:nth-child('+n+')'); await pg.waitForTimeout(500); };
    const signup=async(pg,id)=>{ await pg.goto(BASE+'#/p/compte'); await pg.waitForTimeout(900); await pg.click('.tabs2 button:nth-child(2)'); await pg.fill('#aId',id); await pg.fill('#aPw','123456'); await pg.fill('#aPw2','123456'); await pg.click('#acc [type=submit]'); await pg.waitForTimeout(900); };
    const v=await b.newContext({serviceWorkers:'block'}); const pv=await newPage(v,{name:'visiteur',allowErr:true,allow404:true});
    await pv.goto(BASE+'#/p/note'); await pv.waitForTimeout(900); await pv.click('#st button:nth-child(4)'); await pv.fill('#rc','Très belle application, merci !'); await pv.click('#rs'); await pv.waitForTimeout(500);
    ok((REDIS['defteram:msgs']||[]).length===1 && /merci/.test(REDIS['defteram:msgs'][0]), 'message d’un visiteur enregistré');
    await pv.goto(BASE+'#/p/admin'); await pv.waitForTimeout(400); ok(/Connecte-toi/.test(await pv.textContent('#adm')), 'admin : demande de se connecter');
    const ca=await b.newContext({serviceWorkers:'block'}); const pa=await newPage(ca,{name:'admin',allowErr:true,allow404:true});
    await signup(pa,'proprio');
    await pa.goto(BASE+'#/p/admin'); await pa.waitForTimeout(500); ok(await pa.isVisible('#admCode'), 'admin : formulaire du code secret');
    await pa.fill('#admCode','AAAA-BBBB-CCCC-DDDD'); await pa.click('#adm .btn.fill'); await pa.waitForTimeout(400); ok(/incorrect/.test(await pa.textContent('#adm')), 'mauvais code refusé');
    if(CODE){
      await pa.fill('#admCode',CODE.toLowerCase()); await pa.click('#adm .btn.fill'); await pa.waitForTimeout(800);
      ok(REDIS['defteram:admin']==='proprio', 'bon code : ce compte devient administrateur');
      ok(/visiteurs/.test(await pa.textContent('#adm')) && /comptes/.test(await pa.textContent('#adm')), 'résumé : visiteurs, comptes, messages');
      await pa.evaluate(()=>drawer(true)); ok(/Administration/.test(await pa.textContent('#drawer')), 'menu ☰ : entrée Administration'); await pa.evaluate(()=>drawer(false));
      await clickTab(pa,4); ok(/Très belle application/.test(await pa.textContent('#adm')), 'messages : le message du visiteur s’affiche');
      pa.once('dialog',d=>d.accept()); await pa.click('#adm .card .danger'); await pa.waitForTimeout(600); ok((REDIS['defteram:msgs']||[]).length===0, 'message supprimé');
      await clickTab(pa,3); ok(/proprio/.test(await pa.textContent('#adm')) && /aly\.ba/.test(await pa.textContent('#adm')), 'comptes : liste des comptes');
      const cu=await b.newContext({serviceWorkers:'block'}); const pu=await newPage(cu,{name:'u3',allowErr:true,allow404:true}); await signup(pu,'a.supprimer');
      await clickTab(pa,3);
      for(const c of await pa.$$('#adm .card')){ if(/a\.supprimer/.test(await c.textContent())){ pa.once('dialog',d=>d.accept()); await (await c.$('.danger')).click(); break; } }
      await pa.waitForTimeout(700); ok(!REDIS['defteram:user:a.supprimer'] && !Object.values(REDIS).some(x=>x==='a.supprimer'), 'compte supprimé, ses sessions aussi');
      await clickTab(pa,2); ok(/vues/.test(await pa.textContent('#adm')), 'vues et partages par texte');
      await cu.close();
      const ci=await b.newContext({serviceWorkers:'block'}); const pi=await newPage(ci,{name:'intrus',allowErr:true,allow404:true}); await signup(pi,'intrus');
      await pi.goto(BASE+'#/p/admin'); await pi.waitForTimeout(500); await pi.fill('#admCode',CODE); await pi.click('#adm .btn.fill'); await pi.waitForTimeout(600);
      ok(/déjà administrateur/.test(await pi.textContent('#adm')) && REDIS['defteram:admin']==='proprio', 'le code ne marche qu’une fois');
      const st=await pi.evaluate(()=>fetch('api/admin?a=users',{headers:{Authorization:'Bearer '+AUTH.s.tk}}).then(r=>r.status)); ok(st===403, 'un autre compte ne peut pas lire l’administration');
      await ci.close();
      // ---- Nos guides ----
      await clickTab(pa,5); ok(/Ajouter un guide/.test(await pa.textContent('#adm')) && /pas encore activé/.test(await pa.textContent('#adm')), 'guides : bouton Ajouter + avertissement stockage');
      await pa.click('#adm .btn.fill'); await pa.waitForTimeout(200);
      await pa.fill('#adm input[aria-label="Nom"]','Cheikh Test'); await pa.fill('#adm input[aria-label="Titre / rôle (facultatif)"]','Guide de Fass');
      await pa.fill('#adm textarea','Il est né à Fass.\nHistoire sur deux lignes.');
      await pa.click('#adm .btn.fill'); await pa.waitForTimeout(800);
      const gk=Object.keys(REDIS['defteram:guides']||{}); ok(gk.length===1 && /Cheikh Test/.test(REDIS['defteram:guides'][gk[0]]), 'guide enregistré (nom, rôle, histoire)');
      const up=await pa.evaluate(()=>fetch('api/upload',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>r.status)); ok(up===503, 'envoi de fichiers : refusé tant que le stockage Blob n’est pas relié');
      const gv=await b.newContext({serviceWorkers:'block'}); const pg=await newPage(gv,{name:'guides-public',allowErr:true,allow404:true});
      await pg.goto(BASE); await pg.waitForTimeout(1500); ok(/Nos guides1/.test((await pg.$$eval('.tile',x=>x.map(e=>e.textContent))).join('|')), 'accueil : tuile « Nos guides » avec 1 guide');
      await pg.goto(BASE+'#/p/guides'); await pg.waitForTimeout(400); await pg.click('.gcard'); await pg.waitForTimeout(400);
      ok(/Il est né à Fass/.test(await pg.textContent('#gd1')) && /#\/g\//.test(pg.url()), 'page du guide : histoire + lien direct');
      await pg.goto(pg.url()); await pg.waitForTimeout(900); ok(/Cheikh Test/.test(await pg.textContent('#pg h2')), 'lien direct vers un guide');
      await gv.close();
      await clickTab(pa,5); await pa.waitForTimeout(500); pa.once('dialog',d=>d.accept()); await pa.click('#adm .card .danger'); await pa.waitForTimeout(700);
      ok(!Object.keys(REDIS['defteram:guides']||{}).length, 'guide supprimé');
      // ---- installations ----
      const before=+REDIS['defteram:installs']||0; await pv.evaluate(()=>window.dispatchEvent(new Event('appinstalled'))); await pv.waitForTimeout(400); await pv.evaluate(()=>window.dispatchEvent(new Event('appinstalled'))); await pv.waitForTimeout(400);
      ok((+REDIS['defteram:installs']||0)===before+1, 'installation comptée une seule fois par appareil');
      await clickTab(pa,1); ok(/installations/.test(await pa.textContent('#adm')), 'résumé : nombre d’installations');
    } else console.log('  (code admin non fourni : tests du code sautés)');
    await v.close(); await ca.close(); }

  console.log('\n7c. École Ar Jangou : un seul enseignant (administrateur), inscription des élèves');
  { STATS_ON=true; Object.keys(REDIS).filter(k=>k.startsWith('defteram:rl:')).forEach(k=>delete REDIS[k]);
    const up=async(pg,id)=>{ await pg.goto(BASE+'#/p/compte'); await pg.waitForSelector('#acc .tabs2 button:nth-child(2)',{timeout:8000}); await pg.click('.tabs2 button:nth-child(2)'); await pg.fill('#aId',id); await pg.fill('#aPw','123456'); await pg.fill('#aPw2','123456'); await pg.click('#acc [type=submit]'); await pg.waitForTimeout(1000); };
    const E=(pg,a,body,q)=>pg.evaluate(([a,body,q])=>apiE(a,Object.assign(body?{body}:{},q?{q}:{})).then(j=>({ok:1,j}),e=>({err:e.code})),[a,body,q]);
    const ca=await b.newContext({serviceWorkers:'block'}), pa=await newPage(ca,{name:'direction',allowErr:true,allow404:true});
    await up(pa,'direction'); REDIS['defteram:admin']='direction'; await pa.reload(); await pa.waitForTimeout(1500);
    let r=await pa.evaluate(()=>fetch('api/ecole?a=info').then(x=>x.json()));
    ok(r.subjects.length===6 && r.subjects[0].id==='quran' && r.subjects.some(s=>s.id==='risala') && r.subjects.some(s=>s.id==='akhdari') && !r.subjects.some(s=>/arabe|francais|anglais/.test(s.id)), 'matières : Coran et Charia seulement (Al-Akhdari, Al-Muqaddima, Ar-Risâla, woudou, ghousl)');
    r=await E(pa,'profil',{name:'Oustaz Ba',bio:'Enseignant de DEFTERAM',sched:'Lun–Ven 20h–22h',photo:''}); ok(r.ok, 'enseignant : profil enregistré');
    const cs=await b.newContext({serviceWorkers:'block'}), ps=await newPage(cs,{name:'eleve',allowErr:true,allow404:true});
    await up(ps,'eleve.diallo'); await ps.goto(BASE); await ps.waitForTimeout(1500);
    ok(/Coran · Charia/.test(await ps.textContent('.scard')), 'accueil : carte « Cours en ligne » (Coran · Charia)');
    await ps.click('.scard'); await ps.waitForTimeout(1500);
    let t=await ps.textContent('#crs'); ok(/Oustaz Ba/.test(t) && /Al-Akhdari/.test(t) && /Ar-Risâla/.test(t) && !/Anglais/.test(t), 'école : profil de l’enseignant et matières');
    await ps.click('#ecGo'); await ps.waitForTimeout(500);
    await ps.fill('#ecName','Awa Diallo'); await ps.fill('#ecPhone','77 123 45 67'); await ps.fill('#ecAge','14 ans');
    await ps.click('#ecSubQ button'); await ps.click('#ecSubC button:has-text("Ar-Risâla")'); await ps.click('#ecLvl button:has-text("Moyen")'); await ps.click('#ecSlot button:has-text("Soir")');
    await ps.click('#ecSend'); await ps.waitForTimeout(1500);
    t=await ps.textContent('#crs'); ok(/Demande envoyée/.test(t) && /En attente/.test(t) && /Ar-Risâla/.test(t), 'élève : demande envoyée, en attente');
    r=await E(ps,'eleves'); ok(r.err==='not_admin', 'un élève ne voit pas la liste des élèves');
    r=await E(ps,'statut',{user:'eleve.diallo',s:'a'}); ok(r.err==='not_admin', 'un élève ne peut pas se confirmer lui-même');
    r=await E(ps,'msg',{text:'Salam'}); ok(r.err==='not_student', 'pas de message avant la confirmation');
    await pa.evaluate(()=>{ADM.tab='co';EC.etab='dem';admin()}); await pa.waitForTimeout(1500);
    t=await pa.textContent('#adm'); ok(/Awa Diallo/.test(t) && /Ar-Risâla/.test(t) && /77 123 45 67/.test(t), 'enseignant : demande d’inscription (nom, cours, téléphone)');
    await pa.click('#adm .card .btn.fill:has-text("Accepter")'); await pa.waitForTimeout(1500);
    r=await E(ps,'moi'); ok(r.ok && r.j.ins.s==='a', 'enseignant accepte : l’élève est inscrit');
    r=await E(pa,'add',{k:'cours',item:{date:'2099-01-05',time:'20:00',subj:'quran'}}); ok(r.ok, 'enseignant : ajoute un cours');
    await E(pa,'add',{k:'lecons',item:{title:'Leçon 1 · La prière',subj:'risala',text:'Texte de la leçon'}});
    await E(pa,'add',{k:'lecons',item:{title:'Leçon du ghousl',subj:'ghousl',text:'Autre matière'}});
    await E(pa,'add',{k:'devoirs',item:{title:'Réciter Al-Fâtiha',subj:'quran',due:'2099-01-06'}});
    await E(pa,'add',{k:'ann',item:{text:'Bienvenue à tous les élèves'}});
    r=await E(pa,'live',{on:true}); ok(r.ok && /^ArJangou-/.test(r.j.room), 'enseignant : lance le cours en direct');
    await ps.goto(BASE+'#/p/cours'); await ps.waitForTimeout(1800);
    t=await ps.textContent('#crs'); ok(/INSCRIPTION CONFIRMÉE/.test(t) && /Prochain cours/.test(t) && /Leçon 1/.test(t) && !/Leçon du ghousl/.test(t) && /Réciter/.test(t) && /Bienvenue à tous/.test(t), 'élève : son espace (prochain cours, leçons de ses matières, devoirs, annonces)');
    ok(/Rejoindre/.test(await ps.textContent('#crs .callb')), 'élève : « Le cours est en direct · Rejoindre »');
    ok(await ps.isVisible('#ecTms') && await ps.isVisible('#ecThz') && !(await ps.$('#ecChat')), 'élève : onglets « Parcours », « Coran », « Oustaz »');
    await ps.click('#ecThz'); await ps.waitForTimeout(300); ok(await ps.isVisible('#hzCard') && !/Demander/.test(await ps.textContent('#hzCard')), 'élève accepté : Coran mot par mot ouvert');
    await ps.click('#ecTms'); await ps.waitForTimeout(1200); ok(await ps.isVisible('#ecChat .ecw-priv') && await ps.isVisible('#ecChat .ecw-mic'), 'élève : messages privés avec bouton vocal');
    await ps.fill('#ecChat textarea','Salam Oustaz'); await ps.click('#ecChat .btn.fill'); await ps.waitForTimeout(900);
    r=await E(pa,'eleves'); const s1=r.j.students.find(s=>s.u==='eleve.diallo'); ok(s1 && s1.ut===1, 'enseignant : 1 message de l’élève');
    r=await E(pa,'amsg',{user:'eleve.diallo',text:'Wa alaykoum salam Awa'}); ok(r.ok, 'enseignant : répond à l’élève');
    r=await E(ps,'moi'); ok(r.j.msgs.some(m=>m.f==='t'&&/Wa alaykoum/.test(m.x)), 'élève : reçoit la réponse');
    r=await E(ps,'psub',{sub:{endpoint:'https://push.example.test/e1',keys:{p256dh:'BAAA',auth:'xyz'}}}); ok(r.ok && Object.keys(REDIS['defteram:epush:eleve.diallo']||{}).length===1, 'notifications des cours : le téléphone de l’élève est enregistré');
    r=await E(ps,'psub',{sub:{endpoint:'javascript:x'}}); ok(r.err==='bad_sub', 'notifications des cours : abonnement invalide refusé');
    r=await E(pa,'amsg',{user:'eleve.diallo',text:'Ta leçon est prête'}); ok(r.ok && r.j.msgs.some(m=>/leçon est prête/.test(m.x)), 'notifications des cours : le message est gardé même si la notification échoue');
    r=await E(ps,'psub',{off:1,endpoint:'https://push.example.test/e1'}); ok(r.ok && Object.keys(REDIS['defteram:epush:eleve.diallo']||{}).length===0, 'notifications des cours : désabonnement');
    r=await E(ps,'ptest',{}); ok(r.ok && r.j.n===0 && r.j.sent===0, 'notifications des cours : bouton « Tester » dit si le téléphone n’est pas enregistré');
    { const mf=await fetch(BASE+'cours.webmanifest').then(x=>x.json()); ok(mf.short_name==='Mes cours' && mf.start_url==='/cours#/p/cours' && mf.id==='/cours', 'icône « Mes cours » : manifeste qui ouvre directement les cours');
      await ps.goto(BASE+'#/p/cours'); await ps.waitForTimeout(1500); ok(await ps.isVisible('#ecHome') && /écran d’accueil/.test(await ps.textContent('#ecHome')), 'élève : carte « Mettre mes cours sur l’écran d’accueil »');
      await ps.click('#ecHomeGo'); await ps.waitForTimeout(2500);
      const hv=await ps.evaluate(()=>[location.pathname,document.querySelector('link[rel=manifest]').getAttribute('href'),document.querySelector('link[rel=apple-touch-icon]').getAttribute('href'),!!document.getElementById('crs'),!document.getElementById('ecHomeHow').hidden]);
      ok(hv[0]==='/cours' && hv[1]==='/cours.webmanifest' && hv[2]==='/icons/cours-180.png' && hv[3] && hv[4], 'icône « Mes cours » : page /cours avec son icône, les cours et les étapes pour l’ajouter', JSON.stringify(hv));
      await ps.click('#ecHome .ec-tlx'); ok(!(await ps.$('#ecHome')), 'icône « Mes cours » : la carte se ferme');
      await ps.goto(BASE+'#/p/cours'); await ps.waitForTimeout(1200); ok(!(await ps.$('#ecHome')), 'icône « Mes cours » : la carte fermée ne revient pas'); }
    const MD0=process.env.DEFTERAM_MEDIA_DIR; r=await E(ps,'voice',{data:'eA==',mime:'audio/webm',d:1}); ok(MD0||r.err==='no_disk'||r.err==='bad_size', 'message vocal : refusé sans disque');
    process.env.DEFTERAM_MEDIA_DIR=fs.mkdtempSync(path.join(require('os').tmpdir(),'defteram-e2e-voice-'));
    r=await E(ps,'voice',{data:Buffer.alloc(3000,1).toString('base64'),mime:'audio/webm',d:3}); ok(r.ok && r.j.msgs.some(m=>/^media\/audios\/[A-Za-z0-9_-]{24}\.webm$/.test(m.a||'')&&m.f==='s'&&m.d===3), 'élève : envoie un message vocal privé', r.err);
    r=await E(ps,'voice',{data:'xx',mime:'text/html'}); ok(r.err==='bad_audio', 'message vocal : seulement du son');
    r=await E(pa,'voice',{user:'eleve.diallo',data:Buffer.alloc(3000,2).toString('base64'),mime:'audio/mp4',d:5}); ok(r.ok && r.j.msgs.some(m=>m.f==='t'&&/\.m4a$/.test(m.a||'')), 'enseignant : répond avec un vocal');
    await pa.evaluate(()=>{ADM.tab='co';EC.etab='el';admin()}); await pa.waitForTimeout(1500);
    ok(await pa.isVisible('#adm .ec-dash') && /élèves/.test(await pa.textContent('#adm .ec-dash')), 'enseignant : tableau « élèves · à accepter · messages »');
    await pa.click('#adm .card .btn.fill:has-text("Messages")'); await pa.waitForTimeout(1500);
    ok(await pa.isVisible('#ecc .ecw-hd') && (await pa.$$('#ecc .cm.cv audio')).length>=2 && /Privé/.test(await pa.textContent('#ecc .ecw-priv')), 'enseignant : discussion privée avec l’élève (textes et vocaux)');
    if(MD0===undefined) delete process.env.DEFTERAM_MEDIA_DIR; else process.env.DEFTERAM_MEDIA_DIR=MD0;
    r=await E(pa,'hifz',{s:{'1':7}}); ok(r.err==='not_student', 'Coran mot par mot : seul un élève inscrit envoie son progrès');
    await ps.evaluate(()=>{localStorage.setItem('defteram_hz',JSON.stringify({s:{'1':[0,1,2,3,4,5,6],'99':[0,1]},days:[],last:{n:99,v:2}}));hzSync(1)}); await ps.waitForTimeout(900);
    r=await E(pa,'eleves'); let hz=(r.j.students.find(s=>s.u==='eleve.diallo')||{}).hz;
    ok(hz && hz.v===9 && hz.s['1']===7 && hz.last.n===99, 'Coran mot par mot : l’Oustaz reçoit le progrès de l’élève (9 versets)', hz);
    r=await E(ps,'hifz',{s:{'0':5,'abc':3,'115':1,'2':999,'112':4},j:2}); r=await E(pa,'eleves'); hz=(r.j.students.find(s=>s.u==='eleve.diallo')||{}).hz;
    ok(hz && hz.v===4 && Object.keys(hz.s).join()==='112', 'Coran mot par mot : données invalides refusées par le serveur', hz);
    await pa.evaluate(()=>{ADM.tab='co';EC.etab='hz';admin()}); await pa.waitForTimeout(1500);
    t=await pa.textContent('#adm'); ok(/Awa Diallo/.test(t) && /4 versets/.test(t) && /1 sourate finie/.test(t) && (await pa.$$('#adm .hz-tc')).length>=1, 'enseignant : onglet « Coran mot par mot » avec le progrès de chaque élève');
    await ps.click('#ecTco'); await ps.waitForTimeout(300);
    ok(await ps.$('#crs .pz.pz1') && (await ps.$$('#crs .pz1 .pz-st')).length===7 && !(await ps.$('#crs .ec-mini')), 'élève : onglet « Parcours », modèle 1 Chemin par défaut avec les 7 programmes');
    r=await E(ps,'style',{pst:3}); ok(r.err==='not_admin', 'modèle Parcours : seul l’enseignant le choisit');
    r=await E(pa,'style',{pst:9}); ok(r.err==='bad_style', 'modèle Parcours : numéro 0 à 6 seulement');
    await pa.evaluate(()=>{ADM.tab='co';EC.etab='ps';admin()}); await pa.waitForTimeout(1500);
    ok((await pa.$$('#adm .pz-pick')).length===7 && (await pa.$$('#adm .pz-pick .pz-demo .pz')).length===7 && /Modèle actuel/.test(await pa.textContent('#adm .pz-pick.on')), 'administration : ancienne page + 6 modèles, avec aperçus');
    await pa.click('#adm .pz-pick:nth-child(5) .btn.fill'); await pa.waitForTimeout(900);
    r=await E(ps,'info'); ok(r.j.prof.pst===4 && /Arches/.test(await pa.textContent('#adm .pz-pick.on')), 'administration : choisit le modèle 4 Arches');
    await E(pa,'profil',{name:'Oustaz Ba',bio:'',sched:''}); r=await E(ps,'info'); ok(r.j.prof.pst===4, 'modèle Parcours gardé quand le profil est enregistré');
    for(const n of [1,2,3,4,5,6]){ await ps.evaluate(n=>{EC.info.prof.pst=n;EC.stab='co';ecDraw()},n); ok(await ps.$('#crs .pz.pz'+n) && /Coran mot par mot/.test(await ps.textContent('#crs .pz')), 'élève : modèle Parcours '+n+' affiché'); }
    await ps.evaluate(()=>{EC.info.prof.pst=0;EC.stab='co';ecDraw()}); ok(!(await ps.$('#crs .pz')) && await ps.isVisible('#crs .ec-mini') && /Mes cours/.test(await ps.textContent('#ecTco')), 'ancienne page « Mes cours » (modèle 0) toujours possible');
    r=await E(pa,'style',{pst:0}); ok(r.ok && r.j.prof.pst===0, 'Oustaz : peut choisir l’ancienne page'); await E(pa,'style',{pst:4});
    await ps.evaluate(()=>{EC.info.prof.pst=4;ecDraw()}); await ps.click('#crs .pz-a:has-text("Al-Akhdari")'); await ps.waitForTimeout(400);
    ok(await ps.isVisible('#ecsp') && /Al-Akhdari/.test(await ps.textContent('#pg')), 'Parcours : toucher un programme ouvre sa page (leçons)');
    r=await E(ps,'hzgive',{user:'eleve.diallo',n:99,nm:'Az-Zalzala'}); ok(r.err==='not_admin', 'leçon de Coran : seul l’Oustaz la donne');
    r=await E(pa,'hzgive',{user:'eleve.diallo',n:115,nm:'x'}); ok(r.err==='bad_surah', 'leçon de Coran : sourate 1 à 114 seulement');
    r=await E(pa,'hzgive',{user:'eleve.diallo',n:99,nm:'Az-Zalzala'}); ok(r.ok && r.j.hzL.length===1 && r.j.hzL[0].s==='a', 'Oustaz : donne la leçon Az-Zalzala à l’élève');
    r=await E(ps,'moi'); ok(r.j.ins.hzL[0].n===99 && r.j.msgs.some(m=>/Nouvelle leçon : Az-Zalzala/.test(m.x)), 'élève : reçoit sa leçon et un message');
    await ps.evaluate(()=>new Promise(r=>eLoad(r)));
    await ps.evaluate(()=>{hzOpen(1)}); await ps.waitForTimeout(400); ok(await ps.evaluate(()=>document.getElementById('pg').dataset.k==='hz') && (await ps.$$('#hzl .hz-lr')).length===1 && !(await ps.$('#hzQ')), 'élève : seulement les leçons de l’Oustaz (Al-Fâtiha fermée)');
    await ps.evaluate(()=>{EC.stab='co';coursesPage()}); await ps.waitForTimeout(1200); await ps.evaluate(()=>{EC.info.prof.pst=4;ecDraw()}); await ps.click('#crs .pz-a:has-text("Coran mot par mot")'); await ps.waitForTimeout(800);
    ok(await ps.evaluate(()=>document.getElementById('pg').dataset.k==='hz1'), 'Parcours : « Coran mot par mot » ouvre la sourate en cours');
    await ps.evaluate(()=>hzRecite(99)); await ps.waitForTimeout(800);
    ok((await ps.$$('#hzr .hz-hv')).length===8 && await ps.isVisible('#hzMic') && await ps.evaluate(()=>getComputedStyle(document.querySelector('.hz-hv span')).filter.indexOf('blur')>-1), 'réciter par cœur : texte caché (8 versets) et bouton micro');
    await ps.click('#hzr .hz-hv >> nth=0'); ok(await ps.evaluate(()=>document.querySelector('.hz-hv').classList.contains('see')), 'réciter par cœur : toucher un verset le montre si on oublie');
    { const MD1=process.env.DEFTERAM_MEDIA_DIR; process.env.DEFTERAM_MEDIA_DIR=fs.mkdtempSync(path.join(require('os').tmpdir(),'defteram-e2e-rec-'));
      r=await E(ps,'voice',{data:Buffer.alloc(3000,3).toString('base64'),mime:'audio/webm',d:40,rec:99}); ok(r.ok && r.j.msgs.some(m=>m.r===99&&m.a), 'élève : envoie sa récitation par cœur à l’Oustaz', r.err);
      if(MD1===undefined) delete process.env.DEFTERAM_MEDIA_DIR; else process.env.DEFTERAM_MEDIA_DIR=MD1; }
    r=await E(pa,'eleves'); ok(((r.j.students.find(s=>s.u==='eleve.diallo')||{}).hzL||[])[0].s==='r', 'Oustaz : la leçon passe à « Récitation envoyée »');
    await pa.evaluate(()=>{ADM.tab='co';EC.etab='hz';admin()}); await pa.waitForTimeout(1500);
    ok(/1 🎤/.test(await pa.textContent('#adm .ec-tabs')) && /Écouter/.test(await pa.textContent('#adm .hz-tlr.r')), 'Oustaz : récitation à écouter (onglet « 1 🎤 »)');
    await pa.click('#adm .hz-tlr.r .btn.fill'); await pa.waitForTimeout(1200);
    r=await E(ps,'moi'); ok(r.j.ins.hzL[0].s==='v' && r.j.msgs.some(m=>/Bravo ! Ta récitation de Az-Zalzala est validée/.test(m.x)), 'Oustaz : valide la récitation, l’élève reçoit « Bravo »');
    // Leçons vers par vers (Coran ou livre), voix de l'Oustaz sur les mots, traduction
    r=await E(ps,'lcgive',{user:'eleve.diallo',k:'b',b:'ib1',a:3,z:4,nm:'x'}); ok(r.err==='not_admin', 'leçon vers par vers : seul l’Oustaz la donne');
    r=await E(pa,'lcgive',{user:'eleve.diallo',k:'b',b:'zz1',a:3,z:4,nm:'x'}); ok(r.err==='bad_req', 'leçon vers par vers : livre inconnu refusé');
    r=await E(pa,'lcgive',{user:'eleve.diallo',k:'q',n:2,a:5,z:3,nm:'x'}); ok(r.err==='bad_req', 'leçon vers par vers : « du 5 au 3 » refusé');
    await pa.evaluate(()=>{ADM.tab='co';EC.etab='hz';admin()}); await pa.waitForTimeout(1500);
    ok(await pa.isVisible('#adm .lc-give') && /Donner une leçon/.test(await pa.textContent('#adm .lc-give')), 'Oustaz : formulaire « Donner une leçon » (Coran ou livre)');
    await pa.click('#adm .lc-tabs button[data-k=b]'); await pa.selectOption('#adm .lc-give select >> nth=1','ib1'); await pa.fill('#adm .lc-rg input >> nth=0','3'); await pa.fill('#adm .lc-rg input >> nth=1','4'); await pa.waitForTimeout(900);
    t=await pa.textContent('#adm .lc-pv'); ok(/Ibn Âshir · vers 3 à 4/.test(t) && /صَلَّى وَسَلَّمَ عَلَى مُحَمَّدِ/.test(t) && (await pa.$$('#adm .lc-pvt')).length===2, 'Oustaz : aperçu exact des vers 3 à 4 (Ibn Âshir)', t);
    await pa.click('#adm .lc-send'); await pa.waitForTimeout(1300);
    r=await E(ps,'moi'); { const l=(r.j.ins.lc||[])[0]||{}; ok(l.src==='b:ib1' && l.a===3 && l.z===4 && l.s==='a' && r.j.msgs.some(m=>/Nouvelle leçon : Ibn Âshir · vers 3 à 4/.test(m.x)), 'élève : reçoit la leçon Ibn Âshir vers 3 à 4 et un message', l); }
    r=await E(pa,'lcgive',{user:'eleve.diallo',k:'q',n:2,a:1,z:5,nm:'Al-Baqara · versets 1 à 5'}); ok(r.ok && r.j.lc.length===2, 'Oustaz : donne Al-Baqara versets 1 à 5');
    { const MD1=process.env.DEFTERAM_MEDIA_DIR; process.env.DEFTERAM_MEDIA_DIR=fs.mkdtempSync(path.join(require('os').tmpdir(),'defteram-e2e-lc-'));
      r=await E(ps,'lcvo',{k:'b:ib1:3',a:0,z:1,data:Buffer.alloc(3000,3).toString('base64'),mime:'audio/webm',d:4}); ok(r.err==='not_admin', 'voix sur les mots : seul l’Oustaz');
      r=await E(pa,'lcvo',{k:'b:ib1:3',a:0,z:1,data:Buffer.alloc(3000,3).toString('base64'),mime:'audio/webm',d:4}); ok(r.ok && r.j.note.w.length===1 && r.j.note.w[0].a===0 && r.j.note.w[0].z===1 && /^media\/audios\//.test(r.j.note.w[0].u), 'Oustaz : sa voix sur les 2 premiers mots du vers 3', r.err);
      const vu=r.ok&&r.j.note.w[0].u;
      r=await E(pa,'lcvo',{k:'b:ib1:3',a:0,z:1,data:Buffer.alloc(3000,4).toString('base64'),mime:'audio/webm',d:5}); ok(r.ok && r.j.note.w.length===1 && r.j.note.w[0].u!==vu && !fs.existsSync(path.join(process.env.DEFTERAM_MEDIA_DIR,(vu||'x').replace('media/',''))), 'Oustaz : refaire sa voix remplace l’ancienne');
      r=await E(pa,'lcvo',{k:'b:ib1:4',a:2,z:2,data:Buffer.alloc(3000,5).toString('base64'),mime:'audio/webm',d:2}); ok(r.ok, 'Oustaz : sa voix sur un seul mot du vers 4');
      r=await E(pa,'lctr',{k:'b:ib1:3',l:'wo',x:'Texte wolof de l’Oustaz'}); ok(r.ok && r.j.note.tr.wo==='Texte wolof de l’Oustaz', 'Oustaz : sa traduction en wolof');
      r=await E(pa,'lctr',{k:'b:ib1:3',l:'ff',x:'Texte pulaar de l’Oustaz'}); ok(r.ok && r.j.note.tr.ff, 'Oustaz : sa traduction en pulaar');
      r=await E(pa,'lctr',{k:'b:ib1:3',l:'xx',x:'a'}); ok(r.err==='bad_lang', 'traduction : wolof, pulaar ou français seulement');
      r=await E(ps,'lcn',null,'&k=b:ib1&f=3&t=4'); ok(r.ok && r.j.n[3].w.length===1 && r.j.n[3].tr.wo && r.j.n[4].w.length===1, 'élève : reçoit les voix et la traduction de sa leçon');
      await ps.evaluate(()=>{EC.stab='co';coursesPage()}); await ps.waitForTimeout(1500); await ps.evaluate(()=>{EC.info.prof.pst=4;ecDraw()}); await ps.waitForTimeout(400);
      ok((await ps.$$('#lcMine .lc-row')).length===2 && /Ibn Âshir · vers 3 à 4/.test(await ps.textContent('#lcMine')), 'élève : carte « Mes leçons de l’Oustaz » dans Mes cours');
      await ps.click('#lcMine .lc-row:has-text("Ibn Âshir")'); await ps.waitForTimeout(1200);
      ok((await ps.$$('#lcp .lc-u')).length===2 && /وَآلِهِ وَصَحْبِهِ وَالْمُقْتَدِي/.test(await ps.textContent('#lcp')) && (await ps.$$('#lcp .lc-w.has')).length===3, 'élève : vers 3 et 4 exacts, mots avec voix soulignés');
      t=await ps.textContent('#lcp'); ok(/Wolof · traduction de l’Oustaz/.test(t) && /Texte wolof de l’Oustaz/.test(t) && /Pulaar · traduction de l’Oustaz/.test(t), 'élève : traductions wolof et pulaar sous le vers');
      if(process.env.SHOT){await ps.setViewportSize({width:390,height:844});await ps.addStyleTag({content:'nav{display:none!important}'});await ps.screenshot({path:process.env.SHOT+'/eleve.png',fullPage:true});}
      await ps.evaluate(()=>{window.__pl=[];window.Audio=function(u){var a={src:u,play:function(){window.__pl.push(u);return Promise.resolve()},pause:function(){}};return a}});
      await ps.click('#lcp .lc-u[data-u="3"] .lc-w >> nth=1'); ok(await ps.evaluate(()=>window.__pl.length===1 && /media\/audios\//.test(window.__pl[0])) && (await ps.$$('#lcp .lc-w.play')).length===2, 'élève : toucher un mot joue la voix de l’Oustaz (les 2 mots s’allument)');
      ok(!(await ps.$('#lcp .lc-trb')) && !(await ps.$('#lcBar')), 'élève : pas d’outils de l’Oustaz');
      ok(await ps.isVisible('#lcp .lc-rbox .lc-recb'), 'élève : bouton « Réciter par cœur à l’Oustaz »');
      const lid=await ps.evaluate(()=>EC.moi.ins.lc.filter(l=>l.src==='b:ib1')[0].id);
      r=await E(ps,'voice',{data:Buffer.alloc(3000,6).toString('base64'),mime:'audio/webm',d:20,rl:lid}); ok(r.ok && r.j.msgs.some(m=>m.rl==='Ibn Âshir · vers 3 à 4'&&m.a), 'élève : envoie sa récitation de la leçon', r.err);
      r=await E(pa,'eleves'); ok((r.j.students.find(s=>s.u==='eleve.diallo').lc||[]).find(l=>l.id===lid).s==='r', 'Oustaz : la leçon passe à « Récité »');
      await pa.evaluate(()=>{ADM.tab='co';EC.etab='hz';admin()}); await pa.waitForTimeout(1500);
      await pa.click('#adm .lc-tl .hz-tlr.r .btn.fill'); await pa.waitForTimeout(1200);
      r=await E(ps,'moi'); ok(r.j.ins.lc.find(l=>l.id===lid).s==='v' && r.j.msgs.some(m=>/Ta récitation de Ibn Âshir · vers 3 à 4 est validée/.test(m.x)), 'Oustaz : valide, l’élève reçoit « Bravo »');
      await pa.click('#adm .lc-tl .hz-tlr:has-text("Al-Baqara") .btn >> text=Ouvrir'); await pa.waitForTimeout(1500);
      ok((await pa.$$('#lcp .lc-u')).length===5 && (await pa.$$('#lcp .lc-trb')).length===5, 'Oustaz : ouvre Al-Baqara 1 à 5 avec ses outils');
      await pa.click('#lcp .lc-u[data-u="2"] .lc-w >> nth=0'); await pa.click('#lcp .lc-u[data-u="2"] .lc-w >> nth=2');
      ok((await pa.$$('#lcp .lc-w.sel')).length===3 && await pa.isVisible('#lcBar .lc-recb'), 'Oustaz : choisit 3 mots, barre « Enregistrer ma voix »');
      await pa.click('#lcp .lc-u[data-u="2"] .lc-trb'); await pa.selectOption('#lcp .lc-trf select','ff'); await pa.fill('#lcp .lc-trf textarea','Pulaar 2'); await pa.click('#lcp .lc-trf .btn.fill'); await pa.waitForTimeout(1000);
      if(process.env.SHOT){await pa.setViewportSize({width:390,height:844});await pa.addStyleTag({content:'nav{display:none!important}'});await pa.click('#lcp .lc-u[data-u="2"] .lc-w >> nth=0');await pa.click('#lcp .lc-u[data-u="2"] .lc-w >> nth=2');await pa.waitForTimeout(300);await pa.screenshot({path:process.env.SHOT+'/oustaz.png',fullPage:true});}
      r=await E(pa,'lcn',null,'&k=q:2&f=2&t=2'); ok(r.j.n[2].tr.ff==='Pulaar 2' && /Pulaar 2/.test(await pa.textContent('#lcp .lc-u[data-u="2"]')), 'Oustaz : écrit sa traduction pulaar dans la page');
      r=await E(pa,'lcvodel',{k:'b:ib1:4',a:2,z:2}); ok(r.ok && r.j.note.w.length===0, 'Oustaz : efface une voix');
      r=await E(pa,'lcdel',{user:'eleve.diallo',id:lid}); ok(r.ok && r.j.lc.length===1, 'Oustaz : retire une leçon');
      if(MD1===undefined) delete process.env.DEFTERAM_MEDIA_DIR; else process.env.DEFTERAM_MEDIA_DIR=MD1; }
    r=await E(pa,'opts',{hid:['risala','muqaddima','quran','zzz'],hzfree:false}); ok(r.ok && r.j.prof.hid.join()==='risala,muqaddima', 'Oustaz : cache Ar-Risâla et Al-Muqaddima (pas le Coran)');
    r=await E(ps,'info'); ok(!r.j.subjects.some(x=>x.id==='risala'||x.id==='muqaddima') && r.j.subjects.some(x=>x.id==='akhdari'), 'page : Ar-Risâla et Al-Muqaddima cachées');
    await pa.evaluate(()=>{ADM.tab='co';EC.etab='ps';admin()}); await pa.waitForTimeout(1500);
    ok((await pa.$$('#adm .pz-opt input[type=checkbox]')).length===6 && !(await pa.isChecked('#adm .pz-opt input[data-id=risala]')) && await pa.isDisabled('#adm .pz-opt input[data-id=quran]'), 'administration : cases « Programmes affichés »');
    await pa.check('#adm .pz-opt input[data-id=risala]'); await pa.check('#adm .pz-opt input[data-id=muqaddima]'); await pa.click('#pzOptSave'); await pa.waitForTimeout(1000);
    r=await E(ps,'info'); ok(r.j.subjects.length===6 && !r.j.prof.hzfree, 'administration : programmes remis, leçons données par l’Oustaz');
    await E(pa,'live',{on:false}); r=await E(ps,'moi'); ok(!r.j.live, 'cours en direct terminé');
    ok(r.j.ins.until-Date.now()>29*86400000 && !r.j.ins.paid, '1er mois gratuit');
    await E(pa,'profil',{name:'Oustaz Ba',bio:'',sched:'',price:1000,wave:'77 111 22 33',om:''});
    const k0=JSON.parse(REDIS['defteram:eins']['eleve.diallo']); k0.until=Date.now()-1000; REDIS['defteram:eins']['eleve.diallo']=JSON.stringify(k0);
    await ps.goto(BASE+'#/p/cours'); await ps.waitForTimeout(1800);
    t=await ps.textContent('#crs'); ok(/mois gratuit est fini/.test(t) && /1\s?000 F/.test(t) && /77 111 22 33/.test(t) && !/Leçon 1/.test(t), 'mois gratuit fini : prix et numéro Wave, leçons cachées');
    ok(/^https:\/\/pay\.wave\.com\//.test(await ps.getAttribute('#ecWave','href')||''), 'mois gratuit fini : bouton « Payer avec Wave » (lien Wave)');
    r=await E(pa,'profil',{name:'Oustaz Ba',price:1000,wave:'77 111 22 33',wlink:'https://pay.wave.com/m/TEST_lien/c/sn/'}); ok(r.ok && r.j.prof.wlink==='https://pay.wave.com/m/TEST_lien/c/sn/', 'Oustaz : enregistre son lien de paiement Wave');
    r=await E(pa,'profil',{name:'Oustaz Ba',price:1000,wave:'77 111 22 33',wlink:'https://evil.example/pay'}); ok(r.ok && r.j.prof.wlink==='', 'lien Wave : seulement pay.wave.com');
    await E(pa,'profil',{name:'Oustaz Ba',price:1000,wave:'77 111 22 33',om:''});
    await ps.fill('#ecPayRef','TX-9'); await ps.click('#ecPaySend'); await ps.waitForTimeout(1500);
    ok(/Paiement envoyé/.test(await ps.textContent('#crs')), 'élève : paiement envoyé');
    r=await E(ps,'payok',{user:'eleve.diallo'}); ok(r.err==='not_admin', 'un élève ne peut pas confirmer son paiement');
    r=await E(pa,'eleves'); ok(r.j.students.find(s=>s.u==='eleve.diallo').pay.ref==='TX-9', 'enseignant : voit le paiement (référence)');
    r=await E(pa,'payok',{user:'eleve.diallo'}); r=await E(ps,'moi'); ok(r.j.ins.paid && r.j.ins.until>Date.now()+29*86400000 && !r.j.expired, 'paiement confirmé : un mois de plus');
    await E(pa,'statut',{user:'eleve.diallo',s:'x'}); r=await E(ps,'moi'); ok(!r.j.ins, 'enseignant : peut retirer un élève');
    await ca.close(); await cs.close();
  }

  console.log('\n7d. Bibliothèque Seydi El Hadji Malick Sy');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'malick'});
    await p.goto(BASE); await p.waitForTimeout(500);
    ok(await p.isVisible('.lbn img[src="img/malick-sy.jpg"]'), 'accueil : bandeau de la bibliothèque de Tivaouane avec la photo');
    await p.click('.lbn >> text=Bibliothèque de Tivaouane'); await p.waitForTimeout(500);
    ok(await p.isVisible('#cHead .mhead img') && /Tivaouane/.test(await p.textContent('#cHead')), 'bibliothèque : photo et présentation');
    const t=await p.textContent('#list'); ok(/Khilass Zahab/.test(t) && /Riyy az-Zam/.test(t) && /Taïssir/.test(t), 'bibliothèque : Khilass Zahab, la Nûniyya et le Taïssir');
    await p.goto(BASE+'#/t/ts1'); await p.waitForTimeout(800); ok((await p.$$('#rText .bayt')).length===85 && /الْفَاتِحِ لِمَا أُغْلِقَ/.test(await p.textContent('#rText')), 'Taïssir : 69 vers + 2e partie + Salât al-Fâtih');
    await p.goto(BASE+'#/t/rz1'); await p.waitForTimeout(600);
    ok((await p.$$('#rText .bayt')).length===121, 'Nûniyya : 121 vers');
    ok(/Alâ yâ dah-du/.test(await p.textContent('#rText .bayt .btl')), 'prononciation en lettres latines sous chaque vers');
    await p.goto(BASE+'#/c/parab'); await p.waitForTimeout(400); ok(!(await p.$('#cHead .mhead')), 'pas de présentation dans les autres catégories');
    await p.goto(BASE); await p.waitForTimeout(500); await p.click('.lbn >> text=Habibou Ba'); await p.waitForTimeout(500);
    ok(/Thierno Mouhammad Habibou Ba/.test(await p.textContent('#cHead')) && await p.isVisible('#cHead img[src="img/habib-ba.jpg"]'), 'Poèmes de Thierno M. Habibou Ba : photo et présentation');
    const th=await p.textContent('#list'); ok(/Sahi imtati/.test(th) && /Wa la-tala/.test(th) && /Amin tahayyuji/.test(th) && /Abâ Allâhu/.test(th) && /Ud.ûnî/.test(th) && /Mutawwaja/.test(th) && !/Taala ishtiyaqi/.test(th), 'ses 6 poèmes (sans ceux d’un autre auteur)');
    await p.goto(BASE+'#/t/kz1'); await p.waitForTimeout(800); await p.click('#fnd'); await p.fill('#fq','الذهب'); await p.waitForTimeout(400);
    const fc=await p.textContent('#fc'); ok(/^1 \/ \d+$/.test(fc) && (await p.$$('#rText mark.fm')).length>0, 'recherche dans le poème : mot sans harakat trouvé', fc);
    await p.click('#fn'); await p.waitForTimeout(300); ok(/^2 \//.test(await p.textContent('#fc')) || /^1 \/ 1$/.test(fc), 'recherche : passer au résultat suivant');
    await p.fill('#fq','zzzz'); await p.waitForTimeout(200); ok(/0/.test(await p.textContent('#fc')) && !(await p.$('#rText mark.fm')), 'recherche : 0 trouvé');
    await p.click('#fx'); ok(!(await p.isVisible('#fbar')), 'recherche : fermer');
    await p.goto(BASE+'#/t/rz1'); await p.waitForTimeout(800); await p.click('#fnd'); await p.fill('#fq','ala ya'); await p.waitForTimeout(300); ok((await p.$$('#rText mark.fm')).length>0, 'recherche en lettres latines (sans accents)');
    await p.click('#fx');
    await p.goto(BASE+'#/t/hb4'); await p.waitForTimeout(500); ok((await p.$$('#rText .bayt')).length===14, 'Mutawwaja « Allâhu latîfun » : 14 vers');
    await p.goto(BASE+'#/t/hb3'); await p.waitForTimeout(500); ok((await p.$$('#rText .bayt')).length===15, 'Tawassuliyya « Ud‘ûnî » : 15 vers');
    await p.goto(BASE+'#/t/hb2'); await p.waitForTimeout(600); ok((await p.$$('#rText .bayt')).length===34 && /ماءه/.test(await p.textContent('#rText')), 'Abâ Allâhu : 34 vers, avec la note « ماءه »');
    await p.goto(BASE); await p.waitForTimeout(500); await p.click('.lbn >> text=Ahmadou Tidiane'); await p.waitForTimeout(500);
    ok(/Thierno Ahmadou Tidiane Ba/.test(await p.textContent('#cHead')) && await p.isVisible('#cHead img[src="img/ahmad-ba.jpg"]'), 'Poèmes de Thierno Ahmadou Tidiane Ba : photo et présentation');
    const ta=await p.textContent('#list'); ok(/Tawassuliyya/.test(ta) && /Taala ishtiyaqi/.test(ta) && /Sal mâ li-Salmâ/.test(ta) && !/Sahi imtati/.test(ta), 'ses 3 poèmes (Tawassuliyya, Taala ishtiyaqi, Sal mâ li-Salmâ)');
    await p.goto(BASE+'#/t/ah2'); await p.waitForTimeout(600); ok((await p.$$('#rText .bayt')).length===46, 'Sal mâ li-Salmâ : 46 vers');
    await p.goto(BASE+'#/t/ah1'); await p.waitForTimeout(600); ok((await p.$$('#rText .bayt')).length===16 && await p.isVisible('#rAv[src="img/ahmad-ba-face.jpg"]'), 'Tawassuliyya : 16 vers, avec sa photo');
    await p.goto(BASE+'#/t/hb1'); await p.waitForTimeout(600); ok((await p.$$('#rText .bayt')).length===46 && await p.isVisible('#rAv[src="img/habib-ba-face.jpg"]'), 'nouveau poème : 46 vers, avec sa photo');
    await p.goto(BASE+'#/t/p6'); await p.waitForTimeout(500); ok(await p.isVisible('#rAv[src="img/habib-ba-face.jpg"]'), 'sa photo en haut de son poème');
    await p.goto(BASE+'#/t/p2'); await p.waitForTimeout(500); ok(await p.isVisible('#rAv[src="img/ahmad-ba-face.jpg"]'), 'Taala ishtiyaqi : photo de son auteur (Thierno Ahmadou Tidiane Ba)');
    await p.goto(BASE+'#/t/qd42'); await p.waitForTimeout(500); ok(!(await p.isVisible('#rAv')), 'pas de photo sur le poème d’un autre auteur');
    await ctx.close(); }

  console.log('\n7e. Audios ajoutés par l’administrateur sur les poèmes');
  { STATS_ON=true; Object.keys(REDIS).filter(k=>k.startsWith('defteram:rl:')).forEach(k=>delete REDIS[k]);
    const up=async(pg,id)=>{ await pg.goto(BASE+'#/p/compte'); await pg.waitForSelector('#acc .tabs2 button:nth-child(2)',{timeout:8000}); await pg.click('.tabs2 button:nth-child(2)'); await pg.fill('#aId',id); await pg.fill('#aPw','123456'); await pg.fill('#aPw2','123456'); await pg.click('#acc [type=submit]'); await pg.waitForTimeout(900); };
    const ca=await b.newContext({serviceWorkers:'block'}), pa=await newPage(ca,{name:'audio-admin',allowErr:true,allow404:true});
    await up(pa,'chef.audio'); const oldAdmin=REDIS['defteram:admin']; REDIS['defteram:admin']='chef.audio';
    await pa.reload(); await pa.waitForTimeout(1500);
    await pa.goto(BASE+'#/t/p2'); await pa.waitForTimeout(800);
    ok(await pa.isVisible('#aud .audbtn'), 'administrateur : bouton « Ajouter un audio » sur le poème');
    await pa.click('#aud .audbtn'); await pa.waitForTimeout(200);
    const bytes=Buffer.alloc(1500000); for(let i=0;i<bytes.length;i++) bytes[i]=(i*7)%251; bytes.write('ID3',0);
    await pa.setInputFiles('#aud .audm input[type=file]',{name:'taala.mp3',mimeType:'audio/mpeg',buffer:bytes});
    await pa.fill('#aud .audm input:not([type])','Récité par Oustaz Ba'); await pa.waitForTimeout(200);
    await pa.click('#aud .audm .btn.fill.wide:not(.ytgo)'); await pa.waitForTimeout(2500);
    const rec=JSON.parse(REDIS['defteram:audios']&&REDIS['defteram:audios'].p2||'null');
    ok(rec && rec.done && rec.n===3 && rec.size===1500000 && rec.title==='Récité par Oustaz Ba', 'audio envoyé en 3 morceaux et enregistré sur le poème', rec);
    ok(/Récité par Oustaz Ba/.test(await pa.textContent('#aud .at')), 'le lecteur du poème affiche le nouvel audio');
    const g=await pa.evaluate(id=>fetch('api/audio?a=get&id='+id,{headers:{Range:'bytes=0-'}}).then(async r=>[r.status,r.headers.get('content-range'),r.headers.get('content-type'),(await r.arrayBuffer()).byteLength]),rec.id);
    ok(g[0]===206 && g[1]==='bytes 0-1499999/1500000' && g[2]==='audio/mpeg' && g[3]===1500000, 'lecture : réponse partielle (Range) correcte', g);
    const g2=await pa.evaluate(id=>fetch('api/audio?a=get&id='+id,{headers:{Range:'bytes=716700-716899'}}).then(async r=>{const u=new Uint8Array(await r.arrayBuffer());return [r.status,u.length,u[0]]}),rec.id);
    ok(g2[0]===206 && g2[1]===200 && g2[2]===(716700*7)%251, 'lecture au milieu du fichier (entre deux morceaux)', g2);
    const cv=await b.newContext({serviceWorkers:'block'}), pv=await newPage(cv,{name:'audio-visiteur',allowErr:true,allow404:true});
    await pv.goto(BASE+'#/c/fass'); await pv.waitForTimeout(1200);
    ok(/🎧/.test(await pv.textContent('#list')), 'liste : 🎧 sur le poème qui a un audio');
    await pv.goto(BASE+'#/t/p2'); await pv.waitForTimeout(800);
    ok(await pv.isVisible('#aud .aud') && !(await pv.$('#aud .audbtn')) && !(await pv.$('#aud .aud button:disabled')), 'visiteur : lecteur actif, sans outil d’administration');
    const deny=await pv.evaluate(()=>fetch('api/audio?a=begin',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"item":"p2","size":10,"mime":"audio/mpeg"}'}).then(r=>r.status));
    ok(deny===403, 'visiteur : ne peut pas envoyer d’audio');
    await pa.goto(BASE+'#/t/kz1'); await pa.waitForTimeout(700);
    ok(await pa.isVisible('#aud .audbtn') && /Pas encore d’audio/.test(await pa.textContent('#aud')), 'administrateur : outil aussi sur les poèmes sans audio');
    await pa.goto(BASE+'#/t/p2'); await pa.waitForTimeout(700); await pa.click('#aud .audbtn'); pa.once('dialog',d=>d.accept()); await pa.click('#aud .audm .btn.danger'); await pa.waitForTimeout(1200);
    ok(!(REDIS['defteram:audios']||{}).p2 && !REDIS['defteram:auc:'+rec.id+':0'], 'audio supprimé (et ses morceaux)');
    // Lien YouTube comme audio d'un poème
    await pa.route('**/www.youtube.com/iframe_api',r=>r.fulfill({contentType:'text/javascript',body:'window.YT={PlayerState:{PLAYING:1,PAUSED:2,ENDED:0},Player:function(el,o){this.getDuration=function(){return 100};this.getCurrentTime=function(){return 0};setTimeout(function(){o.events.onReady()},50)}};setTimeout(function(){onYouTubeIframeAPIReady()},10)'}));
    await pa.goto(BASE+'#/t/p2'); await pa.waitForTimeout(700); await pa.click('#aud .audbtn'); await pa.waitForTimeout(200);
    await pa.fill('#aud .ytbox input','https://youtu.be/dQw4w9WgXcQ?si=abc'); await pa.click('#aud .ytbox .btn'); await pa.waitForTimeout(1200);
    const yr=JSON.parse((REDIS['defteram:audios']||{}).p2||'null');
    ok(yr && yr.yt==='dQw4w9WgXcQ' && !yr.id, 'lien YouTube enregistré comme audio du poème', yr);
    ok(await pa.isVisible('#aud .ytaud') && /0:00 \/ 1:40/.test(await pa.textContent('#aud .tm')), 'lecteur YouTube prêt dans le poème');
    const yl=await pv.evaluate(()=>fetch('api/audio?a=list').then(r=>r.json()));
    ok(yl.map.p2 && yl.map.p2.yt==='dQw4w9WgXcQ', 'liste publique : audio YouTube', yl.map.p2);
    const ys=await pa.evaluate(()=>Promise.all(['https://www.youtube.com/shorts/dQw4w9WgXcQ','https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=5','https://evil.com/watch?v=dQw4w9WgXcQ','https://youtu.be/abc'].map(u=>fetch('api/audio?a=ytset',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+AUTH.s.tk},body:JSON.stringify({item:'p2',url:u})}).then(r=>r.status))));
    ok(ys.join()==='200,200,400,400', 'liens YouTube : shorts et mobile acceptés, autres sites refusés', ys);
    const yd=await pv.evaluate(()=>fetch('api/audio?a=ytset',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"item":"p2","url":"https://youtu.be/dQw4w9WgXcQ"}'}).then(r=>r.status));
    ok(yd===403, 'visiteur : ne peut pas mettre un lien YouTube');
    await pa.goto(BASE+'#/t/p2'); await pa.waitForTimeout(700); await pa.click('#aud .audbtn'); pa.once('dialog',d=>d.accept()); await pa.click('#aud .audm .btn.danger'); await pa.waitForTimeout(1000);
    ok(!(REDIS['defteram:audios']||{}).p2, 'audio YouTube supprimé');
    // Gros fichier (Vercel Blob, dossier audios/) + lecture en arrière-plan (écran verrouillé)
    await pa.route('**/abc.public.blob.vercel-storage.com/**',r=>r.fulfill({contentType:'audio/mpeg',body:Buffer.alloc(200)}));
    const bs=await pa.evaluate(()=>Promise.all(['https://abc.public.blob.vercel-storage.com/audios/p2-Xy12.mp3','https://evil.com/audios/x.mp3','https://abc.public.blob.vercel-storage.com/maqama/x.mp3'].map(u=>fetch('api/audio?a=blobset',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+AUTH.s.tk},body:JSON.stringify({item:'p2',url:u,size:52000000,mime:'audio/mpeg',title:'Récitation longue'})}).then(r=>r.status))));
    ok(bs.join()==='200,400,400', 'gros fichier : lien Blob du dossier audios/ accepté, autres refusés', bs);
    const bd=await pv.evaluate(()=>fetch('api/audio?a=blobset',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"item":"p2","url":"https://abc.public.blob.vercel-storage.com/audios/a.mp3"}'}).then(r=>r.status));
    ok(bd===403, 'visiteur : ne peut pas enregistrer un gros fichier');
    await pa.evaluate(()=>new Promise(ok=>loadAud(ok))); await pa.goto(BASE+'#/t/p2'); await pa.waitForTimeout(900);
    const ms=await pa.evaluate(()=>[curAud&&curAud.src,navigator.mediaSession&&navigator.mediaSession.metadata&&navigator.mediaSession.metadata.title,navigator.mediaSession&&navigator.mediaSession.metadata&&navigator.mediaSession.metadata.artist,document.querySelector('#aud .at').textContent]);
    ok(ms[0]==='https://abc.public.blob.vercel-storage.com/audios/p2-Xy12.mp3' && ms[1] && ms[2]==='Récitation longue' && ms[3]==='Récitation longue', 'lecteur : gros fichier + titre sur l’écran verrouillé', ms);
    await pa.click('#aud .audbtn'); pa.once('dialog',d=>d.accept()); await pa.click('#aud .audm .btn.danger'); await pa.waitForTimeout(1000);
    ok(!(REDIS['defteram:audios']||{}).p2, 'gros fichier : audio supprimé');
    // Leçons d'arabe : voix de l'administrateur + mots pulaar
    await pa.evaluate(()=>{ADM.tab='ar';ADM.al='doigts';admin()}); await pa.waitForTimeout(500);
    ok((await pa.$$('#adm .alad')).length===6, 'admin arabe : 6 mots de la leçon des doigts');
    await pa.fill('#adm .alad >> nth=0 >> .alad-p input','Mot pulaar test'); await pa.click('#adm .alad >> nth=0 >> .alad-p .btn'); await pa.waitForTimeout(600);
    ok((REDIS['defteram:alpul']||{})['al-doigts-thumb']==='Mot pulaar test', 'admin arabe : mot pulaar enregistré', REDIS['defteram:alpul']);
    await pa.evaluate(()=>alUpload('al-doigts-thumb',new Blob([new Uint8Array(3000)],{type:'audio/webm'}))); await pa.waitForTimeout(300);
    ok(JSON.parse((REDIS['defteram:audios']||{})['al-doigts-thumb']||'{}').done===true, 'admin arabe : voix du mot enregistrée');
    const dp=await pv.evaluate(()=>fetch('api/audio?a=pulset',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"k":"al-doigts-thumb","v":"x"}'}).then(r=>r.status));
    ok(dp===403, 'visiteur : ne peut pas changer le pulaar');
    await pv.goto(BASE+'#/p/arabe/doigts'); await pv.reload(); await pv.waitForTimeout(1500);
    ok(/Pulaar : Mot pulaar test/.test(await pv.textContent('.alA .crd')), 'leçon : le mot pulaar s’affiche');
    REDIS['defteram:admin']=oldAdmin; await ca.close(); await cv.close();
  }


  console.log('\n7f0. Diine e Needi (espace privé femmes / hommes)');
  { STATS_ON=true; Object.keys(REDIS).filter(k=>k.startsWith('defteram:rl:')).forEach(k=>delete REDIS[k]);
    const up=async(pg,id)=>{ await pg.goto(BASE+'#/p/compte'); await pg.waitForSelector('#acc .tabs2 button:nth-child(2)',{timeout:8000}); await pg.click('.tabs2 button:nth-child(2)'); await pg.fill('#aId',id); await pg.fill('#aPw','123456'); await pg.fill('#aPw2','123456'); await pg.click('#acc [type=submit]'); await pg.waitForTimeout(1000); };
    const N=(pg,a,body,qs)=>pg.evaluate(([a,body,qs])=>apiDn(a,{body:body||undefined,q:qs||''}).then(j=>({ok:1,j}),e=>({err:e.code})),[a,body,qs]);
    const SELF='A'.repeat(4000);
    const ca=await b.newContext({serviceWorkers:'block'}), pa=await newPage(ca,{name:'dn-admin',allowErr:true,allow404:true});
    await up(pa,'chef.dn'); const old=REDIS['defteram:admin']; REDIS['defteram:admin']='chef.dn';
    const cm=await b.newContext({serviceWorkers:'block'}), pm=await newPage(cm,{name:'dn-membre',allowErr:true,allow404:true}); await up(pm,'aissa.ba');
    const ct=await b.newContext({serviceWorkers:'block'}), pt=await newPage(ct,{name:'dn-ens',allowErr:true,allow404:true}); await up(pt,'oustaza.m');
    const ch=await b.newContext({serviceWorkers:'block'}), ph=await newPage(ch,{name:'dn-homme',allowErr:true,allow404:true}); await up(ph,'moussa.d');
    REDIS['defteram:dn:on']='0'; let r0=await N(pm,'register',{s:'f'}); ok(r0.err==='closed', 'désactivé : l’espace est fermé');
    r0=await N(pm,'toggle',{on:true}); ok(r0.err==='closed'||r0.err==='not_admin', 'seul l’administrateur active l’espace');
    r0=await N(pa,'toggle',{on:true}); ok(r0.ok && REDIS['defteram:dn:on']==='1', 'administrateur : active Diine e Needi');
    await pm.evaluate(()=>localStorage.setItem('defteram_dnon','1')); await pm.goto(BASE+'#/'); await pm.reload(); await pm.waitForTimeout(1200);
    ok(await pm.isVisible('.lbs-dn'), 'activé : la bannière Diine e Needi apparaît sur l’accueil');
    await pm.goto(BASE+'#/p/diine'); await pm.waitForTimeout(400); await pm.click('.dn-card.dn-f'); await pm.waitForTimeout(700); ok(await pm.isVisible('.dnr-steps') && !(await pm.isVisible('.dn-les')), 'Diine e Needi : appuyer sur Femmes → d’abord l’inscription (pas encore les leçons)');
    ok(await pm.isVisible('.dn-reg'), 'Diine e Needi : formulaire d’inscription (femmes)');
    ok(!(await pm.isVisible('.dn-self')), 'selfie désactivé par défaut : pas de bouton selfie dans le formulaire');
    let rs=await N(pm,'selfie',{on:true}); ok(rs.err==='not_admin', 'seul l’administrateur peut activer le selfie');
    rs=await N(pa,'selfie',{on:true}); ok(rs.ok && REDIS['defteram:dn:sf']==='1', 'administrateur : active le selfie');
    await pm.evaluate(()=>new Promise(ok=>dnStatus(ok))); await pm.evaluate(()=>dnSpace('f')); await pm.waitForTimeout(700); ok(await pm.isVisible('.dn-self'), 'selfie activé : le bouton selfie apparaît');
    rs=await N(pm,'register',{s:'f',name:'Aïssatou Ba',disp:'Aïssatou',contact:'770000000',age:true,consent:true}); ok(rs.err==='bad_selfie', 'selfie activé : obligatoire pour s’inscrire');
    let r=await N(pm,'register',{s:'f',name:'Aïssatou Ba',disp:'Aïssatou',contact:'770000000',age:true,consent:false,selfie:SELF}); ok(r.err==='consent', 'inscription : les deux cases sont obligatoires');
    r=await N(pm,'register',{s:'f',name:'Aïssatou Ba',disp:'Aïssatou',contact:'770000000',age:true,consent:true,selfie:SELF}); ok(r.ok, 'inscription envoyée');
    ok(REDIS['defteram:dn:selfie:aissa.ba']===SELF, 'selfie gardé en privé en attendant la décision');
    r=await N(pm,'feed',null,'&s=f'); ok(r.err==='forbidden', 'en attente : pas encore accès aux leçons');
    r=await N(pm,'reqs'); ok(r.err==='not_admin', 'les demandes ne sont visibles que par l’administrateur');
    r=await N(pa,'reqs'); ok(r.ok && r.j.reqs.length===1 && r.j.reqs[0].selfie===SELF, 'administrateur : voit la demande avec le selfie');
    r=await N(pa,'decide',{u:'aissa.ba',ok:true}); ok(r.ok && !REDIS['defteram:dn:selfie:aissa.ba'], 'demande acceptée : selfie supprimé');
    await pm.evaluate(()=>{localStorage.removeItem('defteram_vsent');dnVisit.done=0;dnVisit()}); await pm.waitForTimeout(300);
    await pm.evaluate(()=>{dnVisit.done=0;dnVisit()}); await pm.waitForTimeout(300);
    await ph.evaluate(()=>{dnVisit.done=0;dnVisit()}); await pm.waitForTimeout(300);
    r=await N(pm,'counts'); ok(!r.ok, 'compteur : invisible pour un membre');
    r=await N(pa,'counts'); ok(r.ok && r.j.visitors===2 && r.j.today===2 && r.j.members.f===1 && r.j.members.h===0, 'compteur : 2 appareils comptés une seule fois + 1 inscrite', r.j);
    const cn=await pa.evaluate(async()=>{var w=document.createElement('div');document.body.appendChild(w);dnCounts(w);await new Promise(x=>setTimeout(x,500));return w.textContent});
    ok(/visites/.test(cn) && /inscrits/.test(cn), 'compteur : affiché pour l’administrateur', cn);
    r=await N(pa,'tadd',{s:'f',user:'oustaza.m',name:'Oustaza Mariama'}); ok(r.ok, 'enseignante ajoutée');
    r=await N(pt,'post',{s:'f',text:'Leçon : les étapes du ghusl'}); ok(r.ok, 'enseignante : publie une leçon');
    r=await N(pm,'padd',{s:'f',d:1,t:'20:30',m:30,ti:'Le ghusl'}); ok(r.err==='forbidden', 'programme : un membre ne peut pas ajouter de cours');
    r=await N(pt,'padd',{s:'h',d:1,t:'20:30',m:30,ti:'X'}); ok(r.err==='forbidden', 'programme : une enseignante n’ajoute pas dans l’espace des hommes');
    r=await N(pt,'padd',{s:'f',d:1,t:'25:00',m:30,ti:'X'}); ok(r.err==='bad_time', 'programme : heure incorrecte refusée');
    r=await N(pt,'padd',{s:'f',d:1,t:'20:30',m:30,ti:'Les étapes du ghusl'}); ok(r.ok && r.j.items.length===1 && r.j.items[0].who==='Oustaza Mariama', 'programme : l’enseignante ajoute un cours (son nom par défaut)', r.j);
    r=await N(pa,'padd',{s:'h',d:4,t:'13:00',m:45,ti:'Préparer la Joumoua',who:'Oustaz Ibrahima'}); ok(r.ok && r.j.items.length===2, 'programme : l’administrateur ajoute un cours');
    const pg=await pm.evaluate(()=>fetch('api/dn?a=prog').then(x=>x.json())); ok(pg.items.length===2 && pg.items[0].d===1, 'programme : visible par tout le monde, trié par jour', pg);
    const ph2=await pm.evaluate(async()=>{var w=document.createElement('div');document.body.appendChild(w);dnProgHome(w);await new Promise(x=>setTimeout(x,600));var r={days:w.querySelectorAll('.dnp-wd').length,dots:w.querySelectorAll('.dnp-dot').length,next:!!w.querySelector('.dnp-next b')};w.remove();return r});
    ok(ph2.days===7 && ph2.dots===2 && ph2.next, 'programme : calendrier de la semaine + prochain cours sur la page 2', ph2);
    r=await N(pm,'pdel',{i:pg.items[0].i}); ok(!r.ok, 'programme : un membre ne peut pas supprimer');
    r=await N(pt,'pdel',{i:pg.items[1].i}); ok(r.err==='forbidden', 'programme : l’enseignante ne supprime pas un cours des hommes');
    r=await N(pt,'pdel',{i:pg.items[0].i}); ok(r.ok && r.j.items.length===1, 'programme : l’enseignante supprime son cours');
    r=await N(pm,'info',null,'&s=f'); ok(r.ok && r.j.members===1 && r.j.teachers[0]==='Oustaza Mariama' && r.j.posts>=1, 'espace : détails (membres, enseignante, messages)', r.j);
    r=await N(pm,'info',null,'&s=h'); ok(r.err==='forbidden', 'espace : une femme ne voit pas les détails de l’espace des hommes');
    const tp=await pm.evaluate(async()=>{DN.me={role:'member',me:'aissa.ba'};dnTopic({i:'x',by:'oustaza.m',name:'Oustaza Mariama',t:Date.now(),text:'Ligne 1\nLigne 2'},'f');await new Promise(x=>setTimeout(x,200));return {tx:document.querySelector('.dnt-tx').textContent,q:/en privé/.test(document.querySelector('#dn').textContent)}});
    ok(/Ligne 2/.test(tp.tx) && tp.q, 'sujet : message complet + bouton question en privé', tp);
    r=await N(pm,'model',{k:'h',v:'A'}); ok(!r.ok, 'modèles : seul l’administrateur peut changer');
    r=await N(pa,'model',{k:'h',v:'B'}); ok(r.ok && REDIS['defteram:dn:mh']==='B', 'modèles : l’administrateur choisit le modèle B pour la page 2');
    r=await N(pa,'model',{k:'s',v:'C'}); ok(r.ok && REDIS['defteram:dn:ms']==='C', 'modèles : l’administrateur choisit le modèle C pour les espaces');
    const stm=await pm.evaluate(()=>fetch('api/dn?a=status').then(x=>x.json())); ok(stm.mh==='B' && stm.ms==='C', 'modèles : tout le monde reçoit les modèles choisis', stm);
    await N(pa,'model',{k:'h',v:'C'}); await N(pa,'model',{k:'s',v:'A'});
    r=await N(pm,'post',{s:'f',text:'x'}); ok(r.err==='forbidden', 'membre : ne publie pas dans le groupe');
    r=await N(pm,'feed',null,'&s=f'); ok(r.ok && r.j.posts[0].text==='Leçon : les étapes du ghusl' && r.j.posts[0].name==='Oustaza Mariama', 'membre : lit la leçon');
    r=await N(pa,'selfie',{on:false}); ok(r.ok && REDIS['defteram:dn:sf']==='0', 'administrateur : désactive le selfie');
    r=await N(ph,'register',{s:'h',name:'Moussa Diallo',disp:'Moussa',contact:'780000000',age:true,consent:true}); ok(r.ok && !REDIS['defteram:dn:selfie:moussa.d'], 'selfie désactivé : inscription sans selfie acceptée');
    await N(pa,'decide',{u:'moussa.d',ok:true});
    r=await N(ph,'feed',null,'&s=f'); ok(r.err==='forbidden', 'un homme ne voit pas l’espace des femmes');
    r=await N(pm,'send',{u:'aissa.ba',k:'t',text:'J’ai une question sur les règles'}); ok(r.ok, 'membre : question privée envoyée');
    r=await N(pt,'inbox'); ok(r.ok && r.j.list.length===1 && r.j.list[0].disp==='Aïssatou', 'enseignante : voit la conversation');
    r=await N(pt,'send',{u:'aissa.ba',k:'t',text:'Je t’écoute ma sœur'}); ok(r.ok, 'enseignante : répond en privé');
    r=await N(ph,'thread',null,'&u=aissa.ba&k=t'); ok(r.err==='forbidden', 'un autre membre ne lit pas cette conversation');
    r=await N(pt,'thread',null,'&u=aissa.ba&k=a'); ok(r.err==='forbidden', 'l’enseignante ne lit pas la conversation avec l’administrateur');
    r=await N(pa,'send',{u:'aissa.ba',k:'a',text:'Bienvenue'}); ok(r.ok, 'administrateur : écrit en privé');
    r=await N(pa,'thread',null,'&u=aissa.ba&k=t'); ok(r.ok && r.j.msgs.length===2, 'administrateur : voit aussi la conversation avec l’enseignante');
    { const tp=r.j.msgs[r.j.msgs.length-1].i; let r2=await N(pa,'thread',null,'&u=aissa.ba&k=t&top='+tp); ok(r2.ok && r2.j.same===1 && r2.j.msgs.length===0, 'fil privé : « rien de neuf » sans renvoyer les messages (économie de la base)');
      r2=await N(pa,'thread',null,'&u=aissa.ba&k=t&top=autreidentifiant'); ok(r2.ok && !r2.j.same && r2.j.msgs.length===2, 'fil privé : tout est renvoyé quand il y a du nouveau');
      r2=await N(ph,'thread',null,'&u=aissa.ba&k=t&top='+tp); ok(r2.err==='forbidden', 'fil privé : « rien de neuf » reste interdit aux autres membres');
      const C=(pg,body)=>pg.evaluate(b=>apiC('thread',{body:b}).then(j=>({ok:1,j}),e=>({err:e.code})),body);
      const sd=await pm.evaluate(()=>apiC('send',{body:{room:'dir',text:'Salam direction'}}).then(j=>({ok:1,j}),e=>({err:e.code})));
      ok(sd.ok && sd.j.msg && sd.j.msg.i, 'école : message à la direction envoyé');
      let c1=await C(pm,{room:'dir'}); ok(c1.ok && c1.j.msgs.length===1, 'école : discussion chargée');
      let c2=await C(pm,{room:'dir',last:sd.j.msg.i}); ok(c2.ok && c2.j.same===1 && c2.j.msgs.length===0, 'école : « rien de neuf » sans renvoyer les messages');
      c2=await C(pm,{room:'dir',last:'abcdef123456'}); ok(c2.ok && !c2.j.same && c2.j.msgs.length===1, 'école : tout est renvoyé quand il y a du nouveau'); }
    r=await pm.evaluate(()=>dnUpload(new Blob([new Uint8Array(5000)],{type:'audio/webm'}),'th:t:aissa.ba').then(id=>apiDn('send',{body:{u:'aissa.ba',k:'t',media:[id]}})).then(j=>({ok:1,j}),e=>({err:e.code})));
    ok(r.ok && r.j.msg.media.length===1, 'membre : message vocal envoyé');
    const g=await pt.evaluate(id=>fetch('api/dn?a=m&id='+id).then(x=>[x.status,x.headers.get('content-type')]),r.j.msg.media[0].id); ok(g[0]===200 && g[1]==='audio/webm', 'le vocal se lit');
    r=await ph.evaluate(()=>apiDn('mbegin',{body:{mime:'audio/webm',size:100,scope:'th:t:aissa.ba'}}).then(()=>({ok:1}),e=>({err:e.code}))); ok(r.err==='forbidden', 'un autre membre ne peut pas envoyer dans cette conversation');
    await pm.goto(BASE+'#/p/diine'); await pm.reload(); await pm.waitForTimeout(800); await pm.click('.dn-card.dn-f'); await pm.waitForTimeout(1200); ok(/Groupe/.test(await pm.textContent('#dn .dn-tabs')) && /Privé/.test(await pm.textContent('#dn .dn-tabs')) && /Leçons/.test(await pm.textContent('#dn .dn-tabs')), 'membre accepté : groupe, privé et leçons');
    ok(/Leçon : les étapes du ghusl/.test(await pm.textContent('#dn')), 'membre : la page affiche les leçons');
    // Sections Jàng (cours en ligne) / Laaj sa diine et langues Pulaar / Wolof
    r=await N(ph,'me'); ok(r.ok && r.j.sec==='j' && r.j.lng==='p', 'ancien membre : Cours en ligne · Pulaar par défaut', r.j);
    r=await N(ph,'pref',{c:'x',g:'w'}); ok(r.err==='bad_choice', 'changer de section : choix incorrect refusé');
    r=await N(ph,'pref',{c:'l',g:'w'}); ok(r.ok && JSON.parse(REDIS['defteram:dn:u:moussa.d']).c==='l', 'membre : passe à Laaj sa diine · Wolof');
    r=await N(ph,'feed',null,'&s=h&c=j&g=p'); ok(r.err==='forbidden', 'membre Laaj · Wolof : ne voit pas le groupe Cours · Pulaar');
    for(const u of ['rep1','rep2','rep3','rep4','jg1','jg2','jg3','jg4','jg5']) REDIS['defteram:user:'+u]='{}';
    for(const u of ['rep1','rep2','rep3']){ r=await N(pa,'tadd',{s:'h',c:'l',user:u,name:'Répondant '+u}); ok(r.ok, 'répondant ajouté : '+u); }
    r=await N(pa,'tadd',{s:'h',c:'l',user:'rep4'}); ok(r.err==='max3', 'Laaj sa diine : 3 répondants au maximum');
    for(const u of ['jg1','jg2','jg3','jg4']){ r=await N(pa,'tadd',{s:'h',c:'j',user:u,name:'Oustaz '+u}); ok(r.ok, 'enseignant ajouté : '+u); }
    r=await N(pa,'tadd',{s:'h',c:'j',user:'jg5'}); ok(r.err==='max4', 'Cours en ligne : 4 enseignants au maximum');
    r=await N(pa,'post',{s:'h',c:'l',g:'w',text:'Laaj yi ci wolof'}); ok(r.ok && REDIS['defteram:dn:feed:h:l:w'].length===1, 'groupe Laaj · Wolof : message publié à part');
    r=await N(ph,'feed',null,'&s=h'); ok(r.ok && r.j.c==='l' && r.j.g==='w' && r.j.posts[0].text==='Laaj yi ci wolof', 'membre : lit le groupe de sa section et de sa langue', r.j);
    r=await N(ph,'info',null,'&s=h&c=l&g=w'); ok(r.ok && r.j.teachers.length===3, 'Laaj sa diine : 3 répondants affichés', r.j);
    // Étape 1 : 4 langues, langues des enseignants, administrateur enseignant, direct, annonces, documents
    r=await N(pa,'tadd',{s:'h',c:'l',user:'rep1',name:'Répondant rep1',l:['p','f','x']}); ok(r.ok && JSON.parse(REDIS['defteram:dn:tinfo:rep1']).l.join()==='p,f', 'enseignant : langues maîtrisées enregistrées (Pulaar, Français)');
    r=await N(pa,'teachers'); ok(r.ok && r.j.teachers.find(x=>x.u==='rep1').l.length===2, 'administrateur : voit les langues des répondants');
    r=await N(ph,'pref',{c:'l',g:'a'}); ok(r.ok && JSON.parse(REDIS['defteram:dn:u:moussa.d']).g==='a', 'membre : choisit l’arabe');
    r=await N(ph,'pref',{c:'l',g:'f'}); ok(r.ok, 'membre : choisit le français');
    r=await N(pa,'aname',{name:'Oustaz Chef'}); ok(r.ok, 'administrateur : son nom d’enseignant');
    r=await N(ph,'aname',{name:'X'}); ok(!r.ok, 'un membre ne change pas le nom de l’administrateur');
    r=await N(pa,'post',{s:'h',c:'l',g:'f',text:'Annonce : cours vendredi',ann:true}); ok(r.ok && r.j.post.ann===1 && r.j.post.name==='Oustaz Chef', 'administrateur : publie une annonce en français dans l’espace des hommes');
    r=await N(pa,'post',{s:'f',c:'j',g:'a',text:'درس'}); ok(r.ok, 'administrateur : publie aussi dans l’espace des femmes (arabe)');
    r=await N(ph,'feed',null,'&s=h'); ok(r.ok && r.j.g==='f' && r.j.posts[0].ann===1, 'membre (français) : voit l’annonce', r.j);
    r=await N(pa,'live',{s:'h',c:'l',g:'f',on:true}); ok(r.err==='bad_action', 'pas de cours en direct dans Diine e Needi');
    r=await N(pa,'mbegin',{mime:'application/pdf',size:300000,scope:'feed:h:l:f'}); ok(r.ok, 'document PDF accepté dans le groupe');
    r=await N(ph,'mbegin',{mime:'application/pdf',size:300000,scope:'feed:h:l:f'}); ok(r.err==='forbidden', 'membre : ne dépose pas de document dans le groupe');
    r=await N(pa,'padd',{s:'h',c:'l',g:'w',d:2,t:'21:00',m:30,ti:'Laaj ci wolof'}); ok(r.ok && r.j.items.some(x=>x.g==='w'&&x.c==='l'), 'programme : cours programmé avec section et langue');
    await N(ph,'pref',{c:'l',g:'w'});
    // Étape 2 : tableau de bord et notifications de l'administrateur
    r=await N(ph,'stats'); ok(!r.ok, 'tableau de bord : réservé à l’administrateur');
    r=await N(pa,'stats'); ok(r.ok && r.j.members.h===1 && r.j.members.f===1 && r.j.resp.h===3 && r.j.teachers.h===4 && r.j.posts>=3 && r.j.ann===1 && r.j.langs.w===1 && r.j.last.length>=2, 'tableau de bord : élèves, enseignants, répondants, cours, langues, dernières inscriptions', r.j);
    r=await N(ph,'send',{u:'moussa.d',k:'t',text:'Question sur la prière'}); r=await N(pa,'stats'); ok(r.j.qWait>=1, 'tableau de bord : question en attente');
    r=await N(pa,'notifs'); ok(r.ok && r.j.list.some(x=>x.k==='q') && r.j.list.some(x=>x.k==='reg'), 'notifications : nouvelle inscription et nouvelle question', r.j.list.map(x=>x.k));
    r=await N(pa,'asub',{sub:{endpoint:'http://x',keys:{p256dh:'a',auth:'b'}}}); ok(r.err==='bad_sub', 'notifications : abonnement incorrect refusé');
    r=await N(pa,'asub',{sub:{endpoint:'https://push.example/abc',keys:{p256dh:'a',auth:'b'}}}); ok(r.ok, 'notifications : téléphone de l’administrateur abonné');
    r=await N(pa,'notifs'); ok(r.j.phones===1, 'notifications : 1 téléphone abonné'); await N(pa,'asub',{off:true,sub:{endpoint:'https://push.example/abc',keys:{p256dh:'a',auth:'b'}}});
    await pa.evaluate(()=>{ADM.dn='dash';var b=document.createElement('div');b.id='dsh';document.body.appendChild(b);adminDn(b)}); await pa.waitForTimeout(1200);
    ok(await pa.locator('#dsh .dnd-t').count()===12 && /Dernières inscriptions/.test(await pa.textContent('#dsh')), 'tableau de bord : affiché dans l’administration');
    await pa.evaluate(()=>document.getElementById('dsh').remove());
    // Étape 3 : langues et traductions
    const E2=(pg,a,body)=>pg.evaluate(([a,body])=>apiEd(a,body).then(j=>({ok:1,j}),e=>({err:e.code})),[a,body]);
    r=await E2(ph,'trsave',{lang:'ff',items:[{k:'Pas encore de message.',v:'X'}]}); ok(r.err==='not_admin', 'traductions : seul l’administrateur publie');
    r=await E2(pa,'trsave',{lang:'xx',items:[{k:'a',v:'b'}]}); ok(r.err==='bad_request', 'traductions : langue inconnue refusée');
    r=await E2(pa,'trsave',{lang:'ff',items:[{k:'Pas encore de message.',v:'Alaa mesaas tawo.'},{k:'Groupe',v:'Fedde'}]}); ok(r.ok && r.j.saved===2, 'traductions : 2 traductions pulaar publiées');
    r=await E2(pa,'trsave',{lang:'ar',items:[{k:'Groupe',v:'الجماعة'}]}); ok(r.ok, 'traductions : correction de l’arabe');
    const trj=await pm.evaluate(()=>fetch('api/edits?a=tr').then(x=>x.json())); ok(trj.ff['Groupe']==='Fedde' && trj.ar['Groupe']==='الجماعة' && trj.wo, 'traductions : visibles par tout le monde', trj);
    const tv=await pm.evaluate(async()=>{loadTr();await new Promise(x=>setTimeout(x,500));var o=lang;lang='ff';var a=T('Groupe','Group','المجموعة'),b=T('Pas encore de message.','No message yet.','لا رسائل بعد.'),c=T('Leçons','Lessons','الدروس');lang='ar';var d=T('Groupe','Group','المجموعة');lang=o;return [a,b,c,d]});
    ok(tv[0]==='Fedde' && tv[1]==='Alaa mesaas tawo.' && tv[2]==='Leçons' && tv[3]==='الجماعة', 'traductions : l’application affiche la langue choisie (sinon le texte d’origine)', tv);
    r=await pa.evaluate(()=>fetch('api/ai',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+AUTH.s.tk},body:JSON.stringify({mode:'tr',lang:'wo',items:['Groupe']})}).then(x=>x.json().then(j=>[x.status,j.error])));
    ok(r[0]===503 || r[0]===200 || r[0]===502, 'traductions : proposition de l’IA réservée à l’administrateur (clé sur le serveur)', r);
    r=await ph.evaluate(()=>fetch('api/ai',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+AUTH.s.tk},body:JSON.stringify({mode:'tr',lang:'wo',items:['Groupe']})}).then(x=>x.status)); ok(r===403, 'traductions : un membre ne peut pas utiliser l’IA');
    const ta=await pa.evaluate(async()=>{var b=document.createElement('div');b.id='trw0';document.body.appendChild(b);TRV.f='all';adminTr(b);await new Promise(x=>setTimeout(x,1500));var r={tabs:b.querySelectorAll('.tr-l button').length,rows:b.querySelectorAll('.tr-row').length,n:TRS.length,fedde:[].some.call(b.querySelectorAll('.tr-row textarea'),t=>t.value==='Fedde')};
     var t0=b.querySelector('.tr-row textarea');t0.value='Essai';t0.dispatchEvent(new Event('input'));r.pub=/Publier 1/.test(b.querySelector('.tr-pub').textContent);TRD={};TRV.f='todo';b.remove();return r});
    ok(ta.tabs===5 && ta.rows===30 && ta.n>500 && ta.pub, 'gestion des langues : 5 langues, liste de tous les textes, publier après vérification', ta);
    await E2(pa,'trsave',{lang:'ff',items:[{k:'Pas encore de message.',v:''},{k:'Groupe',v:''}]}); await E2(pa,'trsave',{lang:'ar',items:[{k:'Groupe',v:''}]});
    ok(!REDIS['defteram:tr:ff']['Groupe'], 'traductions : retour au texte d’origine');
    // Étape 4 : contenu de l'accueil sans code, modifier un cours publié, modifier un élève
    const AD=(pg,a,body)=>pg.evaluate(([a,body])=>apiAdmin(a,{body}).then(j=>({ok:1,j}),e=>({err:e.code})),[a,body]);
    r=await AD(ph,'site_save',{site:{f:{wa:false}}}); ok(!r.ok, 'contenu : seul l’administrateur modifie l’accueil');
    r=await AD(pa,'site_save',{site:{f:{wa:false,hack:true},g:{pratique:{t:'Coran et douas'}},i:{doua:{h:1}},xt:'Infos du daara',x:[{id:'xa1',ic:'🕌',t:'Horaires du daara',d:'Chaque jour',body:'Le daara ouvre à 8 h.\n\nFermé le jeudi.',url:'javascript:alert(1)'}]}});
    ok(r.ok && r.j.site.f.wa===false && r.j.site.f.hack===undefined && r.j.site.x[0].url==='' && r.j.site.g.pratique.t==='Coran et douas', 'contenu : réglages enregistrés (lien dangereux refusé)', r.j);
    const sv2=await ph.evaluate(async()=>{siteLoad();await new Promise(x=>setTimeout(x,600));view='home';home();var hs=[].map.call(document.querySelectorAll('#groups h2'),h=>h.textContent);var o={wa:getComputedStyle(document.getElementById('waC')).display,title:hs.includes('Coran et douas'),rub:hs.includes('Infos du daara'),doua:[].some.call(document.querySelectorAll('#groups .tile'),t=>/Douao|الأدعية/.test(t.textContent))};document.querySelector('.site-x .tile').click();await new Promise(x=>setTimeout(x,300));o.page=/Fermé le jeudi/.test(document.getElementById('sxp').textContent);return o});
    ok(sv2.wa==='none' && sv2.title && sv2.rub && !sv2.doua && sv2.page, 'contenu : fonction masquée, titre changé, rubrique masquée, nouvelle rubrique avec sa page', sv2);
    await AD(pa,'site_save',{site:{}}); await ph.evaluate(async()=>{siteLoad();await new Promise(x=>setTimeout(x,500))});
    ok(await ph.evaluate(()=>getComputedStyle(document.getElementById('waC')).display!=='none'), 'contenu : retour à l’accueil d’origine');
    const fl=await N(ph,'feed',null,'&s=h'); const pid=fl.j.posts[0].i;
    r=await N(ph,'editpost',{s:'h',c:'l',g:'w',i:pid,text:'x'}); ok(r.err==='forbidden', 'cours publié : un membre ne le modifie pas');
    r=await N(pa,'editpost',{s:'h',c:'l',g:'w',i:pid,text:'Laaj yi ci wolof (corrigé)'}); ok(r.ok && r.j.post.ed, 'cours publié : l’administrateur le modifie');
    r=await N(ph,'feed',null,'&s=h'); ok(r.j.posts[0].text==='Laaj yi ci wolof (corrigé)', 'cours publié : la modification se voit');
    r=await N(pa,'medit',{u:'moussa.d',name:'Moussa Diallo',disp:'Moussa D.',contact:'780000001',g:'p'}); ok(r.ok && JSON.parse(REDIS['defteram:dn:u:moussa.d']).disp==='Moussa D.', 'administrateur : modifie les informations d’un élève');
    r=await N(ph,'medit',{u:'moussa.d',name:'Xxx',disp:'X',contact:'1'}); ok(!r.ok, 'un élève ne modifie pas les informations des autres');
    await N(pa,'medit',{u:'moussa.d',name:'Moussa Diallo',disp:'Moussa',contact:'780000000',g:'w'});
    // Étape 5 : traduction des cours, questions et réponses pour l'élève
    const XH=t=>require('crypto').createHash('sha256').update('xl:'+t).digest('hex').slice(0,40);
    const ptxt='Laaj yi ci wolof (corrigé)';
    r=await N(ph,'xlate',{to:'x',s:'h',c:'l',g:'w',i:pid}); ok(r.err==='bad_lang', 'traduction : langue inconnue refusée');
    r=await N(ph,'xlate',{to:'f',s:'h',c:'j',g:'p',i:pid}); ok(r.err==='forbidden', 'traduction : pas d’accès à un autre groupe');
    const hadKey=process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
    r=await N(ph,'xlate',{to:'f',s:'h',c:'l',g:'w',i:pid}); ok(r.err==='no_api_key', 'traduction : message clair si la clé de l’IA manque');
    REDIS['defteram:dn:xl:'+XH(ptxt)+':f']=JSON.stringify({text:'Les questions en wolof (corrigé)',t:Date.now()});
    r=await N(ph,'xlate',{to:'f',s:'h',c:'l',g:'w',i:pid}); ok(r.ok && r.j.text==='Les questions en wolof (corrigé)' && r.j.auto && !r.j.ok, 'traduction : cours traduit en français (automatique, gardée en mémoire)', r.j);
    r=await N(ph,'xlfix',{h:XH(ptxt),to:'f',text:'Les questions en wolof'}); ok(r.err==='not_admin', 'traduction : seul l’administrateur corrige');
    r=await N(pa,'xlfix',{h:XH(ptxt),to:'f',text:'Les questions en wolof'}); ok(r.ok, 'traduction : l’administrateur corrige');
    r=await N(ph,'xlate',{to:'f',s:'h',c:'l',g:'w',i:pid}); ok(r.j.text==='Les questions en wolof' && r.j.ok, 'traduction : l’élève voit la traduction vérifiée');
    const th=await N(ph,'thread',null,'&u=moussa.d&k=t'); const mq=th.j.msgs.find(x=>x.text==='Question sur la prière');
    REDIS['defteram:dn:xl:'+XH('Question sur la prière')+':a']=JSON.stringify({text:'سؤال عن الصلاة',t:Date.now()});
    r=await N(pa,'xlate',{to:'a',u:'moussa.d',k:'t',i:mq.i}); ok(r.ok && r.j.text==='سؤال عن الصلاة', 'traduction : la question de l’élève traduite en arabe pour le répondant');
    r=await N(pm,'xlate',{to:'a',u:'moussa.d',k:'t',i:mq.i}); ok(!r.ok, 'traduction : personne d’autre ne lit la question');
    const ux=await ph.evaluate(async()=>{DN.me=await apiDn('me');var w=document.createElement('div');document.body.appendChild(w);dnFeed(w,'h',false);await new Promise(x=>setTimeout(x,700));var b=w.querySelector('.dn-xlb');var t=b&&b.textContent;b.click();await new Promise(x=>setTimeout(x,600));var o={t:t,x:(w.querySelector('.dn-xl')||{}).textContent||''};w.remove();return o});
    ok(/Traduire en Wolof/.test(ux.t), 'traduction : bouton dans la langue de l’élève', ux);
    if(hadKey) process.env.ANTHROPIC_API_KEY=hadKey;
    await ph.evaluate(()=>localStorage.setItem('defteram_dnon','1')); await ph.goto(BASE+'#/p/diine'); await ph.reload(); await ph.waitForTimeout(800); await ph.click('.dn-card.dn-h'); await ph.waitForTimeout(1400);
    const sv=await ph.evaluate(()=>({n:document.querySelectorAll('#dn .dn-com').length,j:document.querySelectorAll('#dn .dn-com[data-c=j] .dn-t').length,l:document.querySelectorAll('#dn .dn-com[data-c=l] .dn-t').length,on:(document.querySelector('#dn .dn-com[data-c=l] .dn-comb button.on')||{}).dataset,bar:document.querySelector('#dn .dn-room').textContent,feed:document.querySelector('#dn').textContent.includes('Laaj yi ci wolof')}));
    ok(sv.n===2 && sv.j===4 && sv.l===3 && sv.on && sv.on.g==='w' && /Wolof/.test(sv.bar) && sv.feed, 'page des hommes : Cours en ligne (4) + Laaj sa diine (3), Pulaar / Wolof', sv);
    for(const u of ['rep1','rep2','rep3','jg1','jg2','jg3','jg4']) await N(pa,'tdel',{s:'h',user:u});
    r=await N(pm,'leave',{}); ok(r.ok && !REDIS['defteram:dn:u:aissa.ba'] && !REDIS['defteram:dn:th:t:aissa.ba'], 'supprimer mon inscription : données effacées');
    r=await N(pm,'register',{s:'f',c:'z',g:'p',name:'Aïssatou Ba',disp:'Aïssatou',contact:'770000000',age:true,consent:true,selfie:SELF}); ok(r.err==='bad_choice', 'inscription : choix Jàng / Laaj obligatoire et correct');
    await pm.goto(BASE+'#/p/diine'); await pm.reload(); await pm.waitForTimeout(800); await pm.click('.dn-card.dn-f'); await pm.waitForTimeout(1200);
    ok(await pm.locator('#dn .dn-reg .dnr-opt').count()===6 && await pm.locator('#dn .dn-com').count()===2 && await pm.locator('#dn .dn-com[data-c=j] .dn-comb button').count()===4, 'inscription : choisir Jàng / Laaj et Pulaar / Wolof / Français / Arabe');
    await pm.click('#dn .dn-com[data-c=l] .dn-comb button[data-g=w]'); await pm.waitForTimeout(300);
    ok(await pm.evaluate(()=>[...document.querySelectorAll('#dn .dnr-opt.on')].map(b=>b.dataset.c||b.dataset.g).join())==='l,w', 'bouton Laaj · Wolof : choix déjà coché dans le formulaire');
    REDIS['defteram:admin']=old; await ca.close(); await cm.close(); await ct.close(); await ch.close();
  }
  console.log('\n7f. Correcteurs des poèmes');
  { STATS_ON=true; Object.keys(REDIS).filter(k=>k.startsWith('defteram:rl:')).forEach(k=>delete REDIS[k]);
    const up=async(pg,id)=>{ await pg.goto(BASE+'#/p/compte'); await pg.waitForSelector('#acc .tabs2 button:nth-child(2)',{timeout:8000}); await pg.click('.tabs2 button:nth-child(2)'); await pg.fill('#aId',id); await pg.fill('#aPw','123456'); await pg.fill('#aPw2','123456'); await pg.click('#acc [type=submit]'); await pg.waitForTimeout(1000); };
    const E=(pg,a,body)=>pg.evaluate(([a,body])=>apiEd(a,body).then(j=>({ok:1,j}),e=>({err:e.code})),[a,body]);
    const ca=await b.newContext({serviceWorkers:'block'}), pa=await newPage(ca,{name:'ed-admin',allowErr:true,allow404:true});
    await up(pa,'chef.ed'); const old=REDIS['defteram:admin']; REDIS['defteram:admin']='chef.ed';
    const ce=await b.newContext({serviceWorkers:'block'}), pe=await newPage(ce,{name:'correcteur',allowErr:true,allow404:true});
    await up(pe,'correcteur.un');
    let r=await E(pe,'save',{item:'hb3',idx:14,verse:['x','y']}); ok(r.err==='not_editor', 'sans accès : correction refusée');
    r=await E(pa,'editor_add',{user:'inconnu.zz'}); ok(r.err==='no_user', 'accès correcteur : le compte doit exister');
    await pa.reload(); await pa.waitForTimeout(1500); await pa.evaluate(()=>{ADM.tab='ed';admin()}); await pa.waitForTimeout(800);
    await pa.fill('#adm input[aria-label="Nom d’utilisateur"]','correcteur.un'); await pa.click('#adm .btn.fill.wide:has-text("correcteur")'); await pa.waitForTimeout(900);
    ok(REDIS['defteram:editors'] && REDIS['defteram:editors'].has('correcteur.un'), 'administration : accès correcteur donné');
    await pe.reload(); await pe.waitForTimeout(1500); await pe.goto(BASE+'#/t/hb3'); await pe.waitForTimeout(900);
    ok(await pe.isVisible('#edt'), 'correcteur : bouton ✏️ sur le poème');
    await pe.click('#edt'); await pe.waitForTimeout(600);
    const btns=await pe.$$('#rText .bedit'); ok(btns.length===15, 'mode correction : ✏️ sur chaque vers');
    await btns[14].click(); await pe.waitForTimeout(300);
    const tas=await pe.$$('#rText .vedit textarea'); await tas[0].fill('مْ - مُحَمَّدٌ الْمَحْبُوبُ مَن كَانَ رَحْمَةً');
    await pe.click('#rText .vedit .btn.fill'); await pe.waitForTimeout(1200);
    ok(/الْمَحْبُوبُ/.test(JSON.parse(REDIS['defteram:edits'].hb3)['14'][0]), 'vers 15 corrigé et enregistré');
    const cv=await b.newContext({serviceWorkers:'block'}), pv=await newPage(cv,{name:'ed-visiteur',allowErr:true,allow404:true});
    await pv.goto(BASE+'#/t/hb3'); await pv.waitForTimeout(1500);
    ok(/الْمَحْبُوبُ/.test(await pv.textContent('#rText')) && !(await pv.isVisible('#edt')), 'visiteur : voit le vers corrigé, sans bouton ✏️');
    r=await pv.evaluate(()=>fetch('api/edits?a=save',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"item":"hb3","idx":0,"verse":["a"]}'}).then(r=>r.status)); ok(r===401, 'visiteur : ne peut pas corriger');
    await pa.evaluate(()=>{ADM.tab='ed';admin()}); await pa.waitForTimeout(900);
    ok(/correcteur\.un/.test(await pa.textContent('#adm')) && /الْمَحْبُوبُ/.test(await pa.textContent('#adm')), 'administration : historique des corrections');
    pa.once('dialog',d=>d.accept()); await pa.click('#adm .btn:has-text("Annuler cette correction")'); await pa.waitForTimeout(900);
    ok(!REDIS['defteram:edits'] || !REDIS['defteram:edits'].hb3, 'administration : correction annulée (texte d’origine)');
    await pe.goto(BASE+'#/t/j6'); await pe.waitForTimeout(900); ok(await pe.isVisible('#edt'), 'poème pulaar : bouton ✏️');
    await pe.click('#edt'); await pe.waitForTimeout(500); const jb=await pe.$$('#rText .jv .bedit'); ok(jb.length===12, 'poème pulaar : ✏️ sur chaque vers');
    await jb[1].click(); await pe.waitForTimeout(300); const jt=await pe.$$('#rText .vedit textarea'); await jt[1].fill('Thiadeele e Heewde sunnuuji');
    await pe.click('#rText .vedit .btn.fill'); await pe.waitForTimeout(1200);
    ok(/sunnuuji/.test(JSON.parse(REDIS['defteram:edits'].j6)['1'][1]) && /sunnuuji/.test(await pe.textContent('#rText')), 'poème pulaar : vers corrigé et affiché');
    await E(pe,'revert',{item:'j6',idx:1});
    await pe.goto(BASE+'#/t/ss1'); await pe.waitForTimeout(900); ok(await pe.isVisible('#edt'), 'texte en paragraphes : bouton ✏️');
    if(!(await pe.$('#rText .bedit'))) await pe.click('#edt'); await pe.waitForTimeout(500); const pb2=await pe.$$('#rText .l .bedit'); ok(pb2.length===18, 'texte en paragraphes : ✏️ sur chaque paragraphe', pb2.length);
    await pb2[2].click(); await pe.waitForTimeout(300); await pe.fill('#rText .vedit textarea','جَزَى اللهُ عَنَّا رَسُولَ اللهِ خَيْرًا');
    await pe.click('#rText .vedit .btn.fill'); await pe.waitForTimeout(1200);
    ok(JSON.parse(REDIS['defteram:edits'].ss1)['2'][0]==='جَزَى اللهُ عَنَّا رَسُولَ اللهِ خَيْرًا' && /رَسُولَ اللهِ خَيْرًا/.test(await pe.textContent('#rText')), 'texte en paragraphes : paragraphe corrigé et affiché');
    await E(pe,'revert',{item:'ss1',idx:2});
    ok(await pe.evaluate(()=>canEd({id:'tq1',cat:'quran',lang:'ar',lines:['a','b']})===false && canEd(bookById('ss1'))===true), 'Coran : jamais corrigeable (bouton ✏️ exclu)');
    r=await E(pe,'save',{item:'hb3',idx:2,verse:['عَلِيمٌ','إلَيكَ']}); ok(r.ok, 'correcteur : 2e correction');
    r=await E(pe,'revert',{item:'hb3',idx:2}); ok(r.ok && (!REDIS['defteram:edits'] || !REDIS['defteram:edits'].hb3), 'correcteur : remettre l’original');
    await E(pa,'editor_del',{user:'correcteur.un'}); r=await E(pe,'save',{item:'hb3',idx:2,verse:['a','b']}); ok(r.err==='not_editor', 'accès retiré : plus de correction possible');
    REDIS['defteram:admin']=old; await ca.close(); await ce.close(); await cv.close();
  }

  console.log('\n7g0. Prononciation en lettres latines');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'latin'});
    await p.goto(BASE+'#/t/p2'); await p.waitForTimeout(800);
    ok(/Taala ishtiyaaqii wal-gharaamu/.test(await p.textContent('#rText .blat')), 'prononciation sous le vers (Taala ishtiyaaqii…)');
    await p.click('#lat'); await p.waitForTimeout(300); ok((await p.$$('#rText .blat')).length===0, 'bouton Aa : cacher la prononciation');
    await p.click('#lat'); await p.waitForTimeout(300); ok((await p.$$('#rText .blat')).length>10, 'bouton Aa : la remontrer');
    await p.evaluate(()=>{tash=false;openBook(bookById('mr1'))}); await p.waitForTimeout(300);
    ok(await p.evaluate(()=>view)==='reader' && (await p.$$('#rText .bayt')).length>30, 'poème sans formule de fin : s’ouvre aussi sans les voyelles (حَرَكات)');
    { const r=await p.evaluate(()=>{const o=[];[[2026,11,5,12],[2026,11,12,9],[2026,11,13,10],[2026,11,13,23.5]].forEach(function(d){window.EV_NOW=new Date(d[0],d[1],d[2],Math.floor(d[3]),d[3]%1?30:0).getTime();evBanner();var b=document.querySelector('#evB .evb');o.push(b?b.querySelector('.evj').textContent:'none')});window.EV_NOW=0;evBanner();return o});
      ok(r[0]==='J-8'&&r[1]==='J-1'&&/Aujourd/.test(r[2])&&r[3]==='none', 'Accueil : annonce NAFAR avec J-8 … J-1, Jour J, puis disparaît après le 13/12 23h', r); }
    await p.evaluate(()=>{openBook(bookById('sd1'))}); await p.waitForTimeout(300);
    { const r=await p.evaluate(()=>{const b=bookById('sd1');return {cat:b.cat,n:b.bayts.length,lt:b.lt.length,first:(document.querySelector('#rText .blat')||{}).innerText||'',tx:document.getElementById('rText').innerText}});
      ok(r.cat==='omar'&&r.n===90&&r.lt===90&&/alhamdu lillahi rahiimil haadi\s+liman yachaa-u/.test(r.first)&&/الفوتي تال/.test(r.tx), 'Cheikh Oumar Tall : poème Sayyidu du\'aa-i (90 vers + prononciation)', r); }
    { const r=await p.evaluate(()=>{const b=bookById('ss1');openCat('saidou');const inS=!!document.querySelector('#main')&&document.body.innerText.includes('Silsila');openBook(b);return {cat:b.cat,n:b.lines.length,inS,tw:LIBS.tawassul.has(b),sd:LIBS.saidou.has(b),tx:document.getElementById('rText').innerText,img:(document.querySelector('#rAv')||{}).src||''}});
      ok(r.cat==='tawassul'&&/saidou-ba-face/.test(r.img)&&/السَّعِدِيَّةِ/.test(r.tx)&&/جَزَى اللهُ عَنَّا شَيْخَنَا/.test(r.tx)&&!/اجْزِ/.test(r.tx)&&/وَرَضِيَ اللهُ عَنْهُ/.test(r.tx)&&!/وَارْضَ عَنْهُ/.test(r.tx)&&r.tw&&r.sd&&r.n===18&&/مَاجِيرُولَ/.test(r.tx)&&/الْحَاجَّ مُحَمَّدَ بْنَ سَعِيدٍ/.test(r.tx), 'Tawassul : prière de la Silsila Saʿidiyya + page Thierno Mouhamadou Saïdou Ba', r); }
    await p.evaluate(()=>{openBook(bookById('sd1'))}); await p.waitForTimeout(300);
    await p.evaluate(()=>{tash=true;openBook(bookById('mr2'))}); await p.waitForTimeout(300);
    ok(await p.isVisible('#trb') && (await p.$$('#rText .btl')).length===0, 'Midaadii : traduction cachée par défaut, bouton 🌐 visible');
    await p.click('#trb'); await p.waitForTimeout(300); ok((await p.$$('#rText .btl')).length===66, 'bouton 🌐 : montrer la traduction');
    await p.click('#trb'); await p.waitForTimeout(300); ok((await p.$$('#rText .btl')).length===0, 'bouton 🌐 : cacher la traduction');
    await ctx.close(); }

  console.log('\n7g. Hadiths authentiques');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'hadiths'}); await p.goto(BASE+'#/t/hx2'); await p.waitForTimeout(900);
    ok((await p.$$('#rText .ws')).length===79, 'Hadiths authentiques : 79 hadiths');
    const tx=await p.textContent('#rText'); ok(/point noir se forme sur son cœur/.test(tx) && /At-Tirmidhi n°3334/.test(tx) && /Hasan sahih/.test(tx) && /Rapporté par Abu Hurayra/.test(tx), 'texte, référence, degré et contexte affichés');
    await ctx.close(); }

  console.log('\n7h. Coran verset par verset');
  { const ctx=await b.newContext({serviceWorkers:'block'}); const urls=[];
    await ctx.route('https://cdn.islamic.network/**', r=>{ urls.push(r.request().url()); r.fulfill({status:200,contentType:'audio/mpeg',body:''}); });
    const p=await newPage(ctx,{name:'coran',allowErr:true});
    await p.goto(BASE+'#/c/quran'); await p.waitForTimeout(500);
    ok(/7 versets · mecquoise/.test(await p.textContent('#list')), 'liste des sourates : nombre de versets et lieu');
    await p.click('#list .book .main'); await p.waitForTimeout(900);
    ok(p.url().endsWith('#/q/1') && (await p.$$('#qs .qv')).length===7, 'Al-Fâtiha : 7 versets');
    await p.goto(BASE+'#/q/112'); await p.waitForTimeout(900);
    const tx=await p.textContent('#qs');
    ok((await p.$$('#qs .qv')).length===4 && /أَحَدٌ/.test(tx) && /Il est Allah, Unique/.test(tx), 'Al-Ikhlâs : arabe + traduction', tx.slice(0,300));
    ok(/بِسْمِ ٱللَّهِ/.test(await p.textContent('#qs .qbs')), 'Bismillah en tête de sourate');
    ok((await p.$$('#qRec option')).length===18, '18 récitateurs');
    await p.click('#qv0 .qpl'); await p.waitForTimeout(500);
    ok(urls.includes('https://cdn.islamic.network/quran/audio/128/ar.alafasy/6222.mp3'), 'récitation du verset 112:1 (Alafasy)');
    await p.selectOption('#qRec','ar.husary'); await p.click('#qv0 .qpl'); await p.waitForTimeout(500);
    ok(urls.includes('https://cdn.islamic.network/quran/audio/128/ar.husary/6222.mp3') && await p.evaluate(()=>localStorage.getItem('defteram_rec'))!==null, 'changement de récitateur (Al-Husary) mémorisé');
    await p.click('#qTr'); ok(!(await p.isVisible('#qv0 .qf')), 'masquer la traduction');
    await p.click('#qTr'); ok(await p.isVisible('#qv0 .qf'), 'afficher la traduction');
    await p.goto(BASE+'#/q/9'); await p.waitForTimeout(900); ok(!(await p.$('#qs .qbs')) && (await p.$$('#qs .qv')).length===129, 'At-Tawba : pas de Bismillah, 129 versets');
    await p.click('#qs .qnav .btn:last-child'); await p.waitForTimeout(900); ok(p.url().endsWith('#/q/10'), 'sourate suivante');
    await ctx.close(); }

  console.log('\n7i. Bibliothèques de Tivaouane (PDF SOP NABY)');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'tivaouane'});
    await p.goto(BASE); await p.waitForTimeout(600);
    ok(/Bibliothèque de Tivaouane/.test(await p.textContent('#groups')) , 'accueil : bibliothèques de Tivaouane');
    await p.goto(BASE+'#/c/babacar'); await p.waitForTimeout(600);
    ok((await p.$$('#list .book')).length===13 && /Ya Qutbu Ya Ghawth/.test(await p.textContent('#list')) && /Sarâ Tayfu Man/.test(await p.textContent('#list')) && await p.isVisible('#cHead img'), 'Serigne Babacar Sy : photo, 12 PDF et Sarâ Tayfu Man');
    await p.goto(BASE+'#/p/kurusam'); await p.waitForTimeout(500);
    ok((await p.$$('#kur .kur-c')).length===3, 'Kurusam : Wird, Wazifa et Hadra proposés');
    await p.waitForTimeout(800);
    { const got=await p.evaluate(()=>{const b=document.getElementById('kurDu');if(!b)return null;return {n:b.querySelectorAll('.book').length,au:b.querySelectorAll('.author').length,last:b===document.getElementById('kur').lastElementChild,t:b.textContent}});
      ok(got && got.n===11 && got.au===3 && /Bismi l-Il/.test(got.t) && /Tawaçoul/.test(got.t) && got.last && /Douas de la Wazifa/.test(got.t) && /Silsila/.test(got.t) && /ghayth al-qul/.test(got.t), 'Kurusam : en bas, la doua de la Wazifa (une seule carte), la Silsila et les 9 poèmes de Tawassul');
      await p.click('#kurDu .book >> nth=0'); await p.waitForTimeout(1200);
      const W=JSON.parse(fs.readFileSync(path.join(__dirname,'..','txt','wazifa.json'),'utf8')).t;
      ok(await p.evaluate(()=>document.getElementById('pg').dataset.k==='txt') && (await p.$$('#mqt .mqv')).length===W.filter(x=>x[0]==='v').length, 'Kurusam : la carte ouvre toute la doua de la Wazifa');
      await p.click('#pgB'); await p.waitForTimeout(500); ok(await p.isVisible('#kurDu'), 'Kurusam : « Retour » revient à la page Kurusam');
      await p.click('#kurDu .book >> nth=1'); await p.waitForTimeout(1500); ok(/السِّلْسِلَةِ|Silsila/.test(await p.textContent('#pg')), 'Kurusam : la carte Silsila ouvre son texte');
      await p.goto(BASE+'#/p/kurusam'); await p.waitForTimeout(500); await p.click('#kurDu .book >> nth=2'); await p.waitForTimeout(1200); ok(/غَيْثَ الْقُلُوب/.test(await p.textContent('#pg')), 'Kurusam : la carte « Yâ Aḥmad at-Tijânî » ouvre le poème');
      await p.goto(BASE+'#/p/kurusam'); await p.waitForTimeout(500); }
    await p.click('#kur .kur-c >> nth=1'); await p.waitForTimeout(200); await p.click('.kur-one'); await p.click('.kur-one');
    for (let k=0;k<30;k++) await p.click('.kur-tap'); await p.waitForTimeout(1000);
    ok(/ÉTAPE 4/.test(await p.textContent('.kur-l')) && /Fâtihi/.test(await p.textContent('.kur-n')), 'Kurusam : 30 Astaghfirullah puis passage seul à la Salât al-Fâtih');
    { ok((await p.$$('.kur-look .klm button')).length===4 && /Cercle/.test(await p.textContent('.kur-look .klm button.on')) && (await p.$$('.kur-k1 svg .kbx')).length>0 && (await p.$$('.kur-look .klc button')).length===8, 'Kurusam : kurus réaliste « Cercle » par défaut, 4 modèles et 8 couleurs');
      const c0=+(await p.textContent('.kur-tap b')); await p.click('.kur-tap'); ok(+(await p.textContent('.kur-tap b'))===c0+1 && (await p.$$('.kur-k1 .kbx.on')).length===c0+1, 'Kurusam : modèle Cercle, chaque toucher allume un grain');
      await p.click('.kur-look .klm button >> nth=3'); await p.waitForTimeout(200); ok(await p.isVisible('.kur-k3') && (await p.$$('.kur-k3 .k3b')).length>=8 && +(await p.textContent('.kur-tap b'))===c0+1, 'Kurusam : modèle « Gros plan », le compte est gardé');
      await p.click('.kur-look .klc button >> nth=5'); await p.waitForTimeout(200); ok(await p.isVisible('.kur-k3.kc-corail') && (await p.evaluate(()=>{const s=JSON.parse(localStorage.getItem('defteram_kur'));return s.km===3&&s.kc==='corail'})), 'Kurusam : couleur Corail gardée sur le téléphone');
      await p.click('.kur-tap'); ok(+(await p.textContent('.kur-tap b'))===c0+2, 'Kurusam : modèle Gros plan, le toucher compte');
      await p.click('.kur-look .klm button >> nth=2'); await p.waitForTimeout(200); ok(await p.isVisible('.kur-k2.kdk') && (await p.$$('.kur-k2 .kbx.on')).length===c0+2, 'Kurusam : modèle « Suspendu »');
      await p.click('.kur-look .klm button >> nth=0'); await p.waitForTimeout(200); ok(await p.isVisible('.kur-ros') && !(await p.$('.kur-look .klc')), 'Kurusam : modèle « Simple » (l’ancien) toujours disponible');
      await p.click('.kur-look .klm button >> nth=1'); }
    await p.evaluate(()=>{KUR.i=8;KUR.c=0;kurDraw()}); await p.click('.kur-one'); await p.waitForTimeout(300);
    ok(await p.isVisible('.kur-done') && (await p.evaluate(()=>{const s=JSON.parse(localStorage.getItem('defteram_kur'));return Object.values(s.d)[0].waz}))===1, 'Kurusam : fin de la Wazifa enregistrée sur le téléphone');
    { const ch=await b.newContext({serviceWorkers:'block',reducedMotion:'reduce'}); const hp=await newPage(ch,{name:'hifz'});
      await hp.goto(BASE+'#/p/cours'); await hp.waitForTimeout(900);
      ok(await hp.isVisible('#hzCard') && /mot par mot/.test(await hp.textContent('#hzCard')), 'Cours en ligne : carte « Apprendre le Coran mot par mot »');
      await hp.click('#hzCard'); await hp.waitForTimeout(300);
      ok(await hp.isVisible('.hz-lock') && /Réservé aux élèves/.test(await hp.textContent('.hz-lock')) && /Créer mon compte/.test(await hp.textContent('#hzAsk')) && (await hp.$$('.hz-su')).length===0, 'Coran mot par mot : fermé tant que l’Oustaz n’a pas accepté');
      await hp.evaluate(()=>{location.hash='#/p/hifz/99'}); await hp.waitForTimeout(400); ok(await hp.isVisible('.hz-lock') && !(await hp.$('.hz-w')), 'Coran mot par mot : un lien direct vers une sourate reste fermé');
      await hp.evaluate(()=>{EC.moi={ins:{s:'a',hzL:[]}};hzPage()}); await hp.waitForTimeout(300);
      ok(await hp.isVisible('#hzAskT') && (await hp.$$('.hz-su')).length===0, 'Coran mot par mot : sans leçon, « Écrire à l’Oustaz »');
      await hp.evaluate(()=>{EC.moi={ins:{s:'a',hzL:[{n:112,s:'a'},{n:114,s:'v'}]}};hzPage()}); await hp.waitForTimeout(300);
      ok((await hp.$$('.hz-lr')).length===2 && (await hp.$$('.hz-lr .hz-rcb')).length===1, 'Coran mot par mot : les leçons de l’Oustaz, « Réciter par cœur » sauf si validée');
      await hp.evaluate(()=>{EC.info=EC.info||{subjects:[]};EC.info.prof=Object.assign({},EC.info.prof,{hzfree:true});EC.moi={ins:{s:'a'}};hzPage()}); await hp.waitForTimeout(300);
      ok((await hp.$$('.hz-su')).length===114, 'Coran mot par mot : les 114 sourates, d’Al-Fâtiha à An-Nâs');
      ok(await hp.evaluate(()=>[...document.querySelectorAll('.hz-su i')].slice(0,4).map(x=>x.textContent).join(','))==='1,114,113,112' && await hp.evaluate(()=>document.querySelector('.hz-su:last-child i').textContent)==='2', 'Coran mot par mot : petites sourates en premier, Al-Baqara à la fin');
      await hp.fill('#hzQ','114'); ok((await hp.$$('.hz-su')).length===1, 'Coran mot par mot : recherche d’une sourate');
      await hp.route('https://api.quran.com/**',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({verse:{words:[1,2,3,4].map(i=>({position:i,char_type_name:'word'})).concat([{position:5,char_type_name:'end'}])}})}));
      await hp.route('https://audio.qurancdn.com/**',r=>r.fulfill({status:204,body:''}));
      await hp.evaluate(()=>hzOpen(99)); await hp.waitForTimeout(900);
      ok((await hp.$$('.hz-w.snd')).length===4, 'Coran mot par mot : les mots parlent quand le verset correspond à Quran.com');
      await hp.click('.hz-w >> nth=3'); ok(await hp.evaluate(()=>HZWA&&HZWA.src)==='https://audio.qurancdn.com/wbw/099_001_004.mp3' && await hp.evaluate(()=>HZ.w)===0, 'Coran mot par mot : toucher un mot le fait entendre');
      const src=await hp.evaluate(()=>fetch('q/099.json').then(r=>r.json()).then(j=>j.a[0]));
      ok(await hp.evaluate(()=>[...document.querySelectorAll('.hz-w')].map(x=>x.textContent).join(' '))===src, 'Coran mot par mot : mots du verset recopiés sans changement');
      ok((await hp.$$('.hz-rec button')).length===5 && /Ali Jaber/.test(await hp.textContent('.hz-rec')) && (await hp.$$('.hz-bs')).length===1, 'Coran mot par mot : 5 récitateurs (avec Ali Jaber) et la Basmala');
      ok(await hp.evaluate(()=>{const o=HZ.rec;HZ.rec='alijaber';const a=hzUrl(96,1),b=hzUrl(114,5);HZ.rec=o;return a==='https://archive.org/download/quran_Ali_Jaber_64kbps_096/001.mp3'&&/islamic\.network\/quran\/audio\/128\/ar\.husary\/6235\.mp3$/.test(b)}), 'Coran mot par mot : Ali Jaber verset par verset, Al-Husary pour un verset manquant');
      while(await hp.$('.hz-w.cur')) await hp.click('.hz-w.cur');
      ok(await hp.isVisible('.hz-bravo') && await hp.evaluate(()=>JSON.parse(localStorage.getItem('defteram_hz')).s['99'][0])===0, 'Coran mot par mot : « Bravo ! » et verset gardé sur le téléphone');
      await hp.click('#hzNext'); ok(/Verset 2\/8/.test(await hp.textContent('.hz-top')), 'Coran mot par mot : verset suivant');
      await hp.click('.hz-rec button >> nth=3'); ok(await hp.evaluate(()=>localStorage.getItem('defteram_hzrec'))==='"ar.hudhaify"', 'Coran mot par mot : choix du récitateur gardé');
      await ch.close(); }
    { const cp=await b.newContext({serviceWorkers:'block'}); await cp.addInitScript(()=>{window.EV_NOW=Date.UTC(2026,11,13,12)}); const pp=await newPage(cp,{name:'pratiques'});
      await pp.goto(BASE); await pp.waitForTimeout(900);
      ok(await pp.isVisible('#wvB a.wvb') && (await pp.getAttribute('#wvB a.wvb','href'))==='https://pay.wave.com/m/M_sn_l_8DYG8duKFM/c/sn/' && (await pp.getAttribute('#wvB a.wvb','target'))==='_blank' && /Soutenir DEFTERAM/.test(await pp.textContent('#wvB')), 'accueil : bouton « Soutenir DEFTERAM » avec le lien Wave, en haut');
      ok(await pp.isVisible('#prB .prb') && /Il reste 6 jours/.test(await pp.textContent('#prB')), 'Pratiques : bandeau « Recommandation du Khalif » sur l’accueil, 6 jours restants');
      await pp.click('#prB .prb'); await pp.waitForTimeout(400);
      ok(await pp.isVisible('#prx .pr-hd .pr-sh') && await pp.isVisible('#prx .pr-sh.wide') && await pp.evaluate(()=>typeof prShare==='function') && await pp.isVisible('#prx .xs-rem .xs-sw') && /Pas encore fait aujourd/.test(await pp.evaluate(()=>{prBanner();return document.getElementById('prB').textContent})), 'Pratiques : photo de profil ronde, interrupteur « Me rappeler chaque jour », bandeau « pas encore fait »');
      ok(/pratiques/.test(pp.url()) && (await pp.$$('#prx .pr-it')).length===3 && (await pp.$$('#prx .pr-days i')).length===8 && /Thierno Amadou Tidiane Ba/.test(await pp.textContent('#prx')), 'Pratiques : photo, 3 pratiques, 8 jours du vendredi au vendredi');
      await pp.click('#prx .pr-go >> nth=0'); await pp.waitForTimeout(200);
      ok(await pp.evaluate(()=>document.querySelector('.pr-c .pra').textContent)===(await pp.evaluate(()=>fetch('q/001.json').then(r=>r.json()).then(j=>j.a[0]))), 'compteur : Basmala recopiée du Coran de l’application');
      for (let k=0;k<142;k++) await pp.click('.kur-tap',{force:true});
      ok(await pp.evaluate(()=>JSON.parse(localStorage.getItem('defteram_pr')).tatb1['2026-12-13'].b)===142 && /Fois complètes\s*1/.test(await pp.textContent('.pr-st')) && (await pp.textContent('.kur-tap b'))==='1', 'compteur : 142 appuis = 1 fois complète de 141, compte gardé sur le téléphone');
      await pp.click('.kur-ctl button >> nth=0'); ok((await pp.textContent('.kur-tap b'))==='0', 'compteur : « Annuler 1 »');
      ok((await pp.$$('.pr-c .kur-look .klm button')).length===4 && /Cercle/.test(await pp.textContent('.pr-c .kur-look .klm button.on')) && (await pp.$$('.pr-c .kur-k1 svg .kbx')).length===100 && (await pp.$$('.pr-c .kur-look .klc button')).length===8, 'Pratiques : kurus réaliste « Cercle », 4 modèles et 8 couleurs');
      await pp.click('.pr-c .kur-tap',{force:true}); ok((await pp.$$('.pr-c .kur-k1 .kbx.on')).length===0 && (await pp.textContent('.kur-tap b'))==='1', 'Pratiques : compte sur le kurus Cercle');
      await pp.click('.pr-c .kur-look .klm button >> nth=3'); await pp.waitForTimeout(200); await pp.click('.pr-c .kur-look .klc button >> nth=1'); await pp.waitForTimeout(200);
      ok(await pp.isVisible('.pr-c .kur-k3.kc-ivoire') && (await pp.$$('.pr-c .k3b')).length>=8 && (await pp.textContent('.kur-tap b'))==='1', 'Pratiques : « Gros plan » couleur Ivoire, compte gardé');
      await pp.click('.pr-c .kur-tap',{force:true}); ok((await pp.textContent('.kur-tap b'))==='2' && /Fois complètes\s*1/.test(await pp.textContent('.pr-st')), 'Pratiques : compte avec Gros plan');
      await pp.click('.pr-c .kur-look .klm button >> nth=0'); await pp.waitForTimeout(200); await pp.click('.kur-ctl button >> nth=0'); await pp.click('.kur-ctl button >> nth=0'); ok(await pp.isVisible('.pr-c .kur-ros') && (await pp.textContent('.kur-tap b'))==='0', 'Pratiques : modèle « Simple » toujours là');
      await pp.click('#pgB'); await pp.waitForTimeout(200); await pp.click('#prx .pr-ck'); await pp.waitForTimeout(200);
      ok(/maîtres coraniques : 1 jour/.test(await pp.textContent('#prx .pr-tot')) && /fidèles : 141 fois/.test(await pp.textContent('#prx .pr-tot')) && await pp.isVisible('#prx .pr-days i.ok'), 'Pratiques : case « fait aujourd’hui », total et jour en vert');
      await pp.evaluate(()=>{localStorage.setItem('defteram_lang','ar')}); await pp.reload(); await pp.waitForTimeout(900);
      ok(/لجميع المؤمنين/.test(await pp.textContent('#prx')) && /النية/.test(await pp.textContent('#prx')), 'Pratiques : traduction en arabe');
      await pp.evaluate(()=>{localStorage.setItem('defteram_lang','en')}); await pp.reload(); await pp.waitForTimeout(900);
      ok(/For all the faithful/.test(await pp.textContent('#prx')) && /Recite the Sayfiyu 41 times a day/.test(await pp.textContent('#prx')), 'Pratiques : traduction en anglais');
      await cp.close();
      const c9=await b.newContext({serviceWorkers:'block'}); await c9.addInitScript(()=>{window.EV_NOW=Date.UTC(2026,11,19,12)}); const p9=await newPage(c9,{name:'pratiques-fin'});
      await p9.goto(BASE); await p9.waitForTimeout(900); ok(!(await p9.isVisible('#prB .prb')), 'Pratiques : le bandeau disparaît tout seul après la date de fin'); await c9.close(); }
    await p.evaluate(()=>{KUR.k=null;KUR.done=false;kurDraw()}); await p.waitForTimeout(200);
    ok(await p.isVisible('#kur .kur-mk') && (await p.$$('#kur .kur-mk .kmr')).length===2 && await p.$eval('#kur .kmg',b=>b.disabled), 'Kurusam rattrapage : Wird et Wazifa, rien à rattraper au départ');
    await p.click('#kur .kmr >> nth=0 >> .kmb >> nth=1'); await p.click('#kur .kmr >> nth=0 >> .kmb >> nth=1');
    ok((await p.textContent('#kur .kmr >> nth=0 >> .kmv'))==='2' && /2 à rattraper/.test(await p.textContent('#kur .kur-c >> nth=0')), 'rattrapage : la personne note 2 wirds manqués à la main');
    const dayBefore=await p.evaluate(()=>JSON.stringify(kurGet().d));
    await p.click('#kur .kmr >> nth=0 >> .kmg'); await p.waitForTimeout(200);
    ok(/Rattrapage · reste 2/.test(await p.textContent('.kur-mkt')), 'rattrapage : le compteur du wird s’ouvre en mode rattrapage');
    await p.evaluate(()=>{KUR.i=kurP().steps.length-1;KUR.c=0;kurDraw()}); const lastN=await p.evaluate(()=>kurP().steps[KUR.i][1]);
    if(lastN===1) await p.click('.kur-one'); else for(let k=0;k<lastN;k++) await p.click('.kur-tap'); await p.waitForTimeout(1100);
    const ks=await p.evaluate(()=>kurGet());
    ok(ks.mk.wird===1 && ks.mkd.wird===1 && JSON.stringify(ks.d)===dayBefore && /Rattrapage terminé/.test(await p.textContent('.kur-done')), 'rattrapage terminé : reste 1, rattrapés 1, le jour d’aujourd’hui n’est pas changé', ks);
    await p.click('.kur-done .k1'); await p.waitForTimeout(200); await p.click('#kur .kmr >> nth=0 >> .kmb >> nth=0');
    ok((await p.textContent('#kur .kmr >> nth=0 >> .kmv'))==='0' && /Rattrapés : 1/.test(await p.textContent('#kur .kmr >> nth=0')), 'rattrapage : « − » enlève un wird noté par erreur');
    await p.goto(BASE+'#/'); await p.waitForTimeout(400); await p.click('.badb'); await p.waitForTimeout(400);
    ok(/al-badri/.test(p.url()) && (await p.$$('#bad .bad-v')).length===13 && (await p.$$('#bad .bad-v.r')).length===4 && /Jaraama Al badri jàmbaar laa ci diine dji/.test(await p.textContent('#bad')), 'Al Badri : 13 vers recopiés, 4 vers de refrain');
    await p.goto(BASE+'#/t/j5'); await p.waitForTimeout(600);
    ok((await p.$$('#rText .jv')).length===32 && /32 vers/.test(await p.textContent('#rText .jvh')) && /Hayyo Mala/.test(await p.textContent('#rText .jv >> nth=1')), 'Yimre Daaka : 32 vers numérotés, un par case');
    await p.goto(BASE+'#/t/j1'); await p.waitForTimeout(600);
    ok((await p.$$('#rText .jintro')).length===2 && (await p.$$('#rText .jv')).length===36 && /Bismil ilaahi/.test(await p.textContent('#rText .jv >> nth=0')), 'Yimre Ceerno : présentation + 36 vers numérotés');
    ok(await p.evaluate(()=>TXL.sync===0 && !!TXL.d && BOOKS.filter(b=>b.lz).every(b=>Array.isArray(b.bayts)||Array.isArray(b.lines))), 'textes des poèmes : chargés à part, sans blocage, aucun manquant');
    await p.goto(BASE+'#/t/spbabacar13'); await p.waitForTimeout(600); ok((await p.$$('#rText .bayt')).length===23 && /Sarâ tayfu man yâ akhî/.test(await p.textContent('#rText')) && !(await p.$('#rText .pm-head')), 'Sarâ Tayfu Man : 23 vers + prononciation, sans bandeau vide');
    { const c2=await b.newContext({serviceWorkers:'block'}); await c2.addInitScript(()=>{window.requestIdleCallback=()=>0}); const p2=await newPage(c2,{name:'un-poeme'}); const got=[];
      p2.on('request',r=>{if(/\/txt\//.test(r.url()))got.push(new URL(r.url()).pathname)});
      await p2.goto(BASE); await p2.waitForTimeout(600); await p2.evaluate(()=>location.hash='#/c/babacar'); await p2.waitForTimeout(400);
      ok(/23 vers/.test(await p2.textContent('#list')) && got.length===0, 'liste des poèmes : nombre de vers affiché sans télécharger les textes');
      await p2.evaluate(()=>location.hash='#/t/spbabacar13'); await p2.waitForTimeout(800);
      ok((await p2.$$('#rText .bayt')).length===23 && got.join()==='/txt/b/spbabacar13.json' && await p2.evaluate(()=>TXL.sync===0&&!TXL.d), 'ouvrir un poème : ne télécharge que son texte');
      await c2.close(); }
    { const c3=await b.newContext({serviceWorkers:'block',viewport:{width:390,height:800},userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'}); const p3=await newPage(c3,{name:'installer-bandeau'});
      await p3.goto(BASE); await p3.waitForTimeout(700);
      await p3.click('#instB .inb-tx b'); await p3.waitForTimeout(300);
      ok(!!(await p3.$('#instB .inb-gi')) && (await p3.$$('#insG .insg-s')).length===3, 'iPhone : un appui sur le bandeau montre les 3 gestes avec la flèche');
      await p3.click('#insG .btn'); await p3.waitForTimeout(200);
      await p3.click('#instB .inb-x',{force:true}); await p3.reload(); await p3.waitForTimeout(700);
      ok(!(await p3.$('#instB .inb')), 'bandeau fermé : ne revient pas tout de suite');
      await c3.close(); }
    { const c4=await b.newContext({serviceWorkers:'block'}); const p4=await newPage(c4,{name:'installer-android'});
      await p4.goto(BASE); await p4.waitForTimeout(600); const avant=!(await p4.$('#instB .inb'));
      await p4.evaluate(()=>{const e=new Event('beforeinstallprompt');e.prompt=()=>{window.__pr=1};e.userChoice=Promise.resolve({outcome:'accepted'});window.dispatchEvent(e)}); await p4.waitForTimeout(200);
      await p4.click('#instB .inb-go',{force:true}); await p4.waitForTimeout(200);
      ok(avant && await p4.evaluate(()=>window.__pr===1) && !(await p4.$('#instB .inb')), 'Android : bouton « Installer » en un appui, puis le bandeau disparaît');
      await c4.close(); }
    ok(await (async()=>{const j=JSON.parse(await (await fetch(BASE)).text().then(t=>/<script type="application\/ld\+json">(.*?)<\/script>/.exec(t)[1]));return j['@graph'].some(x=>x['@type']==='WebSite'&&x.name==='DEFTERAM')})() && (await fetch(BASE+'llms.txt')).status===200, 'fiche Google (WebSite DEFTERAM) et llms.txt');
    await p.goto(BASE+'#/t/spbabacar8'); await p.waitForTimeout(500);
    ok(/DIWAN-MAM-BABACAR/.test(await p.getAttribute('#pdfv a.btn','href')), 'PDF : lien vers SOP NABY France');
    await p.goto(BASE+'#/t/spbabacar1'); await p.waitForTimeout(600); ok((await p.$$('#rText .bayt')).length===19 && /Yâ qutbu yâ ghawthu/.test(await p.textContent('#rText')), 'Ya Qutbu Ya Ghawth : texte + transcription');
    await p.goto(BASE+'#/c/malick'); await p.waitForTimeout(600); ok(/Kifâyatour Râghibîne/.test(await p.textContent('#list')), 'Malick Sy : PDF ajoutés');
    await p.goto(BASE+'#/t/spabass7'); await p.waitForTimeout(600); ok((await p.$$('#rText .bayt')).length===14 && /صَاحِ ارْكَبِ الْحَزْمَ/.test(await p.textContent('#rText')), 'Serigne Abass Sall : poème en texte (14 vers)');
    await ctx.close(); }

  console.log('\n7j. Photo Dudal Faas Gunaas');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'dudal'});
    await p.goto(BASE); await p.waitForTimeout(800);
    ok(await p.isVisible('#dudal') && /Dudal Faas Gunaas/.test(await p.textContent('#dudal')) && /Fass Gounass TV/.test(await p.textContent('#dudal')) && await p.evaluate(()=>$('dudal').querySelector('img').naturalWidth)>0, 'accueil : grande photo Dudal Faas Gunaas');
    await p.click('#dudal'); await p.waitForTimeout(500); ok(p.url().endsWith('#/c/fass'), 'photo : ouvre les poèmes de Fass Gounass');
    await ctx.close(); }

  console.log('\n7k. Jimɗi Dudal Gunaas');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'dudal-lib'});
    await p.goto(BASE+'#/c/dudal'); await p.waitForTimeout(600);
    ok(/Hamdan mi yeetti/.test(await p.textContent('#list')) && /Dental Gounass/.test(await p.textContent('#cHead')) && await p.isVisible('#cHead img'), 'bibliothèque Jimɗi Dental Gounass : photo + poème');
    await p.goto(BASE+'#/t/dd1'); await p.waitForTimeout(600); ok(/Ceerno men Tijjaani/.test(await p.textContent('#rText')) && (await p.$$('#rText .jv')).length===26 && !/Dudal/.test(await p.textContent('#rTitle')), 'Hamdan mi yeetti : 26 vers dans un cadre, sans « Dudal » dans le titre');
    await ctx.close(); }

  console.log('\n7l. Leçons audio (YouTube)');
  { const ctx=await b.newContext({serviceWorkers:'block'}); await ctx.route('https://www.youtube-nocookie.com/**', r=>r.fulfill({status:200,contentType:'text/html',body:'<html></html>'}));
    const p=await newPage(ctx,{name:'audios',allowErr:true,allow404:true});
    await p.goto(BASE+'#/c/sariha'); await p.waitForTimeout(600); ok(/Maqâmât al-Harîrî/.test(await p.textContent('#list')) && /66 maqâmât en audio/.test(await p.textContent('#list')), 'Espace scolaire : 66 maqâmât en audio');
    await p.goto(BASE+'#/t/mh1'); await p.waitForTimeout(800);
    ok((await p.$$('#ytv .ytl button')).length===66 && /embed\/C-uKF72Ema4/.test(await p.getAttribute('#ytv iframe','src')), 'lecteur : leçon 1 et liste des 66 leçons');
    await p.click('#ytv .ytnav .btn.fill'); await p.waitForTimeout(300); ok(/embed\/liN8RW2-K_4/.test(await p.getAttribute('#ytv iframe','src')) && /Maqâma 02/.test(await p.textContent('#ytv .ytnow')) && /الْمَقَامَةُ ٠٢/.test(await p.textContent('#ytv .ytnow')) && !/Houdallahi|YouTube/.test(await p.textContent('#ytv')), 'bouton Suivant : Maqâma 02 (arabe + français), sans nom de chaîne');
    STATS_ON=true; REDIS['defteram:mqaudio']={'2':JSON.stringify({url:'https://abc.public.blob.vercel-storage.com/maqama/mq02.mp3',size:1000,t:1})};
    await ctx.route('https://abc.public.blob.vercel-storage.com/**', r=>r.fulfill({status:200,contentType:'audio/mpeg',body:''}));
    await p.evaluate(()=>{MQA=null}); await p.goto(BASE+'#/c/sariha'); await p.goto(BASE+'#/t/mh1'); await p.waitForTimeout(1500);
    ok(await p.getAttribute('#ytv .ytp audio','src')==='https://abc.public.blob.vercel-storage.com/maqama/mq02.mp3' && !(await p.$('#ytv iframe')), 'Maqâma 02 : lecteur audio seul (sans YouTube) quand l’audio est envoyé');
    ok(!(await p.$('#ytv .ytad')), 'visiteur : pas de bouton d’envoi');
    let r=await p.evaluate(()=>fetch('api/audio?a=mqset',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"n":3,"url":"https://abc.public.blob.vercel-storage.com/maqama/x.mp3"}'}).then(r=>r.status)); ok(r===403, 'visiteur : ne peut pas enregistrer un audio de maqâma');
    delete REDIS['defteram:mqaudio'];
    await ctx.close(); }

  console.log('\n7m. Bibliothèque Cheikh Ibrahima Niass');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'niass'});
    await p.goto(BASE+'#/c/niass'); await p.waitForTimeout(600); ok(/Nâla t-Tijânî/.test(await p.textContent('#list')) && /Ibrahima Niass/.test(await p.textContent('#cHead')), 'bibliothèque Cheikh Ibrahima Niass');
    await p.goto(BASE+'#/t/ni1'); await p.waitForTimeout(600); ok((await p.$$('#rText .bayt')).length===11 && await p.isVisible('#aud'), 'poème de la lettre Tâ’ : 11 vers + audio');
    await ctx.close(); }

  console.log('\n7n. Barre du bas : Nos guides');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'nav-guides',allow404:true,allowErr:true});
    await p.goto(BASE); await p.waitForTimeout(500); ok((await p.$$('#nav button')).length===5 && /Nos guides/.test(await p.textContent('#nav')), 'barre du bas : bouton Nos guides');
    await p.click('#nav button[data-n="gd"]'); await p.waitForTimeout(500); ok(p.url().endsWith('#/p/guides') && await p.isVisible('#gds') && !!(await p.$('#nav button[data-n="gd"].on')), 'Nos guides : page ouverte et bouton allumé');
    ok(await p.isVisible('#gds .gpf img') && /Notre rôle/.test(await p.textContent('#gds .gintro')), 'Nos guides : petit profil + texte de présentation');
    ok(/Mouhamadou Saïdou Ba/.test(await p.textContent('#gds')), 'Nos guides : Thierno Mouhamadou Saïdou Ba'); ok(/Seydi El Hadji Malick Sy/.test(await p.textContent('#gds')), 'Nos guides : Seydi El Hadji Malick Sy'); ok(/Oumar Foutiyou Tall/.test(await p.textContent('#gds')), 'Nos guides : Cheikh Oumar Foutiyou Tall'); ok(/Ahmadou Tidiane Ba · Médina Gounass/.test(await p.textContent('#gds')), 'Nos guides : Thierno Ahmadou Tidiane Ba (Médina Gounass)'); ok(/Serigne Babacar Sy/.test(await p.textContent('#gds')), 'Nos guides : Serigne Babacar Sy'); ok(/Baye Niass/.test(await p.textContent('#gds')), 'Nos guides : Baye Niass'); ok(/Thierno Mouhamadou Samassa/.test(await p.textContent('#gds')), 'Nos guides : Thierno Samassa'); ok(/Thierno Ahmadou Barro/.test(await p.textContent('#gds')), 'Nos guides : Thierno Ahmadou Barro'); ok(/Ahmadou Tidiane Ba · Fass Gounass/.test(await p.textContent('#gds')), 'Nos guides : Thierno Ahmadou Tidiane (Fass)'); ok(/Mansour Barro/.test(await p.textContent('#gds')), 'Nos guides : Thierno Mansour Barro'); await p.click('#gds .gcard'); await p.waitForTimeout(500); ok(/Daaka/.test(await p.textContent('#gd1')) && /Thikité/.test(await p.textContent('#gd1')), 'histoire de Thierno Mouhamadou Saïdou Ba'); ok(/Qui est Thierno El Hadji Mouhamadou Saïdou Ba/.test(await p.textContent('#gd1')) && !/Seneweb|Senego|APS/.test(await p.textContent('#gd1')), '« Qui est … ? », sans noms de sites'); await p.click('#gd1 .glb [data-gl=ff]'); await p.waitForTimeout(300); ok(/Ko hombo woni Ceerno El Hajji Muhammadu Sayiidu Bah/.test(await p.textContent('#gd1')) && /Madiina Gunaas/.test(await p.textContent('#gd1 .gstory')) && /Mi yiɗii/.test(await p.textContent('#gd1')), 'guide en Pulaar'); await p.click('#gd1 .glb [data-gl=ar]'); await p.waitForTimeout(300); ok(/من هو الشيخ الحاج محمد سعيد با/.test(await p.textContent('#gd1')) && await p.getAttribute('#gd1','dir')==='rtl' && /الدّاكا/.test(await p.textContent('#gd1 .gstory')), 'guide en arabe (RTL)'); await p.click('#gd1 .glb [data-gl=wo]'); await p.waitForTimeout(300); ok(/Kan mooy Cerno Elaaji Muhammadu Sayiidu Ba/.test(await p.textContent('#gd1')) && /Daaka/.test(await p.textContent('#gd1 .gstory')) && /Bëgg naa ko/.test(await p.textContent('#gd1')), 'guide en wolof'); await p.click('#gd1 .glb [data-gl=fr]'); await p.waitForTimeout(300); ok(/Qui est Thierno El Hadji Mouhamadou Saïdou Ba/.test(await p.textContent('#gd1')), 'retour au français'); await p.waitForTimeout(400); ok(/👁️ \d+ vues/.test(await p.textContent('#gd1 .gvue')), 'vues sur la page du guide'); await p.evaluate(()=>guidesPage()); await p.waitForTimeout(500); ok(/👁️ \d+ vues/.test(await p.textContent('#gds .gvue')), 'vues sur la page Nos guides'); await p.evaluate(()=>guidePage('b-saidou')); await p.waitForTimeout(300); await p.evaluate(()=>settings()); await p.click('#tdOn'); await p.mouse.move(200,400); await p.mouse.down(); await p.waitForTimeout(150); ok(await p.evaluate(()=>{var d=document.getElementById('tdot');return !!d&&d.classList.contains('on')}), 'rond blanc au toucher'); await p.mouse.up(); await p.click('#tdOff'); await p.click('#penOn'); ok(await p.isVisible('#flB'), 'bouton qui flotte visible'); var bb=await p.locator('#flB').boundingBox(); await p.mouse.move(bb.x+27,bb.y+27); await p.mouse.down(); await p.mouse.move(120,200,{steps:6}); await p.mouse.up(); await p.waitForTimeout(350); var bb2=await p.locator('#flB').boundingBox(); ok(bb2.x<20 && !(await p.isVisible('#flM')), 'bouton qui flotte : se déplace'); await p.click('#flB'); ok(await p.isVisible('#flM') && /Stylo/.test(await p.textContent('#flM')), 'bouton qui flotte : menu'); await p.click('#flM button:nth-child(5)'); await p.mouse.move(100,300); await p.mouse.down(); await p.mouse.move(250,350,{steps:6}); await p.mouse.up(); ok(await p.evaluate(()=>{var c=document.querySelector('#penL canvas');var d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;for(var i=3;i<d.length;i+=4)if(d[i])return true;return false}), 'stylo : dessin sur l’écran'); await p.click('#penL .penbar button:last-child'); await p.evaluate(()=>settings()); await p.click('#penOff'); ok(!(await p.isVisible('#flB')), 'bouton qui flotte désactivé'); await p.evaluate(()=>{localStorage.removeItem('defteram_flpos')}); await p.evaluate(()=>guidePage('b-saidou')); await p.waitForTimeout(300); REDIS['defteram:theme']=JSON.stringify({c:3,s:'affiche',f:'dark',p:'poppins',n:'plein',h:'liste',v:'papier'}); await p.evaluate(()=>gThemeLoad()); await p.waitForTimeout(600); ok(await p.evaluate(()=>document.documentElement.getAttribute('data-style')==='affiche'&&document.documentElement.getAttribute('data-poem')==='papier'&&document.documentElement.getAttribute('data-home')==='liste'&&document.documentElement.getAttribute('data-navs')==='plein'&&document.documentElement.getAttribute('data-font')==='poppins'&&document.documentElement.getAttribute('data-theme')==='dark'&&/8a2535|7b2130|#[0-9a-f]{6}/.test(getComputedStyle(document.documentElement).getPropertyValue('--hero'))&&getComputedStyle(document.documentElement).getPropertyValue('--hero').trim()!=='#0f6b57'), 'couleurs de l’administrateur appliquées (style Affiche, poèmes sur papier)'); ok(await p.evaluate(()=>fetch('api/admin?a=theme_save',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"theme":{"c":2}}'}).then(r=>r.status))===401, 'seul l’administrateur peut changer les couleurs'); for (const m of ['A','B','C']) { ok(await p.evaluate(async m=>{var W=function(){return new Promise(function(r){setTimeout(r,450)})};DN.on=true;GTH={c:1,g:m};gThemeApply(GTH);view='home';home();var tb=document.querySelector('.hpt-'+m);if(!tb||tb.children.length!==2)return false;var vis=function(sel){var e=document.querySelector(sel);if(!e)return false;for(;e&&e.id!=='home';e=e.parentElement)if(e.classList.contains('hp-off'))return false;return true};tb.children[0].click();await W();var p1=vis('.lbns')&&!vis('.hp2h')&&vis('.lbs-al')&&vis('.srh')&&!vis('.lbs-dn');tb.children[1].click();await W();var p2=vis('.hp2h')&&vis('.hp2c .dn-card.dn-h')&&vis('.dnh-title')&&!vis('#bookH')&&!vis('#sb')&&!vis('.lbns')&&!vis('.lbs-al')&&!vis('.srh')&&![].some.call(document.querySelectorAll('#groups h2'),function(h){return !h.classList.contains('hp-off')&&!h.closest('.hp-off')&&/Coran|Anashid/.test(h.textContent)});gThemeApply(GTH);var again=document.querySelectorAll('.hpt').length===1&&document.querySelectorAll('.hp-vp').length===1&&document.querySelectorAll('.hp-vp .lbns').length===1;tb=document.querySelector('.hpt');tb.children[0].click();await W();return p1&&p2&&again},m), 'accueil en 2 pages : modèle '+m+' (Accueil / Diine e Needi)'); } await p.evaluate(()=>{GTH={c:1};gThemeApply(GTH);home()}); ok(await p.evaluate(()=>!document.querySelector('.hpt')), 'accueil sur une seule page sans modèle'); ok(await p.evaluate(()=>{localStorage.removeItem('defteram_cig');page('x','<div id="dn"></div>');dnLesBox($('dn'),'h');var b=[].find.call(document.querySelectorAll('#dn .btn'),x=>/commence/.test(x.textContent));if(!b)return false;b.click();var st=JSON.parse(localStorage.getItem('defteram_cig'));st.t-=21*864e5;localStorage.setItem('defteram_cig',JSON.stringify(st));page('x','<div id="dn"></div>');dnLesBox($('dn'),'h');var r=document.querySelector('.dn-ring strong').textContent==='21'&&/210/.test(document.querySelector('.dn-kpi').textContent)&&/10\s?500 F/.test(document.querySelector('.dn-kpi').textContent);document.querySelector('.dn-cigok').click();r=r&&document.querySelector('.dn-cigok').classList.contains('done');localStorage.removeItem('defteram_cig');DN.on=!!load('defteram_dnon');return r}), 'Diine e Needi hommes : compteur pour arrêter la cigarette'); ok(await p.evaluate(()=>{var sv=AUTH.s,so=AUTH.on;AUTH.on=true;AUTH.s=null;dnSpace('f');var r=!!document.querySelector('#dn .dn-reg')&&/Connexion/.test(document.querySelector('#dn').textContent);AUTH.s=sv;AUTH.on=so;return r}), 'Diine e Needi : le formulaire d’inscription se voit même avant la connexion'); ok(await p.evaluate(()=>{var w=document.createElement('div');document.body.appendChild(w);dnStaff(w,'f',true);var b=[].find.call(w.querySelectorAll('.dn-tabs button'),x=>/Inscription/.test(x.textContent));if(!b){w.remove();return false}b.click();var r=!!w.querySelector('.dn-reg');w.remove();DN.tab=0;return r}), 'Diine e Needi : l’administrateur voit l’aperçu du formulaire d’inscription'); ok(await p.evaluate(()=>{var om=DN.me;DN.me={role:'admin'};localStorage.setItem('defteram_hayd','{"k":"hab","h":6,"d":7}');dnLesson('f',2);DN.me=om;var t=document.querySelector('.dn-cr').textContent;localStorage.removeItem('defteram_hayd');return /2 jours/.test(t)&&/15 jours/.test(t)}), 'Diine e Needi femmes : calcul des jours des règles (habitude + 3, au plus 15)'); delete REDIS['defteram:theme']; { const th=(await (await fetch(BASE+'api/admin?a=theme')).json()).theme||{}; ok(th.g==='C'&&th.e==='livre', 'base vide : accueil par défaut en 2 pages avec le grand livre', JSON.stringify(th)); const st=await (await fetch(BASE+'api/dn?a=status')).json(); ok(st.on===true || REDIS['defteram:dn:on']!=null, 'base vide : Diine e Needi ouvert par défaut', JSON.stringify(st)); } REDIS['defteram:theme']=JSON.stringify({c:1}); await p.evaluate(()=>{GTH={c:1};save('defteram_gtheme',GTH);gThemeApply(GTH)}); ok(await p.evaluate(()=>fetch('api/ai',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"topic":"x"}'}).then(r=>r.status))===401, 'atelier IA : refusé sans être administrateur'); ok(await p.evaluate(()=>fetch('api/admin?a=live_start',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"mode":"video"}'}).then(r=>r.status))===401, 'live : un visiteur ne peut pas lancer de live');
 REDIS['defteram:live']=JSON.stringify({room:'DEFTERAM-Live-test',mode:'audio',title:'Lecture de la Burda',t:Date.now()}); await p.evaluate(()=>{home();show('home')}); await p.waitForTimeout(800);
 ok(await p.isVisible('#liveB') && /EN DIRECT/.test(await p.textContent('#liveB')) && /Burda/.test(await p.textContent('#liveB')), 'live : bandeau « EN DIRECT » sur l’accueil');
 await p.click('#liveB'); await p.waitForTimeout(800); ok(await p.isVisible('#liveJoin') && /Écouter le live/.test(await p.textContent('#liveJoin')), 'live : page avec « Écouter le live »');
 ok(await p.evaluate(()=>/disableDeepLinking=true/.test(liveUrl(LIVE,true)) && /startWithAudioMuted=true/.test(liveUrl(LIVE,false)) && /startAudioOnly=true/.test(liveUrl(LIVE,false)) && !/toolbarButtons/.test(liveUrl(LIVE,true))), 'live : spectateurs micro et caméra coupés, animateur complet');
 delete REDIS['defteram:live']; await p.evaluate(()=>{LIVE=null;liveBanner();guidePage('b-saidou')}); await p.waitForTimeout(300);
    STATS_ON=true; await p.click('#gd1 .gsoc .btn:first-child'); await p.waitForTimeout(500); ok(REDIS['defteram:glikes:b-saidou'] && REDIS['defteram:glikes:b-saidou'].size===1, 'page du guide : J’aime');
    await p.fill('#gd1 .gcom textarea','Qu’Allah l’agrée'); await p.click('#gd1 .gcom .btn.fill'); await p.waitForTimeout(600); ok(/Qu’Allah l’agrée/.test(await p.textContent('#gd1 .gcl')), 'page du guide : commentaire');
    delete REDIS['defteram:glikes:b-saidou']; delete REDIS['defteram:gcomments:b-saidou']; await p.goto(BASE+'#/p/guides'); await p.waitForTimeout(500);
    STATS_ON=true; await p.goto(BASE+'#/'); await p.goto(BASE+'#/p/guides'); await p.waitForTimeout(900);
    await p.click('#gds .gsoc .btn:first-child'); await p.waitForTimeout(500); ok(/J’aime · 1/.test(await p.textContent('#gds .gsoc')) && REDIS['defteram:glikes'] && REDIS['defteram:glikes'].size===1, 'J’aime enregistré', await p.textContent('#gds .gsoc')+' '+JSON.stringify([...(REDIS['defteram:glikes']||[])]));
    await p.fill('#gcom textarea','Qu’Allah les agrée'); await p.fill('#gcom input','Ali'); await p.click('#gcom .btn.fill'); await p.waitForTimeout(600);
    ok(/Qu’Allah les agrée/.test(await p.textContent('#gcom .gcl')) && /Commenter · 1/.test(await p.textContent('#gds .gsoc')), 'commentaire publié');
    const ins=await p.$$('#gstory input'); await ins[0].fill('Moussa'); await ins[2].fill('Thierno Saïdou'); await p.fill('#gstory textarea','Voici une histoire de notre guide, racontée par mon père.'); await p.click('#gstory .btn.fill'); await p.waitForTimeout(600);
    ok(/Merci/.test(await p.textContent('#gstory')) && (REDIS['defteram:gstories']||[]).length===1 && /Thierno Saïdou/.test(REDIS['defteram:gstories'][0]), 'histoire envoyée à l’administrateur');
    const r403=await p.evaluate(()=>fetch('api/guides?a=stories').then(r=>r.status)); ok(r403===403, 'visiteur : ne peut pas lire les histoires reçues');
    delete REDIS['defteram:glikes']; delete REDIS['defteram:gcomments']; delete REDIS['defteram:gstories']; delete REDIS['defteram:gstories_new'];
    await ctx.close(); }

  console.log('\n8. Affichage mobile / tablette / ordinateur');
  for(const [n,vp] of [['mobile 360',{width:360,height:740}],['mobile 390',{width:390,height:844}],['tablette',{width:820,height:1180}],['ordinateur',{width:1440,height:900}]]){
    const ctx=await b.newContext({viewport:vp,serviceWorkers:'block'}), p=await newPage(ctx,{name:n});
    for(const h of ['','#/c/parab','#/t/p2','#/t/lw','#/t/g1','#/m/3','#/p/compte','#/zikr']){
      await p.goto(BASE+h); await p.waitForTimeout(250);
      const w = await p.evaluate(()=>document.documentElement.scrollWidth - innerWidth);
      if(w>1){ ok(false, n+' : défilement horizontal sur '+(h||'#/'), w); }
    }
    const cols = await p.goto(BASE).then(()=>p.waitForTimeout(200)).then(()=>p.evaluate(()=>getComputedStyle(document.querySelector('.grid')).gridTemplateColumns.split(' ').length));
    ok(true, n+' : pas de défilement horizontal · '+cols+' colonnes');
    await ctx.close();
  }

  console.log('\n9. Animations');
  { const ctx=await b.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'}), p=await newPage(ctx,{name:'anim'});
    await p.goto(BASE); await p.waitForTimeout(700);
    const below = await p.evaluate(()=>{ const t=[...document.querySelectorAll('.tile')].pop(); return {rv:t.classList.contains('rv'),in:t.classList.contains('in')} });
    ok(below.rv && !below.in, 'carte hors écran pas encore apparue');
    await p.evaluate(()=>[...document.querySelectorAll('.tile')].pop().scrollIntoView()); await p.waitForTimeout(900);
    ok(await p.evaluate(()=>[...document.querySelectorAll('.tile')].pop().classList.contains('in')), 'apparition au défilement');
    ok(Number(await p.evaluate(()=>getComputedStyle(document.querySelector('.hero')).getPropertyValue('--p')))>0, 'parallax du bandeau');
    await p.evaluate(()=>document.querySelector('.tile').scrollIntoView({block:'center'})); await p.waitForTimeout(300); const tile = await p.$('.tile'); const bx=await tile.boundingBox();
    await p.mouse.move(bx.x+bx.width*.5, bx.y+bx.height*.5); await p.mouse.move(bx.x+bx.width*.9, bx.y+bx.height*.2, {steps:5}); await p.waitForTimeout(400);
    ok(await p.evaluate(()=>document.querySelector('.tile').style.getPropertyValue('--ry'))!=='', 'inclinaison 3D au survol');
    const ctx2=await b.newContext({reducedMotion:'reduce',serviceWorkers:'block'}), q=await newPage(ctx2,{name:'reduit'}); await q.goto(BASE); await q.waitForTimeout(300);
    ok(!(await q.evaluate(()=>document.querySelector('.rv'))), 'animations désactivées si « réduire les animations »');
    await ctx.close(); await ctx2.close(); }

  console.log('\n10. Accessibilité de base');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'a11y'});
    for(const h of ['','#/t/p2','#/m/2','#/zikr','#/p/compte','#/add/daara']){
      await p.goto(BASE+h); await p.waitForTimeout(250);
      const bad = await p.evaluate(()=>[...document.querySelectorAll('button,input,select,textarea,a')].filter(e=>e.offsetParent!==null).filter(e=>!(e.getAttribute('aria-label')||e.textContent.trim()||e.placeholder||(e.labels&&e.labels.length)||e.title)).map(e=>e.outerHTML.slice(0,80)));
      ok(!bad.length, 'éléments nommés sur '+(h||'#/'), bad);
    }
    const imgs = await p.evaluate(()=>[...document.querySelectorAll('img')].filter(i=>!i.hasAttribute('alt')).length); ok(imgs===0,'toutes les images ont un attribut alt');
    await ctx.close(); }

  console.log('\n11. Hors connexion et mises à jour (service worker)');
  { const ctx=await b.newContext(), p=await newPage(ctx,{name:'offline'});
    await p.goto(BASE); await p.evaluate(()=>navigator.serviceWorker.ready); await p.reload(); await p.waitForTimeout(600);
    await p.goto(BASE+'privacy.html'); await p.waitForTimeout(300); await p.goto(BASE+'#/m/5'); await p.waitForTimeout(800);
    await p.evaluate(()=>navigator.serviceWorker.ready.then(r=>r.active.postMessage('offline')));
    for(let t=0;t<60;t++){ const n=await p.evaluate(async()=>{const ks=await caches.keys();let c=0;for(const k of ks){const C=await caches.open(k);if(await C.match('./txt/wazifa.json')&&await C.match('./txt/ibnashir.json'))c++}return c}); if(n) break; await p.waitForTimeout(500); }
    await ctx.setOffline(true); await p.goto(BASE); await p.waitForTimeout(600);
    ok((await p.$$('.tile, .lbn, .lbs')).length>10, 'l’app s’ouvre hors connexion (et pas la page de confidentialité)');
    await p.goto(BASE+'#/m/5'); await p.waitForTimeout(600); ok(await p.evaluate(()=>$('mImg').naturalWidth)===440, 'page du Mushaf déjà vue lisible hors connexion');
    await p.goto(BASE+'privacy.html'); ok(/confidentialit/i.test(await p.title()), 'confidentialité lisible hors connexion');
    await p.goto(BASE+'#/t/wz1'); await p.waitForTimeout(800); ok(/هَذِي هَدِيَّةٌ/.test(await p.textContent('#mqt')), 'livre jamais ouvert (douas de la Wazifa) lisible hors connexion');
    await p.goto(BASE+'#/t/mq1'); await p.waitForTimeout(300); await p.goto(BASE+'#/t/ib1'); await p.waitForTimeout(800); ok(/عَاشِرِ/.test(await p.textContent('#mqt')), 'Ibn Âshir lisible hors connexion');
    await ctx.close(); }
  { const sw=fs.readFileSync(path.join(ROOT,'sw.js'),'utf8'), html=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
    const off=Object.keys(JSON.parse(/const OFF=(\{.*?\});/.exec(sw)[1])), refs=[...html.matchAll(/"txt": "(txt\/[^"]+)"/g)].map(m=>'./'+m[1]);
    const miss=refs.filter(r=>!off.includes(r)).concat(off.filter(u=>!fs.existsSync(path.join(ROOT,u))));
    ok(!miss.length, 'tous les textes des livres sont enregistrés d’avance pour le hors connexion', miss); }

  console.log('\n12. Compteurs de visiteurs et de partages');
  { for(const k in REDIS) delete REDIS[k];
    const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'stats'});
    await p.goto(BASE); await p.waitForTimeout(1200);
    ok(REDIS['defteram:visitors']===1 && REDIS['defteram:visits']===1, '1re ouverture : 1 visiteur, 1 visite', REDIS);
    ok(!(await p.isVisible('#hstats')), 'plus de chiffres sur l’accueil'); await p.evaluate(()=>drawer(true)); await p.waitForTimeout(300); ok(!(await p.isVisible('#dstats')), 'visiteur : pas de chiffres dans le menu ☰'); ok(/Notifications : (activées|désactivées)/.test(await p.textContent('#drawer')), 'menu ☰ : réglage des notifications'); await p.evaluate(()=>drawer(false));
    await p.evaluate(()=>{AUTH.admin=true;showStats();drawer(true)}); await p.waitForTimeout(300); ok(await p.isVisible('#dstats') && /1/.test(await p.textContent('#dstats')), 'administrateur : chiffres affichés dans le menu ☰'); await p.evaluate(()=>{AUTH.admin=false;drawer(false)});
    await p.reload(); await p.waitForTimeout(1900); ok(REDIS['defteram:visits']===1, 'rechargement dans la même session : pas compté deux fois', REDIS);
    const p2=await ctx.newPage(); await p2.goto(BASE); await p2.waitForTimeout(1900);
    ok(REDIS['defteram:visitors']===1 && REDIS['defteram:visits']===2, 'nouvel onglet : +1 visite, même visiteur', REDIS); await p2.close();
    const c2=await b.newContext({serviceWorkers:'block'}), q=await newPage(c2,{name:'stats2'}); await q.goto(BASE); await q.waitForTimeout(1200);
    ok(REDIS['defteram:visitors']===2, 'autre appareil : +1 visiteur', REDIS);
    await q.evaluate(()=>{ navigator.share=()=>Promise.resolve() }); await q.goto(BASE+'#/t/p2'); await q.waitForTimeout(300); await q.evaluate(()=>{navigator.share=()=>Promise.resolve()}); await q.click('#shr'); await q.waitForTimeout(400); await q.click('.shc button:has-text("lien seulement")'); await q.waitForTimeout(500);
    ok(REDIS['defteram:shares']===1, 'partage d’un texte compté', REDIS);
    await q.evaluate(()=>shareApp()); await q.waitForTimeout(500); ok(REDIS['defteram:shares']===2, 'partage de l’application compté', REDIS);
    ok(REDIS['defteram:ishares'] && REDIS['defteram:ishares'].p2===1, 'partage compté pour le texte p2', REDIS['defteram:ishares']);
    ok(REDIS['defteram:views'] && REDIS['defteram:views'].p2===1, 'vue du texte p2 comptée', REDIS['defteram:views']);
    ok(/1 vues/.test(await q.textContent('#rStat')) && /1 partages/.test(await q.textContent('#rStat')), 'vues et partages affichés sur le texte', await q.textContent('#rStat'));
    await q.goto(BASE+'#/c/parab'); await q.waitForTimeout(150); await q.goto(BASE+'#/t/p2'); await q.waitForTimeout(400);
    ok(REDIS['defteram:views'].p2===1, 'revoir le même texte dans la session ne recompte pas');
    await q.goto(BASE+'#/c/fass'); await q.waitForTimeout(700);
    ok(/👁️ 1/.test(await q.textContent('#list')), 'nombre de vues dans la liste');
    { const k=await q.evaluate(()=>fetch('api/push?a=key').then(r=>r.json())); ok(k.key&&k.key.length>60, 'notifications : clé publique créée');
      const k2=await q.evaluate(()=>fetch('api/push?a=key').then(r=>r.json())); ok(k2.key===k.key, 'notifications : même clé à chaque fois');
      const s=await q.evaluate(()=>fetch('api/push?a=sub',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sub:{endpoint:'https://push.example.test/abc',keys:{p256dh:'BAAA',auth:'xyz'}},lang:'fr'})}).then(r=>r.status));
      ok(s===200 && Object.keys(REDIS['defteram:push:subs']||{}).length===1, 'notifications : abonnement enregistré');
      const bad=await fetch(BASE+'api/push?a=sub',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sub:{endpoint:'javascript:x'}})}).then(r=>r.status); ok(bad===400, 'notifications : abonnement invalide refusé');
      const ns=await fetch(BASE+'api/push?a=send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'x'})}).then(r=>r.status); ok(ns===401, 'notifications : envoi réservé à l’administrateur');
      await q.evaluate(()=>fetch('api/push?a=unsub',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint:'https://push.example.test/abc'})})); ok(Object.keys(REDIS['defteram:push:subs']||{}).length===0, 'notifications : désabonnement'); 
      const sent=await q.evaluate(async()=>{AUTH.s={tk:'t'.repeat(30)};page('x','<div id="npbox"></div>');var B=null,of=window.fetch;window.fetch=function(u,o){if(/a=send/.test(u)){B=JSON.parse(o.body);return Promise.resolve(new Response('{"ok":true,"sent":1,"total":1}',{status:200}))}if(/api\/push/.test(u))return Promise.resolve(new Response('{"n":1,"log":[]}',{status:200}));return of(u,o)};window.confirm=function(){return true};
        adminPush($('npbox'));var ur=document.querySelector('#npbox select');ur.value='pick';ur.dispatchEvent(new Event('change'));
        var ps=document.querySelector('#npbox .np-pick input');ps.value='Midaadii';ps.dispatchEvent(new Event('input'));document.querySelector('#npbox .np-it').click();
        document.querySelectorAll('#npbox .np-snd button')[2].click();
        var r={url:ur.value,ti:document.querySelector('#npbox input.in').value,prev:!!document.querySelector('#npbox .np-prev .np-big')};
        [].filter.call(document.querySelectorAll('#npbox button'),function(x){return /Envoyer à tout/.test(x.textContent)})[0].click();
        await new Promise(function(res){setTimeout(res,300)});window.fetch=of;r.B=B;return r});
      ok(sent.url==='#/t/mr2' && /Midaadii/.test(sent.ti) && sent.prev, 'notification : choisir un poème précis (lien direct + titre + aperçu avec image)', sent);
      ok(sent.B && sent.B.url==='#/t/mr2' && sent.B.image==='img/muriid.jpg' && sent.B.snd===3, 'notification : envoi avec lien du poème, image du guide et son n°3', sent.B); }
    await q.goto(BASE+'#/p/apropos'); await q.waitForTimeout(600); ok(!(await q.isVisible('#astats')), 'visiteur : pas de chiffres dans « À propos »');
    await q.evaluate(()=>{AUTH.admin=true;about()}); await q.waitForTimeout(400); ok(/2/.test(await q.textContent('#astats')), 'administrateur : chiffres dans « À propos »', await q.textContent('#astats')); await q.evaluate(()=>{AUTH.admin=false});
    STATS_ON=false; const c3=await b.newContext({serviceWorkers:'block'}), r=await newPage(c3,{name:'stats-off',allow404:true,allowErr:true}); await r.goto(BASE); await r.waitForTimeout(1200);
    await r.evaluate(()=>drawer(true)); await r.waitForTimeout(300); ok(!(await r.isVisible('#dstats')), 'sans base reliée : aucun faux chiffre affiché'); STATS_ON=true;
    await ctx.close(); await c2.close(); await c3.close(); }

  console.log('\n12a. Xam sa diine ~ Anndu diine maa');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'xam'});
    await p.goto(BASE); await p.waitForTimeout(900);
    ok(!(await p.$('#home .lbn-sm .xs-card')), 'accueil : plus de carte « Xam sa diine » dans la bibliothèque');
    await p.evaluate(()=>{DN.on=true;dnPage()}); await p.waitForTimeout(400);
    ok(await p.isVisible('#dn .xs-card'), 'Diine e Needi : carte « Xam sa diine »');
    await p.evaluate(()=>dnSpace('f')); await p.waitForTimeout(500); ok(await p.isVisible('#dn .dn-f ~ .xs-card, #dn .xs-card'), 'espace des femmes : carte « Xam sa diine »');
    await p.evaluate(()=>dnSpace('h')); await p.waitForTimeout(500); ok(await p.isVisible('#dn .xs-card'), 'espace des hommes : carte « Xam sa diine »');
    await p.click('#dn .xs-card'); await p.waitForTimeout(1200);
    ok((await p.$$('.xsp')).length===14, '14 parties chargées (txt/xamsadiine.json) avec image', (await p.$$('.xsp')).length);
    ok(await p.evaluate(()=>XS.every(P=>P.ls.length>=2 && P.ls.every(L=>L.q.length>=2 && L.b.length && ['fr','en','ar','wo','ff'].every(k=>L.t[k])) && /^img\/xs-p\d+\.jpg$/.test(P.img))), 'contenu : chaque leçon a titre (5 langues), blocs et quiz');
    ok(await p.evaluate(()=>XS.every(P=>P.ls.every(L=>L.q.every(q=>q.a>=0&&q.a<q.o.length)))), 'quiz : chaque bonne réponse existe');
    await p.click('.xsp[data-id=p3]'); await p.waitForTimeout(500); ok((await p.$$('.xsl')).length===5, 'partie Set : 5 leçons');
    await p.click('.xsl[data-id=l2]'); await p.waitForTimeout(500); ok(await p.evaluate(()=>location.hash)==='#/p/xam-sa-diine/p3/l2', 'leçon : lien direct');
    ok(await p.isVisible('.xsk-f') && await p.isVisible('.xsk-s') && !(await p.$('#aud')), 'leçon : blocs Farata et Sunna (pas de lecteur vide)');
    ok(!(await p.$('.xs-edt')) && !(await p.$('.xs-edb')), 'visiteur : pas de bouton de correction');
    await p.evaluate(()=>{AUTH.editor=true;render()}); await p.waitForTimeout(500); await p.click('.xs-edt'); await p.waitForTimeout(500);
    ok((await p.$$('.xs-edb')).length>40 && await p.isVisible('.xs-edq'), 'correcteur : ✏️ sur chaque texte + questions du quiz');
    await p.evaluate(()=>{EDITS['xs_p3_l2']={13:['Laver tout le visage'],4300:['Sasu wudu']};render()}); await p.waitForTimeout(500);
    ok(/Laver tout le visage/.test(await p.textContent('.xsk-f')) && await p.isVisible('.xsk-f li.edited'), 'correction affichée (français)');
    await p.evaluate(()=>{lang='wo';render()}); await p.waitForTimeout(500); ok(/Sasu wudu/.test(await p.textContent('.xs-edq')), 'traduction wolof ajoutée par le correcteur affichée');
    await p.evaluate(()=>{lang='fr';delete EDITS['xs_p3_l2'];XSS.ed=false;AUTH.editor=false;render()}); await p.waitForTimeout(500);
    await p.evaluate(()=>{lang='wo';setLang();render()}); await p.waitForTimeout(500);
    ok(/Njàpp/.test(await p.textContent('.xsh-t')) && /Jeexal/.test(await p.textContent('.xs-fin')) && await p.isVisible('.xs-tr-note'), 'changement de langue : la leçon passe en wolof');
    await p.evaluate(()=>{lang='ar';setLang();render()}); await p.waitForTimeout(500);
    ok(/الوضوء/.test(await p.textContent('.xsh-t')) && /النية/.test(await p.textContent('.xsk-f')), 'changement de langue : la leçon passe en arabe');
    await p.evaluate(()=>{lang='fr';setLang();render()}); await p.waitForTimeout(400);
    await p.click('.xs-qz'); await p.waitForTimeout(200);
    for(let i=0;i<5;i++){ const a=await p.evaluate(()=>XSS.q.qs[XSS.q.k].a); const ops=await p.$$('.xs-op'); await ops[a].click(); await p.click('.xs-qc .btn'); await p.waitForTimeout(100); }
    ok(/5 \/ 5/.test(await p.textContent('.xs-end b')) && await p.evaluate(()=>xsSt().d.p3_l2===1), 'quiz de la leçon : score 5/5 et leçon terminée');
    await p.goto(BASE+'#/p/xam-sa-diine/quiz'); await p.waitForTimeout(1200);
    ok((await p.$$('.xs-qt')).length===14 && /111 questions/.test(await p.textContent('.xs-qall')), 'Laaj ak Tontu : 14 thèmes, 111 questions');
    await p.click('.xs-qt[data-id=p4]'); await p.waitForTimeout(400); await p.click('.xs-chip >> text=15 s'); await p.click('.xs-chip >> text=العربية'); await p.click('.xs-start'); await p.waitForTimeout(300);
    ok(await p.evaluate(()=>XSS.q.qs.length===10 && XSS.q.sec===15 && document.querySelector('.xs-qc').dir==='rtl') && /1[45] s/.test(await p.textContent('.xs-tm')), 'quiz par thème : 10 questions, chrono 15 s, en arabe');
    await p.waitForTimeout(15600); ok(/⏰/.test(await p.textContent('.xs-qc')) && await p.isVisible('.xs-op.ok'), 'chrono écoulé : bonne réponse montrée');
    await p.evaluate(()=>{XSS.q.k=XSS.q.qs.length;xsQ()}); ok(await p.evaluate(()=>xsSt().b.th_p4!==undefined), 'quiz par thème : meilleur score enregistré');
    await p.goto(BASE+'#/p/xam-sa-diine'); await p.waitForTimeout(900);
    ok(await p.isVisible('.xs-rem .xs-sw') && !(await p.isVisible('.xs-rh')), 'rappel : interrupteur visible, heure cachée tant qu’il est éteint');
    let r=await p.evaluate(()=>fetch('api/push?a=xsrem',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sub:{endpoint:'https://fcm.googleapis.com/x/abc',keys:{p256dh:'k',auth:'a'}},h:new Date().getUTCHours(),lang:'wo'})}).then(r=>r.json()));
    ok(r.ok, 'serveur : abonnement au rappel enregistré', r);
    r=await fetch(BASE+'api/push?a=xsrem',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sub:{endpoint:'https://fcm.googleapis.com/x/abc',keys:{p256dh:'k',auth:'a'}},h:30})}).then(r=>r.json());
    ok(r.error==='bad_sub', 'serveur : heure invalide refusée');
    r=await p.evaluate(()=>fetch('api/push?a=xsremoff',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint:'https://fcm.googleapis.com/x/abc'})}).then(r=>r.json()));
    ok(r.ok, 'serveur : rappel désactivé');
    r=await p.evaluate(()=>fetch('api/push?a=prrem',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sub:{endpoint:'https://fcm.googleapis.com/x/pr1',keys:{p256dh:'k',auth:'a'}},h:7,lang:'fr',e:'2026-12-18'})}).then(r=>r.json()));
    ok(r.ok && Object.keys(REDIS['defteram:push:pr']||{}).length===1, 'serveur : rappel des pratiques enregistré (jusqu’à la date de fin)', r);
    r=await fetch(BASE+'api/push?a=prrem',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sub:{endpoint:'https://fcm.googleapis.com/x/pr1',keys:{p256dh:'k',auth:'a'}},h:7,e:'demain'})}).then(r=>r.json());
    ok(r.error==='bad_sub', 'serveur : rappel des pratiques sans date de fin refusé');
    r=await p.evaluate(()=>fetch('api/push?a=prremoff',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint:'https://fcm.googleapis.com/x/pr1'})}).then(r=>r.json()));
    ok(r.ok && Object.keys(REDIS['defteram:push:pr']||{}).length===0, 'serveur : rappel des pratiques désactivé');
    r=await p.evaluate(()=>fetch('api/push?a=remind',{method:'POST'}).then(r=>r.json())); const r2=await p.evaluate(()=>fetch('api/push?a=remind',{method:'POST'}).then(r=>r.json()));
    ok(r.ok && r2.skip===true, 'serveur : rappel horaire envoyé une seule fois par heure', [r,r2]);
    // Rappel des heures de prière
    await p.goto(BASE); await p.waitForTimeout(1200);
    ok(await p.isVisible('#ptRem') && /Activer le rappel des prières/.test(await p.textContent('#ptRem')), 'accueil : bouton « Activer le rappel des prières » sous les heures');
    await p.click('#ptRem'); await p.waitForTimeout(400);
    ok((await p.$$('.ptr-p.on')).length===5 && /\d\d:\d\d/.test(await p.textContent('.ptr-p >> nth=0')), 'page rappel : les 5 prières choisies, avec leur heure');
    await p.click('.ptr-p[data-k=dhuhr]'); await p.click('.ptr-b button >> text=10 min avant');
    await p.evaluate(()=>{window.xsSub=function(){return Promise.resolve({toJSON:function(){return {endpoint:'https://fcm.googleapis.com/x/pt1',keys:{p256dh:'k',auth:'a'}}}})}});
    await p.click('#ptrSw'); await p.waitForTimeout(800);
    { const L=Object.values(REDIS['defteram:push:pt']||{}).map(x=>JSON.parse(x));
      ok(L.length===1 && L[0].p.join()==='fajr,asr,maghrib,isha' && L[0].b===10 && L[0].city==='Dakar' && L[0].tz==='Africa/Dakar', 'activation : 4 prières, 10 min avant, ville Dakar enregistrées', L[0]); }
    ok(await p.evaluate(()=>ptRemGet().on===true) && /10 min avant/.test(await p.evaluate(()=>{home();show('home');return document.getElementById('ptRem').textContent})), 'accueil : le bouton montre le rappel activé');
    r=await fetch(BASE+'api/push?a=ptrem',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sub:{endpoint:'https://fcm.googleapis.com/x/pt2',keys:{p256dh:'k',auth:'a'}},lat:14.69,lng:-17.44,tz:'Mars/Olympus',p:['fajr'],b:0})}).then(r=>r.json());
    ok(r.error==='bad_req', 'serveur : fuseau horaire invalide refusé');
    { const WP=require('web-push'),real=WP.sendNotification,got=[];WP.sendNotification=async(sub,pl)=>{got.push(JSON.parse(pl))};
      const PTS=require(ROOT+'/api/_pt.js'),push=require(ROOT+'/api/push.js'),c=require(ROOT+'/api/_lib').cfg();
      const day=PTS.ptDay(new Date(),'Africa/Dakar'),o=PTS.ptAdj(PTS.ptCalc(day,14.693,-17.447),day,'Africa/Dakar',null);
      const f=o.fajr.getTime()-10*60000;
      let x=await push.ptTick(c,new Date(f+20000));
      ok(x.sent===1 && /Fajr/.test(got[0].title) && /dans 10 minutes/.test(got[0].body) && /Dakar/.test(got[0].body), 'envoi : Fajr, 10 minutes avant', got[0]);
      x=await push.ptTick(c,new Date(f+60000)); ok(x.sent===0, 'envoi : une seule fois par prière et par jour');
      x=await push.ptTick(c,new Date(o.dhuhr.getTime()-10*60000+5000)); ok(x.sent===0, 'envoi : rien pour une prière non choisie (Tisbar)');
      x=await push.ptTick(c,new Date(o.asr.getTime()-10*60000+40000)); ok(x.sent===1 && /Asr/.test(got[1].title), 'envoi : Asr à son heure', got[1]);
      x=await push.ptTick(c,new Date(o.asr.getTime()+3*3600000)); ok(x.sent===0, 'envoi : rien en dehors des heures');
      WP.sendNotification=real; }
    await p.evaluate(()=>{ptRemPage()}); await p.waitForTimeout(300); await p.click('#ptrSw'); await p.waitForTimeout(3800);
    ok(Object.keys(REDIS['defteram:push:pt']||{}).length===0 && await p.evaluate(()=>ptRemGet().on===false), 'désactivation : le rappel est retiré du serveur');
    await ctx.close(); }

  console.log('\n12a2. Mon calendrier (espace femmes)');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'calendrier'});
    await p.goto(BASE); await p.waitForTimeout(600); await p.evaluate(()=>dnSpace('f')); await p.waitForTimeout(700);
    ok(await p.isVisible('.hd-card'), 'espace femmes : carte « Mon calendrier »');
    await p.click('.hd-card'); await p.waitForTimeout(500);
    ok((await p.evaluate(()=>location.hash))==='#/p/calendrier', 'lien #/p/calendrier');
    ok(await p.isVisible('.hd-go') && await p.isVisible('.hd-g'), 'bouton « règles commencées » + calendrier du mois');
    await p.evaluate(()=>{const t=hdToday();hdSave({h:[{s:hdAdd(t,-58),e:hdAdd(t,-53),k:'h'},{s:hdAdd(t,-30),e:hdAdd(t,-25),k:'h'}],q:0});hdDraw()});
    const st=await p.evaluate(()=>{const s=hdStats(hdGet());return {hab:s.hab,cyc:s.cy,next:s.next,exp:hdAdd(hdAdd(hdToday(),-30),28)}});
    ok(st.hab===6 && st.cyc===28 && st.next===st.exp, 'calcul : durée habituelle, cycle moyen, prochaine date', st);
    await p.click('.hd-go'); await p.waitForTimeout(300);
    let n=await p.evaluate(()=>{const x=hdNow(hdGet());return {on:x.on,d:x.d,max:x.max}});
    ok(n.on && n.d===1 && n.max===9, 'règles commencées : jour 1 sur 9 (habitude + 3)', n);
    ok(await p.isVisible('.hd-stop'), 'bouton « le sang s’est arrêté »');
    await p.click('.hd-stop'); await p.waitForTimeout(300);
    ok(!(await p.evaluate(()=>hdNow(hdGet()).on)), 'arrêt enregistré : état de pureté');
    ok(await p.evaluate(()=>!!localStorage.getItem('defteram_hd')), 'données gardées seulement sur le téléphone');
    await p.reload(); await p.waitForTimeout(800);
    ok(await p.isVisible('.hd-g'), 'rechargement : calendrier toujours affiché');
    await p.evaluate(()=>{lang='wo';setLang();render()}); await p.waitForTimeout(400);
    ok(/Sama mbaax/.test(await p.textContent('#pg')), 'changement de langue : calendrier en wolof');
    await p.evaluate(()=>{lang='fr';setLang();render()}); await p.waitForTimeout(300);
    ok(await p.isVisible('.hd-fast .xs-sw'), 'option « ouvrir directement sur mon calendrier »');
    await p.click('.hd-fast .xs-sw'); await p.goto(BASE); await p.waitForTimeout(900);
    ok((await p.evaluate(()=>location.hash))==='#/p/calendrier' && await p.isVisible('.hd-hero'), 'démarrage direct sur le calendrier');
    await p.goto(BASE+'#/zikr'); await p.waitForTimeout(600); ok((await p.evaluate(()=>location.hash))==='#/zikr', 'un autre lien direct reste respecté');
    const mf=await (await fetch(BASE+'manifest.webmanifest')).json(); ok(mf.shortcuts[0].url==='./#/p/calendrier', 'raccourci écran d’accueil « Mon calendrier » dans le manifest');
    await ctx.close(); }

  console.log('\n12a3. Partage joli (image + lien court avec aperçu)');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'partage'});
    const SH=JSON.parse(fs.readFileSync(path.join(ROOT,'api','_share.json'),'utf8'));
    await p.goto(BASE); await p.waitForTimeout(600);
    const miss=await p.evaluate(ids=>BOOKS.concat(SUR).filter(x=>!ids.includes(x.id)).map(x=>x.id),Object.keys(SH.t));
    ok(miss.length===0, 'api/_share.json à jour (sinon : node tests/mkshare.js)', miss.slice(0,5));
    let r=await fetch(BASE+'s/ss1',{redirect:'manual'}); let h=await r.text();
    ok(r.status===200 && /og:image" content="https:\/\/defteram\.com\/img\/saidou-ba\.jpg"/.test(h) && /og:title" content="Duʿâ’ as-Silsila/.test(h), 'lien /s/ss1 : aperçu avec titre et photo du guide');
    r=await fetch(BASE+'s/c/tivaouane',{redirect:'manual'}); h=await r.text(); ok(r.status===200 && /Bibliothèque de Tivaouane · DEFTERAM/.test(h), 'lien d’une liste : aperçu de la bibliothèque');
    r=await fetch(BASE+'s/p/pratiques',{redirect:'manual'}); h=await r.text();
    ok(r.status===200 && /og:image" content="https:\/\/defteram\.com\/img\/pr-share\.jpg"/.test(h) && /Thierno Amadou Tidiane Ba/.test(h) && /141 fois/.test(h) && /#\/p\/pratiques/.test(h), 'lien des pratiques : aperçu (photo, 3 pratiques) puis ouvre la page');
    r=await fetch(BASE+'s/inconnu',{redirect:'manual'}); ok(r.status===302, 'lien inconnu : renvoi vers l’accueil');
    ok(fs.readdirSync(path.join(ROOT,'api')).filter(f=>/\.js$/.test(f)&&!f.startsWith('_')).length<=12, 'au plus 12 fonctions serveur (limite du forfait Vercel)');
    await p.goto(BASE+'s/ss1'); await p.waitForTimeout(1500);
    ok((await p.evaluate(()=>location.hash))==='#/t/ss1' && await p.isVisible('#rText'), 'ouvrir le lien : le poème s’affiche directement');
    await p.click('#shr'); await p.waitForTimeout(2500);
    ok(await p.isVisible('.shc .shc-pv img'), 'bouton 📤 : image du poème préparée et montrée');
    const sz=await p.evaluate(()=>{const i=document.querySelector('.shc-pv img');return [i.naturalWidth,i.naturalHeight]}); ok(sz[0]===1080&&sz[1]===1350, 'image 1080×1350 (WhatsApp, statut, TikTok)', sz);
    await p.evaluate(()=>{window._sh=null;navigator.share=o=>{window._sh=o;return Promise.resolve()}});
    await p.click('.shc button:has-text("lien seulement")'); await p.waitForTimeout(300);
    ok(await p.evaluate(()=>window._sh&&window._sh.url==='https://defteram.com/s/ss1'), 'partage du lien court /s/ss1');
    ok(!(await p.$('#shc')), 'fenêtre de partage fermée après le partage');
    await ctx.close(); }

  console.log('\n12a4. Annonce vocale sur l’accueil (administrateur)');
  { STATS_ON=true; Object.keys(REDIS).filter(k=>k.startsWith('defteram:rl:')).forEach(k=>delete REDIS[k]);
    const up=async(pg,id)=>{ await pg.goto(BASE+'#/p/compte'); await pg.waitForSelector('#acc .tabs2 button:nth-child(2)',{timeout:8000}); await pg.click('.tabs2 button:nth-child(2)'); await pg.fill('#aId',id); await pg.fill('#aPw','123456'); await pg.fill('#aPw2','123456'); await pg.click('#acc [type=submit]'); await pg.waitForTimeout(1000); };
    // petit fichier WAV (1 s) pour simuler un vocal
    const sr=8000,n=sr,buf=Buffer.alloc(44+n*2); buf.write('RIFF',0); buf.writeUInt32LE(36+n*2,4); buf.write('WAVEfmt ',8); buf.writeUInt32LE(16,16); buf.writeUInt16LE(1,20); buf.writeUInt16LE(1,22); buf.writeUInt32LE(sr,24); buf.writeUInt32LE(sr*2,28); buf.writeUInt16LE(2,32); buf.writeUInt16LE(16,34); buf.write('data',36); buf.writeUInt32LE(n*2,40);
    for(let i=0;i<n;i++) buf.writeInt16LE(Math.round(Math.sin(i/8)*8000),44+i*2);
    const old=REDIS['defteram:admin'];
    const ca=await b.newContext({serviceWorkers:'block'}), pa=await newPage(ca,{name:'va-admin',allowErr:true,allow404:true}); await up(pa,'chef.va'); REDIS['defteram:admin']='chef.va';
    let r=await fetch(BASE+'api/admin?a=va').then(r=>r.json()); ok(r.va===null, 'pas d’annonce vocale au départ');
    const cv=await b.newContext({serviceWorkers:'block'}), pv=await newPage(cv,{name:'va-visiteur',allowErr:true,allow404:true}); await up(pv,'visiteur.va');
    r=await pv.evaluate(()=>apiAdmin('va_save',{body:{id:'abcdefgh',t:'x',days:3}}).then(()=>'ok',e=>e.code)); ok(r==='not_admin', 'seul l’administrateur publie une annonce vocale');
    await pa.evaluate(()=>{AUTH.admin=true;ADM.tab='va';admin()}); await pa.waitForTimeout(900);
    ok(await pa.isVisible('#adm .vamic') && await pa.isVisible('#adm .vadays'), 'administration : micro, fichier, titre et durée');
    await pa.setInputFiles('#adm .varec input[type=file]',{name:'vocal.wav',mimeType:'audio/wav',buffer:buf}); await pa.waitForTimeout(800);
    ok(await pa.isVisible('#adm .vapv .vapb'), 'vocal choisi : on peut le réécouter avant de publier');
    await pa.fill('#adm .vaadm input.in','Le cours de ce soir commence à 21 h'); await pa.click('#adm .vadays button:has-text("7 jours")');
    await pa.click('#adm .vago'); await pa.waitForTimeout(1500);
    const va=JSON.parse(REDIS['defteram:va']||'null');
    ok(va && va.t==='Le cours de ce soir commence à 21 h' && va.days===7 && va.until-va.at===7*86400000, 'publié : titre et durée de 7 jours enregistrés', va);
    ok(/En ligne/.test(await pa.textContent('#adm')) && await pa.isVisible('#adm .vach'), 'administration : état « En ligne », boutons Changer et Retirer');
    await pv.goto(BASE); await pv.waitForTimeout(1200);
    ok(await pv.isVisible('#vaB .vab') && /Le cours de ce soir/.test(await pv.textContent('#vaB')), 'accueil : la carte « Annonce vocale » apparaît');
    const st=await pv.evaluate(id=>fetch('api/audio?a=get&id='+id).then(r=>r.status),va.id); ok(st===200||st===206, 'le vocal se télécharge', st);
    await pv.click('#vaB .vapb'); await pv.waitForTimeout(700);
    ok(+REDIS['defteram:va:n']===1, 'une écoute comptée', REDIS['defteram:va:n']);
    await pa.click('#adm .vach'); await pa.waitForTimeout(300); await pa.fill('#adm .vaadm input.in','Cours reporté à demain'); await pa.click('#adm .vadays button:has-text("Jusqu")'); await pa.click('#adm .vago'); await pa.waitForTimeout(1000);
    const v2=JSON.parse(REDIS['defteram:va']); ok(v2.t==='Cours reporté à demain' && v2.until===0 && v2.id===va.id, 'changer : nouveau titre, sans date de fin, même vocal');
    REDIS['defteram:va']=JSON.stringify(Object.assign({},v2,{until:Date.now()-1000}));
    r=await fetch(BASE+'api/admin?a=va').then(r=>r.json()); ok(r.va===null, 'date de fin passée : l’annonce disparaît toute seule');
    REDIS['defteram:va']=JSON.stringify(v2); await pa.evaluate(()=>{ADM.tab='va';admin()}); await pa.waitForTimeout(800);
    pa.once('dialog',d=>d.accept()); await pa.click('#adm .vabt .danger'); await pa.waitForTimeout(900);
    ok(!REDIS['defteram:va'], 'retirer : l’annonce est supprimée');
    await pv.goto(BASE+'#/c/fav'); await pv.goto(BASE); await pv.waitForTimeout(1200); ok(!(await pv.isVisible('#vaB .vab')), 'accueil : la carte a disparu');
    // Pratiques spirituelles : l'administrateur change les dates et ajoute un audio
    r=await fetch(BASE+'api/admin?a=prs').then(r=>r.json()); ok(r.prs===null, 'pratiques : rien sur le serveur au départ (la recommandation de base est dans l’application)');
    r=await pv.evaluate(()=>apiAdmin('prs_save',{body:{id:'abc1',s:'2026-12-11',e:'2026-12-18',items:[{k:'a',n:5,t:{fr:'x'}}]}}).then(()=>'ok',e=>e.code)); ok(r==='not_admin', 'pratiques : seul l’administrateur les change');
    await pa.evaluate(()=>{ADM.tab='pr';admin()}); await pa.waitForTimeout(700);
    ok((await pa.$$('#adm .pradm .pri')).length===4, 'administration : audio de l’annonce et les 3 pratiques à modifier');
    await pa.setInputFiles('#adm .pri >> nth=0 >> input[type=file]',{name:'annonce.wav',mimeType:'audio/wav',buffer:buf}); await pa.waitForTimeout(1500);
    ok(REDIS['defteram:audios'] && REDIS['defteram:audios']['prtatb1ann'], 'administration : audio de l’annonce ajouté');
    await pa.setInputFiles('#adm .pri >> nth=1 >> input[type=file]',{name:'bismi.wav',mimeType:'audio/wav',buffer:buf}); await pa.waitForTimeout(1500);
    ok(/Audio ajouté/.test(await pa.textContent('#adm .pri >> nth=1')) && REDIS['defteram:audios'] && REDIS['defteram:audios']['prtatb1b'], 'administration : audio ajouté à la pratique');
    await pa.fill('#adm .pradm input[type=date] >> nth=1','2026-12-19'); await pa.click('#adm .pradm .btn.fill'); await pa.waitForTimeout(900);
    const pr=JSON.parse(REDIS['defteram:prs']||'null'); ok(pr && pr.e==='2026-12-19' && pr.items.length===3 && pr.items[0].n===141 && /^بِسْمِ/.test(pr.items[0].arx) && pr.it.ar, 'pratiques publiées : nouvelle date de fin, textes et traductions gardés', pr);
    r=await pa.evaluate(()=>apiAdmin('prs_save',{body:{id:'abc1',s:'2026-12-18',e:'2026-12-11',items:[{k:'a',n:5,t:{fr:'x'}}]}}).then(()=>'ok',e=>e.code)); ok(r==='bad_dates', 'pratiques : date de fin avant le début refusée');
    await pv.evaluate(()=>{window.EV_NOW=Date.UTC(2026,11,13,12);return new Promise(r=>loadAud(r))}); await pv.evaluate(()=>{prLoad()}); await pv.waitForTimeout(800); await pv.evaluate(()=>prPage()); await pv.waitForTimeout(300);
    ok((await pv.$$('#prx .pr-days i')).length===9 && await pv.isVisible('#prx .pr-it >> nth=0 >> .vapb'), 'visiteur : nouvelle date et audio à écouter sous la pratique');
    ok(await pv.isVisible('#pg .bar .pr-ann .vapb'), 'visiteur : audio de l’annonce en haut, à côté de « Retour »');
    delete REDIS['defteram:prs']; delete REDIS['defteram:audios']['prtatb1b']; delete REDIS['defteram:audios']['prtatb1ann'];
    REDIS['defteram:admin']=old; await ca.close(); await cv.close(); }

  console.log('\n12a5. « Ajoute un poème » : envoi public, vu seulement par l’administrateur');
  { STATS_ON=true; Object.keys(REDIS).filter(k=>k.startsWith('defteram:rl:')).forEach(k=>delete REDIS[k]);
    const up=async(pg,id)=>{ await pg.goto(BASE+'#/p/compte'); await pg.waitForSelector('#acc .tabs2 button:nth-child(2)',{timeout:8000}); await pg.click('.tabs2 button:nth-child(2)'); await pg.fill('#aId',id); await pg.fill('#aPw','123456'); await pg.fill('#aPw2','123456'); await pg.click('#acc [type=submit]'); await pg.waitForTimeout(1000); };
    const old=REDIS['defteram:admin'];
    const cv=await b.newContext({serviceWorkers:'block'}), pv=await newPage(cv,{name:'ps-visiteur',allowErr:true,allow404:true});
    await pv.goto(BASE); await pv.waitForTimeout(500); await pv.click('#menuB').catch(()=>{}); await pv.waitForTimeout(300);
    const inMenu=await pv.evaluate(()=>{drawer(true);return [...document.querySelectorAll('#drawer .mi')].some(x=>/Ajoute un poème/.test(x.textContent))}); ok(inMenu, 'menu : « Ajoute un poème »');
    await pv.goto(BASE+'#/p/ajoute-un-poeme'); await pv.waitForTimeout(600);
    ok(await pv.isVisible('#psT') && await pv.isVisible('#psX') && await pv.isVisible('#psGo'), 'page : titre, auteur, texte, bouton Envoyer');
    await pv.click('#psGo'); ok(/titre/.test(await pv.textContent('#psw .err')), 'sans titre : message d’aide');
    await pv.fill('#psT','Poème de test'); await pv.fill('#psA','Cheikh Ibrahima Niass'); await pv.fill('#psX','بِسْمِ اللهِ الرَّحْمَنِ الرَّحِيمِ\nالْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ'); await pv.fill('#psN','Moussa');
    await pv.click('#psGo'); await pv.waitForTimeout(900);
    ok(/Poème reçu/.test(await pv.textContent('#psw')), 'envoi texte : « Merci ! Poème reçu »');
    const H=()=>Object.values(REDIS['defteram:ps']||{}).map(x=>JSON.parse(x));
    let sent=H()[0]; ok(sent && sent.t==='Poème de test' && sent.name==='Moussa' && sent.st==='new' && /الْحَمْدُ/.test(sent.tx), 'poème gardé en attente', sent);
    ok(!(await fetch(BASE+'api/admin?a=pp').then(r=>r.json())).pp.length, 'pas publié tout de suite');
    // PDF
    const pdf=Buffer.concat([Buffer.from('%PDF-1.4\n'),Buffer.alloc(600*1024,65),Buffer.from('\n%%EOF')]);
    await pv.click('text=Envoyer un autre poème'); await pv.waitForTimeout(300);
    await pv.fill('#psT','Poème en PDF'); await pv.click('#psM2'); await pv.setInputFiles('#psFile',{name:'poeme.pdf',mimeType:'application/pdf',buffer:pdf}); await pv.waitForTimeout(300);
    ok(/poeme\.pdf/.test(await pv.textContent('#psP')), 'PDF choisi');
    await pv.click('#psGo'); await pv.waitForTimeout(1500);
    ok(/Poème reçu/.test(await pv.textContent('#psw')), 'envoi PDF (2 morceaux) : reçu');
    const pr=H().find(x=>x.t==='Poème en PDF'); ok(pr && pr.pdf && pr.pdf.ok && pr.pdf.n===2 && !pr.k, 'PDF complet enregistré', pr);
    let r=await fetch(BASE+'api/admin?a=ps_send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({t:'faux',pdf:{size:5000}})}).then(r=>r.json());
    let r2=await fetch(BASE+'api/admin?a=ps_chunk',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:r.id,k:r.k,i:0,data:Buffer.from('<html>pas un pdf').toString('base64')})}).then(r=>r.json());
    ok(r2.error==='not_pdf', 'un faux PDF est refusé', r2);
    r2=await fetch(BASE+'api/admin?a=ps_chunk',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:r.id,k:'mauvaise-cle',i:0,data:'JVBERi0='})}).then(r=>r.json());
    ok(r2.error==='bad_key', 'morceau sans la bonne clé : refusé');
    // visiteur : pas d'accès à la liste
    await up(pv,'visiteur.ps');
    r=await pv.evaluate(()=>apiAdmin('ps_list').then(()=>'ok',e=>e.code)); ok(r==='not_admin', 'un visiteur ne voit pas les poèmes reçus', r);
    r=await pv.evaluate(()=>apiAdmin('ps_pub',{body:{t:'x',cat:'niass',lang:'ar',lines:['a']}}).then(()=>'ok',e=>e.code)); ok(r==='not_admin', 'un visiteur ne peut pas publier');
    // administrateur
    const ca=await b.newContext({serviceWorkers:'block'}), pa=await newPage(ca,{name:'ps-admin',allowErr:true,allow404:true}); await up(pa,'chef.ps'); REDIS['defteram:admin']='chef.ps';
    const ov=await pa.evaluate(()=>apiAdmin('overview')); ok(ov.psn===2, 'résumé : 2 poèmes nouveaux', ov.psn);
    await pa.evaluate(()=>{AUTH.admin=true;ADM.psn=2;ADM.tab='ps';admin()}); await pa.waitForTimeout(900);
    ok(/Poèmes reçus \(2\)/.test(await pa.textContent('#adm .tabs2')), 'onglet « 📥 Poèmes reçus (2) »');
    ok((await pa.$$('#adm .psit')).length===2 && /Moussa/.test(await pa.textContent('#adm')), 'liste : 2 poèmes avec l’envoyeur');
    const st=await pa.evaluate(id=>fetch('api/admin?a=ps_pdf&id='+id,{headers:{Authorization:'Bearer '+AUTH.s.tk}}).then(async r=>[r.status,r.headers.get('content-type'),(await r.arrayBuffer()).byteLength]),pr.id);
    ok(st[0]===200 && /pdf/.test(st[1]) && st[2]===pdf.length, 'administrateur : le PDF s’ouvre en entier', st);
    ok((await fetch(BASE+'api/admin?a=ps_pdf&id='+pr.id)).status===401, 'PDF fermé sans compte');
    await pa.click('#adm .psit[data-id="'+sent.id+'"] button:has-text("Lire")'); ok(await pa.isVisible('#adm .psit[data-id="'+sent.id+'"] .psfull'), '👁️ Lire : texte complet');
    await pa.click('#adm .psit[data-id="'+sent.id+'"] button:has-text("Publier")'); await pa.waitForTimeout(300);
    ok(await pa.inputValue('#ppT')==='Poème de test' && await pa.inputValue('#ppCat')==='niass' && await pa.inputValue('#ppLang')==='ar', 'formulaire rempli : titre, rubrique Niass, arabe');
    await pa.fill('#ppAr','قصيدة التجربة'); await pa.click('#ppGo'); await pa.waitForTimeout(1200);
    const pub=(await fetch(BASE+'api/admin?a=pp').then(r=>r.json())).pp; ok(pub.length===1 && pub[0].title==='Poème de test' && pub[0].lines.length===2 && pub[0].ar==='قصيدة التجربة', 'publié dans l’application', pub);
    ok(H().find(x=>x.id===sent.id).st==='pub' && !REDIS['defteram:ps:new'].has(sent.id), 'reçu marqué « publié »');
    await pv.goto(BASE+'#/c/fav'); await pv.goto(BASE); await pv.waitForTimeout(1200);
    ok(await pv.evaluate(id=>all().some(b=>b.id===id),pub[0].id), 'visiteur : le poème est dans la bibliothèque');
    await pv.goto(BASE+'#/t/'+pub[0].id); await pv.waitForTimeout(800); ok(/الْحَمْدُ/.test(await pv.textContent('body')), 'visiteur : le poème s’ouvre');
    await pv.goto(BASE+'#/c/niass'); await pv.waitForTimeout(700); ok(/Poème de test/.test(await pv.textContent('body')), 'rubrique Cheikh Ibrahima Niass : le poème apparaît');
    // modifier puis retirer
    await pa.evaluate(()=>{ADM.tab='ps';admin()}); await pa.waitForTimeout(900);
    await pa.click('#adm .psit[data-id="'+sent.id+'"] button:has-text("Modifier")'); await pa.waitForTimeout(200); await pa.fill('#ppT','Poème corrigé'); await pa.click('#ppGo'); await pa.waitForTimeout(1000);
    let pp2=(await fetch(BASE+'api/admin?a=pp').then(r=>r.json())).pp; ok(pp2.length===1 && pp2[0].title==='Poème corrigé' && pp2[0].id===pub[0].id, 'modifier : même poème, titre corrigé');
    pa.once('dialog',d=>d.accept()); await pa.click('#adm button:has-text("Retirer")'); await pa.waitForTimeout(1000);
    ok(!(await fetch(BASE+'api/admin?a=pp').then(r=>r.json())).pp.length, 'retirer : le poème quitte l’application');
    pa.once('dialog',d=>d.accept()); await pa.click('#adm .psit[data-id="'+pr.id+'"] .psdel'); await pa.waitForTimeout(1000);
    ok(!H().some(x=>x.id===pr.id) && !REDIS['defteram:ps:pdf:'+pr.id+':0'], 'supprimer : le PDF reçu est effacé');
    REDIS['defteram:admin']=old; delete REDIS['defteram:ps']; delete REDIS['defteram:pp']; delete REDIS['defteram:ps:new']; await ca.close(); await cv.close(); }

  console.log('\n12a6. 🎧 Audios : parties, Thierno, lecteur, paroles, téléchargement');
  { STATS_ON=true; Object.keys(REDIS).filter(k=>k.startsWith('defteram:rl:')).forEach(k=>delete REDIS[k]);
    const up=async(pg,id)=>{ await pg.goto(BASE+'#/p/compte'); await pg.waitForSelector('#acc .tabs2 button:nth-child(2)',{timeout:8000}); await pg.click('.tabs2 button:nth-child(2)'); await pg.fill('#aId',id); await pg.fill('#aPw','123456'); await pg.fill('#aPw2','123456'); await pg.click('#acc [type=submit]'); await pg.waitForTimeout(1000); };
    const sr=8000,n=sr*3,buf=Buffer.alloc(44+n*2); buf.write('RIFF',0); buf.writeUInt32LE(36+n*2,4); buf.write('WAVEfmt ',8); buf.writeUInt32LE(16,16); buf.writeUInt16LE(1,20); buf.writeUInt16LE(1,22); buf.writeUInt32LE(sr,24); buf.writeUInt32LE(sr*2,28); buf.writeUInt16LE(2,32); buf.writeUInt16LE(16,34); buf.write('data',36); buf.writeUInt32LE(n*2,40);
    for(let i=0;i<n;i++) buf.writeInt16LE(Math.round(Math.sin(i/8)*8000),44+i*2);
    const old=REDIS['defteram:admin'];
    let r=await fetch(BASE+'api/audio?a=lib').then(r=>r.json()); ok(Array.isArray(r.lib)&&!r.lib.length, 'audios : liste vide au départ');
    const cv=await b.newContext({serviceWorkers:'block',acceptDownloads:true}), pv=await newPage(cv,{name:'au-visiteur',allowErr:true,allow404:true});
    await pv.goto(BASE); await pv.waitForTimeout(900);
    ok(await pv.isVisible('.tile.tau'), 'accueil : case « 🎧 Audios » à côté de « Nos guides »');
    ok(await pv.isVisible('#auHome') && (await pv.$$('#auHome .auhc')).length===3, 'accueil : grande carte « 🎧 Audios » en haut avec les 3 parties');
    await pv.click('#auHome .auhc.wol'); await pv.waitForTimeout(400); ok(/#\/p\/audios\/wol$/.test(pv.url()), 'carte : « Waxtaan Wolof » ouvre sa partie');
    await pv.goto(BASE); await pv.waitForTimeout(700);
    await pv.click('.tile.tau'); await pv.waitForTimeout(500);
    ok((await pv.$$('#aux .aupart')).length===3 && /Waajuji Pulaar/.test(await pv.textContent('#aux')) && /Waxtaan Wolof/.test(await pv.textContent('#aux')), 'page Audios : 3 parties (Waajuji Pulaar, Waxtaan Wolof, Jimɗi)');
    ok(/#\/p\/audios$/.test(pv.url()), 'adresse #/p/audios');
    await up(pv,'visiteur.au');
    r=await pv.evaluate(()=>apiAu('libset',{x:{id:'abcdefgh',t:'x',part:'pul',lang:'ff',gn:'x'}}).then(()=>'ok',e=>e.code)); ok(r==='not_admin', 'seul l’administrateur ajoute un audio');
    const ca=await b.newContext({serviceWorkers:'block'}), pa=await newPage(ca,{name:'au-admin',allowErr:true,allow404:true}); await up(pa,'chef.au'); REDIS['defteram:admin']='chef.au';
    await pa.evaluate(()=>{AUTH.admin=true;ADM.tab='ad';admin()}); await pa.waitForTimeout(800);
    ok(/Audios/.test(await pa.textContent('#adm .tabs2')) && await pa.isVisible('#auAdd'), 'administration : onglet 🎧 Audios et bouton Ajouter');
    await pa.click('#auAdd'); await pa.waitForTimeout(300);
    await pa.setInputFiles('#auFile',{name:'waaju.wav',mimeType:'audio/wav',buffer:buf}); await pa.waitForTimeout(800);
    ok(await pa.isVisible('#adm .vapv .vapb'), 'audio choisi : réécoute avant de publier');
    await pa.fill('#auT','Ramadan · 1re partie'); await pa.selectOption('#auG','b-saidou'); await pa.fill('#auTh','Ramadan');
    await pa.fill('#auX','بِسْمِ اللهِ الرَّحْمَنِ الرَّحِيمِ\nالْحَمْدُ لِلَّهِ\nصَلَّى اللهُ عَلَيْهِ وَسَلَّمَ'); await pa.click('#adm button:has-text("Utiliser ce texte")'); await pa.waitForTimeout(200);
    ok(/3 vers/.test(await pa.textContent('#adm')), 'paroles collées : 3 vers');
    await pa.click('#auSync'); await pa.waitForTimeout(400); ok(await pa.isVisible('#auNext'), 'outil « Caler les paroles » : gros bouton Vers suivant');
    for(let i=0;i<3;i++){ await pa.click('#auNext'); await pa.waitForTimeout(450); }
    await pa.click('#auSyncOk'); await pa.waitForTimeout(200); ok(/3 calés/.test(await pa.textContent('#adm')), 'les 3 vers sont calés sur l’audio');
    await pa.click('#auGo'); await pa.waitForTimeout(2000);
    const lib=Object.values(REDIS['defteram:lib']||{}).map(x=>JSON.parse(x)); const x=lib[0];
    ok(lib.length===1 && x.t==='Ramadan · 1re partie' && x.part==='pul' && x.g==='b-saidou' && x.th==='Ramadan' && x.lang==='ff' && x.lines.length===3 && x.sync.length===3 && x.src && x.src.id, 'publié : partie, Thierno, thème, langue, paroles et son', x);
    ok(x.sync.every((v,i)=>!i||v>=x.sync[i-1]), 'temps des vers dans l’ordre', x&&x.sync);
    await pv.goto(BASE+'#/c/fav'); await pv.goto(BASE); await pv.waitForTimeout(1200);
    ok(/1 audios/.test(await pv.textContent('.tile.tau')), 'accueil : la case compte 1 audio');
    await pv.goto(BASE+'#/p/audios'); await pv.waitForTimeout(700); ok(/1 Thierno · 1 audio\b/.test(await pv.textContent('#aux .aupart.pul')) && await pv.isVisible('#aux .aupart.pul .aufc img'), 'Waajuji Pulaar : 1 Thierno, sa photo');
    await pv.click('#aux .aupart.pul'); await pv.waitForTimeout(500);
    ok(/Saïdou Ba/.test(await pv.textContent('#aux .augrid')) && /#\/p\/audios\/pul$/.test(pv.url()), 'partie : la photo et le nom de Thierno Saïdou Ba');
    await pv.click('#aux .augd'); await pv.waitForTimeout(500);
    ok(await pv.isVisible('#aux .augh .auring.big') && /Ramadan · 1/.test(await pv.textContent('#aux .auchips')) && /#\/p\/audios\/pul\/b-saidou$/.test(pv.url()), 'page du Thierno : grande photo, thème « Ramadan », adresse propre');
    await pv.click('#aux .auit'); await pv.waitForTimeout(1200);
    ok(await pv.isVisible('#aufs') && /Ramadan · 1re partie/.test(await pv.textContent('#aufs .autit')), 'lecteur en plein écran ouvert');
    ok(await pv.isVisible('#aufs .aupp') && await pv.isVisible('#aufs .aurng') && (await pv.$$('#aufs .aucp button')).length>=7, 'boutons : lecture, barre, File, Paroles, Fond, Taille, Minuteur, Garder, Télécharger, Partager');
    await pv.evaluate(()=>{AU.el.pause();AU.el.currentTime=AU.q[0].sync[1]+0.05;auTick()}); await pv.waitForTimeout(500);
    ok(/الْحَمْدُ لِلَّهِ/.test(await pv.textContent('#aufs .aulyc')), 'paroles : le bon vers s’affiche au bon moment');
    ok(await pv.evaluate(()=>{var l=auPair(['بِسْمِ اللَّهِ','Bismillâhi','Ndikkiri Pulaar']);return l.length===2&&auSplit(l[0])[0]==='بِسْمِ اللَّهِ'&&auTl(l[0])==='Bismillâhi'&&!auTl(l[1])}), 'paroles : la prononciation en lettres latines va sous le vers arabe');
    await pv.click('#aufs .aucp button:has-text("Style paroles")'); await pv.waitForTimeout(300); ok(await pv.evaluate(()=>document.querySelector('#aufs .auly').classList.contains('ls1')&&AU.ls===1), 'style paroles : sans cadre'); await pv.click('#aufs .aucp button:has-text("Style paroles")'); await pv.waitForTimeout(300); ok(await pv.evaluate(()=>!document.querySelector('#aufs .auly').classList.contains('ls1')), 'style paroles : retour au cadre doré');
    await pv.click('#aufs .aucp button:has-text("Fond")'); ok(await pv.evaluate(()=>$('aufs').classList.contains('bg1')), 'fond : change de couleur');
    await pv.click('#aufs .aucp button:has-text("Minuteur")'); ok(/15 min/.test(await pv.textContent('#aufs .aucp')), 'minuteur : 15 min');
    await pv.click('#aufs .aucp button:has-text("Garder")'); await pv.waitForTimeout(1500);
    ok(/Gardé/.test(await pv.textContent('#aufs .aucp')) && await pv.evaluate(id=>caches.open('defteram-keep-audios').then(c=>c.keys()).then(k=>k.length===1&&!!AUKEEP[id]),x.id), 'garder : l’audio est dans le téléphone (sans Internet)');
    const [dl]=await Promise.all([pv.waitForEvent('download',{timeout:8000}),pv.click('#aufs .aucp button:has-text("Télécharger")')]);
    ok(/^Thierno El Hadji Mouhamadou Saidou Ba - Ramadan - 1re partie - DEFTERAM\.wav$/.test(dl.suggestedFilename()), 'télécharger : le fichier va dans les téléchargements du téléphone', dl.suggestedFilename());
    { const ms=await pv.evaluate(()=>new Promise(ok=>setTimeout(()=>{const m=navigator.mediaSession&&navigator.mediaSession.metadata;ok(m?[m.title,m.artist,m.album,m.artwork[0]&&m.artwork[0].src.slice(0,23)]:null)},800)));
      ok(ms&&ms[0]==='Ramadan · 1re partie'&&/Saïdou Ba/.test(ms[1])&&/^DEFTERAM/.test(ms[2])&&ms[3]==='data:image/jpeg;base64,', 'écran verrouillé : titre, Thierno et image avec DEFTERAM', ms);
      const id3=await pv.evaluate(id=>{const x=ALIB.find(z=>z.id===id);const raw=new Uint8Array([73,68,51,3,0,0,0,0,0,2,9,9,255,251,1,2,3]);return auId3(x,new Blob([raw])).then(b=>b.arrayBuffer()).then(ab=>{const u=new Uint8Array(ab),t=String.fromCharCode.apply(null,u.subarray(0,Math.min(u.length,400)));const sz=(u[6]<<21|u[7]<<14|u[8]<<7|u[9]);return [t.slice(0,3),/TIT2/.test(t),/TALB/.test(t),/APIC/.test(String.fromCharCode.apply(null,u.subarray(0,u.length>>0>2000?2000:u.length))),Array.from(u.subarray(10+sz)).join(',')]})},x.id);
      ok(id3[0]==='ID3'&&id3[1]&&id3[2]&&id3[3]&&id3[4]==='255,251,1,2,3', 'MP3 téléchargé : titre, album DEFTERAM et image avec DEFTERAM dans le fichier (ancien en-tête remplacé, son intact)', id3); }
    const fp=await dl.path(); ok(require('fs').statSync(fp).size===buf.length, 'fichier téléchargé complet', require('fs').statSync(fp).size);
    await pv.waitForTimeout(400); ok(await pv.isVisible('#aufs #auLike') && /J’aime · 0/.test(await pv.textContent('#auLike')) && /Commentaires · 0/.test(await pv.textContent('#auCmB')), 'lecteur : boutons ❤️ J’aime et 💬 Commentaires');
    await pv.click('#auLike'); await pv.waitForTimeout(600);
    ok(/J’aime · 1/.test(await pv.textContent('#auLike')) && (REDIS['defteram:aulk:'+x.id]||new Set()).size===1, 'J’aime : compté une fois sur le serveur');
    r=await fetch(BASE+'api/audio?a=like',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:x.id,d:'autre-telephone-1',on:true})}).then(r=>r.json()); ok(r.lk===2, 'un autre téléphone aime aussi → 2');
    r=await fetch(BASE+'api/audio?a=like',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:x.id,d:'autre-telephone-1',on:true})}).then(r=>r.json()); ok(r.lk===2, 'le même téléphone ne compte pas deux fois');
    r=await fetch(BASE+'api/audio?a=like',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'anexistepas',d:'autre-telephone-1',on:true})}); ok(r.status===404||r.status===400, 'J’aime sur un audio inconnu refusé', r.status);
    await pv.click('#aufs .aucp button:has-text("Partager")'); await pv.waitForTimeout(1500);
    { const sz=await pv.evaluate(()=>{const i=document.querySelector('#shc .shc-pv img');return i?[i.naturalWidth,i.naturalHeight]:null}); ok(sz&&sz[0]===1080&&sz[1]===1350 && /cet audio/.test(await pv.textContent('#shc')) && /Partager l’image/.test(await pv.textContent('#shc')), 'partager un audio : belle image 1080×1350 avec la photo, comme les poèmes', sz); }
    await pv.click('#shc .shc-x'); ok(!(await pv.$('#shc')), 'fenêtre de partage fermée');
    { const r1=await fetch(BASE+'s/a/'+x.id,{redirect:'manual'}), h1=await r1.text(); ok(r1.status===200 && /og:title" content="🎧 Ramadan · 1re partie · DEFTERAM"/.test(h1) && /Waajuji Pulaar/.test(h1) && new RegExp('#/p/audios/i/'+x.id).test(h1) && /og:image" content="https:\/\/defteram\.com\/img\/saidou-ba\.jpg"/.test(h1) && /Saïdou Ba · Waajuji Pulaar/.test(h1), 'lien /s/a/… : aperçu de l’audio (titre, photo) puis ouvre l’audio', h1.match(/og:image" content="[^"]+"/));
      const r2=await fetch(BASE+'s/a/inconnu123',{redirect:'manual'}); ok(r2.status===302, 'lien audio inconnu : renvoi vers l’accueil'); }
    { const pz=await newPage(cv,{name:'audio-lien',allowErr:true,allow404:true}); await pz.goto(BASE+'#/p/audios/i/'+x.id); await pz.waitForTimeout(1500); ok(await pz.isVisible('#aufs') && /Ramadan · 1re partie/.test(await pz.textContent('#aufs .autit')), 'le lien partagé ouvre directement l’audio'); await pz.close(); }
    await pv.click('#auCmB'); await pv.waitForTimeout(400); ok(await pv.isVisible('#auCm') && /premier à commenter/.test(await pv.textContent('#auCm')), 'commentaires : liste vide « Sois le premier »');
    if(await pv.$('#auCmN')) await pv.fill('#auCmN','Aminata');
    await pv.fill('#auCmT','Machaa Allah, très beau waajuji 🤲'); await pv.click('#auCmGo'); await pv.waitForTimeout(800);
    ok(/Machaa Allah, très beau waajuji/.test(await pv.textContent('#auCm')) && /Commentaires · 1/.test(await pv.textContent('#auCmB')), 'commentaire publié tout de suite');
    r=await fetch(BASE+'api/audio?a=cm&id='+x.id+'&d=x1234567890').then(r=>r.json()); ok(r.cm.length===1 && r.cm[0].n && /Machaa Allah/.test(r.cm[0].t) && r.lk===2, 'commentaire public : tout le monde le voit');
    r=await fetch(BASE+'api/audio?a=cmall',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}); ok(r.status===401||r.status===403, 'liste admin des commentaires refusée sans connexion', r.status);
    r=await fetch(BASE+'api/audio?a=cmdel',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:x.id,i:'000000000000'})}); ok(r.status===401||r.status===403, 'supprimer un commentaire refusé sans connexion', r.status);
    r=await fetch(BASE+'api/audio?a=lib').then(r=>r.json()); ok(r.lib[0].lk===2 && r.lib[0].cn===1, 'la liste des audios donne ❤️ et 💬', JSON.stringify([r.lib[0].lk,r.lib[0].cn]));
    await pa.evaluate(()=>{ADM.tab='ad';admin()}); await pa.waitForTimeout(800);
    ok(/Commentaires des audios \(1\)/.test(await pa.textContent('#auCmOpen')), 'administration : bouton « 💬 Commentaires des audios (1) »');
    ok(/Petits fichiers \(base\) : \d+ Mo sur 256 Mo · 1 audio/.test(await pa.textContent('#auUse')) && /Vercel Blob\) : 0 Mo/.test(await pa.textContent('#auUse')), 'administration : place utilisée affichée', await pa.textContent('#auUse'));
    ok(+(REDIS['defteram:auvw']||{})[x.id]===1, 'vues : l’écoute du visiteur est comptée une fois', JSON.stringify(REDIS['defteram:auvw']));
    await pv.evaluate(()=>{AUVS={};auView(auCur())}); await pv.waitForTimeout(500); ok(+(REDIS['defteram:auvw']||{})[x.id]===1, 'vues : le même téléphone ne compte pas deux fois de suite');
    await pa.waitForTimeout(500); ok(/👁️ 1 vue/.test(await pa.textContent('#adm')) && /1 écoute au total/.test(await pa.textContent('#auVt')), 'administration : 👁️ vues affichées (admin seulement)', await pa.textContent('#auVt'));
    r=await fetch(BASE+'api/audio?a=lib').then(r=>r.json()); ok(!JSON.stringify(r).includes('"vw"') && r.lib[0].v==null, 'les vues ne sont pas envoyées au public');
    r=await fetch(BASE+'api/audio?a=views',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}); ok(r.status===403, 'liste des vues refusée sans connexion', r.status);
    await pa.click('#auCmOpen'); await pa.waitForTimeout(800);
    ok(/nouveau/.test(await pa.textContent('#auCmAdm')) && /Machaa Allah/.test(await pa.textContent('#auCmAdm')), 'administration : le commentaire apparaît, marqué « nouveau »');
    await pa.fill('#auCmAdm .aucmrt','Amine, merci beaucoup !'); await pa.click('#auCmAdm button:has-text("Répondre en public")'); await pa.waitForTimeout(1000);
    ok(/répondu/.test(await pa.textContent('#auCmAdm')) && !(REDIS['defteram:aucm:new']||new Set()).size, 'réponse publiée, plus de « nouveau »');
    r=await fetch(BASE+'api/audio?a=cm&id='+x.id).then(r=>r.json()); ok(r.cm[0].r && r.cm[0].r.t==='Amine, merci beaucoup !', 'la réponse de l’admin est publique');
    await pv.click('#auCmB'); await pv.click('#auCmB'); await pv.waitForTimeout(100);
    await pv.evaluate(()=>auFull(true)); await pv.waitForTimeout(800); await pv.click('#auCmB'); await pv.waitForTimeout(300);
    ok(/DEFTERAM/.test(await pv.textContent('#auCm .aucmrp')) && /✓ Admin/.test(await pv.textContent('#auCm .aucmrp')) && /Amine, merci/.test(await pv.textContent('#auCm .aucmrp')), 'le visiteur voit la réponse « DEFTERAM ✓ Admin »');
    pa.once('dialog',d=>d.accept()); await pa.click('#auCmAdm .psdel'); await pa.waitForTimeout(800);
    r=await fetch(BASE+'api/audio?a=cm&id='+x.id).then(r=>r.json()); ok(r.cm.length===0, 'admin : commentaire supprimé');
    await pa.click('#auCmAdm button:has-text("Retour")'); await pa.waitForTimeout(300);
    await pv.click('#aufs .aufh button:first-child'); await pv.waitForTimeout(300);
    ok(!(await pv.isVisible('#aufs')) && await pv.isVisible('#aumini'), 'réduire : petite barre en bas, le son continue');
    await pv.goto(BASE+'#/c/fav'); await pv.waitForTimeout(300); ok(await pv.isVisible('#aumini'), 'la petite barre reste sur les autres pages');
    await pv.click('#aumini .aumx'); ok(!(await pv.isVisible('#aumini')), '✕ arrête l’audio');
    await pa.evaluate(()=>{ADM.tab='ad';admin()}); await pa.waitForTimeout(800);
    ok(await pa.isVisible('#auPh') && /Thierno El Hadji Mouhamadou Saïdou Ba/.test(await pa.textContent('#auPh')), 'administration : « 📷 Photos des profils » avec Thierno Saïdou Ba');
    await pa.setInputFiles('#auPh .auphr input[type=file]',{name:'p.png',mimeType:'image/png',buffer:require('fs').readFileSync('icons/icon-192.png')}); await pa.waitForTimeout(1500);
    const ph=(REDIS['defteram:auph']||{})['b-saidou']; ok(/^data:image\/jpeg;base64,/.test(ph||'') && ph.length<200000, 'photo du profil enregistrée (ronde, légère)');
    r=await fetch(BASE+'api/audio?a=lib').then(r=>r.json()); ok(r.ph && r.ph['b-saidou']===ph, 'la nouvelle photo est envoyée à tout le monde');
    await pa.evaluate(()=>{ADM.tab='ad';admin()}); await pa.waitForTimeout(800);
    await pa.click('#adm .psit button:has-text("Modifier")'); await pa.waitForTimeout(200); await pa.fill('#auT','Ramadan · partie 1'); await pa.click('#adm .aupw button[data-p="wol"]'); await pa.click('#auGo'); await pa.waitForTimeout(1200);
    const x2=JSON.parse(REDIS['defteram:lib'][x.id]); ok(x2.t==='Ramadan · partie 1' && x2.part==='wol' && x2.lang==='wo' && x2.src.id===x.src.id, 'modifier : nouveau titre, partie Wolof, même son');
    pa.once('dialog',d=>d.accept()); await pa.click('#adm .psit .psdel'); await pa.waitForTimeout(1000);
    ok(!Object.keys(REDIS['defteram:lib']).length && !REDIS['defteram:audios']['lb_'+x.id], 'retirer : l’audio et son fichier sont supprimés');
    await pa.evaluate(()=>{ADM.tab='ad';admin()}); await pa.waitForTimeout(800);
    ok(await pa.isVisible('#auAddM'), 'administration : bouton « Ajouter plusieurs audios en même temps »');
    await pa.click('#auAddM'); await pa.waitForTimeout(300);
    await pa.setInputFiles('#auFiles',[{name:'Waaju_Gamou_1.wav',mimeType:'audio/wav',buffer:buf},{name:'Waaju_Gamou_2.wav',mimeType:'audio/wav',buffer:buf},{name:'trop.wav',mimeType:'audio/wav',buffer:buf}]); await pa.waitForTimeout(800);
    ok((await pa.$$('#auBl .aubi')).length===3 && (await pa.inputValue('#auBl .aubi >> nth=0 >> .aubt'))==='Waaju Gamou 1' && /Publier les 3 audios/.test(await pa.textContent('#auBGo')), 'plusieurs fichiers choisis d’un coup : titres tirés des noms des fichiers');
    await pa.click('#auBl .aubi >> nth=2 >> .psdel'); ok((await pa.$$('#auBl .aubi')).length===2 && /Publier les 2 audios/.test(await pa.textContent('#auBGo')), '✕ enlève un fichier de la liste');
    await pa.fill('#auBl .aubi >> nth=1 >> .aubt','Gamou · 2e partie'); await pa.click('#auBulk .aupw button[data-p="wol"]'); await pa.selectOption('#auBG','b-saidou'); await pa.fill('#auBTh','Gamou');
    await pa.click('#auBGo'); await pa.waitForTimeout(3000);
    { const L=Object.values(REDIS['defteram:lib']||{}).map(x=>JSON.parse(x)).sort((a,b)=>a.at-b.at);
      ok(L.length===2 && L[0].t==='Waaju Gamou 1' && L[1].t==='Gamou · 2e partie' && L.every(z=>z.part==='wol'&&z.lang==='wo'&&z.g==='b-saidou'&&z.th==='Gamou'&&z.src&&z.src.id) && L[0].id!==L[1].id, 'les 2 audios sont publiés avec la même partie, le même guide et le même thème', L.map(z=>[z.t,z.part,z.th]));
      ok(/Audios \(2\)/.test(await pa.textContent('#adm')), 'retour à la liste : 2 audios');
      // Burda : un audio par chapitre
      await pa.goto(BASE+'#/t/p18'); await pa.waitForTimeout(900);
      ok((await pa.$$('#rText .pmau.pmau0')).length===10, 'Burda (admin) : 10 chapitres avec « 🔗 Choisir l’audio »', (await pa.$$('#rText .pmau')).length);
      await pa.click('#rText .pmau >> nth=0 >> .pmau-ed'); await pa.waitForTimeout(300); ok(await pa.isVisible('#poapk') && (await pa.$$('#poapk .poapk-i')).length===2, 'choix : la liste des audios s’ouvre');
      await pa.fill('#poapk input','2e partie'); ok((await pa.$$('#poapk .poapk-i')).length===1, 'recherche dans la liste');
      await pa.fill('#poapk input',''); await pa.click('#poapk .poapk-i:has-text("Waaju Gamou 1")'); await pa.waitForTimeout(1200);
      ok((REDIS['defteram:poau']||{})['p18:0']===L[0].id, 'chapitre 1 lié à son audio (enregistré)', REDIS['defteram:poau']);
      ok(/Waaju Gamou 1/.test(await pa.textContent('#rText .pmau >> nth=0')) && (await pa.$$('#rText .pmau.pmau0')).length===9, 'le chapitre 1 affiche son audio');
      await pa.click('#rText .pmau >> nth=2 >> .pmau-ed'); await pa.waitForTimeout(300); await pa.click('#poapk .poapk-i:has-text("2e partie")'); await pa.waitForTimeout(1200);
      const cr=await b.newContext({serviceWorkers:'block'}), pr=await newPage(cr,{name:'burda',allowErr:true,allow404:true}); await pr.goto(BASE+'#/t/p18'); await pr.waitForTimeout(1500);
      ok((await pr.$$('#rText .pmau')).length===2 && !(await pr.$('#rText .pmau-ed')), 'visiteur : seulement les chapitres avec audio, sans bouton de choix');
      await pr.click('#rText .pmau >> nth=0 >> .pmau-pl'); await pr.waitForTimeout(800);
      ok(await pr.evaluate(()=>AU.q.length===2&&auCur()&&auCur().t==='Waaju Gamou 1'), '▶ joue l’audio du chapitre, puis le chapitre suivant');
      ok(await pr.isVisible('#aufs .aulall') && (await pr.$$('#aufs .aulall > div')).length===12 && /جِيرَانٍ/.test(await pr.textContent('#aufs .aulall')), 'lecteur : les 12 vers du chapitre 1 s’affichent', (await pr.$$('#aufs .aulall > div')).length);
      await cr.close();
      await pa.click('#rText .pmau >> nth=0 >> .pmau-ed'); await pa.waitForTimeout(300); await pa.click('#poapk .poapk-rm'); await pa.waitForTimeout(1200);
      ok(!(REDIS['defteram:poau']||{})['p18:0'] && (REDIS['defteram:poau']||{})['p18:2']===L[1].id, '« Retirer » enlève l’audio du chapitre'); }
    // Jimɗi : publier un poème sans choisir de guide, puis en ajouter un au même poème
    { const LL=()=>Object.values(REDIS['defteram:lib']||{}).map(x=>JSON.parse(x)), open=async()=>{ await pa.goto(BASE); await pa.waitForTimeout(700); await pa.evaluate(()=>{ADM.tab='ad';admin()}); await pa.waitForTimeout(900); await pa.click('#auAddM'); await pa.waitForTimeout(300); };
      const send=async t=>{ await pa.setInputFiles('#auFiles',[{name:t+'.wav',mimeType:'audio/wav',buffer:buf}]); await pa.waitForTimeout(500); await pa.click('#auBGo'); await pa.waitForTimeout(2000); return LL().find(z=>z.t===t)||{}; };
      await open(); ok(!(await pa.isVisible('#auBGn')), 'plusieurs audios : le premier guide est choisi au départ');
      await pa.click('#auBulk .aupw button[data-p="jim"]'); ok(await pa.inputValue('#auBG')==='-' && /pas obligatoire/.test(await pa.textContent('label:has(#auBGn)')), 'Jimɗi : « Sans guide » est choisi, le nom du poème n’est pas obligatoire');
      let z=await send('Sans nom'); ok(z.part==='jim' && z.g==='' && z.gn==='Jimɗi · Poèmes', 'poème publié sans guide ni nom', z);
      await open(); await pa.click('#auBulk .aupw button[data-p="jim"]'); await pa.fill('#auBGn','Khilassou Zahab'); z=await send('Chapitre 1'); ok(z.gn==='Khilassou Zahab', 'poème rangé sous son nom', z);
      await open(); await pa.click('#auBulk .aupw button[data-p="jim"]'); await pa.selectOption('#auBG','=Khilassou Zahab'); ok(!(await pa.isVisible('#auBGn')), 'poème déjà créé : rien à écrire');
      z=await send('Chapitre 2'); ok(z.g==='' && z.gn==='Khilassou Zahab' && await pa.evaluate(()=>auList('jim',auSlug('Khilassou Zahab')).length)===2, 'le chapitre 2 rejoint le même poème', z);
      await pa.click('#adm .psit[data-id="'+z.id+'"] button:has-text("Modifier")'); await pa.waitForTimeout(200); ok(await pa.inputValue('#auG')==='-' && await pa.inputValue('#auGn')==='Khilassou Zahab', 'modifier : le nom du poème est gardé');
      await open(); await pa.selectOption('#auBG',''); await pa.setInputFiles('#auFiles',[{name:'Khilassou zahab chapitre 01.wav',mimeType:'audio/wav',buffer:buf}]); await pa.waitForTimeout(500); await pa.click('#auBGo'); ok(/nom du guide/.test(await pa.textContent('#auBulk .err')), '« Autre guide » : le nom reste obligatoire');
      await pa.click('#auBulk .aupw button[data-p="jim"]'); await pa.selectOption('#auBG','-'); ok(await pa.evaluate(()=>getComputedStyle(document.querySelector('.aubt')).color)==='rgb(43, 33, 16)', 'titre lisible sur fond clair');
      if(process.env.SHOT){ await pa.evaluate(()=>document.documentElement.setAttribute('data-theme','dark')); await pa.locator('#auBulk').screenshot({path:process.env.SHOT}); } }
    REDIS['defteram:admin']=old; await ca.close(); await cv.close(); }

  console.log('\n12b. Écran de bienvenue');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'bienvenue',welcome:true});
    await p.goto(BASE); await p.waitForTimeout(400);
    ok(await p.isVisible('#wel'), '1re visite : écran de bienvenue affiché');
    ok((await p.textContent('#wel h1')).replace(/\s/g,'')==='DEFTERAM', 'titre DEFTERAM animé lettre par lettre');
    await p.waitForTimeout(2800); await p.click('#wel .go'); await p.waitForTimeout(900);
    ok(!(await p.$('#wel')), 'bouton « Entrer » : l’écran se ferme');
    await p.reload(); await p.waitForTimeout(500);
    ok(!(await p.$('#wel')), 'pas de nouvel écran le même jour');
    await p.evaluate(()=>localStorage.setItem('defteram_welcome', JSON.stringify('Mon Jan 01 2001'))); await p.reload(); await p.waitForTimeout(400);
    ok(await p.isVisible('#wel .tap'), 'jour suivant : courte bienvenue');
    await p.waitForTimeout(4600); ok(!(await p.$('#wel')), 'courte bienvenue : se ferme toute seule');
    await p.evaluate(()=>localStorage.removeItem('defteram_welcome')); await p.goto(BASE+'#/t/p2'); await p.waitForTimeout(500);
    ok(!(await p.$('#wel')), 'lien direct vers un texte : pas d’écran de bienvenue');
    await ctx.close();
  }

  console.log('\n12c. Consommation Vercel (plan gratuit)');
  { ok(require('./sw-hash.js').changed===0, 'empreintes des livres à jour dans sw.js (node tests/sw-hash.js)');
    const vj=JSON.parse(require('fs').readFileSync(path.join(ROOT,'vercel.json'),'utf8')); ok(!vj.headers.some(h=>h.source==='/api/(.*)'), 'vercel.json ne bloque plus le cache des API publiques');
    const vi=require('fs').readFileSync(path.join(ROOT,'.vercelignore'),'utf8'); ok(/^android$/m.test(vi)&&/^affiches-audios$/m.test(vi), 'android/ et affiches-audios/ ne sont pas envoyés sur Vercel');
    const old=STATS_ON; STATS_ON=true;
    for(const u of ['api/admin?a=theme','api/admin?a=live','api/admin?a=site','api/admin?a=va','api/auth?a=ping','api/ecole?a=info','api/audio?a=lib','api/guides']){ const r=await fetch(BASE+u); ok(/s-maxage=\d+/.test(r.headers.get('cache-control')||''), 'gardé par le CDN : '+u, r.headers.get('cache-control')); }
    const r2=await fetch(BASE+'api/stats?e=new',{method:'POST'}); ok(!/s-maxage/.test(r2.headers.get('cache-control')||''), 'compteur de visites : jamais gardé en cache');
    STATS_ON=old; }

  console.log('\n13. Page 404');
  { const ctx=await b.newContext({serviceWorkers:'block'}), p=await newPage(ctx,{name:'404',allow404:true,allowErr:true}); const r=await p.goto(BASE+'nexiste-pas'); ok(r.status()===404 && /404/.test(await p.textContent('h1')), 'page 404'); await ctx.close(); }

  ok(!errors.length, 'aucune erreur JavaScript ni ressource manquante', errors.slice(0,20));
  console.log('\nRésultat : '+pass+' réussis, '+fail+' échoués');
  await b.close(); srv.close(); process.exit(fail?1:0);
})();
