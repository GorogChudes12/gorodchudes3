'use strict';
self.addEventListener('push', event => {
  let payload = { title: 'Город ЧУДЕС', body: 'На сайте появились новости.', url: './ideas.html' };
  try { if (event.data) payload = { ...payload, ...event.data.json() }; } catch {}
  event.waitUntil(self.registration.showNotification(payload.title, {
    body: payload.body,
    icon: './assets/logo.png',
    badge: './assets/logo.png',
    data: { url: payload.url || './ideas.html' },
    tag: payload.id || ('gorod-chudes-' + Date.now()),
    renotify: true
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || './ideas.html', self.registration.scope).href;
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => client.url.startsWith(self.registration.scope));
    if (existing) { await existing.navigate(target); await existing.focus(); return; }
    await clients.openWindow(target);
  })());
});