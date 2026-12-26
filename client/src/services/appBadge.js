// The push worker reads this device preference from the same origin cache.
const cacheName = 'rssmonster-preferences';
const key = '/badge-mode';
let revision = 0;

export async function readBadgeMode() {
  const response = await globalThis.caches?.match(key, { cacheName });
  return response ? response.text() : 'count';
}

export async function saveBadgeMode(mode) {
  const cache = await caches.open(cacheName);
  await cache.put(key, new Response(mode));
}

export async function setBadge(count) {
  if (typeof navigator.setAppBadge !== 'function') return;
  const current = ++revision;
  try {
    const n = Number(count);
    const safe = Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), Number.MAX_SAFE_INTEGER) : 0;
    const mode = safe ? await readBadgeMode() : 'off';
    // Ignore a pending cache read after a newer count or sign-out.
    if (current !== revision) return;
    if (mode === 'off') {
      if (typeof navigator.clearAppBadge === 'function') await navigator.clearAppBadge();
      else await navigator.setAppBadge(0);
    } else if (mode === 'indicator') await navigator.setAppBadge();
    else await navigator.setAppBadge(safe);
  } catch (error) {
    console.warn('setBadge error:', error?.message || error);
  }
}
