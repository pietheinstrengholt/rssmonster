const reloadKey = 'rssmonster:preload-reloaded';
const moduleLoadError = /(?:fetch|loading) dynamically imported module|importing a module script failed/i;

export function installPreloadRecovery(page = window) {
  page.addEventListener('vite:preloadError', (event) => {
    if (!moduleLoadError.test(event.payload?.message)) return;

    try {
      if (page.sessionStorage.getItem(reloadKey)) return;
      page.sessionStorage.setItem(reloadKey, '1');
    } catch {
      // Without a guard that survives navigation, reloading could loop.
      return;
    }

    event.preventDefault();
    page.location.reload();
  });
}
