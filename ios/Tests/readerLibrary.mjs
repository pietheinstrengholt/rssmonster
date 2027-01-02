// Populate only new, disposable simulator users. Never reset an existing library.
import assert from 'node:assert/strict';
import bcrypt from '../../server/node_modules/bcryptjs/index.js';
import db from '../../server/models/index.js';

const run = process.argv[2];
if (process.env.NODE_ENV !== 'test' || !/^\d{6,14}$/.test(run) || db.sequelize.getDatabaseName() !== 'rssmonstertest'
    || !['localhost', '127.0.0.1'].includes(process.env.DB_HOSTNAME)) {
  throw Error('Expected a unique numeric run ID and local rssmonstertest database.');
}

async function verify(device) {
  const subs = await db.User.findOne({ where: { username: 'subs' + run + device } });
  const categories = await db.Category.findAll({ where: { userId: subs.id } });
  const feeds = await db.Feed.findAll({ where: { userId: subs.id } });
  const names = new Map(categories.map(category => [category.id, category.name]));
  assert.deepEqual(feeds.map(feed => [feed.feedName, names.get(feed.categoryId)]).sort(),
    [['Docker', 'Technology'], ['NASA', 'Space']]);
  if (process.argv[3] === 'crawl') {
    // Use the ordinary authenticated, single-Feed retry endpoint. Never run a global crawl.
    const post = async (path, body, token) => {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      const response = await fetch('http://127.0.0.1:18762/api/' + path, {
        method: 'POST', headers, body: JSON.stringify(body)
      });
      assert.ok(response.ok, path + ' returned ' + response.status);
      return response.json();
    };
    const { token, user } = await post('auth/login', { username: subs.username, password: 'fixture' });
    assert.equal(user.accountKey, subs.accountKey);
    const nasa = feeds.find(feed => feed.feedName === 'NASA');
    assert.equal(nasa.url, 'https://www.nasa.gov/feed/');
    await post('feeds/' + nasa.id + '/retry', {}, token);
    const count = await db.Article.count({ where: { userId: subs.id, feedId: nasa.id, status: 'unread' } });
    assert.ok(count > 0, 'NASA returned no eligible Articles');
    console.log(device, count, 'NASA Articles');
    return;
  }
  const user = await db.User.findOne({ where: { username: 'walk' + run + device } });
  const rows = await db.Article.findAll({
    where: { userId: user.id }, attributes: ['title', 'status', 'savedInd'], order: [['title', 'ASC']], raw: true
  });
  assert.equal(rows.length, 206);
  assert.ok(rows.every(row => !row.savedInd));
  const control = rows.pop();
  assert.equal(control.title, 'Tides and currents');
  assert.equal(control.status, 'unread');
  // Explicitly marking the first Article unread protects it for this session.
  assert.equal(rows.shift().status, 'unread');
  const passed = rows.filter(row => row.status === 'read');
  console.log(device, passed.length, 'passed Articles', passed.at(-1)?.title);
  assert.ok(passed.length > 20, 'Expected scrolling beyond the first page');
  assert.deepEqual(passed, rows.slice(0, passed.length), 'Gap or unintended read past the high point');
  assert.equal(rows.at(-1).status, 'unread');
}

try {
  for (const device of ['phone', 'pad']) {
    if (process.argv[3] === 'undo') {
      const user = await db.User.findOne({ where: { username: 'walk' + run + device } });
      assert.equal(await db.Article.count({ where: { userId: user.id, status: 'unread' } }), 206);
      console.log(device, 'verified both scroll passes were undone');
      continue;
    }
    if (process.argv[3] === 'offline') {
      const user = await db.User.findOne({ where: { username: 'walk' + run + device } });
      const row = await db.Article.findOne({ where: { userId: user.id, title: 'Sky notes 001' } });
      assert.equal(row.status, 'unread');
      assert.equal(row.savedInd, 0);
      const receipts = await db.ArticleSyncAction.findAll({ where: { userId: user.id, articleId: row.id } });
      assert.deepEqual(receipts.map(r => r.kind).sort(), ['set-saved', 'set-saved', 'set-status', 'set-status']);
      console.log(device, 'verified all four offline actions');
      continue;
    }
    if (['verify', 'crawl'].includes(process.argv[3])) {
      await verify(device);
      continue;
    }
    await db.User.create({ username: 'subs' + run + device, password: await bcrypt.hash('fixture', 10) });
    const username = 'walk' + run + device;
    const user = await db.User.create({ username, password: await bcrypt.hash('fixture', 10) });
    const userId = user.id;
    const category = await db.Category.create({ userId, name: 'Science' });
    const feed = await db.Feed.create({ userId, categoryId: category.id, feedName: 'Observatory', url: 'https://example.org/sky' });
    const control = await db.Feed.create({ userId, categoryId: category.id, feedName: 'Ocean', url: 'https://example.org/ocean' });
    const now = Date.now();
    const articles = Array.from({ length: 205 }, (_, index) => {
      const title = 'Sky notes ' + String(index + 1).padStart(3, '0');
      const contentText = 'Finding planets and constellations on a clear winter evening.';
      return {
        userId, feedId: feed.id, title, author: index % 2 ? 'Robin' : 'Avery',
        url: 'https://example.org/sky/' + index, publishedAt: new Date(now - index * 60000),
        contentText, contentHtml: '<p>' + contentText + '</p>',
        status: 'unread', savedInd: 0
      };
    });
    articles.push({
      ...articles[0], feedId: control.id, title: 'Tides and currents',
      url: 'https://example.org/tides', publishedAt: new Date(now - 30000000)
    });
    await db.Article.bulkCreate(articles);
    console.log(username, articles.length);
  }
} finally {
  await db.sequelize.close();
}
