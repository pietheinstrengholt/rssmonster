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
  ['17172', 'The long shadow of Saturn’s rings', 'At the edge of the rings, slivers of sunlight trace the planet’s shadow.'],
  ['01322', 'Inside the stellar nursery of Orion', 'Infrared light reveals young stars in the Orion Nebula.'],
  ['02570', 'Two worlds in a single frame', 'The Moon appears small beside the bright blue disk of Earth.'],
  ['01492', 'Storms return to Neptune', 'A dark vortex offers a new look at the winds of the outer solar system.'],
  ['16884', 'How stars take shape', 'Light traces the rim of a bubble carved out by hot young stars.'],
  ['19952', 'The frozen plains of Pluto', 'New maps trace the flow of nitrogen ice across a distant landscape.']
];
const photo = index => 'http://127.0.0.1:18763/PIA' + stories[index][0] + '.jpg';

async function prepare(username) {
  const { id: userId } = await db.User.create({ username, password: await bcrypt.hash('fixture', 10) });
  const { id: categoryId } = await db.Category.create({ userId, name: 'Science' });
  const feeds = await db.Feed.bulkCreate(['Observatory', 'Deep Space', 'Earth & Ocean', 'Sky Journal'].map((feedName, i) => ({
    userId, categoryId, feedName, url: 'https://example.org/' + i, favicon: photo(i), feedTrust: 0.91
  })));
  const support = [];
  for (const [i, [, headline, text]] of stories.entries()) {
    const articles = [];
    for (let j = 0; j < (i === 0 ? 4 : 2); j++) {
      const title = i === 0 ? [headline, 'The geometry of Saturn’s shadow', 'A view from Cassini', 'Rings in the light'][j]
        : j ? 'Another view · ' + headline : headline;
      const article = await db.Article.create({
        userId, feedId: feeds[(i + j) % feeds.length].id, title, contentText: text,
        contentHtml: '<p>' + text + '</p><p>As the angle of the sunlight changes, details emerge that are hard to see from Earth.</p>',
        contentSummaryBullets: i === 0 ? ['Sunlight falls across the rings at a low angle.', 'The shadows reveal fine structure in the rings.'] : [text],
        aiAnalysisStatus: 'complete', qualityScore: 91, toneScore: 84, advertisementScore: 97,
        url: 'https://example.org/' + i + '/' + j, publishedAt: new Date(Date.now() - (1 + 6 * i + j) * 3600000),
        status: 'unread', savedInd: 0, imageUrl: photo(i),
        // Hand-written test points for exercising the existing recommendations API.
        articleVector: i === 0 || i === 3 ? [1, 0] : [0, 1], embedding_model: 'test'
      });
      articles.push(article.id);
    }
    const event = await db.Event.create({ userId, name: headline, representativeArticleId: articles[0],
      developingArticleId: articles[0], articleCount: articles.length, sourceCount: articles.length,
      sourceDiversityScore: Math.log(1 + articles.length), status: 'active', eventStrength: 1 - i / 10 });
    await db.Article.update({ eventId: event.id }, { where: { userId, id: articles } });
    support.push(articles[0]);
    await db.Tag.create({ userId, articleId: articles[0], name: i % 2 ? 'photography' : 'astronomy', tagType: 'manual' });
  }
  await db.Island.create({ userId, label: 'Astronomy', weight: 0.82, lastBehaviorAt: new Date(),
    supportArticleIds: support.slice(0, 3), positiveSignals: { saves: 3, deepReads: 2 } });
}

try {
  for (const device of ['phone', 'pad']) {
    const username = 'discover' + run + device;
    if (process.argv[3] === 'verify') {
      const { id: userId } = await db.User.findOne({ where: { username } });
      const row = await db.Article.findOne({ where: { userId, title: stories[0][1] } });
      assert.equal(row.positiveInd, 1);
      assert.equal(await db.Tag.count({ where: { userId, articleId: row.id, name: 'research' } }), 1);
      assert.equal((await db.BriefingPreference.findOne({ where: { userId } })).selectionPeriod, '24h');
      assert.equal((await db.Island.findOne({ where: { userId } })).mutedInd, true);
      assert.ok(row.firstSeen);
      console.log(device, 'verified discovery changes');
    } else await prepare(username);
  }
} finally {
  await db.sequelize.close();
}
