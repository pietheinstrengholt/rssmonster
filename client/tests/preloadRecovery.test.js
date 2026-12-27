import { afterEach, expect, it, vi } from 'vitest';
import { installPreloadRecovery } from '../src/services/preloadRecovery.js';

afterEach(() => sessionStorage.clear());

function loadPage(reload) {
  const page = Object.assign(new EventTarget(), { sessionStorage, location: { reload } });
  installPreloadRecovery(page);
  return page;
}

function failImport(page, message = 'Failed to fetch dynamically imported module: /assets/Settings-old.js') {
  const event = new Event('vite:preloadError', { cancelable: true });
  event.payload = new TypeError(message);
  page.dispatchEvent(event);
  return event.defaultPrevented;
}

it('reloads only once even if the module still fails after the page reloads', () => {
  const reload = vi.fn();
  const page = loadPage(reload);
  expect(failImport(page)).toBe(true);
  expect(failImport(page)).toBe(false);
  expect(failImport(loadPage(reload))).toBe(false);
  expect(reload).toHaveBeenCalledTimes(1);
});

it('leaves module execution errors alone without spending the reload attempt', () => {
  const reload = vi.fn();
  const page = loadPage(reload);
  expect(failImport(page, 'Cannot read properties of undefined')).toBe(false);
  expect(reload).not.toHaveBeenCalled();
  expect(failImport(page, 'Importing a module script failed.')).toBe(true);
});

it('skips recovery when the browser cannot persist the reload guard', () => {
  const reload = vi.fn();
  const page = loadPage(reload);
  page.sessionStorage = null;
  expect(failImport(page, 'error loading dynamically imported module: /assets/Settings.js')).toBe(false);
  expect(reload).not.toHaveBeenCalled();
});
