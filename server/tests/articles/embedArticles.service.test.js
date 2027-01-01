import { Op } from 'sequelize';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({
  articleFindAll: vi.fn(),
  embedArticleBatch: vi.fn()
}));

vi.mock('../../models/index.js', async importOriginal => ({
  default: {
    ...(await importOriginal()).default,
    Article: {
      findAll: mocked.articleFindAll
    },
    Feed: {
      name: 'Feed'
    }
  }
}));

vi.mock('../../services/articles/embedArticle.js', () => ({
  embedArticleBatch: mocked.embedArticleBatch
}));

describe('embedArticles', () => {
  beforeEach(() => {
    mocked.articleFindAll.mockReset();
    mocked.embedArticleBatch.mockReset();
    vi.stubEnv('SKIP_ARTICLE_EMBEDDINGS', 'false');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('returns without scanning or calling inference when embeddings are skipped', async () => {
    vi.stubEnv('SKIP_ARTICLE_EMBEDDINGS', 'true');

    const { embedArticles } = await import('../../services/articles/embedArticles.js');
    await expect(embedArticles(42)).resolves.toEqual({
      userId: 42,
      scannedCount: 0,
      reusedCount: 0,
      embeddedCount: 0,
      skippedCount: 0
    });
    expect(mocked.articleFindAll).not.toHaveBeenCalled();
    expect(mocked.embedArticleBatch).not.toHaveBeenCalled();
  });

  it('selects a newly created active article from a feed that allows embeddings', async () => {
    const article = {
      id: 7,
      title: 'Vector article',
      contentText: 'Enough content to be useful for embeddings'
    };

    mocked.articleFindAll
      .mockResolvedValueOnce([article])
      .mockResolvedValueOnce([]);
    mocked.embedArticleBatch.mockResolvedValue([{
      eventVector: [0.1, 0.2, 0.3],
      reused: false
    }]);

    const { embedArticles } = await import('../../services/articles/embedArticles.js');
    const summary = await embedArticles(42, { batchSize: 10 });

    expect(mocked.articleFindAll).toHaveBeenCalledWith(expect.objectContaining({
      attributes: expect.arrayContaining(['contentText']),
      where: expect.objectContaining({
        userId: 42,
        id: expect.any(Object),
        filteredInd: false,
        articleVector: { [Op.is]: null }
      }),
      include: [{
        model: expect.any(Object),
        attributes: [],
        required: true,
        where: {
          userId: { [Op.col]: 'articles.userId' }, generateEmbeddings: true
        }
      }]
    }));
    expect(mocked.embedArticleBatch).toHaveBeenCalledWith([article], { userId: 42, persist: true });
    expect(summary).toMatchObject({
      userId: 42,
      scannedCount: 1,
      embeddedCount: 1,
      skippedCount: 0
    });
  });

  it('can limit scans to articles created after a crawl boundary', async () => {
    const crawlStartedAt = new Date('2026-07-01T12:00:00.000Z');

    mocked.articleFindAll.mockResolvedValueOnce([]);

    const { embedArticles } = await import('../../services/articles/embedArticles.js');
    await embedArticles(42, {
      batchSize: 10,
      createdAtFrom: crawlStartedAt
    });

    const where = mocked.articleFindAll.mock.calls[0][0].where;
    expect(where).toMatchObject({
      userId: 42,
      filteredInd: false,
      articleVector: { [Op.is]: null },
      createdAt: { [Op.gte]: crawlStartedAt }
    });
  });

  it('excludes filtered articles from every embedding scan', async () => {
    mocked.articleFindAll.mockResolvedValueOnce([]);

    const { embedArticles } = await import('../../services/articles/embedArticles.js');
    await embedArticles(42, { batchSize: 10 });

    expect(mocked.articleFindAll.mock.calls[0][0].where.filteredInd).toBe(false);
  });

  it('does not use a recent update time as the post-crawl boundary', async () => {
    const crawlStartedAt = new Date('2026-07-01T12:00:00.000Z');
    mocked.articleFindAll.mockResolvedValueOnce([]);

    const { embedArticles } = await import('../../services/articles/embedArticles.js');
    await embedArticles(42, {
      batchSize: 10,
      createdAtFrom: crawlStartedAt
    });

    const where = mocked.articleFindAll.mock.calls[0][0].where;
    expect(where.createdAt).toEqual({ [Op.gte]: crawlStartedAt });
    expect(where).not.toHaveProperty('updatedAt');
  });

  it('keeps a revised article id inside the new-article and missing-vector scope', async () => {
    const crawlStartedAt = new Date('2026-07-01T12:00:00.000Z');
    mocked.articleFindAll.mockResolvedValueOnce([]);

    const { embedArticles } = await import('../../services/articles/embedArticles.js');
    await embedArticles(42, {
      batchSize: 10,
      createdAtFrom: crawlStartedAt,
      articleIds: [99, 99]
    });

    const where = mocked.articleFindAll.mock.calls[0][0].where;
    expect(where.createdAt).toEqual({ [Op.gte]: crawlStartedAt });
    expect(where.articleVector).toEqual({ [Op.is]: null });
    expect(where.id[Op.in]).toEqual([99]);
    expect(where.id[Op.gt]).toBe(0);
    expect(where[Op.or]).toBeUndefined();
  });

  it('can opt out of the recent-article guard for intentional historical backfills', async () => {
    mocked.articleFindAll.mockResolvedValueOnce([]);

    const { embedArticles } = await import('../../services/articles/embedArticles.js');
    await embedArticles(42, {
      batchSize: 10,
      maxAgeDays: null
    });

    expect(mocked.articleFindAll).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: 42,
        id: expect.any(Object),
        duplicateOfArticleId: expect.any(Object),
        articleVector: { [Op.is]: null }
      })
    }));
    expect(mocked.articleFindAll.mock.calls[0][0].where).not.toHaveProperty('createdAt');
  });

  // Counts provider skips and reused vectors independently across multiple batches.
  it('reports skipped and reused articles across stable batches', async () => {
    const skippedArticle = { id: 3 };
    const reusedArticle = { id: 8 };
    mocked.articleFindAll
      .mockResolvedValueOnce([skippedArticle, reusedArticle])
      .mockResolvedValueOnce([]);
    mocked.embedArticleBatch.mockResolvedValueOnce([null, { eventVector: [0.2], reused: true }]);

    const { embedArticles } = await import('../../services/articles/embedArticles.js');
    const summary = await embedArticles(42, { batchSize: 2 });

    expect(mocked.articleFindAll).toHaveBeenCalledTimes(2);
    expect(mocked.articleFindAll.mock.calls[1][0].where.id[Op.gt]).toBe(8);
    expect(summary).toEqual({
      userId: 42,
      scannedCount: 2,
      reusedCount: 1,
      embeddedCount: 0,
      skippedCount: 1
    });
  });

  // Disables the age guard when the configured maximum is non-positive.
  it.each([0, 'invalid'])(
    'omits the age boundary for maxAgeDays=%s',
    async maxAgeDays => {
      mocked.articleFindAll.mockResolvedValueOnce([]);

      const { embedArticles } = await import('../../services/articles/embedArticles.js');
      await embedArticles(42, { maxAgeDays });

      expect(mocked.articleFindAll.mock.calls[0][0].where).not.toHaveProperty('createdAt');
    }
  );
});
