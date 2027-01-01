import { scoreArticlesFromIslandsForUser } from '../../services/score/scoreArticlesFromIslands.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import db from '../../models/index.js';
import { getJwtSecret } from '../../config/auth.js';
import articleController from '../../controllers/article.js';

const {
  Article,
  BriefingPreference,
  Category,
  Event,
  Feed,
  Island,
  Setting,
  Tag,
  User,
  sequelize
} = db;

let app;

const uniqueName = prefix => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const createUser = username => User.create({
  username,
  password: 'hashed-password',
  feverCredentialHash: `${username}-hash`,
  role: 'user'
});

const authHeaderFor = user => {
  const token = jwt.sign(
    {
      username: user.username,
      userId: user.id, accountKey: user.accountKey
    },
    getJwtSecret()
  );

  return `Bearer ${token}`;
};

const createArticleFor = async user => {
  const category = await Category.create({
    userId: user.id,
    name: `${user.username} category`,
    categoryOrder: 1
  });
  const feed = await Feed.create({
    userId: user.id,
    categoryId: category.id,
    feedName: `${user.username} feed`,
    url: `https://example.com/${user.username}.xml`
  });
  const article = await Article.create({
    userId: user.id,
    feedId: feed.id,
    status: 'unread',
    url: `https://example.com/${user.username}/article`,
    title: `${user.username} article`,
    contentOriginal: '<p>Article body</p>',
    contentHtml: 'Article body',
    contentText: 'Article body',
    publishedAt: new Date('2026-05-01T10:00:00Z')
  });

  return { category, feed, article };
};

// Restores controller dependency spies after each error-path test.
afterEach(() => {
  vi.restoreAllMocks();
});

describe('article ownership authorization', () => {
  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DISABLE_LISTENER = 'true';

    const mod = await import('../../app.js');
    app = mod.default;

    await sequelize.authenticate();
  }, 50_000);

  it.each([{ status: 'star' }, { status: 'clicked' }, { viewMode: 'full' }, { viewMode: 'minimal' }])(
    'rejects retired list contracts %j before persisting selection', async query => {
      const owner = await createUser(uniqueName('canonical-contract-owner'));
      const response = await request(app).get('/api/articles').set('Authorization', authHeaderFor(owner)).query(query);
      expect(response.status).toBe(400);
      expect(await db.Setting.count({ where: { userId: owner.id } })).toBe(0);
    }
  );

  it('returns sanitized display HTML under the contentHtml API field', async () => {
    const owner = await createUser(uniqueName('article-owner'));
    const { article } = await createArticleFor(owner);

    const res = await request(app)
      .get(`/api/articles/${article.id}`)
      .set('Authorization', authHeaderFor(owner));

    expect(res.status).toBe(200);
    expect(res.body.article.contentHtml).toBe('Article body');
    expect(res.body.article.contentText).toBe('Article body');
    expect(res.body.article.aiAnalysisStatus).toBe('complete');
    expect(article.contentOriginal).toBe('<p>Article body</p>');
    expect(res.body.article).not.toHaveProperty('contentOriginal');
    expect(JSON.stringify(res.body)).not.toContain('<p>Article body</p>');
    expect(app.get('json replacer')('contentOriginal', article.contentOriginal)).toBeUndefined();
    expect(res.body.article.contentSourceHash).toMatch(/^[a-f0-9]{64}$/);
    expect(res.body.article.contentTextHash).toMatch(/^[a-f0-9]{64}$/);
    expect(res.body.article).not.toHaveProperty('contentStripped');
    expect(res.body.article).not.toHaveProperty('contentHash');
    expect(res.body.article).not.toHaveProperty('contentStrippedHash');
  });

  it('uses canonical Tone thresholds for listing and matching read actions', async () => {
    const owner = await createUser(uniqueName('tone-owner'));
    const foreign = await createUser(uniqueName('tone-foreign'));
    const { article, feed } = await createArticleFor(owner);
    const { article: foreignArticle } = await createArticleFor(foreign);
    await article.update({ toneScore: 40 });
    await foreignArticle.update({ toneScore: 90 });
    const auth = authHeaderFor(owner);
    for (const query of [{ minToneScore: 50 }]) {
      const response = await request(app).get('/api/articles').set('Authorization', auth)
        .query({ ...query, feedId: feed.id, status: '%', persistSettings: false });
      expect(response.status).toBe(200);
      expect(response.body.itemIds).toEqual([]);
    }
    const response = await request(app).get('/api/articles').set('Authorization', auth)
      .query({ minToneScore: 0, feedId: feed.id, status: '%', persistSettings: false, includeFirstPage: true });
    expect(response.status).toBe(200);
    expect(response.body.firstPage.map(item => item.id)).toEqual([article.id]);
    expect(response.body.firstPage[0]).toMatchObject({ toneScore: 40 });
    for (const [thresholds, expected] of [[{ minToneScore: 50 }, 'unread'], [{ minToneScore: 0 }, 'read']]) {
      const marked = await request(app).post('/api/articles/markasread').set('Authorization', auth)
        .send({ ...thresholds, scope: 'matching', feedId: feed.id });
      expect(marked.status).toBe(200);
      expect((await article.reload()).status).toBe(expected);
    }
    expect((await foreignArticle.reload()).status).toBe('unread');
  });

  it('GET article by ID rejects foreign-user article', async () => {
    const owner = await createUser(uniqueName('article-owner'));
    const foreignUser = await createUser(uniqueName('article-viewer'));
    const { article } = await createArticleFor(owner);

    const res = await request(app)
      .get(`/api/articles/${article.id}`)
      .set('Authorization', authHeaderFor(foreignUser));

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Article not found' });
  });

  it('returns the persisted click count after incrementing an owned article', async () => {
    const owner = await createUser(uniqueName('article-click-owner'));
    const { article } = await createArticleFor(owner);
    await article.update({ openedOriginalCount: 2 });

    const res = await request(app)
      .post(`/api/articles/mark-opened-original/${article.id}`)
      .set('Authorization', authHeaderFor(owner));

    await article.reload();

    expect(res.status).toBe(200);
    expect(res.body.openedOriginalCount).toBe(3);
    expect(article.openedOriginalCount).toBe(3);
  });

  it('marks and unmarks an owned article as opened original without incrementing explicit marks', async () => {
    const owner = await createUser(uniqueName('article-click-toggle-owner'));
    const { article } = await createArticleFor(owner);
    const authorization = authHeaderFor(owner);

    const markResponse = await request(app)
      .post(`/api/articles/mark-opened-original/${article.id}`)
      .set('Authorization', authorization)
      .send({ update: 'mark' });
    const secondMarkResponse = await request(app)
      .post(`/api/articles/mark-opened-original/${article.id}`)
      .set('Authorization', authorization)
      .send({ update: 'mark' });
    const unmarkResponse = await request(app)
      .post(`/api/articles/mark-opened-original/${article.id}`)
      .set('Authorization', authorization)
      .send({ update: 'unmark' });

    await article.reload();

    expect(markResponse.body.openedOriginalCount).toBe(1);
    expect(secondMarkResponse.body.openedOriginalCount).toBe(1);
    expect(unmarkResponse.body.openedOriginalCount).toBe(0);
    expect(article.openedOriginalCount).toBe(0);
  });

  it('preserves concurrent click increments for one article', async () => {
    const owner = await createUser(uniqueName('concurrent-click-owner'));
    const { article } = await createArticleFor(owner);
    const authorization = authHeaderFor(owner);

    const responses = await Promise.all([
      request(app)
        .post(`/api/articles/mark-opened-original/${article.id}`)
        .set('Authorization', authorization),
      request(app)
        .post(`/api/articles/mark-opened-original/${article.id}`)
        .set('Authorization', authorization)
    ]);

    await article.reload();

    expect(responses.map(response => response.status)).toEqual([200, 200]);
    expect(article.openedOriginalCount).toBe(2);
  });

  it('GET article by ID hides filtered articles from their owner', async () => {
    const owner = await createUser(uniqueName('filtered-article-owner'));
    const { article } = await createArticleFor(owner);
    await article.update({ filteredInd: true });

    const res = await request(app)
      .get(`/api/articles/${article.id}`)
      .set('Authorization', authHeaderFor(owner));

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Article not found' });
  });

  it('negotiates compression for large Article JSON without changing its contents', async () => {
    const owner = await createUser(uniqueName('article-compression'));
    const { article } = await createArticleFor(owner);
    await article.update({ contentHtml: '<p>Example</p>'.repeat(500) });
    const details = encoding => request(app).post('/api/articles/details')
      .set('Authorization', authHeaderFor(owner)).set('Accept-Encoding', encoding)
      .send({ articleIds: String(article.id) }).expect(200);
    const plain = await details('gzip;q=0, identity');
    const compressed = await details('gzip');
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(compressed.headers['content-encoding']).toBe('gzip');
    expect(compressed.headers.vary).toContain('Accept-Encoding');
    expect(Number(compressed.headers['content-length'])).toBeLessThan(Number(plain.headers['content-length']));
    expect(compressed.body).toEqual(plain.body);
  });

  it('defers reading bodies by layout and restores full details in requested order', async () => {
    const owner = await createUser(uniqueName('article-layout'));
    const { article, feed } = await createArticleFor(owner);
    const text = 'word '.repeat(110) + 'last';
    await article.update({ contentText: text, contentHtml: `<p>${text}</p>`, description: 'Description' });
    const second = await Article.create({
      userId: owner.id, feedId: feed.id, title: 'Second', contentText: text, contentHtml: '<p>Second</p>',
      contentSummaryBullets: ['One', 'Two']
    });
    const auth = authHeaderFor(owner);
    const details = async projection => (await request(app).post('/api/articles/details')
      .set('Authorization', auth).send({ articleIds: [second.id, article.id].join(','), projection }).expect(200)).body;

    const headlines = await details('headlines');
    expect(headlines.map(row => row.id)).toEqual([second.id, article.id]);
    expect(headlines[1]).toMatchObject({ bodyDeferred: true, title: article.title });
    for (const field of ['contentHtml', 'contentText', 'description', 'descriptionHtml', 'descriptionText']) {
      expect(headlines[1]).not.toHaveProperty(field);
    }
    expect((await details('summaryBullets'))[0]).toMatchObject({ bodyDeferred: true, contentSummaryBullets: ['One', 'Two'] });
    const summary = await details('summarized');
    expect(summary[1].previewText).toBe('word '.repeat(100).trim());
    expect((await details())[1]).toMatchObject({ contentHtml: article.contentHtml, contentText: text, description: 'Description' });

    const list = async query => (await request(app).get('/api/articles').set('Authorization', auth)
      .query({ status: 'unread', sort: 'desc', persistSettings: false, ...query }).expect(200)).body;
    const reader = await list({ pagination: 'cursor', viewMode: 'reader', projection: 'reader' });
    expect(reader.page.articles[0].contentHtml).toBeTruthy();
    expect(reader.page.articles[1]).toMatchObject({ bodyDeferred: true, readerPreview: text.slice(0, 151) });
    const legacy = await list({ includeFirstPage: true, projection: 'headlines', viewMode: 'headlines' });
    expect(legacy.firstPage[0].bodyDeferred).toBe(true);
    expect((await list({ includeFirstPage: true, viewMode: 'headlines' })).firstPage[0].contentHtml).toBeTruthy();
  });

  it('returns only reading fields for owned visible bodies', async () => {
    const owner = await createUser(uniqueName('body-owner'));
    const { article, feed } = await createArticleFor(owner);
    const foreign = await createArticleFor(await createUser(uniqueName('body-foreign')));
    const hidden = await Article.create({ userId: owner.id, feedId: feed.id, title: 'Hidden', filteredInd: true });
    const { body } = await request(app).post('/api/articles/details').set('Authorization', authHeaderFor(owner))
      .send({ articleIds: [article.id, hidden.id, foreign.article.id].join(','), projection: 'body' }).expect(200);
    expect(body).toEqual([{
      id: article.id, contentHtml: article.contentHtml, contentText: article.contentText,
      description: article.description, descriptionText: article.descriptionText, descriptionHtml: article.descriptionHtml
    }]);
  });

  it('returns only frontend-consumed article fields from the batch details endpoint', async () => {
    const owner = await createUser(uniqueName('article-details-owner'));
    const { article } = await createArticleFor(owner);
    await article.update({
      embedding_model: 'test-model',
      articleVector: [0.1, 0.2, 0.3]
    });

    const response = await request(app)
      .post('/api/articles/details')
      .set('Authorization', authHeaderFor(owner))
      .send({ articleIds: String(article.id) });

    expect(response.status).toBe(200);
    expect(response.body[0]).toMatchObject({
      id: article.id,
      feedId: article.feedId,
      title: article.title,
      contentHtml: article.contentHtml,
      status: article.status
    });
    expect(response.body[0]).toHaveProperty('quality');
    expect(response.body[0]).toHaveProperty('aiAnalysisStatus', 'complete');
    expect(response.body[0]).toHaveProperty('aiAnalysisCompletedAt', null);
    expect(response.body[0]).toHaveProperty('aiAnalysisProvenance', null);
    expect(response.body[0]).toHaveProperty('isDevelopingStory', false);
    expect(response.body[0]).not.toHaveProperty('articleVector');
    expect(response.body[0]).not.toHaveProperty('embedding_model');
    expect(response.body[0]).not.toHaveProperty('contentOriginal');
    expect(response.body[0].contentText).toBe('Article body');
    expect(response.body[0]).not.toHaveProperty('contentTextHash');
    expect(response.body[0]).not.toHaveProperty('contentSourceHash');
  });

  it('retains a negative Recommended score in the article details API', async () => {
    const owner = await createUser(uniqueName('negative-recommended-owner'));
    const { article, feed } = await createArticleFor(owner);
    await feed.update({ feedTrust: 0 });
    await article.update({ interestScore: -1, qualityScore: 0, toneScore: 0, advertisementScore: 0 });
    const response = await request(app)
      .post('/api/articles/details')
      .set('Authorization', authHeaderFor(owner))
      .send({ articleIds: String(article.id) });
    expect(response.status).toBe(200);
    expect(response.body[0].recommendation.score).toBeLessThan(0);
    expect(response.body[0].recommendation.score).toBeCloseTo(-0.3, 3);
  });

  it('orders Recommended and Smart Folder results by persisted personalization while preserving Quality sorting and minimums', async () => {
    const owner = await createUser(uniqueName('personalized-ranking-owner'));
    const { article, feed } = await createArticleFor(owner);
    await Setting.create({ userId: owner.id, minAdvertisementScore: 0, minToneScore: 0,
      minOverallQualityScore: 0, minQualityScore: 0 });
    const common = { userId: owner.id, feedId: feed.id, status: 'unread',
      publishedAt: article.publishedAt, interestScoredAt: new Date(), aiAnalysisStatus: 'complete',
      qualityScore: 0, toneScore: 0, advertisementScore: 0 };
    await article.update({ ...common, qualityScore: 100, toneScore: 100, advertisementScore: 100 });
    const affinity = await Article.create({ ...common, title: 'Semantic affinity',
      semanticAffinityScore: 0.3 });
    const established = await Article.create({ ...common, title: 'Established interest', interestScore: 0.1 });
    const get = query => request(app).get('/api/articles').set('Authorization', authHeaderFor(owner))
      .query({ status: 'unread', grouping: 'none', ...query });
    for (const query of [{ sort: 'recommended' }, { search: 'sort:recommended' }]) {
      const result = await get(query);
      expect(result.status).toBe(200);
      expect(result.body.itemIds.map(Number)).toEqual([established.id, affinity.id, article.id]);
    }
    const quality = await get({ sort: 'quality' });
    expect(Number(quality.body.itemIds[0])).toBe(article.id);
    await Setting.update({ minQualityScore: 50 }, { where: { userId: owner.id } });
    const filtered = await get({ sort: 'recommended' });
    expect(filtered.body.itemIds.map(Number)).toEqual([article.id]);
    expect((await affinity.reload()).semanticAffinityScore).toBeCloseTo(0.3, 6);
  });

  it('returns structured authors and finds secondary authors without exposing other users', async () => {
    const owner = await createUser(uniqueName('authors-owner'));
    const foreignUser = await createUser(uniqueName('authors-foreign'));
    const { article } = await createArticleFor(owner);
    const { article: foreignArticle } = await createArticleFor(foreignUser);
    const authors = [{ name: 'Alice', url: 'https://people.test/alice' }, { name: 'Bob', url: 'https://people.test/bob' }];
    await article.update({ authors, author: 'Alice, Bob' });
    await foreignArticle.update({ authors, author: 'Alice, Bob' });
    const details = await request(app).post('/api/articles/details')
      .set('Authorization', authHeaderFor(owner))
      .send({ articleIds: `${article.id},${foreignArticle.id}` });
    expect(details.status).toBe(200);
    expect(details.body).toHaveLength(1);
    expect(details.body[0]).toMatchObject({ authors, author: 'Alice, Bob' });
    const search = await request(app).get('/api/articles')
      .set('Authorization', authHeaderFor(owner))
      .query({ search: 'author:Bob', grouping: 'none' });
    expect(search.status).toBe(200);
    expect(search.body.itemIds.map(Number)).toEqual([article.id]);
  });

  it('returns original-source metadata only for owned article details', async () => {
    const owner = await createUser(uniqueName('source-details-owner'));
    const foreignUser = await createUser(uniqueName('source-details-foreign'));
    const { article } = await createArticleFor(owner);
    const { article: foreignArticle } = await createArticleFor(foreignUser);
    const originalSource = { title: 'Original agency', id: 'urn:agency', url: 'https://agency.test/' };
    await article.update({ originalSource });
    const response = await request(app).post('/api/articles/details')
      .set('Authorization', authHeaderFor(owner))
      .send({ articleIds: `${article.id},${foreignArticle.id}` });
    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(1);
    expect(response.body[0]).toMatchObject({ id: article.id, originalSource });
  });

  it('returns recommendation score, reasons, event name, and interest island with article details', async () => {
    const owner = await createUser(uniqueName('article-recommendation-details-owner'));
    const { article, feed } = await createArticleFor(owner);

    const island = await Island.create({ lastBehaviorAt: new Date(),
      userId: owner.id,
      label: 'Software development',
      generatedLabel: 'Developer tooling',
      weight: 0.8,
      embedding_model: 'test-model', islandVector: [1, 0],
      archivedInd: false
    });
    const event = await Event.create({
      userId: owner.id,
      representativeArticleId: article.id,
      name: 'Runtime recommendation contract',
      generatedName: 'Runtime release coverage',
      articleCount: 8,
      sourceCount: 4,
      sourceDiversityScore: 1.5
    });
    const ruleTag = await Tag.create({
      articleId: article.id,
      userId: owner.id,
      name: 'JavaScript',
      tagType: 'rule'
    });
    await Promise.all([
      article.update({
        eventId: event.id,
        embedding_model: 'test-model', articleVector: [1, 0],
        interestScore: 0.8,
        advertisementScore: 80,
        toneScore: 80,
        qualityScore: 80,
        publishedAt: new Date()
      }),
      feed.update({ feedTrust: 0.7 }),
      Setting.upsert({ userId: owner.id, prioritizeHighTrust: true }),

    ]);

    await scoreArticlesFromIslandsForUser(owner.id);

    const response = await request(app)
      .post('/api/articles/details')
      .set('Authorization', authHeaderFor(owner))
      .send({ articleIds: String(article.id) });

    expect(response.status).toBe(200);
    expect(response.body[0].event.name).toBe('Runtime recommendation contract');
    expect(response.body[0].event.generatedName).toBe('Runtime release coverage');
    expect(response.body[0].recommendation.score).toEqual(expect.any(Number));
    expect(response.body[0].recommendation.reasons.map(reason => reason.code)).toEqual([
      'interest_match',
      'semantic_affinity',
      'source_diversity',
      'rule_match',
      'freshness'
    ]);
    expect(response.body[0].recommendation.reasons).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'interest_match',
        island: {
          id: island.id,
          name: island.label,
          label: island.label,
          generatedLabel: island.generatedLabel
        }
      }),
      expect.objectContaining({
        code: 'source_diversity',
        sourceCount: 4,
        event: { id: event.id, name: event.name, generatedName: event.generatedName }
      }),
      expect.objectContaining({
        code: 'rule_match',
        tags: [{ id: ruleTag.id, name: ruleTag.name }]
      })
    ]));
  });

  it('serializes developing-story presentation state from the Article model', async () => {
    const owner = await createUser(uniqueName('developing-story-details-owner'));
    const { article: representativeArticle, feed } = await createArticleFor(owner);
    const developingArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/developing-article`,
      title: `${owner.username} developing article`,
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });
    const event = await Event.create({
      userId: owner.id,
      representativeArticleId: representativeArticle.id,
      developingArticleId: developingArticle.id,
      name: `${owner.username} developing event`,
      articleCount: 2
    });
    await Article.update(
      { eventId: event.id },
      { where: { id: [representativeArticle.id, developingArticle.id] } }
    );

    const response = await request(app)
      .post('/api/articles/details')
      .set('Authorization', authHeaderFor(owner))
      .send({ articleIds: `${representativeArticle.id},${developingArticle.id}` });

    const articlesById = new Map(response.body.map(article => [article.id, article]));

    expect(response.status).toBe(200);
    expect(articlesById.get(representativeArticle.id).isDevelopingStory).toBe(false);
    expect(articlesById.get(developingArticle.id).isDevelopingStory).toBe(true);
  });

  it('persists the developing-events selection from article search requests', async () => {
    const owner = await createUser(uniqueName('developing-events-owner'));
    await createArticleFor(owner);

    const response = await request(app)
      .get('/api/articles')
      .query({
        status: 'unread',
        categoryId: '%',
        feedId: '%',
        includeDevelopingEvents: true
      })
      .set('Authorization', authHeaderFor(owner));

    const settings = await Setting.findOne({ where: { userId: owner.id } });

    expect(response.status).toBe(200);
    expect(Boolean(settings.includeDevelopingEvents)).toBe(true);
  });

  it('returns event article pointers with article details', async () => {
    const owner = await createUser(uniqueName('developing-badge-owner'));
    const { article: representativeArticle, feed } = await createArticleFor(owner);
    const developingArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/developing-article`,
      title: `${owner.username} developing article`,
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });
    const event = await Event.create({
      userId: owner.id,
      representativeArticleId: representativeArticle.id,
      developingArticleId: developingArticle.id,
      name: 'Developing badge event'
    });
    await Article.update(
      { eventId: event.id },
      { where: { id: [representativeArticle.id, developingArticle.id] } }
    );

    const response = await request(app)
      .post('/api/articles/details')
      .set('Authorization', authHeaderFor(owner))
      .send({ articleIds: String(developingArticle.id) });

    expect(response.status).toBe(200);
    expect(response.body[0].event).toMatchObject({
      representativeArticleId: representativeArticle.id,
      developingArticleId: developingArticle.id
    });
  });

  it('GET developing story returns only the owner’s other canonical event articles', async () => {
    const owner = await createUser(uniqueName('developing-popover-owner'));
    const foreignUser = await createUser(uniqueName('developing-popover-viewer'));
    const { article: representativeArticle, feed } = await createArticleFor(owner);
    await feed.update({ favicon: 'https://example.com/favicon.ico' });
    const developingArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/developing-popover`,
      title: 'Latest developing coverage',
      publishedAt: new Date('2026-05-01T12:00:00Z')
    });
    const relatedArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'read',
      url: `https://example.com/${owner.username}/related-popover`,
      title: 'Earlier event coverage',
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });
    const filteredArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      filteredInd: true,
      url: `https://example.com/${owner.username}/filtered-popover`,
      title: 'Filtered event coverage',
      publishedAt: new Date('2026-05-01T10:00:00Z')
    });
    const event = await Event.create({
      userId: owner.id,
      representativeArticleId: representativeArticle.id,
      developingArticleId: developingArticle.id,
      name: 'Developing popover event',
      articleCount: 4
    });
    await Article.update(
      { eventId: event.id },
      { where: { id: [
        representativeArticle.id,
        developingArticle.id,
        relatedArticle.id,
        filteredArticle.id
      ] } }
    );

    const ownerResponse = await request(app)
      .get(`/api/articles/${developingArticle.id}/developing-story`)
      .set('Authorization', authHeaderFor(owner));
    const foreignResponse = await request(app)
      .get(`/api/articles/${developingArticle.id}/developing-story`)
      .set('Authorization', authHeaderFor(foreignUser));

    expect(ownerResponse.status).toBe(200);
    expect(ownerResponse.body).toMatchObject({
      event: { id: event.id, name: 'Developing popover event' },
      hasMore: false
    });
    expect(ownerResponse.body.articles.map(article => article.id)).toEqual([
      relatedArticle.id,
      representativeArticle.id
    ]);
    expect(ownerResponse.body.articles[0]).toMatchObject({
      title: 'Earlier event coverage',
      feed: {
        id: feed.id,
        name: feed.feedName,
        favicon: 'https://example.com/favicon.ico'
      }
    });
    expect(JSON.stringify(ownerResponse.body)).not.toContain('Filtered event coverage');
    expect(foreignResponse.status).toBe(404);

    await developingArticle.update({ status: 'read' });
    const readDevelopingResponse = await request(app)
      .get(`/api/articles/${developingArticle.id}/developing-story`)
      .set('Authorization', authHeaderFor(owner));
    expect(readDevelopingResponse.status).toBe(200);
    expect(readDevelopingResponse.body.articles.map(article => article.id)).toEqual([
      relatedArticle.id,
      representativeArticle.id
    ]);
  });

  it('GET developing story rejects an event article that is not the developing article', async () => {
    const owner = await createUser(uniqueName('non-developing-popover-owner'));
    const { article: representativeArticle, feed } = await createArticleFor(owner);
    const developingArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/actual-developing`,
      title: 'Actual developing article',
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });
    const event = await Event.create({
      userId: owner.id,
      representativeArticleId: representativeArticle.id,
      developingArticleId: developingArticle.id,
      name: 'Strict developing event'
    });
    await Article.update(
      { eventId: event.id },
      { where: { id: [representativeArticle.id, developingArticle.id] } }
    );

    const response = await request(app)
      .get(`/api/articles/${representativeArticle.id}/developing-story`)
      .set('Authorization', authHeaderFor(owner));

    expect(response.status).toBe(404);
    expect(response.body.error).toBe('Developing story not found');
  });

  it('GET story sources returns canonical event articles from different owned feeds', async () => {
    const owner = await createUser(uniqueName('story-sources-owner'));
    const foreignUser = await createUser(uniqueName('story-sources-viewer'));
    const { article: sourceArticle, category, feed: sourceFeed } = await createArticleFor(owner);
    const otherFeed = await Feed.create({
      userId: owner.id,
      categoryId: category.id,
      feedName: 'Other reporting feed',
      url: `https://other.example/${owner.username}.xml`,
      favicon: 'https://other.example/favicon.ico'
    });
    const otherSourceArticle = await Article.create({
      userId: owner.id,
      feedId: otherFeed.id,
      status: 'unread',
      url: `https://other.example/${owner.username}/same-story`,
      title: 'Corroborating report',
      publishedAt: new Date('2026-05-01T12:00:00Z')
    });
    const sameSourceArticle = await Article.create({
      userId: owner.id,
      feedId: sourceFeed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/same-feed-update`,
      title: 'Same-feed update',
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });
    const filteredOtherSourceArticle = await Article.create({
      userId: owner.id,
      feedId: otherFeed.id,
      status: 'unread',
      filteredInd: true,
      url: `https://other.example/${owner.username}/filtered-same-story`,
      title: 'Filtered corroborating report',
      publishedAt: new Date('2026-05-01T10:00:00Z')
    });
    const event = await Event.create({
      userId: owner.id,
      representativeArticleId: sourceArticle.id,
      developingArticleId: sourceArticle.id,
      name: 'Multi-source event',
      articleCount: 4,
      sourceCount: 2
    });
    await Article.update(
      { eventId: event.id },
      { where: { id: [
        sourceArticle.id,
        otherSourceArticle.id,
        sameSourceArticle.id,
        filteredOtherSourceArticle.id
      ] } }
    );

    const ownerResponse = await request(app)
      .get(`/api/articles/${sourceArticle.id}/story-sources`)
      .set('Authorization', authHeaderFor(owner));
    const foreignResponse = await request(app)
      .get(`/api/articles/${sourceArticle.id}/story-sources`)
      .set('Authorization', authHeaderFor(foreignUser));

    expect(ownerResponse.status).toBe(200);
    expect(ownerResponse.body).toMatchObject({
      event: { id: event.id, name: 'Multi-source event' },
      hasMore: false
    });
    expect(ownerResponse.body.articles).toEqual([expect.objectContaining({
      id: otherSourceArticle.id,
      title: 'Corroborating report',
      feed: {
        id: otherFeed.id,
        name: 'Other reporting feed',
        favicon: 'https://other.example/favicon.ico'
      }
    })]);
    expect(JSON.stringify(ownerResponse.body)).not.toContain('Same-feed update');
    expect(JSON.stringify(ownerResponse.body)).not.toContain('Filtered corroborating report');
    expect(foreignResponse.status).toBe(404);
  });

  it('GET story sources rejects an owned article without an event', async () => {
    const owner = await createUser(uniqueName('story-sources-no-event-owner'));
    const { article } = await createArticleFor(owner);

    const response = await request(app)
      .get(`/api/articles/${article.id}/story-sources`)
      .set('Authorization', authHeaderFor(owner));

    expect(response.status).toBe(404);
    expect(response.body.error).toBe('Story sources not found');
  });

  it('GET duplicate articles returns owned duplicates and rejects foreign users', async () => {
    const owner = await createUser(uniqueName('duplicate-owner'));
    const foreignUser = await createUser(uniqueName('duplicate-viewer'));
    const { article, feed } = await createArticleFor(owner);
    const duplicate = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      duplicateOfArticleId: article.id,
      status: 'duplicate',
      url: `https://example.com/${owner.username}/duplicate`,
      title: `${owner.username} duplicate`,
      contentOriginal: '<p>Duplicate body</p>',
      contentHtml: 'Duplicate body',
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });
    await Article.create({
      userId: owner.id,
      feedId: feed.id,
      duplicateOfArticleId: article.id,
      status: 'duplicate',
      filteredInd: true,
      url: `https://example.com/${owner.username}/filtered-duplicate`,
      title: `${owner.username} filtered duplicate`,
      contentOriginal: '<p>Filtered duplicate body</p>',
      contentHtml: 'Filtered duplicate body',
      publishedAt: new Date('2026-05-01T12:00:00Z')
    });

    const ownerResponse = await request(app)
      .get(`/api/articles/duplicates/${article.id}`)
      .set('Authorization', authHeaderFor(owner));
    const foreignResponse = await request(app)
      .get(`/api/articles/duplicates/${article.id}`)
      .set('Authorization', authHeaderFor(foreignUser));

    expect(ownerResponse.status).toBe(200);
    expect(ownerResponse.body.articles.map(item => item.id)).toEqual([duplicate.id]);
    expect(ownerResponse.body.articles[0]).not.toHaveProperty('contentOriginal');
    expect(foreignResponse.status).toBe(404);
    expect(foreignResponse.body).toEqual({ error: 'Article not found' });
  });

  it('manager overview counts only unfiltered articles', async () => {
    const owner = await createUser(uniqueName('manager-filtered-owner'));
    const { feed, article } = await createArticleFor(owner);
    await article.update({
      interestScore: 0.5,
      publishedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
    });
    await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'read',
      interestScore: 0.5,
      url: `https://example.com/${owner.username}/recent-read-article`,
      title: `${owner.username} recent read article`,
      contentOriginal: '<p>Recent read article body</p>',
      contentHtml: 'Recent read article body',
      publishedAt: new Date(Date.now() - 2 * 60 * 60 * 1000)
    });
    await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      filteredInd: true,
      url: `https://example.com/${owner.username}/filtered-article`,
      title: `${owner.username} filtered article`,
      contentOriginal: '<p>Filtered article body</p>',
      contentHtml: 'Filtered article body',
      publishedAt: new Date('2026-05-01T12:00:00Z')
    });
    const structureResponse = await request(app)
      .get('/api/manager/overview-lite')
      .set('Authorization', authHeaderFor(owner));
    expect(structureResponse.status).toBe(200);
    expect(structureResponse.body.categories[0]).toMatchObject({
      id: expect.any(Number),
      name: expect.any(String),
      feeds: [expect.objectContaining({
        id: feed.id,
        categoryId: feed.categoryId,
        feedName: feed.feedName,
        url: feed.url
      })]
    });
    expect(structureResponse.body.categories[0]).not.toHaveProperty('createdAt');
    expect(structureResponse.body.categories[0].feeds[0]).not.toHaveProperty('lastFetched');
    expect(structureResponse.body.categories[0].feeds[0]).toMatchObject({
      createdAt: expect.any(String),
      lastArticleReceivedAt: null
    });
    const categoryStructureLookup = vi.spyOn(Category, 'findAll');
    const groupedCountLookup = vi.spyOn(Feed, 'findAll');
    const globalCountLookup = vi.spyOn(Article, 'findOne');

    const res = await request(app)
      .post('/api/manager/overview-counts')
      .set('Authorization', authHeaderFor(owner))
      .send({ grouping: 'none' });

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.briefingCount).toBe(2);
    expect(res.body.briefingSelectionPeriod).toBe('7d');
    expect(res.body.briefingIncludeOnlyUnreadArticles).toBe(false);
    expect(res.body.briefingMarkAsReadOnScroll).toBe(false);
    expect(res.body.briefingPrioritizeHighTrust).toBe(false);
    expect(res.body.briefingShowOnlyDevelopingEventArticles).toBe(false);
    expect(res.body.unreadCount).toBe(1);
    expect(res.body.categories[0].briefingCount).toBe(2);
    expect(res.body.categories[0].feeds[0].briefingCount).toBe(2);
    expect(res.body.categories[0].feeds[0].unreadCount).toBe(1);
    expect(res.body.categories[0]).not.toHaveProperty('name');
    expect(res.body.categories[0].feeds[0]).not.toHaveProperty('feedName');
    expect(categoryStructureLookup).not.toHaveBeenCalled();
    expect(groupedCountLookup).toHaveBeenCalledOnce();
    expect(globalCountLookup).not.toHaveBeenCalled();
    expect(article.filteredInd).toBe(false);

    await BriefingPreference.create({
      userId: owner.id,
      selectionPeriod: '24h'
    });

    const oneDayResponse = await request(app)
      .post('/api/manager/overview-counts')
      .set('Authorization', authHeaderFor(owner))
      .send({ grouping: 'none' });

    expect(oneDayResponse.status).toBe(200);
    expect(oneDayResponse.body.briefingSelectionPeriod).toBe('24h');
    expect(oneDayResponse.body.briefingIncludeOnlyUnreadArticles).toBe(false);
    expect(oneDayResponse.body.briefingCount).toBe(1);
    expect(oneDayResponse.body.categories[0].briefingCount).toBe(1);
    expect(oneDayResponse.body.categories[0].feeds[0].briefingCount).toBe(1);

    await BriefingPreference.update(
      { includeOnlyUnreadArticles: true, markAsReadOnScroll: true },
      { where: { userId: owner.id } }
    );

    const unreadOnlyResponse = await request(app)
      .post('/api/manager/overview-counts')
      .set('Authorization', authHeaderFor(owner))
      .send({ grouping: 'none' });

    expect(unreadOnlyResponse.status).toBe(200);
    expect(unreadOnlyResponse.body.briefingIncludeOnlyUnreadArticles).toBe(true);
    expect(unreadOnlyResponse.body.briefingMarkAsReadOnScroll).toBe(true);
    expect(unreadOnlyResponse.body.briefingCount).toBe(0);
    expect(unreadOnlyResponse.body.categories[0].briefingCount).toBe(0);
    expect(unreadOnlyResponse.body.categories[0].feeds[0].briefingCount).toBe(0);

    await BriefingPreference.update(
      {
        selectionPeriod: '7d',
        includeOnlyUnreadArticles: false,
        minDistinctSources: 2
      },
      { where: { userId: owner.id } }
    );

    const multipleSourcesResponse = await request(app)
      .post('/api/manager/overview-counts')
      .set('Authorization', authHeaderFor(owner))
      .send({ grouping: 'none' });

    expect(multipleSourcesResponse.status).toBe(200);
    expect(multipleSourcesResponse.body.briefingMinDistinctSources).toBe(2);
    expect(multipleSourcesResponse.body.briefingCount).toBe(0);
    expect(multipleSourcesResponse.body.categories[0].briefingCount).toBe(0);
    expect(multipleSourcesResponse.body.categories[0].feeds[0].briefingCount).toBe(0);
  });

  it('shares overview counts across requests only for the same account and selection', async () => {
    const owner = await createUser(uniqueName('counts-owner'));
    const other = await createUser(uniqueName('counts-other'));
    const { article } = await createArticleFor(owner);
    const counts = async (user, body = {}, endpoint = 'overview-counts') => (await request(app)
      .post('/api/manager/' + endpoint).set('Authorization', authHeaderFor(user)).send(body).expect(200)).body;
    const aggregate = vi.spyOn(Feed, 'findAll');
    const [first, second] = await Promise.all([counts(owner), counts(owner)]);
    expect(first.unreadCount).toBe(1);
    expect(second).toEqual(first);
    expect((await counts(owner, {}, 'overview')).unreadCount).toBe(1);
    expect(aggregate).toHaveBeenCalledTimes(1);

    expect((await counts(other)).unreadCount).toBe(0);
    await createArticleFor(other);
    expect((await counts(other)).unreadCount).toBe(1);
    expect(await counts(owner)).toEqual(first);
    expect(aggregate).toHaveBeenCalledTimes(3);
    await counts(owner, { grouping: 'event' });
    await counts(owner, { grouping: 'event', includeDevelopingEvents: true });
    expect(aggregate).toHaveBeenCalledTimes(5);

    await article.update({ status: 'read', savedInd: 1 });
    expect(await counts(owner)).toMatchObject({ unreadCount: 0, readCount: 1, savedCount: 1 });
    await article.destroy();
    expect((await counts(owner)).total).toBe(0);
  });

  it('expires overview counts when Articles enter or leave the Briefing window without writes', async () => {
    const owner = await createUser(uniqueName('counts-clock'));
    const { article, feed } = await createArticleFor(owner);
    const now = Date.now();
    await article.update({ hotInd: 1, publishedAt: new Date(now - 7 * 86400000 + 2000) });
    await Article.create({ userId: owner.id, feedId: feed.id, title: 'Future', hotInd: 1, publishedAt: new Date(now + 4000) });
    const counts = async () => (await request(app).post('/api/manager/overview-counts')
      .set('Authorization', authHeaderFor(owner)).send({}).expect(200)).body;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(now);
      expect((await counts()).briefingCount).toBe(1);
      vi.setSystemTime(now + 3000);
      expect((await counts()).briefingCount).toBe(0);
      vi.setSystemTime(now + 4000);
      expect((await counts()).briefingCount).toBe(1);
      const aggregate = vi.spyOn(Feed, 'findAll');
      vi.setSystemTime(now + 20000);
      expect((await counts()).briefingCount).toBe(1);
      expect(aggregate).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps counts through rollback and observations, then refreshes on committed SQL and Feed moves', async () => {
    const owner = await createUser(uniqueName('counts-transaction'));
    const { feed, article } = await createArticleFor(owner);
    const category = await Category.create({ userId: owner.id, name: 'Moved', categoryOrder: 2 });
    const read = async () => (await request(app).post('/api/manager/overview-counts')
      .set('Authorization', authHeaderFor(owner)).send({}).expect(200)).body;
    const aggregate = vi.spyOn(Feed, 'findAll');
    const first = await read();
    const update = transaction => sequelize.query('UPDATE articles SET "filteredInd" = true WHERE id = $1',
      { bind: [article.id], transaction });
    const transaction = await sequelize.transaction();
    try {
      await update(transaction);
      expect(await read()).toEqual(first);
    } finally {
      await transaction.rollback();
    }
    await article.update({ firstSeen: new Date() });
    expect(await read()).toEqual(first);
    expect(aggregate).toHaveBeenCalledOnce();
    await feed.update({ categoryId: category.id });
    expect((await read()).categories[0].id).toBe(category.id);
    await update();
    expect((await read()).total).toBe(0);
  });

  // Verifies grouped counts use the unread developing pointer selected by the article list.
  it('manager overview counts the developing event article when enabled', async () => {
    const owner = await createUser(uniqueName('manager-developing-owner'));
    const { article: representativeArticle, feed } = await createArticleFor(owner);
    await representativeArticle.update({ status: 'read' });
    const developingArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/developing-overview-article`,
      title: `${owner.username} developing overview article`,
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });
    const event = await Event.create({
      userId: owner.id,
      representativeArticleId: representativeArticle.id,
      developingArticleId: developingArticle.id,
      name: `${owner.username} developing overview event`,
      articleCount: 2
    });
    await Article.update(
      { eventId: event.id },
      { where: { id: [representativeArticle.id, developingArticle.id] } }
    );

    const response = await request(app)
      .post('/api/manager/overview-counts')
      .set('Authorization', authHeaderFor(owner))
      .send({
        grouping: 'event',
        includeDevelopingEvents: true
      });

    expect(response.status).toBe(200);
    expect(response.body.total).toBe(1);
    expect(response.body.unreadCount).toBe(1);
    expect(response.body.readCount).toBe(0);
    expect(response.body.categories[0].feeds[0].unreadCount).toBe(1);
  });

  it('mark-as-seen rejects foreign-user article without mutating it', async () => {
    const owner = await createUser(uniqueName('article-owner'));
    const foreignUser = await createUser(uniqueName('article-marker'));
    const { article } = await createArticleFor(owner);

    const res = await request(app)
      .post(`/api/articles/markasseen/${article.id}`)
      .set('Authorization', authHeaderFor(foreignUser))
      .send({
        selectedStatus: 'unread',
        visibleSeconds: 120
      });

    await article.reload();

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Error: article not found' });
    expect(article.status).toBe('unread');
    expect(article.firstSeen).toBeNull();
    expect(article.readAt).toBeNull();
    expect(article.attentionBucket).toBe(0);
  });

  it('mark-as-seen marks related event cluster articles as read', async () => {
    const owner = await createUser(uniqueName('article-owner'));
    const { article, feed } = await createArticleFor(owner);
    const relatedArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/related-article`,
      title: `${owner.username} related article`,
      contentOriginal: '<p>Related body</p>',
      contentHtml: 'Related body',
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });
    const event = await Event.create({
      userId: owner.id,
      representativeArticleId: article.id,
      developingArticleId: article.id,
      name: `${owner.username} event`,
      articleCount: 2
    });

    await Article.update(
      { eventId: event.id },
      { where: { id: [article.id, relatedArticle.id] } }
    );

    const res = await request(app)
      .post(`/api/articles/markasseen/${article.id}`)
      .set('Authorization', authHeaderFor(owner))
      .send({
        selectedStatus: 'unread',
        grouping: 'event',
        visibleSeconds: 120
      });

    await article.reload();
    await relatedArticle.reload();
    await event.reload();

    expect(res.status).toBe(200);
    expect(article.status).toBe('read');
    expect(relatedArticle.status).toBe('read');
    expect(article.readAt).toBeInstanceOf(Date);
    expect(relatedArticle.readAt).toBeInstanceOf(Date);
    expect(event.representativeArticleId).toBe(article.id);
    expect(event.developingArticleId).toBe(article.id);
    expect(res.body.readArticleIds.sort()).toEqual([article.id, relatedArticle.id].sort());
  });

  // Verifies first-seen tracking handles no engagement without changing read state.
  it('mark-as-seen records zero attention without marking an event read', async () => {
    const owner = await createUser(uniqueName('zero-attention-owner'));
    const { article } = await createArticleFor(owner);
    const event = await Event.create({
      userId: owner.id,
      representativeArticleId: article.id,
      name: `${owner.username} zero attention event`,
      articleCount: 1
    });
    await article.update({ eventId: event.id, contentHtml: null });

    const response = await request(app)
      .post(`/api/articles/markasseen/${article.id}`)
      .set('Authorization', authHeaderFor(owner))
      .send({
        selectedStatus: 'read',
        grouping: 'event',
        visibleSeconds: 0
      });

    await article.reload();

    expect(response.status).toBe(200);
    expect(article.status).toBe('unread');
    expect(article.firstSeen).toBeInstanceOf(Date);
    expect(article.attentionBucket).toBe(0);
    expect(response.body).not.toHaveProperty('readArticleIds');
  });

  it('mark-as-seen keeps an article-specific read from refreshing the developing pointer', async () => {
    const owner = await createUser(uniqueName('developing-pointer-owner'));
    const { article, feed } = await createArticleFor(owner);
    const newerArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/newer-developing-article`,
      title: `${owner.username} newer developing article`,
      publishedAt: new Date('2026-05-01T12:00:00Z')
    });
    const event = await Event.create({
      userId: owner.id,
      representativeArticleId: article.id,
      developingArticleId: article.id,
      name: `${owner.username} developing event`,
      articleCount: 2
    });
    await Article.update(
      { eventId: event.id },
      { where: { id: [article.id, newerArticle.id] } }
    );

    const res = await request(app)
      .post(`/api/articles/markasseen/${article.id}`)
      .set('Authorization', authHeaderFor(owner))
      .send({
        selectedStatus: 'unread',
        grouping: 'none',
        visibleSeconds: 120
      });

    await article.reload();
    await newerArticle.reload();
    await event.reload();

    expect(res.status).toBe(200);
    expect(article.status).toBe('read');
    expect(newerArticle.status).toBe('unread');
    expect(event.representativeArticleId).toBe(article.id);
    expect(event.developingArticleId).toBe(article.id);
  });

  it('mark-as-read with no grouping updates only selected articles and preserves pointers', async () => {
    const owner = await createUser(uniqueName('ungrouped-read-owner'));
    const { article, feed } = await createArticleFor(owner);
    const siblingArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/ungrouped-read-sibling`,
      title: `${owner.username} ungrouped read sibling`,
      publishedAt: new Date('2026-05-01T12:00:00Z')
    });
    const event = await Event.create({
      userId: owner.id,
      representativeArticleId: article.id,
      developingArticleId: article.id,
      name: `${owner.username} ungrouped read event`,
      articleCount: 2
    });
    await Article.update(
      { eventId: event.id },
      { where: { id: [article.id, siblingArticle.id] } }
    );

    const response = await request(app)
      .post('/api/articles/markasread')
      .set('Authorization', authHeaderFor(owner))
      .send({ articleIds: [article.id], grouping: 'none' });

    await article.reload();
    await siblingArticle.reload();
    await event.reload();

    expect(response.status).toBe(200);
    expect(article.status).toBe('read');
    expect(article.readAt).toBeInstanceOf(Date);
    expect(siblingArticle.status).toBe('unread');
    expect(siblingArticle.readAt).toBeNull();
    expect(event.representativeArticleId).toBe(article.id);
    expect(event.developingArticleId).toBe(article.id);
  });

  it('mark-as-read with event grouping acknowledges the event without moving pointers', async () => {
    const owner = await createUser(uniqueName('grouped-read-owner'));
    const { article, feed } = await createArticleFor(owner);
    const siblingArticles = await Promise.all([
      Article.create({
        userId: owner.id,
        feedId: feed.id,
        status: 'unread',
        url: `https://example.com/${owner.username}/grouped-read-sibling-one`,
        title: `${owner.username} grouped read sibling one`,
        publishedAt: new Date('2026-05-01T11:00:00Z')
      }),
      Article.create({
        userId: owner.id,
        feedId: feed.id,
        status: 'unread',
        url: `https://example.com/${owner.username}/grouped-read-sibling-two`,
        title: `${owner.username} grouped read sibling two`,
        publishedAt: new Date('2026-05-01T12:00:00Z')
      })
    ]);
    const event = await Event.create({
      userId: owner.id,
      representativeArticleId: article.id,
      developingArticleId: article.id,
      name: `${owner.username} grouped read event`,
      articleCount: 3
    });
    await Article.update(
      { eventId: event.id },
      { where: { id: [article.id, ...siblingArticles.map(item => item.id)] } }
    );

    const outsider = await createUser(uniqueName('read-preview-outsider'));
    const foreign = await createArticleFor(outsider);
    const preview = articleIds => request(app).post('/api/articles/markasread/preview')
      .set('Authorization', authHeaderFor(owner)).send({ articleIds });
    await preview([]).expect(400);
    await preview(Array(1001).fill(article.id)).expect(400);
    const result = await preview([article.id, article.id, foreign.article.id]).expect(200);
    expect(result.body.articleIds.sort()).toEqual([article.id, ...siblingArticles.map(item => item.id)].sort());
    expect((await article.reload()).status).toBe('unread');

    const response = await request(app)
      .post('/api/articles/markasread')
      .set('Authorization', authHeaderFor(owner))
      .send({ articleIds: [article.id], grouping: 'event' });

    await Promise.all([article.reload(), ...siblingArticles.map(item => item.reload())]);
    await event.reload();

    expect((await preview([article.id])).body.articleIds).toEqual([]);
    expect(response.status).toBe(200);
    expect([article, ...siblingArticles].map(item => item.status)).toEqual([
      'read',
      'read',
      'read'
    ]);
    expect([article, ...siblingArticles].every(item => item.readAt instanceof Date)).toBe(true);
    expect(event.representativeArticleId).toBe(article.id);
    expect(event.developingArticleId).toBe(article.id);

    await Article.update(
      { status: 'unread', readAt: null },
      { where: { id: [article.id, ...siblingArticles.map(item => item.id)] } }
    );
    await article.update({ status: 'read', readAt: new Date() });

    const selectionResponse = await request(app)
      .post('/api/articles/markasread')
      .set('Authorization', authHeaderFor(owner))
      .send({
        grouping: 'event',
        snapshotArticleIds: [article.id]
      });

    await Promise.all([article.reload(), ...siblingArticles.map(item => item.reload())]);

    expect(selectionResponse.status).toBe(200);
    expect(selectionResponse.body.expandedEventCount).toBe(1);
    expect([article, ...siblingArticles].map(item => item.status)).toEqual([
      'read',
      'read',
      'read'
    ]);
  });

  // Verifies a final list snapshot cannot be broadened by a new live unread search.
  it('treats snapshot article IDs as the complete mark-as-read scope', async () => {
    const owner = await createUser(uniqueName('snapshot-read-owner'));
    const { article, feed } = await createArticleFor(owner);
    const excludedArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/excluded-from-snapshot`,
      title: `${owner.username} excluded from snapshot`,
      publishedAt: new Date('2026-05-01T12:00:00Z')
    });

    const response = await request(app)
      .post('/api/articles/markasread')
      .set('Authorization', authHeaderFor(owner))
      .send({
        grouping: 'none',
        snapshotArticleIds: [article.id]
      });

    await Promise.all([article.reload(), excludedArticle.reload()]);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ updatedCount: 1, matchedCount: 1 });
    expect(article.status).toBe('read');
    expect(excludedArticle.status).toBe('unread');
    expect(excludedArticle.readAt).toBeNull();

    const emptySnapshotResponse = await request(app)
      .post('/api/articles/markasread')
      .set('Authorization', authHeaderFor(owner))
      .send({ grouping: 'none', snapshotArticleIds: [] });

    await excludedArticle.reload();

    expect(emptySnapshotResponse.status).toBe(200);
    expect(emptySnapshotResponse.body).toMatchObject({
      updatedCount: 0,
      matchedCount: 0
    });
    expect(excludedArticle.status).toBe('unread');
  });

  it('clears readAt when an article is marked unread', async () => {
    const owner = await createUser(uniqueName('mark-unread-owner'));
    const { article } = await createArticleFor(owner);
    await article.update({
      status: 'read',
      readAt: new Date('2026-05-01T12:00:00Z')
    });

    const response = await request(app)
      .post(`/api/articles/marktounread/${article.id}`)
      .set('Authorization', authHeaderFor(owner));

    await article.reload();

    expect(response.status).toBe(200);
    expect(article.status).toBe('unread');
    expect(article.readAt).toBeNull();
  });

  // Verifies marking an unavailable article unread returns the helper's not-found response.
  it('returns not found when marking an unavailable article unread', async () => {
    const owner = await createUser(uniqueName('missing-unread-owner'));

    const response = await request(app)
      .post('/api/articles/marktounread/2147483647')
      .set('Authorization', authHeaderFor(owner));

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ message: 'Article not found' });
  });

  // Verifies article-list first-page hydration returns the requested article details.
  it('hydrates the first article page when requested', async () => {
    const owner = await createUser(uniqueName('first-page-owner'));
    const { article } = await createArticleFor(owner);

    const response = await request(app)
      .get('/api/articles')
      .query({
        status: 'unread',
        categoryId: '%',
        feedId: '%',
        includeFirstPage: true,
        viewMode: 'headlines'
      })
      .set('Authorization', authHeaderFor(owner));

    expect(response.status).toBe(200);
    expect(response.body.itemIds).toContain(article.id);
    expect(response.body.firstPage).toHaveLength(1);
    expect(response.body.firstPage[0]).toMatchObject({
      id: article.id,
      title: article.title,
      contentText: 'Article body'
    });
  });

  // Verifies malformed duplicate identifiers fail before a database lookup.
  it('rejects a malformed duplicate article identifier', async () => {
    const owner = await createUser(uniqueName('duplicate-validation-owner'));

    const response = await request(app)
      .get('/api/articles/duplicates/not-a-number')
      .set('Authorization', authHeaderFor(owner));

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'articleId is required' });
  });

  // Verifies explicit read requests report when no selected article remains unread.
  it('returns an empty result when selected articles are already read', async () => {
    const owner = await createUser(uniqueName('already-read-owner'));
    const { article } = await createArticleFor(owner);
    await article.update({ status: 'read', readAt: new Date() });

    const response = await request(app)
      .post('/api/articles/markasread')
      .set('Authorization', authHeaderFor(owner))
      .send({ articleIds: [article.id] });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      message: 'No unread articles to mark as read',
      articles: []
    });
  });

  // Verifies query-based bulk reads update matching canonical articles only.
  it('marks search-matched articles as read without explicit identifiers', async () => {
    const owner = await createUser(uniqueName('search-read-owner'));
    const { article, feed } = await createArticleFor(owner);
    const secondArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/second-search-result`,
      title: `${owner.username} second search result`,
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });
    const filteredArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      filteredInd: true,
      url: `https://example.com/${owner.username}/filtered-search-result`,
      title: `${owner.username} filtered search result`,
      publishedAt: new Date('2026-05-01T12:00:00Z')
    });

    const findAllSpy = vi.spyOn(Article, 'findAll');
    const response = await request(app)
      .post('/api/articles/markasread')
      .set('Authorization', authHeaderFor(owner))
      .send({ grouping: 'none', scope: 'matching', sort: 'desc' });

    await Promise.all([article.reload(), secondArticle.reload(), filteredArticle.reload()]);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      message: 'Articles marked as read',
      updatedCount: 2,
      matchedCount: 2,
      expandedEventCount: 0
    });
    expect([article.status, secondArticle.status]).toEqual(['read', 'read']);
    expect(filteredArticle.status).toBe('unread');
    expect(findAllSpy.mock.calls.some(([options]) => options?.limit === 101)).toBe(true);
    findAllSpy.mockRestore();
  });

  it('marks every unread article in a recommended Smart Folder expression', async () => {
    const owner = await createUser(uniqueName('smart-folder-read-owner'));
    const { article, feed } = await createArticleFor(owner);
    await article.update({ title: 'Windows 11 first matching article' });
    const secondArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/windows-11-second`,
      title: 'Windows 11 second matching article',
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });
    const excludedArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/windows-10-excluded`,
      title: 'Windows 10 excluded article',
      publishedAt: new Date('2026-05-01T12:00:00Z')
    });

    const response = await request(app)
      .post('/api/articles/markasread')
      .set('Authorization', authHeaderFor(owner))
      .send({
        scope: 'matching',
        smartFolderId: 20,
        search: 'unread:true title:"Windows 11" sort:recommended limit:50',
        grouping: 'none',
        sort: 'desc'
      });

    await Promise.all([article.reload(), secondArticle.reload(), excludedArticle.reload()]);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ updatedCount: 2, matchedCount: 2 });
    expect([article.status, secondArticle.status]).toEqual(['read', 'read']);
    expect(excludedArticle.status).toBe('unread');
  });

  // Verifies an empty query-based bulk read returns stable zero counts.
  it('returns zero counts when a bulk read query has no matches', async () => {
    const owner = await createUser(uniqueName('empty-search-read-owner'));

    const response = await request(app)
      .post('/api/articles/markasread')
      .set('Authorization', authHeaderFor(owner))
      .send({ grouping: 'none' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      message: 'No unread articles to mark as read',
      updatedCount: 0,
      matchedCount: 0,
      expandedEventCount: 0
    });
  });

  // Verifies batch click tracking updates owned canonical articles and reports their counts.
  it('increments click counts for a batch of owned articles', async () => {
    const owner = await createUser(uniqueName('batch-click-owner'));
    const { article, feed } = await createArticleFor(owner);
    const secondArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      openedOriginalCount: 4,
      url: `https://example.com/${owner.username}/second-click`,
      title: `${owner.username} second click`,
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });

    const response = await request(app)
      .post('/api/articles/mark-opened-original')
      .set('Authorization', authHeaderFor(owner))
      .send({ articleIds: [article.id, secondArticle.id] });

    await Promise.all([article.reload(), secondArticle.reload()]);

    expect(response.status).toBe(200);
    expect(response.body.articles).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: article.id, openedOriginalCount: 1 }),
      expect.objectContaining({ id: secondArticle.id, openedOriginalCount: 5 })
    ]));
    expect(response.body.articles).toHaveLength(2);
    expect([article.openedOriginalCount, secondArticle.openedOriginalCount]).toEqual([1, 5]);
  });

  it('preserves concurrent batch click increments', async () => {
    const owner = await createUser(uniqueName('concurrent-batch-click-owner'));
    const { article, feed } = await createArticleFor(owner);
    const secondArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/concurrent-second-click`,
      title: `${owner.username} concurrent second click`,
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });
    const authorization = authHeaderFor(owner);
    const articleIds = [article.id, secondArticle.id];

    const responses = await Promise.all([
      request(app)
        .post('/api/articles/mark-opened-original')
        .set('Authorization', authorization)
        .send({ articleIds }),
      request(app)
        .post('/api/articles/mark-opened-original')
        .set('Authorization', authorization)
        .send({ articleIds })
    ]);

    await Promise.all([article.reload(), secondArticle.reload()]);

    expect(responses.map(response => response.status)).toEqual([200, 200]);
    expect([article.openedOriginalCount, secondArticle.openedOriginalCount]).toEqual([2, 2]);
  });

  // Verifies click tracking validates an otherwise empty batch request.
  it('requires an article identifier for click tracking', async () => {
    const owner = await createUser(uniqueName('click-validation-owner'));

    const response = await request(app)
      .post('/api/articles/mark-opened-original')
      .set('Authorization', authHeaderFor(owner))
      .send({});

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'articleId is required' });
  });

  // Verifies negative feedback is persisted only for an owned article.
  it('marks an owned article as not interested and rejects foreign ownership', async () => {
    const owner = await createUser(uniqueName('not-interested-owner'));
    const foreignUser = await createUser(uniqueName('not-interested-foreign'));
    const { article } = await createArticleFor(owner);

    const successResponse = await request(app)
      .post(`/api/articles/marknotinterested/${article.id}`)
      .set('Authorization', authHeaderFor(owner));
    const foreignResponse = await request(app)
      .post(`/api/articles/marknotinterested/${article.id}`)
      .set('Authorization', authHeaderFor(foreignUser));

    await article.reload();

    expect(successResponse.status).toBe(200);
    expect(successResponse.body).toMatchObject({ articleId: String(article.id) });
    expect(foreignResponse.status).toBe(404);
    expect(article.negativeInd).toBe(1);
  });

  // Verifies article details reject requests that omit their identifier list.
  it('requires article identifiers for batch details', async () => {
    const owner = await createUser(uniqueName('details-validation-owner'));

    const response = await request(app)
      .post('/api/articles/details')
      .set('Authorization', authHeaderFor(owner))
      .send({});

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ message: 'articleIds is not set' });
  });

  // Verifies saved actions cover validation, batch updates, and single-article clearing.
  it('validates and updates saved state for batch and single requests', async () => {
    const owner = await createUser(uniqueName('saved-owner'));
    const { article, feed } = await createArticleFor(owner);
    const secondArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      url: `https://example.com/${owner.username}/second-saved`,
      title: `${owner.username} second saved`,
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });

    const missingUpdateResponse = await request(app)
      .post('/api/articles/mark-saved')
      .set('Authorization', authHeaderFor(owner))
      .send({ articleIds: [article.id] });
    const missingIdsResponse = await request(app)
      .post('/api/articles/mark-saved')
      .set('Authorization', authHeaderFor(owner))
      .send({ update: 'mark' });
    const batchResponse = await request(app)
      .post('/api/articles/mark-saved')
      .set('Authorization', authHeaderFor(owner))
      .send({ update: 'mark', articleIds: `${article.id},${secondArticle.id}` });
    const singleResponse = await request(app)
      .post(`/api/articles/mark-saved/${article.id}`)
      .set('Authorization', authHeaderFor(owner))
      .send({ update: 'unmark' });

    await Promise.all([article.reload(), secondArticle.reload()]);

    expect(missingUpdateResponse.status).toBe(400);
    expect(missingIdsResponse.status).toBe(400);
    expect(batchResponse.status).toBe(200);
    expect(singleResponse.status).toBe(200);
    expect(article.savedInd).toBe(0);
    expect(secondArticle.savedInd).toBe(1);
  });

  // Verifies saved updates distinguish missing batches and unavailable single articles.
  it('returns not found for unavailable saved targets', async () => {
    const owner = await createUser(uniqueName('missing-saved-owner'));

    const batchResponse = await request(app)
      .post('/api/articles/mark-saved')
      .set('Authorization', authHeaderFor(owner))
      .send({ update: 'mark', articleIds: ['2147483647'] });
    const singleResponse = await request(app)
      .post('/api/articles/mark-saved/2147483647')
      .set('Authorization', authHeaderFor(owner))
      .send({ update: 'mark' });

    expect(batchResponse.status).toBe(404);
    expect(batchResponse.body).toEqual({ message: 'Articles not found' });
    expect(singleResponse.status).toBe(404);
    expect(singleResponse.body).toEqual({ message: 'Article not found' });
  });

  // Verifies database failures are translated into stable mutation API errors.
  it('handles article mutation database failures', async () => {
    const owner = await createUser(uniqueName('mutation-error-owner'));
    const authorization = authHeaderFor(owner);

    vi.spyOn(Article, 'findOne').mockRejectedValueOnce(new Error('seen lookup failed'));
    const seenResponse = await request(app)
      .post('/api/articles/markasseen/1')
      .set('Authorization', authorization)
      .send({});

    vi.spyOn(Article, 'findOne').mockRejectedValueOnce(new Error('unread lookup failed'));
    const unreadResponse = await request(app)
      .post('/api/articles/marktounread/1')
      .set('Authorization', authorization);

    vi.spyOn(Article, 'findOne').mockRejectedValueOnce(new Error('saved lookup failed'));
    const savedResponse = await request(app)
      .post('/api/articles/mark-saved/1')
      .set('Authorization', authorization)
      .send({ update: 'mark' });

    expect(seenResponse.status).toBe(500);
    expect(seenResponse.body).toEqual({ error: 'Unable to mark article as read' });
    expect(unreadResponse.status).toBe(400);
    expect(unreadResponse.body).toEqual({ message: 'Error updating article' });
    expect(savedResponse.status).toBe(500);
    expect(savedResponse.body).toEqual({ error: 'Unable to update article saved status' });
  });

  // Verifies synchronous request failures reach the remaining controller catch handler.
  it('handles malformed mutation request state', async () => {
    const requestWithBrokenUserData = {};
    Object.defineProperty(requestWithBrokenUserData, 'userData', {
      get: () => {
        throw new Error('invalid request state');
      }
    });
    const response = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis()
    };

    await articleController.articleMarkToUnread(requestWithBrokenUserData, response);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({ error: 'Unable to mark article as unread' });
  });

  it('completes mark-all-read requests when persistence fails', async () => {
    const owner = await createUser(uniqueName('mark-all-failure-owner'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(Article, 'update').mockRejectedValueOnce(new Error('update failed'));

    const response = await request(app)
      .post('/api/articles/markallasread')
      .set('Authorization', authHeaderFor(owner));

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: 'Unable to mark all articles as read'
    });
    expect(errorSpy).toHaveBeenCalledWith(
      'Error in articleMarkAllAsRead:',
      expect.any(Error)
    );
  });

  // Verifies mark-all-read remains user scoped and ignores filtered articles.
  it('marks all owned canonical articles as read', async () => {
    const owner = await createUser(uniqueName('mark-all-owner'));
    const foreignUser = await createUser(uniqueName('mark-all-foreign'));
    const { article, feed } = await createArticleFor(owner);
    const { article: foreignArticle } = await createArticleFor(foreignUser);
    const filteredArticle = await Article.create({
      userId: owner.id,
      feedId: feed.id,
      status: 'unread',
      filteredInd: true,
      url: `https://example.com/${owner.username}/filtered-mark-all`,
      title: `${owner.username} filtered mark all`,
      publishedAt: new Date('2026-05-01T11:00:00Z')
    });

    const response = await request(app)
      .post('/api/articles/markallasread')
      .set('Authorization', authHeaderFor(owner));

    await Promise.all([article.reload(), foreignArticle.reload(), filteredArticle.reload()]);

    expect(response.status).toBe(200);
    expect(response.body).toBe('marked all as read');
    expect(article.status).toBe('read');
    expect(article.readAt).toBeInstanceOf(Date);
    expect(foreignArticle.status).toBe('unread');
    expect(filteredArticle.status).toBe('unread');
  });

  // Verifies every mutating and detail controller rejects a valid token without tenant identity.
  it('rejects article operations when the token has no user identifier', async () => {
    const tokenWithoutUserId = jwt.sign(
      { username: uniqueName('missing-user-id') },
      getJwtSecret()
    );
    const authorization = `Bearer ${tokenWithoutUserId}`;
    const operations = [
      ['get', '/api/articles/briefing', undefined],
      ['get', '/api/articles/duplicates/1', undefined],
      ['get', '/api/articles/1', undefined],
      ['post', '/api/articles/markasread', {}],
      ['post', '/api/articles/mark-opened-original', {}],
      ['post', '/api/articles/marknotinterested/1', {}],
      ['post', '/api/articles/markmorelikethis/1', {}],
      ['post', '/api/articles/details', { articleIds: '1' }],
      ['post', '/api/articles/markasseen/1', {}],
      ['post', '/api/articles/marktounread/1', {}],
      ['post', '/api/articles/mark-saved/1', { update: 'mark' }],
      ['post', '/api/articles/markallasread', {}]
    ];

    for (const [method, path, body] of operations) {
      let operation = request(app)[method](path).set('Authorization', authorization);
      if (body !== undefined) operation = operation.send(body);
      const response = await operation;

      expect(response.status, `${method.toUpperCase()} ${path}`).toBe(401);
      expect(response.body, `${method.toUpperCase()} ${path}`).toEqual({
        error: 'Unauthorized: missing userId'
      });
    }
  });
});
