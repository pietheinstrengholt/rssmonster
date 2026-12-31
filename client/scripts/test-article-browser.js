import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { preview } from 'vite';
import { measureArticleWindow } from './measure-article-window.js';

// Use a disposable browser profile and intercept every API request. No live account is required.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.READING_BROWSER_EXECUTABLE || undefined });
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
const url = `http://127.0.0.1:${server.httpServer.address().port}`;
// A partial last page catches premature completion at the preceding page boundary.
const scale = process.argv.indexOf('--scale');
const testEndState = process.argv.includes('--end-state');
const total = testEndState ? 20 : scale < 0 ? 247 : Number(process.argv[scale + 1]);
const continuous = process.argv.includes('--continuous');
const feed = { id: 2, categoryId: 1, feedName: 'Benchmark' };
const articles = Array.from({ length: total }, (_, index) => ({
  hotInd: index < 3 || index >= total - 3,
  id: total - index, title: `Article ${index + 1}`, status: 'unread', feedId: feed.id, feed, tags: [],
  publishedAt: new Date(Date.now() - index * 60000).toISOString(),
  contentHtml: '<p>' + 'Long collection reading test. '.repeat(30 + index % 20) + '</p>'
}));
const unread = () => articles.filter(article => article.status === 'unread');
const hot = articles.filter(article => article.hotInd);
const requests = {};
let emptySeenRequests = 0;
const batches = [];
let available = false;
let viewMode = 'expanded';
const recommended = [];

async function respond(route) {
  const request = route.request();
  const { pathname, searchParams } = new URL(request.url());
  const path = pathname.replace(/^\/api\//, '');
  if (path.endsWith('/recommendations')) {
    recommended.push(Number(path.split('/')[1]));
    return route.fulfill({ json: { articles: [] } });
  }
  const key = path.replace(/\/\d+$/, '');
  requests[key] = (requests[key] || 0) + 1;
  const unreadCount = available ? unread().length : 0;
  const counts = { unreadCount, hotCount: available ? hot.length : 0, readCount: available ? total - unreadCount : 0 };
  let json = {};
  if (path === 'auth/configuration') json = { localAuthEnabled: true };
  if (path === 'auth/validate') json = { user: { id: 1, accountKey: 'first', role: 'user' } };
  if (path === 'setting/capabilities') json = { AIEnabled: true, AssistantEnabled: false };
  if (path === 'setting') json = { userId: 1, capabilitiesPending: true, onboardingCompleted: true, status: 'unread', viewMode,
    sort: 'desc', grouping: testEndState ? 'event' : 'none', markAsReadOnScroll: scale < 0 };
  if (path === 'feeds/refresh') json = { jobId: 'test' };
  if (path === 'feeds/refresh/test/events') {
    available = true;
    return route.fulfill({ contentType: 'text/event-stream', body: `event: done\ndata: {"newArticles":${total}}\n\n` });
  }
  if (path.startsWith('manager/overview')) {
    json = { ...counts, categories: [{ id: 1, name: 'News', ...counts, feeds: [{ ...feed, ...counts }] }] };
  }
  if (path === 'smartfolders' || path === 'smartfolders/counts') {
    json = { smartFolders: [{ id: 7, name: 'Limited', query: 'unread:true sort:desc grouping:none limit:50',
      limitCount: 50, ArticleCount: Math.min(50, unreadCount) },
    { id: 8, name: 'Everything', query: 'unread:true sort:desc grouping:none limit:500',
      limitCount: 500, ArticleCount: unreadCount }] };
  }
  if (path === 'articles') {
    // Fixture IDs descend. Resume below the last ID even when reads leave gaps after reload.
    const cursor = Number(searchParams.get('cursor') || Infinity);
    const status = searchParams.get('status');
    const collection = !available ? [] : status === 'hot' ? hot : status === 'read' ? articles : unread();
    const remaining = collection.filter(row => row.id < cursor);
    const rows = remaining.slice(0, Number(searchParams.get('pageSize')));
    const hasMore = rows.length < remaining.length;
    json = searchParams.has('newerThanArticleId')
      ? { newerArticleCount: available && Number(searchParams.get('newerThanArticleId')) === 0 ? total : 0 }
      : { paginationVersion: 1, totalCount: collection.length, sourceCount: available ? 1 : 0,
        snapshot: { snapshotMaxArticleId: available ? total : 0, highestUnreadArticleId: available ? total : 0 },
        page: { itemIds: rows.map(row => row.id), articles: rows, hasMore, nextCursor: hasMore ? String(rows.at(-1).id) : null } };
  }
  if (path === 'articles/observations') {
    const { observations } = request.postDataJSON();
    assert.ok(observations.length > 0 && observations.length <= 25);
    json = { articles: observations.map(({ articleId }) => {
      const row = articles[total - articleId];
      row.firstSeen ||= new Date().toISOString();
      return row;
    }) };
  }
  if (key === 'articles/markasseen') {
    const article = articles[total - Number(path.split('/').at(-1))];
    const { markRead, recordObservation } = request.postDataJSON();
    if (!markRead && !recordObservation) emptySeenRequests++;
    if (recordObservation) article.firstSeen ||= new Date().toISOString();
    if (markRead) article.status = 'read';
    json = article;
  }
  if (path === 'articles/sync-actions') {
    const { actions } = request.postDataJSON();
    batches.push(actions.length);
    await sleep(250);
    const changed = actions.map(action => {
      const row = articles[total - action.articleId];
      row.status = action.value;
      return row;
    });
    json = { articles: changed, results: actions.map(({ actionId }) => ({ actionId, outcome: 'applied' })) };
  }
  await route.fulfill({ json });
}

async function testMobileRefresh() {
  available = true;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: 'block' });
  await context.addCookies([{ name: 'rssmonster-v3-token', value: 'test', url }]);
  await context.route('**/api/**', respond);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(url);
  await page.locator('.article-card').first().waitFor();
  // Another tab passed most of the first 220 Articles, leaving two earlier Articles unread.
  for (const [index, article] of articles.entries()) {
    if (index < 219 && index !== 98 && index !== 99) article.status = 'read';
  }
  const expected = unread().map(article => 'article-' + article.id);
  await page.reload();
  const cards = page.locator('.article-card');
  await cards.nth(19).waitFor({ state: 'attached' });
  assert.deepEqual(await cards.evaluateAll(rows => rows.map(row => row.id)), expected.slice(0, 20));
  // The old collection position is invalid. Visit the retained prefix and cross the cursor boundary.
  for (const [index, id] of expected.entries()) {
    const row = page.locator('.article-card[data-index="' + index + '"]');
    assert.equal(await row.getAttribute('id'), id);
    await row.evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await sleep(100);
  }
  await page.waitForFunction(() => document.querySelector('.article-end-state'));
  for (let i = 0; i < 100 && unread().length > 1; i++) await sleep(100);
  assert.deepEqual(unread().map(article => 'article-' + article.id), expected.slice(-1));
  assert.deepEqual(errors, []);
  console.log({ mobileRefresh: expected.length, remaining: unread().length });
}

async function testEndStateScroll(width, height, mode = 'summarized') {
  available = true;
  viewMode = mode;
  for (const article of articles) article.status = 'unread';
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' });
  await context.addCookies([{ name: 'rssmonster-v3-token', value: 'test', url }]);
  await context.route('**/api/**', respond);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', response => { if (response.status() >= 400) errors.push(response.url()); });
  const updates = Promise.withResolvers();
  await page.route('**/api/articles/markasseen/**', async route => {
    await updates.promise;
    await route.fallback();
  });
  const lastArticle = page.locator('.article-card').last();
  const bottom = () => lastArticle.evaluate(el => el.getBoundingClientRect().bottom);
  const action = page.getByRole('button', { name: /^Mark \d+ as read$/ });
  try {
    await page.goto(url);
    const end = page.getByText("You've reached the end.");
    await end.waitFor();
    await page.mouse.move(width * 0.8, height * 0.75);
    await page.mouse.wheel(0, await end.evaluate(el => el.getBoundingClientRect().bottom + innerHeight));
    const status = page.getByText('Updating read status…');
    await status.waitFor();
    assert.equal(await action.count(), 0);
    const pending = await bottom();
    const message = await status.boundingBox();
    updates.resolve();
    const completion = mode === 'expanded' ? page.getByText('Everything is already read.') : action;
    await completion.waitFor();
    if (mode === 'expanded') assert.equal(await action.count(), 0);
    const settled = await bottom();
    const target = await completion.boundingBox();
    console.log({ width, height, pending, settled, mode });
    assert.ok(Math.abs(settled - pending) <= 1);
    assert.ok(target.y >= 0 && target.y + target.height <= height);
    assert.ok(message.y < height && message.y + message.height > 0);
    assert.deepEqual(errors, []);
  } finally {
    updates.resolve();
    await context.close();
  }
}

async function testReading() {
  const context = await browser.newContext({ viewport: { width: 1366, height: 850 }, serviceWorkers: 'block' });
  await context.addCookies([{ name: 'rssmonster-v3-token', value: 'test', url }]);
  await context.route('**/api/**', respond);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.goto(url);
  await page.locator('.article-empty-state').waitFor();
  await page.locator('.sidebar-button-refresh').click();
  await page.getByText('New articles are available', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Show full list' }).click();
  await page.locator('.article-card').first().waitFor();
  const peer = await context.newPage();
  peer.on('pageerror', error => errors.push(error.message));
  peer.setDefaultTimeout(15000);
  // A restored collection can render while navigation and optional features are still pending.
  const navigation = Promise.withResolvers();
  const firstPages = [];
  peer.on('request', request => {
    const target = new URL(request.url());
    if (target.pathname === '/api/articles' && !target.searchParams.has('cursor') &&
      !target.searchParams.has('newerThanArticleId')) firstPages.push(target);
  });
  await peer.route(/\/api\/(manager\/overview-lite|setting\/capabilities)(\?|$)/, async route => {
    await navigation.promise;
    await route.fallback();
  });
  try {
    await peer.goto(url);
    await peer.locator('.article-card').first().waitFor();
  } finally {
    navigation.resolve();
  }
  await peer.locator('.sidebar-scroll').getByText('News', { exact: true }).waitFor();
  assert.equal(firstPages.length, 1);
  await peer.locator('.sidebar-scroll').getByText('News', { exact: true }).click();
  await peer.locator('.sidebar-scroll').getByText('Benchmark', { exact: true }).first().waitFor();
  await page.bringToFront();

  async function checkCounts(remaining) {
    for (const tab of [page, peer]) {
      const titles = tab === peer ? ['Unread', 'Everything', 'Limited', 'News', 'Benchmark'] : ['Unread', 'Everything', 'Limited', 'News'];
      for (const title of titles) {
        const expected = title === 'Limited' && remaining >= 50 ? '50\\+' : remaining;
        const row = tab.locator('.sidebar-scroll button').filter({ has: tab.getByText(title, { exact: true }) });
        await row.locator('.sidebar-count-value').filter({ hasText: new RegExp('^' + expected + '(/' + total + ')?$') }).waitFor();
      }
    }
  }

  await checkCounts(total);
  await page.exposeFunction('checkProgress', checkCounts);
  // Sample both tabs without waiting for matching counts during a continuous pass.
  const samples = [];
  const snapshot = tab => tab.evaluate(() => {
    const rows = [...document.querySelectorAll('.sidebar-scroll button')];
    return ['Unread', 'Everything'].map(title => {
      const row = rows.find(button => button.querySelector('.sidebar-item-title-text')?.textContent.trim() === title);
      return Number.parseInt(row.querySelector('.sidebar-count-value').textContent, 10);
    });
  });
  await page.exposeFunction('sampleCounts', async () => {
    const [active, other] = await Promise.all([snapshot(page), snapshot(peer)]);
    samples.push([...active, ...other, unread().length]);
  });
  const metrics = await page.evaluate(async ({ count, continuous }) => {
    const ids = [];
    const frames = [];
    let last = 0;
    const frame = time => {
      if (last) frames.push(time - last);
      last = time;
      if (ids.length < count) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    const start = performance.now();
    for (let i = 0; i < count; i++) {
      const card = document.querySelector('.article-card[data-index="' + i + '"]');
      if (!card) throw new Error(`Missing Article at position ${i + 1}`);
      card.scrollIntoView({ block: 'start', behavior: 'instant' });
      ids.push(card.id);
      await new Promise(resolve => setTimeout(resolve, continuous ? 50 : 125));
      if (continuous && (i + 1) % 20 === 0) await window.sampleCounts();
      if (!continuous && (i === 100 || i === 220)) {
        const top = document.querySelector('.article-list-view').getBoundingClientRect().top;
        const passed = [...document.querySelectorAll('.article-card')].filter(row => row.getBoundingClientRect().bottom <= top);
        await window.checkProgress(count - (Number(passed.at(-1).dataset.index) + 1));
      }
      if (document.querySelector('.article-end-state-primary') && !document.querySelector('.article-list-view[data-loaded-count="' + count + '"]')) {
        throw new Error('Completion offered before the last page');
      }
    }
    const duration = performance.now() - start;
    frames.sort((a, b) => a - b);
    const top = document.querySelector('.article-list-view').getBoundingClientRect().top;
    const remainingIds = [...document.querySelectorAll('.article-card')]
      .filter(card => card.getBoundingClientRect().bottom > top)
      .map(card => card.id);
    return { ids, remainingIds, duration, frameP95: frames[Math.floor(frames.length * 0.95)], nodes: document.getElementsByTagName('*').length };
  }, { count: total, continuous });
  assert.deepEqual(metrics.ids, articles.map(article => 'article-' + article.id));
  assert.ok(metrics.nodes <= 4000, 'Stream retained too many nodes');
  const remaining = metrics.remainingIds.length;
  assert.ok(remaining > 0 && remaining < 20);
  const maxGap = Math.max(0, ...samples.map(values => Math.max(...values) - Math.min(...values)));
  if (continuous) {
    assert.equal(samples.length, Math.floor(total / 20));
    // Four pages of divergence would hide a stalled peer or overlapping folder.
    assert.ok(maxGap < 80, JSON.stringify(samples));
  }
  const stopped = Date.now();
  const deadline = stopped + 15000;
  while (unread().length > remaining && Date.now() < deadline) await sleep(100);
  assert.deepEqual(unread().map(article => 'article-' + article.id), metrics.remainingIds);
  await page.getByRole('button', { name: `Mark ${remaining} as read`, exact: true }).waitFor();
  await checkCounts(remaining);
  const recoveryMs = Date.now() - stopped;
  await page.reload();
  await page.getByRole('button', { name: `Mark ${remaining} as read`, exact: true }).waitFor();
  assert.deepEqual(await page.locator('.article-card').evaluateAll(cards => cards.map(card => card.id)), metrics.remainingIds);
  await checkCounts(remaining);
  await page.locator('.sidebar-scroll').getByText('Hot', { exact: true }).click();
  await page.locator('.article-card').filter({ hasText: 'Article 1' }).first().waitFor();
  await page.locator('.article-card').last().evaluate(card => card.scrollIntoView({ block: 'start' }));
  const end = page.locator('.article-end-state');
  await end.waitFor();
  assert.deepEqual(await page.locator('.article-card').evaluateAll(cards => cards.map(card => card.id)), hot.map(row => 'article-' + row.id));
  assert.doesNotMatch(await end.innerText(), /already read|Mark .* as read/);
  assert.deepEqual(unread().map(article => 'article-' + article.id), metrics.remainingIds);
  // Returning to Unread must leave enough room for a real wheel scroll to pass the final card.
  await page.reload();
  await page.locator('.article-card').first().waitFor();
  await page.mouse.move(900, 600);
  await page.mouse.wheel(0, 3500);
  await checkCounts(0);
  assert.equal(unread().length, 0);
  // Read through the same collection in Reader. Scrolling the list alone must
  // preserve selection. Rapid selections should load recommendations only after settling.
  await peer.close();
  viewMode = 'reader';
  await page.reload();
  await page.locator('.sidebar-scroll').getByText('Read', { exact: true }).click();
  const list = page.locator('.article-reader__list');
  const row = index => list.locator('[data-index="' + index + '"] .article-reader__selection');
  await row(0).waitFor();
  // Allow the existing delayed iOS navigation reset to complete before scrolling.
  await sleep(300);
  for (let i = 0; i < total; i += 3) {
    await row(i).evaluate(button => button.scrollIntoView({ block: 'start', behavior: 'instant' }));
  }
  await row(total - 1).waitFor({ state: 'attached' });
  assert.ok(await list.locator('.article-reader__selection').count() < 40);
  await list.evaluate(element => { element.scrollTop = 0; });
  assert.equal(await row(0).getAttribute('aria-current'), 'true');
  const settled = page.waitForResponse(response => response.url().endsWith('/articles/1/recommendations'), { timeout: 60000 });
  const selectionTimes = await list.evaluate(async (element, count) => {
    const timings = [];
    for (let index = 0; index < count; index++) {
      const button = element.querySelector('[data-index="' + index + '"] .article-reader__selection');
      button.scrollIntoView({ block: 'start', behavior: 'instant' });
      const started = performance.now();
      button.click();
      requestAnimationFrame(() => {
        if (button.getAttribute('aria-current') === 'true') timings.push(performance.now() - started);
      });
      await new Promise(resolve => setTimeout(resolve, 65));
      if (button.getAttribute('aria-current') !== 'true') throw new Error('Reader selection did not follow navigation');
    }
    return timings.sort((a, b) => a - b);
  }, total);
  if (process.env.OFFLINE_BENCHMARK) {
    console.log({ selectedFrames: selectionTimes.length, selectionP95Ms: selectionTimes[Math.ceil(selectionTimes.length * 0.95) - 1] });
  }
  await settled;
  assert.equal(recommended.at(-1), 1);
  assert.ok(recommended.length < total / 2);
  assert.equal(unread().length, 0);
  assert.equal(emptySeenRequests, 0);
  assert.ok(requests['articles/observations'] > 0);
  assert.ok(requests['articles/observations'] + (requests['articles/markasseen'] || 0) <= total / 4,
    'Observation traffic must fall by at least 75% versus one request per Article');
  assert.ok(batches.some(size => size > 1));
  assert.deepEqual(errors, []);
  console.log({ total, continuous, maxGap, recoveryMs, remaining, recommendations: recommended.length, batches: batches.length, requests, durationMs: metrics.duration,
    frameP95Ms: metrics.frameP95, nodes: metrics.nodes });
}

try {
  if (testEndState) {
    for (const [width, height] of [[1440, 540], [900, 850], [768, 1024], [390, 844]]) {
      await testEndStateScroll(width, height);
    }
    for (const mode of ['reader', 'expanded']) {
      await testEndStateScroll(390, 844, mode);
    }
  } else if (process.argv.includes('--mobile-refresh')) await testMobileRefresh();
  else if (scale < 0) await testReading();
  else {
    assert.ok([200, 1000, 5000].includes(total));
    available = true;
    viewMode = process.argv[scale + 2] || 'expanded';
    const width = Number(process.argv[scale + 3] || 1366);
    for (const article of articles) {
      article.contentText = article.contentHtml.slice(3, -4);
      article.contentSummaryBullets = ['First point', 'Second point', 'Third point'];
    }
    await measureArticleWindow({ browser, url, respond, total, viewMode, width });
  }
} finally {
  await browser.close();
  await server.close();
}
