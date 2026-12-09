/* NUUKE push notifications. Shows a CRM notification on the phone or computer even when the
 * app is closed, and opens the right page when it's tapped. It caches nothing: the app always
 * loads fresh from the network. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'NUUKE', body: event.data ? event.data.text() : '' }; }
  event.waitUntil((async () => {
    // Someone looking at the CRM right now already sees the banner inside it.
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (open.some((c) => c.focused && c.visibilityState === 'visible')) return;
    await self.registration.showNotification(data.title || 'NUUKE', {
      body: data.body || '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: data.tag,
      renotify: !!data.urgent,
      requireInteraction: !!data.urgent,
      data: { link: data.link || '/' },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '/';
  event.waitUntil((async () => {
    const url = new URL(link, self.location.origin).href;
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of open) {
      if (new URL(c.url).origin === self.location.origin) {
        await c.focus();
        if ('navigate' in c) await c.navigate(url).catch(() => {});
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
