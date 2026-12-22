const CACHE = 'ntk-invoice-studio-free-pages-v2';
const BASE = self.registration.scope;
const CORE = ["./", "./index.html", "./styles.css?v=2", "./app.js?v=2", "./manifest.webmanifest", "./icons/icon.svg", "./js/local-db.js", "./js/repositories.js", "./js/data-service.js", "./js/backup.js", "./js/money.js", "./js/ledger.js", "./js/insights.js", "./js/templates.js", "./js/exports.js", "./js/ubl.js", "./js/studio-ui.js", "./vendor/exports/pdf.js", "./vendor/exports/office.js", "./vendor/exports/sheet.js", "./vendor/exports/zip.js", "./vendor/exports/image.js", "./vendor/exports/qr.js", "./vendor/exports/NOTICE.txt"].map(path=>new URL(path,BASE).href);
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE.map(url=>new Request(url,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('ntk-invoice-studio-free-pages-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
 const url=event.request.url;
 if(event.request.method!=='GET'||!url.startsWith(BASE))return;
 if(event.request.mode==='navigate')event.respondWith(fetch(event.request).catch(()=>caches.match(new URL('./index.html',BASE).href)));
 else if(CORE.includes(url))event.respondWith(caches.match(url).then(hit=>hit||fetch(event.request)));
});
