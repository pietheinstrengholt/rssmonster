import { afterEach, describe, expect, it, vi } from 'vitest';
import db from '../../models/index.js';
import { embedArticles } from '../../services/articles/embedArticles.js';
import * as embeddings from '../../services/embeddings/embeddingService.js';
import {
  DUPLICATE_ARTICLE_STATUS,
  findCanonicalDuplicateForArticle,
  markArticleAsDuplicate,
  markDuplicateArticlesForUser,
  repairDuplicateCounts
} from '../../services/duplicates/articleDuplicates.js';

describe('articleDuplicates', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reuses unchanged vectors and reloads a replacement before comparing candidates', async () => {
    const { id: userId } = await db.User.create({ username: 'duplicate-cache' });
    const category = await db.Category.create({ userId, name: 'News' });
    const feed = await db.Feed.create({ userId, categoryId: category.id, feedName: 'News', url: 'https://example.com/feed' });
    const [first, second] = await db.Article.bulkCreate([1, 2].map(index => ({
      userId, feedId: feed.id, title: 'A sufficiently long news headline for an Article embedding with index ' + index,
      url: 'https://example.com/' + index
    })));
    const vectorCache = new Map();
    vi.spyOn(embeddings, 'getEmbeddingInfo').mockResolvedValue({ supportsIndependentInputs: true, maxBatchSize: 8 });
    vi.spyOn(embeddings, 'embedTexts').mockResolvedValue({ model: 'test-model', embeddings: [[1, 0], [0, 1]] });
    const query = vi.spyOn(db.sequelize, 'query');
    await embedArticles(userId, { vectorCache });
    expect(query.mock.calls.filter(([sql]) => typeof sql === 'string' && /UPDATE articles AS a/.test(sql))).toHaveLength(1);
    expect((await db.Article.findByPk(second.id)).articleVector).toEqual([0, 1]);
    expect(vectorCache.size).toBe(2);
    const original = vectorCache.get(first.id).vector;
    expect((await markDuplicateArticlesForUser(userId, { vectorCache })).duplicates).toEqual([]);
    expect(vectorCache.get(first.id).vector).toBe(original);
    const reused = vectorCache.get(second.id).vector;
    await first.update({ articleVector: [0, 1] });
    const result = await markDuplicateArticlesForUser(userId, { vectorCache });
    expect(vectorCache.get(second.id).vector).toBe(reused);
    expect(result.duplicates).toEqual([{ articleId: second.id, duplicateOfArticleId: first.id, similarity: 1 }]);
  });

  it('refills the candidate limit after a prior match and never links to another duplicate', async () => {
    const user = await db.User.create({ username: 'duplicate-batch' });
    const userId = user.id;
    const category = await db.Category.create({ userId, name: 'News' });
    const feed = await db.Feed.create({ userId, categoryId: category.id, feedName: 'News', url: 'https://example.com/feed' });
    const [canonical, other, first, second] = await db.Article.bulkCreate(
      [[1, 0], [0, 1], [1, 0], [1, 0]].map((articleVector, index) => ({
        userId, feedId: feed.id, title: 'News ' + index, url: 'https://example.com/' + index,
        articleVector, embedding_model: 'test-model', publishedAt: new Date('2026-03-01')
      }))
    );
    const query = vi.spyOn(db.sequelize, 'query');
    const result = await markDuplicateArticlesForUser(userId, { afterId: other.id, limit: 2 });
    expect(query.mock.calls.filter(([sql]) => typeof sql === 'string' && sql.includes('LATERAL'))).toHaveLength(1);
    expect(result.duplicates).toEqual([first, second].map(row => ({
      articleId: row.id, duplicateOfArticleId: canonical.id, similarity: 1
    })));
    expect((await canonical.reload()).duplicateCount).toBe(2);
  });

  it('rejects articles without an id or usable vector before querying candidates', async () => {
    const findAll = vi.spyOn(db.Article, 'findAll');

    await expect(findCanonicalDuplicateForArticle(null)).resolves.toBeNull();
    await expect(findCanonicalDuplicateForArticle({ id: 1, articleVector: [] })).resolves.toBeNull();
    expect(findAll).not.toHaveBeenCalled();
  });

  it('returns the strongest candidate at or above the requested threshold', async () => {
    vi.spyOn(db.Article, 'findAll').mockResolvedValue([
      { id: 1, embedding_model: 'test-model', articleVector: [0.8, 0.2] },
      { id: 2, embedding_model: 'test-model', articleVector: [1, 0] },
      { id: 3, embedding_model: 'test-model', articleVector: [0, 1] }
    ]);

    const result = await findCanonicalDuplicateForArticle({
      id: 4,
      userId: 9,
      embedding_model: 'test-model', articleVector: [1, 0]
    }, {
      threshold: 0.9,
      limit: 12
    });

    expect(result).toEqual({
      article: { id: 2, articleVector: [1, 0], embedding_model: 'test-model' },
      similarity: 1
    });
    expect(db.Article.findAll).toHaveBeenCalledWith(expect.objectContaining({
      limit: 12
    }));
  });

  it('rejects invalid and self-referential duplicate assignments', async () => {
    await expect(markArticleAsDuplicate(null, 1)).resolves.toBeNull();
    await expect(markArticleAsDuplicate({ id: 1 }, 1)).resolves.toBeNull();
  });

  it('returns an article that already has the requested duplicate state', async () => {
    const article = {
      id: 2,
      duplicateOfArticleId: 1,
      status: DUPLICATE_ARTICLE_STATUS
    };

    await expect(markArticleAsDuplicate(article, 1)).resolves.toBe(article);
  });

  it('updates a plain article record and resolves its canonical counter by id', async () => {
    const canonicalArticle = { increment: vi.fn().mockResolvedValue(undefined) };
    vi.spyOn(db.Article, 'findByPk').mockResolvedValue(canonicalArticle);
    const update = vi.spyOn(db.Article, 'update').mockResolvedValue([1]);
    const article = {
      id: 2,
      eventId: 8,
      interestScore: 0.8
    };

    const result = await markArticleAsDuplicate(article, 1, {
      transaction: { id: 'transaction' }
    });

    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      duplicateOfArticleId: 1,
      status: DUPLICATE_ARTICLE_STATUS,
      eventId: null,
      interestScore: 0
    }), expect.objectContaining({
      where: { id: 2 }
    }));
    expect(canonicalArticle.increment).toHaveBeenCalledWith('duplicateCount', expect.objectContaining({
      by: 1
    }));
    expect(result).toMatchObject({
      id: 2,
      duplicateOfArticleId: 1,
      status: DUPLICATE_ARTICLE_STATUS
    });
  });

  it('returns null when the canonical article cannot be resolved', async () => {
    vi.spyOn(db.Article, 'findByPk').mockResolvedValue(null);

    await expect(markArticleAsDuplicate({ id: 2 }, 1)).resolves.toBeNull();
  });

  it('returns the affected row count reported by the duplicate counter repair query', async () => {
    const query = vi.spyOn(db.sequelize, 'query')
      .mockResolvedValueOnce([undefined, { affectedRows: 4 }])
      .mockResolvedValueOnce([{ changedRows: 3 }, undefined])
      .mockResolvedValueOnce([undefined, undefined]);

    await expect(repairDuplicateCounts({ transaction: { id: 'transaction' } })).resolves.toBe(4);
    await expect(repairDuplicateCounts()).resolves.toBe(3);
    await expect(repairDuplicateCounts()).resolves.toBe(0);
    expect(query).toHaveBeenCalledTimes(3);
  });
  it.each([null, '', 'other-model'])('rejects incompatible duplicates at a negative threshold: %s', model => {
    vi.spyOn(db.Article, 'findAll').mockResolvedValue([{ id: 1, articleVector: [1, 0], embedding_model: model }]);
    return expect(findCanonicalDuplicateForArticle({ id: 2, userId: 9, articleVector: [1, 0], embedding_model: 'test-model' }, { threshold: -1 }))
      .resolves.toBeNull();
  });

  it('does not query semantic duplicates for an unknown source model', async () => {
    const query = vi.spyOn(db.Article, 'findAll');
    await expect(findCanonicalDuplicateForArticle({ id: 2, articleVector: [1, 0], embedding_model: null })).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

});
