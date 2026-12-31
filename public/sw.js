/* NUUKE push notifications. Shows a CRM notification on the phone or computer even when the
 * app is closed, and opens the right page when it's tapped. It caches nothing: the app always
 * loads fresh from the network. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/** The notification's id from the push (`nid`, a string). Older pushes have none. */
const nidOf = (v) => {
  const t = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  return /^\d{1,15}$/.test(t) && Number(t) > 0 ? t : null;
};
let quiet = 0;

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'NUUKE', body: event.data ? event.data.text() : '' }; }
  if (!data || typeof data !== 'object') data = {};
  event.waitUntil(show(data));
});

async function show(data) {
  const title = data.title || 'NUUKE';
  const nid = nidOf(data.nid);
  const base = { body: data.body || '', icon: '/icon-192.png', badge: '/icon-192.png', data: { link: data.link || '/', nid } };
  const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const looking = open.filter((c) => c.focused && c.visibilityState === 'visible');
  if (looking.length) {
    // Someone looking at the CRM right now gets the banner inside it. Safari takes push away from a site that
    // receives a push without showing a notification, so show it anyway: silently, under a tag of its own (so it
    // replaces nothing in the tray), and take it straight back down.
    const tag = `nuuke-quiet-${nid || 'x'}-${++quiet}`;
    await self.registration.showNotification(title, { ...base, tag, silent: true });
    try { for (const n of await self.registration.getNotifications({ tag })) n.close(); } catch { /* it closes itself */ }
    // The page shows its banner now instead of at its next check.
    for (const c of looking) { try { c.postMessage({ type: 'nuuke:push', nid }); } catch { /* gone */ } }
    return;
  }
  await self.registration.showNotification(title, {
    ...base,
    tag: data.tag || undefined,
    // Re-alerting needs a tag (the browser refuses renotify without one).
    renotify: !!data.urgent && !!data.tag,
    requireInteraction: !!data.urgent,
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  const link = typeof d.link === 'string' && d.link ? d.link : '/';
  event.waitUntil(openFromTap(link, nidOf(d.nid)));
});

/** The link, with ?nid= for a page that has to load (it marks the notification read once someone is signed in). */
const withNid = (url, nid) => {
  const u = new URL(url.href);
  if (nid) u.searchParams.set('nid', nid);
  return u.href;
};

/** Asks an open page to handle the tap itself. True once it answers. */
function ask(client, msg, ms = 1000) {
  return new Promise((resolve) => {
    let done = false;
    let ch = null;
    const finish = (v) => { if (!done) { done = true; clearTimeout(timer); try { ch?.port1.close(); } catch { /* closed */ } resolve(v); } };
    const timer = setTimeout(() => finish(false), ms);
    try {
      ch = new MessageChannel();
      ch.port1.onmessage = () => finish(true);
      client.postMessage(msg, [ch.port2]);
    } catch { finish(false); }
  });
}

async function openFromTap(link, nid) {
  const url = new URL(link, self.location.origin);
  if (url.origin !== self.location.origin) { await self.clients.openWindow(url.href); return; }
  const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
    .filter((c) => { try { return new URL(c.url).origin === self.location.origin; } catch { return false; } });
  const c = open.find((x) => x.focused) || open.find((x) => x.visibilityState === 'visible') || open[0];
  if (c) {
    try { await c.focus(); } catch { /* not allowed: carry on */ }
    // An open NUUKE page goes there inside the app (no reload) and marks the notification read itself.
    if (await ask(c, { type: 'nuuke:push-open', link: url.pathname + url.search + url.hash, nid })) return;
    // A page from before that answer existed: load the link in it.
    if ('navigate' in c) {
      try { await c.navigate(withNid(url, nid)); return; } catch { /* not this worker's page: open a new one */ }
    }
  }
  await self.clients.openWindow(withNid(url, nid));
}
