// Service worker của Selami: chỉ dùng để nhận thông báo nhắc việc.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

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
