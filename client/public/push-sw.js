// Shared with services/appBadge.js. Service workers cannot read localStorage.
async function updatePushBadge(count) {
  const response = await globalThis.caches?.match('/badge-mode', { cacheName: 'rssmonster-preferences' });
  const mode = await response?.text();
  if (!count || mode === 'off') return self.navigator?.clearAppBadge?.();
  if (mode === 'indicator') return self.navigator?.setAppBadge?.();
  return self.navigator?.setAppBadge?.(count);
}

// Push delivery remains independent from the application page lifecycle.
self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data?.json() || {};
  } catch {
    payload = { body: event.data?.text() || '' };
  }

  const unreadCount = Math.max(0, Number(payload.unreadCount ?? payload.badgeCount) || 0);
  event.waitUntil(Promise.all([
    self.registration.showNotification(payload.title || 'RSSMonster', {
      body: payload.body || 'New articles have arrived',
      icon: '/img/icons/android-chrome-192x192.png',
      badge: '/img/icons/favicon-48x48.png',
      tag: payload.tag || 'rssmonster-new-articles',
      data: { url: payload.url || '/' }
    }),
    updatePushBadge(unreadCount).catch(() => {})
  ]));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const destination = new URL(event.notification.data?.url || '/', self.location.origin);
  const safeUrl = destination.origin === self.location.origin ? destination.href : self.location.origin;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existingWindow = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existingWindow) {
      if (existingWindow.url !== safeUrl) await existingWindow.navigate(safeUrl);
      return existingWindow.focus();
    }
    return self.clients.openWindow(safeUrl);
  })());
});
