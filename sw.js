// Service worker của Selami:
// 1) nhận thông báo nhắc việc
// 2) lưu sẵn trang + thư viện trên máy để mở app / chuyển Tài chính ↔ Cuộc sống tức thì.
//    Trang lấy từ bản lưu ngay, đồng thời tải bản mới ở nền; có bản mới thì báo cho trang biết.
//    Dữ liệu (Firebase) và api/ không đi qua đây.
const CACHE = 'selami-v1';
const PAGES = { '/': '/index.html', '/index.html': '/index.html', '/life.html': '/life.html', '/cai-thong-bao.html': '/cai-thong-bao.html' };
const ASSETS = ['/hoa.webp', '/hoa-180.png', '/manifest.webmanifest'];
const LIBS = [
  'https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.0/firebase-database-compat.js',
];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => Promise.all([
    ...['/index.html', '/life.html', ...ASSETS].map(u =>
      fetch(u, { cache: 'no-cache' }).then(r => { if (r.ok && !r.redirected) return c.put(u, r); }).catch(() => {})),
    ...LIBS.map(u =>
      fetch(u, { mode: 'cors' }).catch(() => fetch(u, { mode: 'no-cors' }))
        .then(r => { if (r.ok || r.type === 'opaque') return c.put(u, r); }).catch(() => {})),
  ])));
});

self.addEventListener('activate', e => e.waitUntil((async () => {
  const ks = await caches.keys();
  await Promise.all(ks.filter(k => k.startsWith('selami-') && k !== CACHE).map(k => caches.delete(k)));
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === self.location.origin) {
    const key = PAGES[u.pathname];
    if (key && r.mode === 'navigate') { e.respondWith(page(e, key)); return; }
    if (ASSETS.includes(u.pathname)) { e.respondWith(swr(e, r)); return; }
    return; // api/, sw.js, logo.png…: đi mạng như thường
  }
  if ((u.host === 'www.gstatic.com' && u.pathname.startsWith('/firebasejs/')) || u.host === 'fonts.gstatic.com') { e.respondWith(cacheFirst(e, r)); return; }
  if (u.host === 'fonts.googleapis.com') { e.respondWith(swr(e, r)); return; }
});

// Trang: có bản lưu thì trả ngay, tải bản mới ở nền; khác bản cũ thì lưu lại và báo trang
async function page(e, key) {
  const c = await caches.open(CACHE);
  const hit = await c.match(key);
  const old = hit ? hit.clone() : null;
  const fresh = fetch(key, { cache: 'no-cache', credentials: 'same-origin' });
  e.waitUntil(fresh.then(async res => {
    if (!res.ok || res.redirected || res.type !== 'basic') return;
    const copy = res.clone();
    if (old) {
      const [a, b] = await Promise.all([old.text(), copy.clone().text()]);
      if (a !== b) { await c.put(key, copy); await notify(e, key); }
    } else await c.put(key, copy);
  }).catch(() => {}));
  if (hit) return hit;
  return fresh.catch(async () => (await c.match('/index.html')) || Response.error());
}
async function notify(e, key) {
  const msg = { type: 'selami-new', page: key }, sent = new Set();
  try {
    if (e.resultingClientId) { const cl = await self.clients.get(e.resultingClientId); if (cl) { cl.postMessage(msg); sent.add(cl.id); } }
  } catch (_) {}
  const cs = await self.clients.matchAll({ type: 'window' });
  cs.forEach(cl => { if (!sent.has(cl.id)) cl.postMessage(msg); });
}
const keep = res => res && (res.ok || res.type === 'opaque');
// Ảnh, font CSS: trả bản lưu ngay, cập nhật ở nền
async function swr(e, req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req);
  const net = fetch(req);
  e.waitUntil(net.then(res => keep(res) ? c.put(req, res.clone()) : null).catch(() => {}));
  return hit || net;
}
// Thư viện Firebase (có số phiên bản), file font: không đổi → dùng bản lưu
async function cacheFirst(e, req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req);
  if (hit) return hit;
  const net = fetch(req);
  e.waitUntil(net.then(res => keep(res) ? c.put(req, res.clone()) : null).catch(() => {}));
  return net;
}

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch (_) { d = { title: 'Selami', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Selami', {
    body: d.body || '',
    icon: '/hoa-180.png',
    badge: '/hoa-180.png',
    tag: d.tag || undefined,
    data: { url: d.url || '/life.html' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/life.html';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) {
      if ('focus' in c) { if (c.navigate && !c.url.endsWith(url)) c.navigate(url); return c.focus(); }
    }
    return self.clients.openWindow(url);
  }));
});
