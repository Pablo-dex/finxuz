/* Finxuz 2.0: versionar al cambiar el shell. No cachear API ni datos de usuario. */
const CACHE = 'finxuz-personal-2.0.0';
const BASE = new URL('./', self.location.href);
const SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/dist/umd/supabase.js';
const SHELL = ['./index.html','./styles.css?v=2.0.0','./app.js?v=2.0.0','./manifest.webmanifest'].map(p=>new URL(p,BASE).href);
const HTML = SHELL[0];
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await cache.addAll(SHELL.map(url=>new Request(url,{cache:'reload'})));
  const sdk=await fetch(SDK,{mode:'cors',cache:'reload',credentials:'omit'});
  if(!sdk.ok)throw Error('No se pudo guardar SDK');
  await cache.put(SDK,sdk);
  // No skipWaiting: evita combinar HTML de una versión con JS de otra.
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key!==CACHE&&(key.startsWith('finxuz-personal-')||key.startsWith('finxuz-cache-')||key.startsWith('finxuz-static-')))await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const req=event.request;if(req.method!=='GET')return;
  const u=new URL(req.url);
  if(req.url===SDK || SHELL.includes(req.url)){
    event.respondWith((async()=>{const cache=await caches.open(CACHE);return await cache.match(req.url)||fetch(req);})());return;
  }
  if(u.origin!==BASE.origin||!u.pathname.startsWith(BASE.pathname))return;
  if(req.mode==='navigate'&&(u.pathname===BASE.pathname||u.pathname===new URL(HTML).pathname)){
    event.respondWith((async()=>{const cache=await caches.open(CACHE);return await cache.match(HTML)||fetch(req);})());return;
  }
  // Solo iconos locales; nunca solicitudes arbitrarias.
  if([new URL('./assets/icon-192.png',BASE).href,new URL('./assets/icon-512.png',BASE).href].includes(req.url)){
    event.respondWith((async()=>{const cache=await caches.open(CACHE);const hit=await cache.match(req);if(hit)return hit;const r=await fetch(req);if(r.ok)await cache.put(req,r.clone());return r;})());
  }
});
