import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { after, before } from 'node:test';

for (const [key, value] of Object.entries({
  NODE_ENV: 'test', DB_HOSTNAME: '127.0.0.1', DB_DATABASE: 'rssmonstertest', DB_DIALECT: 'postgres'
})) assert.equal(process.env[key], value, key);
for (const key of ['DB_PORT', 'DB_USERNAME', 'DB_PASSWORD']) assert.ok(process.env[key], key);

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { default: db } = await import('../../../server/models/index.js');
const servers = [];
let browser, url, createSession;
async function listen(handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push(server);
  return 'http://127.0.0.1:' + server.address().port;
}

// Only advertise capabilities. These tests never invoke a model.
function discovery(req, res) {
  const capability = { configured: true, available: true, provider: 'local', model: 'fixture' };
  const endpoints = {
    '/health': { state: 'ready' }, '/ready': { state: 'ready', acceptingWork: true },
    '/api/capabilities': {
      apiVersion: '1', service: 'rssmonster-inference', version: '1.0.0', status: 'ready',
      capabilities: {
        generation: capability, classification: capability, embeddings: { ...capability, dimensions: 3 },
        assistant: { configured: false, available: false, provider: null, model: null }
      }
    }
  };
  res.writeHead(endpoints[req.url] ? 200 : 404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(endpoints[req.url]));
}

before(async () => {
  assert.equal(db.sequelize.config.host, '127.0.0.1');
  assert.equal(db.sequelize.getDialect(), 'postgres');
  assert.equal(db.sequelize.getDatabaseName(), 'rssmonstertest');
  assert.equal(Number(db.sequelize.config.port), Number(process.env.DB_PORT));
  const [[database]] = await db.sequelize.query("SELECT current_database() AS name, current_setting('server_version_num')::int / 10000 AS version");
  assert.deepEqual(database, { name: 'rssmonstertest', version: 18 });
  Object.assign(process.env, {
    DISABLE_LISTENER: 'true', ALLOW_REGISTRATION: 'true', JWT_SECRET: randomUUID(), FEVER_CREDENTIAL_SECRET: randomUUID(),
    ARTICLE_CURSOR_SECRET: randomUUID(), INFERENCE_BASE_URL: await listen(discovery),
    INFERENCE_AI_ENABLED: 'true', INFERENCE_API_KEY: '',
    // Both tabs and all test accounts share the same loopback address.
    API_RATE_LIMIT_MAX: '100000', ARTICLE_INTERACTION_RATE_LIMIT_MAX: '100000'
  });
  const { default: app } = await import('../../../server/app.js');
  const auth = await import('../../../server/services/auth/session.js');
  createSession = auth.createAuthenticatedSession;
  url = await listen(app);
  browser = await chromium.launch({ executablePath: process.env.READING_BROWSER_EXECUTABLE });
});
after(async () => {
  await browser?.close();
  for (const server of servers) server.close();
  await db.sequelize.close();
});

export async function session(t, { offline = false, clock = false, size = 24, grouped = false, event = grouped, mode = 'expanded',
  assistantInference, folderScroll = true, hidden = false, hideZero = false, tagged = false, scroll = true, visibleOnly = false, briefing = false, width = 1366, height = 850 } = {}) {
  if (assistantInference) process.env.INFERENCE_BASE_URL = await listen(assistantInference(url));
  const user = await db.User.create({ username: 'reading-' + randomUUID(), role: 'user' });
  const userId = user.id;
  const grouping = grouped ? 'event' : 'none';
  const sort = grouped ? 'recommended' : 'desc';
  await db.Setting.create({ userId, status: 'unread', sort, grouping, onboardingCompleted: true,
    viewMode: mode, markAsReadOnScroll: scroll });
  await db.SidebarSetting.create({ userId, hideZeroCountItems: hideZero, markReadVisibleOnly: visibleOnly });
  await db.BriefingPreference.create({ userId, includeOnlyUnreadArticles: true, markAsReadOnScroll: briefing });
  const feeds = [];
  for (const name of ['North', 'South']) {
    const category = await db.Category.create({ userId, name, categoryOrder: feeds.length + 1 });
    feeds.push(await db.Feed.create({ userId, categoryId: category.id, feedName: name + ' news',
      url: 'https://' + name.toLowerCase() + '.example/rss', applyAiAnalysis: false, generateEmbeddings: false }));
  }
  const folders = [];
  for (const name of ['Windows 11', 'Silksong']) {
    folders.push(await db.SmartFolder.create({ userId, name, limitCount: 50, markAsReadOnScroll: folderScroll,
      query: 'title:"' + name + '" unread:true sort:' + sort + ' grouping:' + grouping + ' limit:50' }));
  }
  const now = Date.now();
  const articles = await db.Article.bulkCreate(Array.from({ length: size }, (_, i) => {
    const feed = feeds[i % 2];
    const title = (i === size - 1 ? 'Silksong' : i === size - 2 ? 'Windows 11' : 'Windows 11 Silksong') + ' report ' + i;
    const text = (title + ' local transport and housing news. ').repeat(14);
    return { userId, feedId: feed.id, title, url: feed.url + '/' + i, status: 'unread',
      hotInd: 1, contentText: text, contentHtml: '<p>' + text + '</p>', contentOriginal: text,
      publishedAt: new Date(now - i * 60000) };
  }));
  if (tagged) await db.Tag.create({ userId, articleId: articles[0].id, name: 'local' });
  if (event) {
    const group = await db.Event.create({ userId, name: 'Local news', representativeArticleId: articles[0].id, articleCount: hidden ? 4 : 2 });
    await db.Article.update({ eventId: group.id }, { where: { userId, id: articles.slice(0, hidden ? 4 : 2).map(a => a.id) } });
  }
  if (hidden) {
    await articles[2].update({ filteredInd: true });
    await articles[3].update({ duplicateOfArticleId: articles[0].id });
  }
  const { token } = await createSession(user);
  const context = await browser.newContext({ serviceWorkers: offline ? 'allow' : 'block' });
  const errors = [];
  await context.route("**/*", route => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  await context.addCookies([{ name: 'rssmonster-v3-token', value: token, url }]);
  const open = async viewport => {
    const page = await context.newPage();
    if (clock) await page.clock.install();
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize(viewport);
    const opening = page.waitForRequest(r => new URL(r.url()).pathname === '/api/articles');
    await page.goto(url);
    const params = new URL((await opening).url()).searchParams;
    for (const [key, value] of Object.entries({ sort, grouping, viewMode: mode })) {
      assert.equal(params.get(key), value, key);
    }
    await page.locator('[data-index="0"]').waitFor();
    return { page, openingRequest: await opening };
  };
  const { page: peer } = await open({ width: 1366, height: 850 });
  const { page, openingRequest } = await open({ width, height });
  await page.bringToFront();
  const api = async (path, data) => {
    const response = await context.request.fetch(url + '/api/' + path, {
      method: data ? 'POST' : 'GET', data, headers: { authorization: 'Bearer ' + token }
    });
    assert.equal(response.status(), 200, path);
    return response.json();
  };
  const rows = () => db.Article.findAll({ where: { userId }, order: [['id', 'ASC']], raw: true,
    attributes: ['id', 'status', 'savedInd', 'positiveInd', 'negativeInd', 'firstSeen', 'attentionBucket', 'openedOriginalCount'] });
  async function arrive(title) {
    const article = await db.Article.create({
      userId, feedId: feeds[0].id, title, url: feeds[0].url + '/' + randomUUID(),
      status: 'unread', hotInd: 1, contentText: title, contentHtml: '<p>' + title + '</p>',
      contentOriginal: title, publishedAt: new Date()
    });
    articles.push(article);
    return article.id;
  }
  const receipts = () => db.ArticleSyncAction.count({ where: { userId } });
  return { page, openingRequest, peer, api, rows, receipts, arrive, feeds, folders, grouping, sort, articles, event };
}
