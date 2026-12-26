// Run only against a disposable migrated test database. Each case adds a fresh account.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const [, , layout, scenario] = process.argv;
assert.ok(['expanded', 'reader', 'mobile'].includes(layout));
assert.ok(['unread', 'read', 'category', 'mixed'].includes(scenario));
const mobile = layout === 'mobile';
const reader = layout === 'reader';
const readOnly = scenario === 'read';
const category = scenario === 'category';
const desktop = { width: 1366, height: 850 };
const size = 240;

assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.DISABLE_LISTENER, 'true');
assert.equal(process.env.DB_DIALECT, 'postgres');
assert.equal(process.env.DB_HOSTNAME, '127.0.0.1');
assert.equal(process.env.DB_DATABASE, 'rssmonstertest');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { default: db } = await import('../../server/models/index.js');
const { default: app } = await import('../../server/app.js');
const { createAuthenticatedSession } = await import('../../server/services/auth/session.js');
assert.equal(db.sequelize.getDialect(), 'postgres');
assert.equal(db.sequelize.getDatabaseName(), 'rssmonstertest');
assert.equal(db.sequelize.config.host, '127.0.0.1');

async function fixture() {
  const user = await db.User.create({ username: 'bench-' + randomUUID(), role: 'user' });
  const userId = user.id;
  await db.Setting.create({
    userId, status: 'unread', sort: 'desc', grouping: 'none', onboardingCompleted: true,
    viewMode: reader ? 'reader' : 'expanded', markAsReadOnScroll: true
  });
  const feeds = [];
  for (let i = 0; i < 2; i++) {
    const group = await db.Category.create({ userId, name: 'Desk group ' + i, categoryOrder: i + 1 });
    for (let f = i; f < 6; f += 2) {
      feeds[f] = await db.Feed.create({
        userId, categoryId: group.id, url: 'https://source' + f + '.example/rss',
        feedName: 'Desk ' + f, applyAiAnalysis: false, generateEmbeddings: false
      });
    }
  }
  for (const [name, query, limitCount] of [
    ['Everything', 'unread:true', 500], ['Heat', 'hot:true unread:true', 250], ['Limited', 'unread:true', 50]
  ]) {
    await db.SmartFolder.create({
      userId, name, limitCount, markAsReadOnScroll: true,
      query: query + ' sort:desc grouping:none limit:' + limitCount
    });
  }
  const now = Date.now();
  await db.Article.bulkCreate(Array.from({ length: 2 * size }, (_, i) => {
    const text = ('Report ' + i + ' covers local transport, housing and business developments. ').repeat(9 + i % 12);
    const html = '<p>' + text + '</p>';
    return {
      userId, feedId: feeds[i % 6].id, title: 'Report ' + i, url: feeds[i % 6].url + '/' + i,
      status: category || i < size ? 'unread' : 'read', hotInd: i % 4 < 2 ? 1 : 0,
      contentOriginal: html, contentHtml: html, contentText: text, publishedAt: new Date(now - i * 60000)
    };
  }));
  return { user, feeds };
}

const errors = [];
const requests = [];
const server = createServer((req, res) => {
  const start = performance.now();
  const path = req.url.split('?')[0];
  if (path.startsWith('/api/')) res.on('finish', () => {
    requests.push({ path, ms: performance.now() - start });
    if (res.statusCode >= 400) errors.push([path, res.statusCode]);
  });
  app(req, res);
});

async function open(context, url, viewport) {
  const page = await context.newPage();
  await page.setViewportSize(viewport);
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', e => {
    if (e.text() === 'Service Worker registration blocked by Playwright') return;
    if (['error', 'warning'].includes(e.type())) errors.push(e.text().slice(0, 120));
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 220, downloadThroughput: 1500000, uploadThroughput: 500000
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-index="0"]').waitFor();
  return page;
}

const sidebar = page => page.evaluate(() => Object.fromEntries(
  [...document.querySelectorAll('.sidebar-scroll button')].map(button => [
    button.querySelector('.sidebar-item-title-text')?.textContent.trim(),
    parseInt(button.querySelector('.sidebar-count-value')?.textContent || '0', 10)
  ])
));

async function run(browser, url) {
  const { user, feeds } = await fixture();
  const { token } = await createAuthenticatedSession(user);
  const rows = () => db.Article.findAll({
    where: { userId: user.id }, attributes: ['id', 'status', 'feedId', 'hotInd'],
    order: [['publishedAt', 'DESC']], raw: true
  });
  const initial = await rows();
  const target = initial.filter((row, i) => category ? i % 2 === 0 : row.status === (readOnly ? 'read' : 'unread'));
  assert.equal(target.length, size);
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.addCookies([{ name: 'rssmonster-v3-token', value: token, url }]);
  const start = Date.now();
  const page = await open(context, url, mobile ? { width: 390, height: 844 } : desktop);
  const firstMs = Date.now() - start;
  const peer = await open(context, url, desktop);
  await page.bringToFront();
  const selection = { read: 'Read', mixed: 'Everything', category: 'Desk group 0' }[scenario];
  if (selection) {
    if (mobile) {
      await page.locator('.mobile-filter-button').nth(readOnly ? 0 : category ? 2 : 1).click();
      await page.getByRole('menuitem', { name: new RegExp('^' + selection + ' ') }).first().click();
    } else await page.locator('.sidebar-scroll').getByText(selection, { exact: true }).first().click();
    await sleep(1000);
  }
  const headers = { authorization: 'Bearer ' + token };
  const search = await context.request.get(url + '/api/articles', {
    headers, params: {
      search: 'title:Report unread:true', status: 'unread', sort: 'desc', grouping: 'none',
      pagination: 'cursor', pageSize: 20, persistSettings: false
    }
  });
  assert.deepEqual((await search.json()).page.itemIds, initial.slice(0, 20).map(row => row.id));
  const points = [];
  const visited = new Set();
  async function check(reload = false) {
    const since = Date.now();
    for (;;) {
      const current = await rows();
      assert.equal(current.length, initial.length);
      current.forEach((row, i) => {
        assert.equal(row.id, initial[i].id);
        if (readOnly || !visited.has(row.id)) assert.equal(row.status, initial[i].status, 'Unexpected change ' + i);
      });
      const unread = current.filter(row => row.status === 'unread');
      const hot = unread.filter(row => row.hotInd).length;
      const expected = {
        Unread: unread.length, Read: current.length - unread.length, Hot: size,
        Everything: unread.length, Heat: hot, Limited: Math.min(50, unread.length)
      };
      for (let i = 0; i < 2; i++) {
        expected['Desk group ' + i] = unread.filter(row => feeds.findIndex(f => f.id === row.feedId) % 2 === i).length;
      }
      const view = await sidebar(peer);
      const primary = mobile
        ? await page.locator('.mobile-filter-button').first().textContent()
        : await sidebar(page);
      const primaryMatches = mobile
        ? ['Read', 'Unread'].some(key => primary.trim() === key + ' ' + expected[key])
        : ['Read', 'Unread', 'Hot', 'Heat', 'Everything', 'Limited'].every(key => primary[key] === expected[key]);
      const pending = unread.filter(row => visited.has(row.id));
      const left = pending.length;
      const complete = visited.size === size;
      const allowed = complete ? Number(reader && !readOnly) : 2;
      const elapsed = Date.now() - since;
      if (elapsed > 9000) throw Error(JSON.stringify({ expected, view, primary, left, errors }));
      if (primaryMatches && Object.keys(expected).every(key => view[key] === expected[key]) && left <= allowed) {
        if (complete && reader && !readOnly) assert.deepEqual(pending.map(row => row.id), [target.at(-1).id]);
        const response = await context.request.post(url + '/api/manager/overview-counts', {
          headers, data: { grouping: 'none' }
        });
        const snapshot = await response.json();
        if (snapshot.unreadCount === unread.length) {
          const counts = snapshot.categories.flatMap(group => group.feeds);
          for (const feed of feeds) {
            assert.equal(counts.find(f => f.id === feed.id)?.unreadCount, unread.filter(r => r.feedId === feed.id).length);
          }
          points.push([visited.size, unread.length, hot, elapsed, reload]);
          console.log('checkpoint', points.at(-1));
          return left;
        }
      }
      await sleep(150);
    }
  }

  await check();
  const scroll = Date.now();
  for (let i = 0; i < size; i++) {
    const row = page.locator('[data-index="' + i + '"]');
    const id = await row.evaluate((el, select) => {
      el.scrollIntoView({ block: 'start', behavior: 'instant' });
      if (select) el.querySelector('.article-reader__selection').click();
      const bounds = el.getBoundingClientRect();
      return bounds.top < innerHeight && bounds.bottom > 0 ? Number(el.dataset.articleId) : null;
    }, reader);
    assert.equal(id, target[i].id, 'Article at ' + i);
    visited.add(id);
    await sleep(65);
    if (visited.size % 60 === 0 && visited.size < size) await check();
    if (i === 60 && process.env.BENCH_OUTPUT) {
      await page.screenshot({ path: process.env.BENCH_OUTPUT + '/' + layout + '-' + scenario + '.png' });
    }
  }
  await page.mouse.move(mobile ? 320 : 900, 600);
  await page.mouse.wheel(0, 3500);
  await sleep(1600);
  const left = await check();
  const scrollMs = Date.now() - scroll;
  await page.reload();
  await sleep(1800);
  assert.equal(await check(true), left);
  assert.deepEqual(errors, []);
  const p95 = path => {
    const times = requests.filter(r => !path || r.path === path).map(r => r.ms).sort((a, b) => a - b);
    return [times.length, Math.round(times[Math.ceil(times.length * 0.95) - 1] || 0)];
  };
  console.log('RESULT', JSON.stringify({
    layout, scenario, firstMs, scrollMs, left, points, api: p95(), list: p95('/api/articles'),
    sync: p95('/api/articles/sync-actions'), overview: p95('/api/manager/overview-counts'),
    folders: p95('/api/smartfolders/counts'), chromium: browser.version()
  }));
}

let browser;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  browser = await chromium.launch({ executablePath: process.env.READING_BROWSER_EXECUTABLE });
  await run(browser, 'http://127.0.0.1:' + server.address().port);
} finally {
  await browser?.close();
  server.close();
  await db.sequelize.close();
}
