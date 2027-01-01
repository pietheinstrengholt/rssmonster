import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import db from '../../models/index.js';
import { createInitialAdministrator } from '../../services/auth/bootstrap.js';
import { prepareOpmlSubscriptions, buildOpmlPreview } from '../../services/feeds/opmlImport.js';
import { parseFeedSource } from '../../services/feeds/feedsmith/parseFeed.js';
import { claimProcessingJobs, completeProcessingJob, enqueueProcessingJob } from '../../services/jobs/processingJobQueue.js';
import crawl from '../../controllers/crawl.js';

const acquireFeed = vi.hoisted(() => vi.fn());
vi.mock('../../services/feeds/feedAcquisition.js', () => ({ acquireFeed }));

// Run before optional seeds on the freshly migrated database, in a dedicated Vitest invocation.
it.runIf(process.env.RSSMONSTER_TEST_MIGRATIONS === '1')('keeps subscriptions, revisions and offline actions across application restarts', async () => {
  process.env.DISABLE_LISTENER = 'true';
  let app = (await import('../../app.js')).default;
  const register = async username => {
    const password = randomUUID();
    await request(app).post('/api/auth/register').send({ username, password, password_repeat: password }).expect(201);
    const login = await request(app).post('/api/auth/login').send({ username, password }).expect(200);
    await request(app).post('/api/auth/login').send({ username: username.toUpperCase(), password }).expect(401);
    const user = await db.User.findOne({ where: { username } });
    return { user, auth: 'Bearer ' + login.body.token };
  };
  expect(await db.User.count()).toBe(0);
  await createInitialAdministrator({ username: 'owner', password: randomUUID() });
  const { user, auth } = await register('first-reader');
  expect(user.role).toBe('user');
  const userId = user.id;
  const content = Buffer.from('<opml version="2.0"><body><outline text="News"><outline type="rss" text="Daily" xmlUrl="https://example.org/daily.xml"/></outline></body></opml>');
  const preview = buildOpmlPreview(await prepareOpmlSubscriptions({ userId, content }));
  const imported = await request(app).post('/api/opml/import').set('Authorization', auth).send(preview).expect(200);
  expect(imported.body).toMatchObject({ feedsCreated: 1, feedsFailed: 0 });
  const feed = await db.Feed.findOne({ where: { userId } });
  await feed.update({ applyAiAnalysis: false });
  const publish = async title => {
    const parsedFeed = parseFeedSource('<rss version="2.0"><channel><title>Daily</title><item><guid>story</guid>' +
      '<link>https://example.org/story</link><title>' + title + '</title><description>' + title + '</description></item></channel></rss>');
    acquireFeed.mockResolvedValueOnce({ type: 'changed', bodyHash: randomUUID(), policy: {}, url: feed.url, parsedFeed });
    await crawl.performCrawl(userId, { feedId: feed.id });
  };
  await publish('Orchard harvest');
  const article = await db.Article.findOne({ where: { userId } });
  expect(article.title).toBe('Orchard harvest');
  await publish('Orchard harvest revised');
  expect(await db.Article.count({ where: { userId } })).toBe(1);
  expect((await article.reload()).title).toBe('Orchard harvest revised');

  const get = (path, token) => request(app).get('/api/' + path).set('Authorization', token);
  const search = token => get('articles', token).query({ search: 'ORCHARD', persistSettings: false });
  expect((await search(auth)).body.itemIds).toEqual([article.id]);
  const folder = await db.SmartFolder.create({ userId, name: 'Harvest', query: 'orchard', limitCount: 50 });
  expect((await get('smartfolders/counts', auth)).body.smartFolders).toContainEqual({ id: folder.id, ArticleCount: 1 });
  const other = await register('second-reader');
  expect(other.user.role).toBe('user');
  await get('articles/' + article.id, other.auth).expect(404);
  expect((await search(other.auth)).body.itemIds).toEqual([]);
  expect((await get('smartfolders/counts', other.auth)).body.smartFolders).toEqual([]);
  const counts = token => request(app).post('/api/manager/overview-counts').set('Authorization', token).send({}).expect(200);
  expect((await counts(auth)).body).toMatchObject({ total: 1, unreadCount: 1 });
  expect((await counts(other.auth)).body).toMatchObject({ total: 0, unreadCount: 0 });

  const { job } = await enqueueProcessingJob({ type: 'article_enrichment', userId, articleId: article.id, dedupeKey: randomUUID() });
  expect(await claimProcessingJobs({ userId: other.user.id })).toEqual([]);
  expect((await job.reload()).status).toBe('pending');
  const leaseOwner = randomUUID();
  const claimed = await claimProcessingJobs({ userId, leaseOwner });
  expect(claimed.map(row => row.id)).toContain(job.id);
  expect(await completeProcessingJob({ jobId: job.id, leaseOwner, userId: other.user.id })).toBe(false);
  expect(await completeProcessingJob({ jobId: job.id, leaseOwner, userId })).toBe(true);

  const actions = [
    { actionId: randomUUID(), articleId: article.id, kind: 'set-status', value: 'read' },
    { actionId: randomUUID(), articleId: article.id, kind: 'set-saved', value: true }
  ];
  const sync = () => request(app).post('/api/articles/sync-actions').set('Authorization', auth).send({ actions, accountKey: user.accountKey }).expect(200);
  expect((await sync()).body.results.map(row => row.outcome)).toEqual(['applied', 'applied']);
  await db.sequelize.close();
  vi.resetModules();
  app = (await import('../../app.js')).default;
  expect((await sync()).body.results.map(row => row.outcome)).toEqual(['duplicate', 'duplicate']);
  expect((await counts(auth)).body).toMatchObject({ total: 1, readCount: 1, savedCount: 1 });
  expect((await get('articles/' + article.id, auth)).body.article)
    .toMatchObject({ status: 'read', savedInd: 1, title: 'Orchard harvest revised' });
});
