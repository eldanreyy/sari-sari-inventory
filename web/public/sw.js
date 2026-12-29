// Keeps a copy of the app on this device, so it opens without internet. The store's data is kept by Firestore, not here.
// tools/stamp.js fills in the next two lines before each deploy. A new version downloads in the background, and is used
// after "Update now" is clicked, or once every window of the app was closed.
const VERSION = 'a16b05902d09';
const FILES = ["app.js","firebase-config.js","icons/icon-192.png","icons/icon-512.png","icons/maskable-512.png","index.html","logic.js","manifest.webmanifest","off-products.json","store.js","style.css","vendor/firebase-app.js","vendor/firebase-auth.js","vendor/firebase-firestore.js"];
const APP = 'app-' + VERSION, FONTS = 'fonts';

self.addEventListener('install', e => e.waitUntil(
  caches.open(APP).then(cache => cache.addAll(FILES.map(file => new Request('/' + file, {cache: 'reload'}))))));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== APP && name !== FONTS) await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('message', e => {if (e.data === 'update') self.skipWaiting()});

self.addEventListener('fetch', e => {
  const {origin, pathname, hostname} = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (origin === location.origin) {
    // Only the app's own files. Signing in, under /__/, always goes to the server.
    const file = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (FILES.includes(file)) e.respondWith(caches.open(APP).then(cache => cache.match('/' + file)).then(kept => kept || fetch(e.request)));
  } else if (hostname === 'fonts.googleapis.com' || hostname === 'fonts.gstatic.com') e.respondWith((async () => {
    const cache = await caches.open(FONTS), kept = await cache.match(e.request);
    if (kept) return kept;
    const answer = await fetch(e.request);
    if (answer.ok || answer.type === 'opaque') await cache.put(e.request, answer.clone());
    return answer;
  })());
});
