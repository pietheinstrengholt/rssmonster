// Populate only new, disposable simulator users. Never reset an existing library.
import assert from 'node:assert/strict';
import bcrypt from '../../server/node_modules/bcryptjs/index.js';
import db from '../../server/models/index.js';

const run = process.argv[2];
if (process.env.NODE_ENV !== 'test' || !/^\d{6,14}$/.test(run) || db.sequelize.getDatabaseName() !== 'rssmonstertest'
    || !['localhost', '127.0.0.1'].includes(process.env.DB_HOSTNAME)) {
  throw Error('Expected a unique numeric run ID and local rssmonstertest database.');
}

const stories = [
  ['17172', 'The long shadow of Saturn’s rings', 'A sliver of sunlight reaches the far side of the rings, revealing a delicate structure rarely seen from Earth.'],
  ['01322', 'Inside the stellar nursery of Orion', 'Infrared light reveals a hidden population of young stars beneath the glowing clouds of the Orion Nebula.'],
  ['01492', 'Storms return to Neptune’s skies', 'A dark vortex offers a new look at the winds in the outer solar system.'],
  ['02570', 'Two worlds in a single frame', 'Seen from space, the Moon appears small beside the bright blue disk of Earth.'],
  ['16884', 'A new generation of stars takes shape', 'Dust and light trace the edges of a bubble carved out by hot young stars.'],
  ['19952', 'A closer look at Pluto’s frozen plains', 'New analysis traces the flow of nitrogen ice across a distant landscape.']
];
async function prepare(username) {
  const { id: userId } = await db.User.create({ username, password: await bcrypt.hash('fixture', 10) });
  const categories = await db.Category.bulkCreate(['Science', 'Field notes', 'Technology', 'Culture', 'Design'].map((name, categoryOrder) => ({ name, userId, categoryOrder })));
  const feeds = await db.Feed.bulkCreate(['Observatory', 'Deep Space', 'Earth & Ocean', 'Sky Journal', 'Science Daily', 'Orbital'].map((feedName, i) => ({
    userId, feedName, url: 'https://example.org/feed/' + i, categoryId: categories[i < 3 ? 0 : i < 5 ? 1 : 2].id,
    favicon: 'http://127.0.0.1:18763/PIA' + stories[i][0] + '.jpg',
    ...(i === 0 ? { lastCrawlAt: new Date(Date.now() - 300000), lastSuccessfulCrawlAt: new Date(Date.now() - 86400000),
      lastCrawlStatus: 'FAILED', consecutiveFailures: 3, errorMessage: '503 Service Unavailable' } : {})
  })));
  for (const [minutes, status] of [[1440, 'SUCCESS'], [35, 'FAILED'], [5, 'FAILED']]) {
    const completedAt = new Date(Date.now() - minutes * 60000);
    const startedAt = new Date(completedAt.getTime() - 1000);
    const run = await db.CrawlRun.create({ userId, startedAt, completedAt, status: 'completed', triggerType: 'api' });
    await db.FeedCrawlResult.create({ userId, crawlRunId: run.id, feedId: feeds[0].id, startedAt, completedAt,
      status, requestedUrl: feeds[0].url, ...(status === 'FAILED' ? { errorCategory: 'HTTP_ERROR', httpStatus: 503 } : {}) });
  }
  for (let i = 0; i < 18; i++) {
    const [photo, title, contentText] = stories[i % 6];
    await db.Article.create({ userId, feedId: feeds[i < 12 ? i % 3 : 3 + i % 3].id,
      title: (i < 6 ? '' : 'Archive ' + i + ' · ') + title, contentText, contentHtml: '<p>' + contentText + '</p>',
      url: 'https://example.org/story/' + i, imageUrl: 'http://127.0.0.1:18763/PIA' + photo + '.jpg',
      status: 'unread', savedInd: i % 2, publishedAt: new Date(Date.now() - i * 3600000) });
  }
  await db.SmartFolder.bulkCreate([
    { userId, name: 'Morning science', query: 'category:' + categories[0].id + ' unread:true @lastweek sort:recommended grouping:event limit:50' },
    { userId, name: 'Saved reads', query: 'saved:true sort:desc grouping:none limit:50' },
    { userId, name: 'Space watch', query: 'title:Orion sort:desc grouping:none limit:50' }
  ]);
}

try {
  for (const device of process.argv[3] === 'checks' ? ['phone'] : ['phone', 'pad']) {
    const username = 'manage' + run + device;
    if (process.argv[3] === 'verify') {
      const { id: userId } = await db.User.findOne({ where: { username } });
      const categories = await db.Category.findAll({ where: { userId } });
      const science = categories.find(item => item.name === 'Science');
      const technology = categories.find(item => item.name === 'Technology');
      const feeds = await db.Feed.findAll({ where: { userId } });
      assert.equal(feeds.length, 8);
      for (const name of ['Earth & Ocean', 'Deep Space', 'Docker']) {
        assert.equal(feeds.find(feed => feed.feedName === name).categoryId, technology.id);
      }
      assert.equal(feeds.find(feed => feed.feedName === 'NASA').categoryId, science.id);
      const folder = await db.SmartFolder.findOne({ where: { userId, name: 'Morning science' } });
      assert.ok(folder.query.split(' ').includes('category:' + science.id));
      console.log(device, 'verified moves, import, duplicate handling and saved Category');
      continue;
    }
    assert.equal(await db.User.count({ where: { username } }), 0);
    await prepare(username);
  }
} finally {
  await db.sequelize.close();
}
