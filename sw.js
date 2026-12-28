// Hält die App selbst offline bereit. Die Songs speichert app.js in IndexedDB.
const CACHE = 'fckm-shell-1'; // eigener Vorsatz: andere Apps unter derselben github.io-Adresse bleiben unberührt
const SHELL = ['./', 'app.js', 'qrcode.js', 'manifest.webmanifest', 'fonts/saira-500.woff2', 'fonts/saira-600.woff2', 'fonts/saira-700.woff2', 'icons/180.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('fckm-') && n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url), scope = new URL(self.registration.scope);
  if (r.method !== 'GET' || u.origin !== scope.origin || !u.pathname.startsWith(scope.pathname)) return;
  const path = u.pathname.slice(scope.pathname.length);
  if (path === 'loops.json' || path.startsWith('loops/')) return;
  const key = r.mode === 'navigate' ? scope.href : scope.href + path; // ohne ?…
  e.respondWith((async () => {
    const c = await caches.open(CACHE), hit = await c.match(key);
    const net = fetch(key, { cache: 'no-cache' }).then(x => { if (x.ok) c.put(key, x.clone()); return x; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; } // sofort aus dem Speicher, im Hintergrund erneuern
    return net;
  })());
});
