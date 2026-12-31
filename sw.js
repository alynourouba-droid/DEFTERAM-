// DEFTERAM service worker
// - Pages : réseau d'abord (avec délai max), donc les nouveautés du site s'affichent dès l'ouverture.
//   Sans connexion, la dernière version enregistrée est affichée.
// - Autres fichiers du site : affichés depuis le cache puis rafraîchis en arrière-plan.
const V='defteram-v344';
const CORE=['./','./index.html','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png'];
// Textes des livres : gardés d'une version à l'autre dans un cache à part.
// Chaque fichier a une empreinte : il n'est téléchargé de nouveau que si son contenu a changé
// (après modification d'un texte, relancer tests/sw-hash.js pour mettre les empreintes à jour).
const BK='defteram-keep-books',ST='defteram-keep-static',DAY=864e5;
const OFF={"./txt/xamsadiine.json":"2da4796bd8","./txt/ashal.json":"e597a5246e","./txt/ashmawiyya.json":"490e53f369","./txt/dwm01.json":"e50ff6ba32","./txt/dwm02.json":"c7cbcdf74e","./txt/dwm03.json":"7f2fc4f20f","./txt/dwm04.json":"af7d6d6ec4","./txt/dwm06.json":"3f0c661482","./txt/dwm07.json":"5de6e12a14","./txt/dwm17.json":"bd8630bec3","./txt/dwm26.json":"cca760bbd9","./txt/dwm27.json":"5bd7ce81f5","./txt/dwm38.json":"9637079df4","./txt/dwm42.json":"b329fd5bf4","./txt/ibnashir.json":"b7200fccaa","./txt/izziyya.json":"5be5fe9852","./txt/khutba-eid.json":"eca3177f03","./txt/khutba-jumua.json":"da3f5f5d1b","./txt/khutba-nikah.json":"5e1c598899","./txt/safina.json":"68d7804e59","./txt/wazifa.json":"2f3d8369ac","./txt/risala.json":"bbed1ac4b3","./txt/khalil.json":"3fb46c063d","./txt/ajurrumiyya.json":"70e16b04aa","./txt/qatr.json":"9156486d8b","./txt/mulha.json":"380b3565b3","./txt/alfiyya.json":"ac3e17037b","./txt/lamiya.json":"3c4a86e824","./maq/01.json":"e5dd612eea","./maq/02.json":"be406a020c","./maq/03.json":"86bf10fac4","./maq/04.json":"8a4f08f718","./maq/05.json":"2343bdecfc","./maq/06.json":"3811379ae5","./maq/07.json":"2631651e48","./maq/08.json":"cd3a8bd338","./maq/09.json":"3748d727bc","./maq/10.json":"0c99530753","./maq/11.json":"f1a8de7d3c","./maq/12.json":"b927db1c4c","./maq/13.json":"7bed7ca81c","./maq/14.json":"6de4a1e2e7","./maq/15.json":"f90206c623","./maq/16.json":"0485540eb6","./maq/17.json":"31ef953b9e","./maq/18.json":"5a22b7b1b5","./maq/19.json":"d91af0e1b7","./maq/20.json":"8ad8729117","./maq/21.json":"fab9db1ad3","./maq/22.json":"872de9bbd3","./maq/23.json":"2c8454de87","./maq/24.json":"b74422b05a","./maq/25.json":"f8c8fa9f89","./maq/26.json":"1f5ed12662","./maq/27.json":"74034870c3","./maq/28.json":"b031e83f5d","./maq/29.json":"44eb9e1c54","./maq/30.json":"2bcec6ba2c","./maq/31.json":"d15e1e75e5","./maq/32.json":"b782fb112e","./maq/33.json":"312ad3ad4e","./maq/34.json":"55ac240699","./maq/35.json":"31743d8fa2","./maq/36.json":"0e7e546283","./maq/37.json":"0b2d75c7fc","./maq/38.json":"162965ee57","./maq/39.json":"f504334c7c","./maq/40.json":"21c0c4a931","./maq/41.json":"256a44cabf","./maq/42.json":"1feb31393c","./maq/43.json":"58c05ec9ad","./maq/44.json":"09c23c4224","./maq/46.json":"c564b734c8","./maq/47.json":"4061c20ee6","./maq/48.json":"ebcdbb0bdb","./maq/49.json":"e89351be9c","./maq/50.json":"1389d28d2b"};
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(CORE.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V&&x.indexOf('defteram-keep')!==0).map(x=>caches.delete(x)))).then(()=>self.clients.claim()));setTimeout(offline,4000)});
// Enregistrement en arrière-plan, un fichier à la fois : n'empêche jamais l'application de s'ouvrir
var OFFRUN=false;
function offline(){if(OFFRUN)return Promise.resolve();OFFRUN=true;
 const one=(c,u)=>c.match(u).then(m=>{if(m&&m.headers.get('x-h')===OFF[u])return;
  return fetch(u,{cache:'no-cache'}).then(x=>{if(!x||!x.ok)return;return x.blob().then(b=>{const h=new Headers(x.headers);h.set('x-h',OFF[u]);h.set('x-t',String(Date.now()));return c.put(u,new Response(b,{status:200,headers:h}))})})}).catch(()=>{});
 return caches.open(BK).then(c=>Object.keys(OFF).reduce((p,u)=>p.then(()=>one(c,u)),Promise.resolve())).then(()=>{OFFRUN=false},()=>{OFFRUN=false})}
self.addEventListener('message',e=>{if(e.data==='offline')e.waitUntil(offline())});
// Textes des poèmes (tous, ou un fichier par poème) : une seule version gardée (l'ancienne est effacée quand la nouvelle arrive).
function put(req,res,name){if(res&&res.ok&&res.status===200&&!res.redirected){const c=res.clone();caches.open(name||V).then(h=>{const u=new URL(typeof req==='string'?req:req.url,location.href);
  return ((u.pathname==='/txt/poemes.json'||u.pathname.indexOf('/txt/b/')===0)?h.keys().then(K=>Promise.all(K.filter(k=>{const x=new URL(k.url);return x.pathname===u.pathname&&x.search!==u.search}).map(k=>h.delete(k)))):Promise.resolve()).then(()=>h.put(req,c))})}return res}
// Fichiers du site (images, icônes, scripts…) : gardés dans le téléphone et vérifiés au plus une fois tous les 3 jours.
function fresh(m,u){if(OFF['.'+u.pathname])return true;const t=Date.parse(m.headers.get('date')||'');return t>0&&Date.now()-t<3*DAY}
self.addEventListener('fetch',e=>{
 const r=e.request;
 // PDF partagé vers DEFTERAM (WhatsApp → Partager → DEFTERAM) : gardé un instant puis ouvert dans « Mes PDF »
 if(r.method==='POST'&&new URL(r.url).pathname==='/share-pdf'){e.respondWith(r.formData().then(fd=>{const f=fd.get('pdf');if(!f||typeof f==='string')return Response.redirect('./#/p/mes-pdf',303);
  return caches.open('defteram-keep-share').then(c=>c.put('/shared-pdf',new Response(f,{headers:{'Content-Type':'application/pdf','x-name':encodeURIComponent(f.name||'document.pdf')}}))).then(()=>Response.redirect('./#/p/mes-pdf/recu',303))}).catch(()=>Response.redirect('./#/p/mes-pdf',303)));return}
 if(r.method!=='GET'||r.headers.has('range'))return;
 const u=new URL(r.url);
 if(r.mode==='navigate'){
  const app=/\/(index\.html)?$/.test(u.pathname),key=app?'./index.html':u.origin+u.pathname;
  const net=fetch(u.origin+u.pathname+u.search,{cache:'no-cache',credentials:'same-origin'}).then(x=>put(key,x));
  e.respondWith(new Promise((ok,no)=>{let done=false;const fin=x=>{if(!done&&x){done=true;ok(x)}};
   const old=()=>caches.match(key).then(m=>m||(app?null:caches.match('./index.html')));
   setTimeout(()=>old().then(fin),6000);
   net.then(fin,()=>old().then(m=>m?fin(m):(done||no(new Error('offline')))));
  }));
  e.waitUntil(net.catch(()=>{}));return}
 if(u.origin===location.origin&&(u.pathname.indexOf('/api/')===0||u.pathname.indexOf('/_vercel/')===0||u.pathname==='/sw.js'))return;
 const font=/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);
 if(u.origin!==location.origin&&!font)return;
 const core=/\/(index\.html|manifest\.webmanifest)?$/.test(u.pathname)&&u.origin===location.origin;
 e.respondWith(caches.match(r).then(m=>{
  if(m&&(font||(!core&&fresh(m,u))))return m;
  const net=fetch(r).then(x=>put(r,x,core?V:ST));
  if(m){e.waitUntil(net.catch(()=>{}));return m}
  return net}));
});
// Notifications des nouveautés (envoyées par l'administrateur depuis DEFTERAM)
self.addEventListener('push',e=>{
 let d={};try{d=e.data?e.data.json():{}}catch(x){d={title:'DEFTERAM',body:e.data?e.data.text():''}}
 const t=d.title||'DEFTERAM',snd=[1,2,3,4].includes(d.snd)?d.snd:1;
 const VIB={1:[300,120,300],2:[200,100,200,100,400],3:[150,80,150,80,150,80,500],4:[100,60,100,60,100,60,100,60,600]};
 const o={body:d.body||'',icon:d.icon||'icons/notif-256.png',badge:'icons/badge-96.png',data:{url:d.url||'#/'},tag:'defteram-'+(d.t||Date.now()),renotify:true,silent:false,vibrate:VIB[snd],timestamp:d.t||Date.now(),lang:'fr',dir:'auto',
  actions:[{action:'open',title:(d.url||'').indexOf('#/t/')===0?'📖 Lire':(d.url||'').indexOf('#/p/khatm/')===0?'🙋 Prendre un juz':'Ouvrir'}]};
 if(d.image)o.image=d.image;
 e.waitUntil(Promise.all([self.registration.showNotification(t,o),
  self.clients.matchAll({type:'window',includeUncontrolled:true}).then(L=>L.forEach(c=>c.postMessage({type:'push',snd,title:t})))]));
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();const url=new URL('./'+((e.notification.data&&e.notification.data.url)||'#/'),self.registration.scope).href;
 e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(L=>{
  for(const c of L){if(c.url.indexOf(self.registration.scope)===0&&'focus' in c){c.navigate?c.navigate(url).catch(()=>{}):0;return c.focus()}}
  return self.clients.openWindow(url)}));
});
