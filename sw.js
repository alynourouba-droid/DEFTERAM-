// DEFTERAM service worker
// - Pages : réseau d'abord (avec délai max), donc les nouveautés du site s'affichent dès l'ouverture.
//   Sans connexion, la dernière version enregistrée est affichée.
// - Autres fichiers du site : affichés depuis le cache puis rafraîchis en arrière-plan.
const V='defteram-v233';
const CORE=['./','./index.html','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png'];
const OFF=["./txt/xamsadiine.json", "./txt/ashal.json", "./txt/ashmawiyya.json", "./txt/dwm01.json", "./txt/dwm02.json", "./txt/dwm03.json", "./txt/dwm04.json", "./txt/dwm06.json", "./txt/dwm07.json", "./txt/dwm17.json", "./txt/dwm26.json", "./txt/dwm27.json", "./txt/dwm38.json", "./txt/dwm42.json", "./txt/ibnashir.json", "./txt/izziyya.json", "./txt/khutba-eid.json", "./txt/khutba-jumua.json", "./txt/khutba-nikah.json", "./txt/safina.json", "./txt/wazifa.json", "./maq/01.json", "./maq/02.json", "./maq/03.json", "./maq/04.json", "./maq/05.json", "./maq/06.json", "./maq/07.json", "./maq/08.json", "./maq/09.json", "./maq/10.json", "./maq/11.json", "./maq/12.json", "./maq/13.json", "./maq/14.json", "./maq/15.json", "./maq/16.json", "./maq/17.json", "./maq/18.json", "./maq/19.json", "./maq/20.json", "./maq/21.json", "./maq/22.json", "./maq/23.json", "./maq/24.json", "./maq/25.json", "./maq/26.json", "./maq/27.json", "./maq/28.json", "./maq/29.json", "./maq/30.json", "./maq/31.json", "./maq/32.json", "./maq/33.json", "./maq/34.json", "./maq/35.json", "./maq/36.json", "./maq/37.json", "./maq/38.json", "./maq/39.json", "./maq/40.json", "./maq/41.json", "./maq/42.json", "./maq/43.json", "./maq/44.json", "./maq/46.json", "./maq/47.json", "./maq/48.json", "./maq/49.json", "./maq/50.json"]; // textes des livres : enregistrés d'avance pour la lecture sans connexion
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(CORE.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V&&x.indexOf('defteram-keep')!==0).map(x=>caches.delete(x)))).then(()=>self.clients.claim()));setTimeout(offline,4000)});
// Enregistre les textes des livres (une seule fois par version, sans bloquer si un fichier manque)
// Enregistrement en arrière-plan, un fichier à la fois : n'empêche jamais l'application de s'ouvrir
var OFFRUN=false;
function offline(){if(OFFRUN)return Promise.resolve();OFFRUN=true;const one=(c,u)=>c.match(u).then(m=>m||fetch(u,{cache:'no-cache'}).then(x=>{if(x&&x.ok)return c.put(u,x)})).catch(()=>{});return caches.open(V).then(c=>OFF.reduce((p,u)=>p.then(()=>one(c,u)),Promise.resolve())).then(()=>{OFFRUN=false},()=>{OFFRUN=false})}
self.addEventListener('message',e=>{if(e.data==='offline')e.waitUntil(offline())});
function put(req,res){if(res&&res.ok&&res.status===200&&!res.redirected){const c=res.clone();caches.open(V).then(h=>h.put(req,c))}return res}
self.addEventListener('fetch',e=>{
 const r=e.request; if(r.method!=='GET'||r.headers.has('range'))return;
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
 if(u.origin===location.origin&&(u.pathname.indexOf('/api/')===0||u.pathname.indexOf('/_vercel/')===0))return;
 const font=/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);
 if(u.origin!==location.origin&&!font)return;
 e.respondWith(caches.match(r).then(m=>{
  if(m&&font)return m;
  const net=fetch(r).then(x=>put(r,x));
  if(m){e.waitUntil(net.catch(()=>{}));return m}
  return net}));
});
// Notifications des nouveautés (envoyées par l'administrateur depuis DEFTERAM)
self.addEventListener('push',e=>{
 let d={};try{d=e.data?e.data.json():{}}catch(x){d={title:'DEFTERAM',body:e.data?e.data.text():''}}
 const t=d.title||'DEFTERAM',snd=[1,2,3,4].includes(d.snd)?d.snd:1;
 const VIB={1:[300,120,300],2:[200,100,200,100,400],3:[150,80,150,80,150,80,500],4:[100,60,100,60,100,60,100,60,600]};
 const o={body:d.body||'',icon:d.icon||'icons/notif-256.png',badge:'icons/badge-96.png',data:{url:d.url||'#/'},tag:'defteram-'+(d.t||Date.now()),renotify:true,silent:false,vibrate:VIB[snd],timestamp:d.t||Date.now(),lang:'fr',dir:'auto',
  actions:[{action:'open',title:(d.url||'').indexOf('#/t/')===0?'📖 Lire':'Ouvrir'}]};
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
