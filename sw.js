// Viagens service worker: the app shell, the trip files the app saved (viagens-data) and the fonts / PDF viewer
// (viagens-ext), so everything opens offline; plus Web Push. Built by the trip-planner builder; do not edit by hand.
const V = '1068daa7b609', SHELL = 'viagens-shell-' + V, DATA = 'viagens-data', EXT = 'viagens-ext';
const FILES = ['./', 'index.html', 'app.js', 'config.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.2/dist/umd/supabase.js'];
const EXT_HOSTS = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com', 'https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net'];

self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith('viagens-shell-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())));

const keep = (cacheName, req, r) => { if (r && (r.ok || r.type === 'opaque')) { const c = r.clone(); caches.open(cacheName).then(x => x.put(req, c)); } return r; };

self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (EXT_HOSTS.includes(url.origin)) {   // fonts, pdf.js, supabase-js: fixed versions, so the saved copy is served first
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => keep(EXT, req, r))));
    return;
  }
  if (url.origin !== location.origin) return;
  e.respondWith((async () => {
    // a trip page or one of its files, saved by the app: always the saved copy (the app updates it)
    const data = await (await caches.open(DATA)).match(req, { ignoreSearch: true });
    if (data) return data;
    // the shell: network first (to pick up a new version), saved copy when offline or slow
    const saved = () => caches.match(req, { ignoreSearch: true }).then(h => h || (req.mode === 'navigate' ? caches.match('./') : undefined));
    try {
      const r = await Promise.race([fetch(req), new Promise((_, ko) => setTimeout(() => ko(new Error('slow')), 4000))]);
      if (r.ok && FILES.some(f => url.pathname.endsWith(f.replace(/^\.\//, '/')))) keep(SHELL, req, r);
      return r.ok ? r : (await saved()) || r;
    } catch { return (await saved()) || Response.error(); }
  })());
});

self.addEventListener('push', e => {
  let n = {}; try { n = e.data.json(); } catch { n = { title: 'Viagens', body: e.data?.text() || '' }; }
  e.waitUntil(self.registration.showNotification(n.title || 'Viagens', { body: n.body || '', tag: n.id, data: { url: n.url || './' }, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => {
    for (const w of ws) if ('navigate' in w) return w.navigate(target).then(x => (x || w).focus());
    return clients.openWindow(target);
  }));
});
