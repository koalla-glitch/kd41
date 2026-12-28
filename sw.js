const C='kd41-v7',F=['./','index.html','manifest.webmanifest','icon-192.png','icon-512.png','firebase-config.js','club.js'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>clients.claim())));
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin||e.request.url.endsWith('.mp3'))return;e.respondWith(fetch(e.request,{cache:'no-cache'}).then(r=>{const c=r.clone();caches.open(C).then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request)))});
// 앱이 닫혀 있을 때 GitHub 예약 실행이 보내는 공지 알림
self.addEventListener('push',e=>{let d={};try{d=e.data?e.data.json():{}}catch(x){d={body:e.data&&e.data.text()}}
 e.waitUntil((async()=>{const R=self.registration,its=Array.isArray(d.items)?d.items:null;
  try{if(self.navigator.setAppBadge)await self.navigator.setAppBadge(d.count||(its?its.length:1))}catch(x){}
  if(!its)return R.showNotification(d.title||'새 공지',{body:d.body||'확인하지 않은 공지가 있어요',icon:'icon-192.png',badge:'icon-192.png',tag:d.tag||'fc-unread',renotify:true});
  const keep=new Set(its.map(x=>'kd:'+x.k));
  for(const n of await R.getNotifications())if(n.tag==='fc-unread'||(n.tag&&n.tag.startsWith('kd:')&&!keep.has(n.tag)&&(d.count||0)<=its.length))n.close();
  for(const x of its)await R.showNotification(d.title||'확인하지 않은 공지',{body:x.t+' — 눌러서 확인해 주세요',icon:'icon-192.png',badge:'icon-192.png',tag:'kd:'+x.k,renotify:true});
 })())});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.openWindow('./'))});
