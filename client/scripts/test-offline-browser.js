import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { preview } from 'vite';
import { setTimeout as sleep } from 'node:timers/promises';

// Reuse an installed Playwright and browser; this script never downloads dependencies.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || process.argv[2] || 'playwright');
const browser = await chromium.launch({
  headless: true,
  ...(process.argv[3] ? { executablePath: process.argv[3] } : {}),
  ...(process.env.READING_BROWSER_EXECUTABLE ? { executablePath: process.env.READING_BROWSER_EXECUTABLE } : {})
});
let previewServer;
try {
  const nativeContext = await browser.newContext();
  const page = await nativeContext.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${process.env.READING_TEST_BASE_URL || 'http://localhost:8080'}/tests/browser/offline.html`);
  await page.waitForFunction(() => Boolean(window.testOfflineDatabase));
  console.log(await page.evaluate(() => window.testOfflineDatabase()));
  assert.deepEqual(errors, []);
  if (process.env.OFFLINE_BENCHMARK === '1') {
    const results = await page.evaluate(async () => {
      const { benchmarkOfflineWrites } = await import('/tests/browser/offline-benchmark.js');
      return benchmarkOfflineWrites();
    });
    console.table(results);
    for (const { operation, writes } of results) {
      assert.equal(writes, operation === 'repeat unchanged' ? 0 : 3, 'only changed Articles are written');
    }
  }
  const secondTab = await page.context().newPage();
  await secondTab.goto(`${process.env.READING_TEST_BASE_URL || 'http://localhost:8080'}/tests/browser/offline.html`);
  await secondTab.waitForFunction(() => Boolean(window.testOfflineDatabase));
  const account = { apiOrigin: 'https://tabs.example', userId: 97, accountKey: 'tabs' };
  await secondTab.evaluate(async () => {
    const { OFFLINE_STATE_EVENT } = await import('/src/services/offlineCoordination.js');
    window.addEventListener(OFFLINE_STATE_EVENT, event => { window.remoteOfflineChange = event.detail; });
  });
  await page.evaluate(async account => {
    const { offlineDatabase } = await import('/src/services/offlineDatabase.js');
    const { publishOfflineChange } = await import('/src/services/offlineCoordination.js');
    await offlineDatabase.enqueueActions(account, [{ actionId: crypto.randomUUID(), articleId: 42, kind: 'set-status', value: 'read' }], 0);
    publishOfflineChange(account, undefined, { local: true });
  }, account);
  await secondTab.waitForFunction(() => window.remoteOfflineChange?.remote === true);
  const leases = await Promise.all([page, secondTab].map((tab, index) => tab.evaluate(async ({ account, owner }) => {
    const { offlineDatabase } = await import('/src/services/offlineDatabase.js');
    return offlineDatabase.acquireLease(account, owner);
  }, { account, owner: `tab-${index}` })));
  assert.equal(leases.filter(Boolean).length, 1, 'concurrent tabs share one lease');
  assert.equal(await secondTab.evaluate(async account => {
    const { offlineDatabase } = await import('/src/services/offlineDatabase.js');
    const actions = await offlineDatabase.getActions(account);
    await offlineDatabase.invalidateSession(account);
    return actions.length;
  }, account), 1, 'second tab observes the same durable queue');
  assert.equal(await page.evaluate(async ({ account, lease }) => {
    const { offlineDatabase } = await import('/src/services/offlineDatabase.js');
    return offlineDatabase.acknowledgeActions(account, lease, [], { results: [], articles: [] });
  }, { account, lease: leases.find(Boolean) }), false, 'remote invalidation fences suspended owners');
  await page.evaluate(async account => { const { offlineDatabase } = await import('/src/services/offlineDatabase.js'); await offlineDatabase.discardActions(account); }, account);
  // Reload destroys the document before its finally block can release the durable lease.
  await secondTab.evaluate(async account => {
    const { withOfflineAccountLease } = await import('/src/services/offlineCoordination.js');
    void withOfflineAccountLease(account, lease => {
      window.activeLease = lease;
      return new Promise(() => {});
    });
  }, account);
  await secondTab.waitForFunction(() => window.activeLease);
  const tryReplay = () => page.evaluate(async account => {
    const { withOfflineAccountLease } = await import('/src/services/offlineCoordination.js');
    return withOfflineAccountLease(account, () => true);
  }, account);
  assert.equal(await tryReplay(), false, 'a live tab keeps exclusive access');
  await secondTab.reload();
  assert.equal(await tryReplay(), true, 'reload releases an abandoned writer without waiting for expiry');
  const legacyLease = await page.evaluate(async account => {
    const { offlineDatabase } = await import('/src/services/offlineDatabase.js');
    return offlineDatabase.acquireLease(account, 'legacy');
  }, account);
  assert.ok(legacyLease);
  assert.equal(await tryReplay(), false, 'a legacy lease still requires release or expiry');
  await secondTab.close();
  console.log('PASS: live two-tab lease contention, shared queue, BroadcastChannel notification and session fencing');
  let pwaBaseUrl = process.env.OFFLINE_PWA_BASE_URL || process.argv[4];
  let replacementBuild;
  let deployed = false;
  if (process.env.OFFLINE_WORKER_UPDATE === '1') {
    // Change the real entry URL and HTML revision together, keeping dist untouched.
    const worker = await readFile('dist/sw.js', 'utf8');
    const html = await readFile('dist/index.html', 'utf8');
    const entry = html.match(/href="\/(assets\/index-[^"]+\.css)"/)?.[1];
    assert.ok(entry && worker.includes(entry), 'the entry must be precached');
    const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 16);
    const style = await readFile(`dist/${entry}`, 'utf8') + '\n:root { --fixture-update: yes; }';
    const nextEntry = `assets/index-${hash(style)}.css`;
    const nextHtml = html.replaceAll(entry, nextEntry);
    const nextWorker = worker.replaceAll(entry, nextEntry)
      .replace(/url:"index.html",revision:"[^"]+"/, `url:"index.html",revision:"${hash(nextHtml)}"`);
    assert.ok(nextWorker.includes(hash(nextHtml)), 'the updated shell must have a new revision');
    replacementBuild = { entry, nextEntry };
    previewServer = await preview({
      preview: { host: '127.0.0.1', port: 0, open: false },
      plugins: [{
        name: 'offline-update-fixture',
        configurePreviewServer(server) {
          server.middlewares.use((request, response, next) => {
            if (!deployed) return next();
            const path = new URL(request.url, 'http://localhost').pathname;
            if (path === '/' || path === '/index.html') {
              response.setHeader('Content-Type', 'text/html');
              return response.end(nextHtml);
            }
            if (path !== '/sw.js' && path !== '/' + nextEntry) return next();
            response.setHeader('Content-Type', path === '/sw.js' ? 'text/javascript' : 'text/css');
            response.end(path === '/sw.js' ? nextWorker : style);
          });
        }
      }]
    });
    pwaBaseUrl = `http://127.0.0.1:${previewServer.httpServer.address().port}`;
  }
  if (pwaBaseUrl) {
    const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, hasTouch: true });
    const appPage = await context.newPage();
    const appErrors = [];
    appPage.on('pageerror', error => appErrors.push(error.message));
    const dto = { id: 41, title: 'Offline browser article', publishedAt: '2026-10-01T12:00:00Z',
      content: '<p>Full article body available after an offline cold reload.</p>', contentText: 'Full article body available after an offline cold reload.',
      status: 'unread', savedInd: 1, feedId: 2, feed: { id: 2, categoryId: 1, name: 'Browser feed' }, tags: [] };
    const receipts = new Map();
    let accountKey = 'first';
    let invalid = false;
    let offline = false;
    const articleQueries = [];
    let downloadBytes = 0;
    await context.addCookies([{ name: 'rssmonster-v3-token', value: 'browser-validated-token', url: pwaBaseUrl }]);
    await context.route('**/api/**', async route => {
      if (offline) { await route.abort('internetdisconnected'); return; }
      const url = new URL(route.request().url());
      if (url.pathname === '/api/auth/validate') {
        await route.fulfill({ status: invalid ? 401 : 200, headers: { 'cache-control': 'no-store' }, json: invalid ? { message: 'expired' } : { user: { id: 1, accountKey, role: 'user' } } });
        return;
      }
      let data = {};
      if (url.pathname === '/api/articles/sync-actions') {
        const { actions, accountKey: owner } = route.request().postDataJSON();
        assert.equal(owner, accountKey, 'every assignment belongs to the validated account');
        const results = actions.map(action => {
          if (receipts.has(action.actionId)) return { actionId: action.actionId, outcome: 'duplicate' };
          if (action.kind === 'set-status') dto.status = action.value;
          else dto.savedInd = Number(action.value);
          receipts.set(action.actionId, action);
          return { actionId: action.actionId, outcome: 'applied' };
        });
        data = { results, articles: [dto], serverTime: new Date().toISOString() };
      }
      if (url.pathname === '/api/auth/configuration') data = { localAuthEnabled: true };
      if (url.pathname === '/api/setting') data = { userId: 1, status: '%', viewMode: 'expanded', sort: 'desc', grouping: 'none', markAsReadOnScroll: false, onboardingCompleted: true };
      if (url.pathname.startsWith('/api/manager/overview')) data = { categories: [{ id: 1, name: 'News', feeds: [{ id: 2, name: 'Browser feed' }] }], unreadCount: 1 };
      if (url.pathname === '/api/smartfolders' || url.pathname === '/api/tags/top') data = [];
      if (url.pathname === '/api/articles') {
        articleQueries.push(url.searchParams);
        data = { paginationVersion: 1, totalCount: 1, sourceCount: 1, snapshot: { snapshotMaxArticleId: 41 },
          page: { itemIds: [41], articles: [dto], hasMore: false, nextCursor: null } };
      }
      if (url.pathname === '/api/articles') downloadBytes += Buffer.byteLength(JSON.stringify(data));
      await route.fulfill({ headers: { 'cache-control': 'no-store' }, json: data });
    });
    const start = performance.now();
    await appPage.goto(pwaBaseUrl);
    await appPage.getByText(dto.title, { exact: true }).first().waitFor();
    const firstTitle = performance.now() - start;
    await appPage.getByText(dto.contentText, { exact: true }).waitFor();
    const firstBody = performance.now() - start;
    await appPage.waitForFunction(() => Object.keys(localStorage).some(key => key.startsWith('rssmonster-v3-offline-identity:')));
    await appPage.evaluate(() => navigator.serviceWorker.ready);
    await appPage.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await appPage.getByRole('button', { name: 'Open settings', exact: true }).click();
    await appPage.getByLabel('Settings navigation').getByRole('button', { name: 'Offline reading', exact: true }).click();
    downloadBytes = 0;
    await appPage.getByRole('switch', { name: 'Enable offline reading' }).check();
    await appPage.getByText('1 of 100 articles available offline', { exact: true }).waitFor();
    await appPage.getByRole('button', { name: 'Close settings', exact: true }).click();
    const snapshotBytes = downloadBytes;
    const initialGeneration = await appPage.evaluate(async () => {
      const database = await new Promise(resolve => {
        const request = indexedDB.open('rssmonster-v3-offline');
        request.onsuccess = () => resolve(request.result);
      });
      const identity = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key => key.startsWith('rssmonster-v3-offline-identity:'))));
      const profile = await new Promise(resolve => {
        const request = database.transaction('profiles').objectStore('profiles').get([identity.apiOrigin, 1, identity.accountKey]);
        request.onsuccess = () => resolve(request.result);
      });
      database.close();
      return profile.activeGeneration;
    });
    assert.equal(typeof initialGeneration, 'string');
    if (previewServer) {
      deployed = true;
      await appPage.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        await registration.update();
      });
      await appPage.waitForFunction(async nextEntry =>
        Boolean((await navigator.serviceWorker.ready).waiting && await caches.match('/' + nextEntry)), replacementBuild.nextEntry);
    }
    articleQueries.length = 0;
    offline = true;
    await context.setOffline(true);
    const cold = performance.now();
    await appPage.reload();
    await appPage.getByText(/Downloaded articles · Offline reading/).waitFor();
    await appPage.getByText('Full article body available after an offline cold reload.', { exact: true }).waitFor();
    const offlineBody = performance.now() - cold;
    if (previewServer) {
      assert.equal(await appPage.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--fixture-update')), '', 'waiting worker preserves the active shell');
    }
    await appPage.setViewportSize({ width: 820, height: 1024 });
    await appPage.getByText(dto.contentText, { exact: true }).waitFor();
    await appPage.getByRole('button', { name: 'Article actions', exact: true }).first().tap();
    await appPage.getByRole('menuitem', { name: 'Mark as read', exact: true }).waitFor();
    await appPage.keyboard.press('Escape');
    await appPage.setViewportSize({ width: 1100, height: 800 });
    const useMenu = async name => {
      await appPage.getByRole('button', { name: 'Article actions', exact: true }).first().click();
      await appPage.getByRole('menuitem', { name, exact: true }).click();
      await appPage.keyboard.press('Escape');
    };
    await useMenu('Mark as read');
    await useMenu('Remove from saved');
    const queuedCount = async () => appPage.evaluate(async () => {
      const db = await new Promise(resolve => { const request = indexedDB.open('rssmonster-v3-offline'); request.onsuccess = () => resolve(request.result); });
      const actions = await new Promise(resolve => { const request = db.transaction('pendingActions').objectStore('pendingActions').getAll(); request.onsuccess = () => resolve(request.result); });
      db.close(); return actions.length;
    });
    assert.equal(await queuedCount(), 2, 'offline controls commit durable intent');
    await appPage.reload();
    await appPage.getByText(/Downloaded articles · Offline reading/).waitFor();
    await appPage.getByRole('button', { name: 'Article actions', exact: true }).first().click();
    await appPage.getByRole('menuitem', { name: 'Mark as unread', exact: true }).waitFor();
    await appPage.getByRole('menuitem', { name: 'Save article', exact: true }).waitFor();
    await appPage.keyboard.press('Escape');
    await appPage.setViewportSize({ width: 390, height: 844 });
    await appPage.getByText('Full article body available after an offline cold reload.', { exact: true }).waitFor();
    await appPage.setViewportSize({ width: 1100, height: 800 });
    offline = false;
    const reconnect = performance.now();
    await context.setOffline(false);
    await appPage.getByText(/Downloaded articles · Offline reading/).waitFor({ state: 'hidden' });
    await appPage.evaluate(initialGeneration => {
      window.offlineRecoveryReady = false;
      const check = async () => {
        const database = await new Promise(resolve => {
          const request = indexedDB.open('rssmonster-v3-offline');
          request.onsuccess = () => resolve(request.result);
        });
        const identity = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key => key.startsWith('rssmonster-v3-offline-identity:'))));
        const profile = await new Promise(resolve => {
          const request = database.transaction('profiles').objectStore('profiles').get([identity.apiOrigin, 1, identity.accountKey]);
          request.onsuccess = () => resolve(request.result);
        });
        database.close();
        window.offlineRecoveryReady = profile?.activeGeneration !== initialGeneration && profile?.status === 'ready';
        if (!window.offlineRecoveryReady) requestAnimationFrame(check);
      };
      void check();
    }, initialGeneration);
    await appPage.waitForFunction(() => window.offlineRecoveryReady);
    if (process.env.OFFLINE_BENCHMARK) {
      const recovery = performance.now() - reconnect;
      const usage = await appPage.evaluate(async () => (await navigator.storage.estimate()).usage);
      console.log({ chromium: browser.version(), firstTitle, firstBody, offlineBody, recovery, usage, snapshotBytes });
    }
    assert.equal(await queuedCount(), 0, 'recovery durably acknowledges pending changes');
    assert.equal(dto.status, 'read'); assert.equal(dto.savedInd, 0);
    assert.equal(receipts.size, 2, 'server effects occur once');
    // Both requests are read-only. Distinguish the foreground page from the offline download.
    assert.deepEqual(articleQueries.map(query => Number(query.get('pageSize'))).sort((a, b) => a - b),
      [20, 100], 'one foreground page and one offline snapshot');
    for (const query of articleQueries) {
      assert.equal(query.get('persistSettings'), 'false');
      assert.equal(query.get('status'), '%');
    }
    // The device stays online through a backend outage. Foregrounding must recover an idle queue.
    offline = true;
    await appPage.reload();
    await appPage.getByText(/Downloaded articles · Offline reading/).waitFor();
    offline = false;
    await appPage.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await appPage.getByText(/Downloaded articles · Offline reading/).waitFor({ state: 'hidden' });
    await appPage.getByText(dto.title, { exact: true }).first().waitFor();
    await appPage.getByRole('button', { name: 'Open settings', exact: true }).click();
    await appPage.getByLabel('Settings navigation').getByRole('button', { name: 'Offline reading', exact: true }).click();
    await appPage.getByText('Pending changes', { exact: true }).waitFor();
    await appPage.getByRole('button', { name: 'Discard unsynchronized changes', exact: true }).waitFor();
    const screenshotDirectory = process.env.OFFLINE_SCREENSHOT_DIR || process.argv[5];
    if (screenshotDirectory) await appPage.screenshot({ path: `${screenshotDirectory}/settings-light.png`, fullPage: true });
    await appPage.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    if (screenshotDirectory) await appPage.screenshot({ path: `${screenshotDirectory}/settings-dark.png`, fullPage: true });
    await appPage.setViewportSize({ width: 390, height: 844 });
    await appPage.getByText('Pending changes', { exact: true }).scrollIntoViewIfNeeded();
    if (screenshotDirectory) await appPage.screenshot({ path: `${screenshotDirectory}/settings-mobile.png`, fullPage: true });
    await appPage.getByRole('button', { name: 'Close settings', exact: true }).click();
    await appPage.setViewportSize({ width: 1100, height: 800 });
    offline = true;
    await context.setOffline(true);
    await appPage.getByText(/Downloaded articles · Offline reading/).waitFor();
    await useMenu('Mark as unread');
    assert.equal(await queuedCount(), 1, 'intent is durable before expiry');
    invalid = true;
    offline = false;
    await context.setOffline(false);
    await appPage.getByText('Sign in to RSSMonster', { exact: true }).waitFor();
    assert.equal((await context.cookies()).some(cookie => cookie.name === 'rssmonster-v3-token'), false, 'invalid recovery logs out');
    assert.equal(await queuedCount(), 1, 'session expiry preserves pending intent');
    invalid = false;
    accountKey = 'replacement';
    await context.addCookies([{ name: 'rssmonster-v3-token', value: 'replacement-token', url: pwaBaseUrl }]);
    const replacement = await context.newPage();
    await replacement.goto(pwaBaseUrl);
    await replacement.getByText(dto.title, { exact: true }).first().waitFor();
    await replacement.waitForFunction(() => Object.keys(localStorage).some(key =>
      key.startsWith('rssmonster-v3-offline-identity:') && JSON.parse(localStorage.getItem(key)).accountKey === 'replacement'));
    assert.equal(await queuedCount(), 1, 'reused numeric IDs do not inherit pending changes');
    assert.equal(receipts.size, 2);
    accountKey = 'first';
    await context.addCookies([{ name: 'rssmonster-v3-token', value: 'browser-reauthenticated-token', url: pwaBaseUrl }]);
    await appPage.reload();
    await appPage.getByText(dto.title, { exact: true }).first().waitFor();
    const synchronizationDeadline = Date.now() + 30000;
    while (await queuedCount()) {
      assert.ok(Date.now() < synchronizationDeadline, 'reauthentication acknowledges the retained queue');
      await appPage.waitForTimeout(100);
    }
    await replacement.getByText('Sign in to RSSMonster', { exact: true }).waitFor();
    assert.equal(await replacement.getByText(dto.title, { exact: true }).count(), 0, 'old open tab clears reading content');
    await replacement.close();
    assert.equal(dto.status, 'unread', 'same-account reauthentication resumes saved intent');
    assert.equal(receipts.size, 3, 'reauthentication applies the new UUID once');
    assert.deepEqual(appErrors, []);
    console.log('PASS: service-worker-controlled offline cold startup, desktop/mobile article body rendering, durable offline controls across reload, receipt-backed authenticated recovery, one snapshot refresh, foreground recovery after a server outage, synchronization settings, invalid-session pause and same-account resumption');
    if (previewServer) {
      await appPage.close();
      // A navigation during activation can still be handled by the old controller.
      const activationDeadline = Date.now() + 15000;
      while (true) {
        const active = await Promise.all(context.serviceWorkers().map(worker =>
          worker.evaluate(async ({ entry, nextEntry }) =>
            self.registration.active?.state === 'activated' && !self.registration.waiting &&
            !await caches.match('/' + entry) && Boolean(await caches.match('/' + nextEntry)), replacementBuild
          ).catch(() => false)));
        if (active.some(Boolean)) break;
        assert.ok(Date.now() < activationDeadline, 'replacement worker activates and prunes the previous stylesheet');
        await sleep(50);
      }
      const probe = await context.newPage();
      probe.on('pageerror', error => appErrors.push(error.message));
      await probe.goto(pwaBaseUrl);
      await probe.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--fixture-update').trim() === 'yes');
      offline = true;
      await context.setOffline(true);
      await probe.reload();
      await probe.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--fixture-update').trim() === 'yes');
      await probe.locator('.auth-logo').evaluate(image => image.decode());
      assert.deepEqual(appErrors, []);
      console.log('PASS: changed asset waits through offline reload and replay, replaces the old cache and starts offline');
      await probe.close();
    } else await appPage.close();
  }
} finally {
  await browser.close();
  await previewServer?.close();
}
