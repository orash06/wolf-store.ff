// Offline mode only serves a static notice. Prices, sessions and API data are never cached.
const CACHE = "wolf-store-offline-v1";
const OFFLINE = new URL("offline.html",self.registration.scope).href;
self.addEventListener("install", event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.add(new Request(OFFLINE,{cache:"reload"}))).then(()=>self.skipWaiting()));
});
self.addEventListener("activate", event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith("wolf-store-offline-")&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch", event=>{
  const req=event.request;
  const url=new URL(req.url);
  if(req.method!=="GET"||req.mode!=="navigate"||url.origin!==self.location.origin||!req.url.startsWith(self.registration.scope))return;
  event.respondWith(fetch(req,{cache:"no-store"}).catch(async()=>{
    const cache=await caches.open(CACHE);
    return (await cache.match(OFFLINE))||new Response("WOLF Store — Internet required.",{status:503,headers:{"Content-Type":"text/plain;charset=utf-8","Cache-Control":"no-store"}});
  }));
});
