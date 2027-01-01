import { describe, expect, it } from 'vitest';
import db from '../../models/index.js';
import { getArticles } from '../../controllers/article.js';

describe('ranked Article pages', () => {
  it('reuses unchanged rankings, invalidates updated inputs and scopes stable continuations', async () => {
    const { id: userId } = await db.User.create({ username: 'ranked-reader' });
    const { id: categoryId } = await db.Category.create({ userId, name: 'Test' });
    const { id: feedId } = await db.Feed.create({
      userId, categoryId, feedName: 'Test', url: 'https://ranked.test/feed'
    });
    await db.Article.bulkCreate(Array.from({ length: 5 }, (_, i) => ({
      userId, feedId, title: String(i), publishedAt: new Date(), status: 'unread'
    })));
    const cache = new Map();
    const app = { locals: { rankedArticles: cache } };
    async function read(params = {}, status = 200, owner = userId) {
      const query = {
        categoryId: '%', feedId: '%', sort: 'recommended', status: 'unread', persistSettings: 'false',
        pagination: 'ranked', publishedAfter: '2000-01-01T00:00:00Z', pageSize: '2', projection: 'headlines', ...params
      };
      let body;
      let code;
      await getArticles({ app, query, userData: { userId: owner } }, {
        status(value) { code = value; return this; },
        json(value) { body = value; }
      });
      expect(code).toBe(status);
      return body;
    }
    const legacy = await read({ pagination: undefined });
    const first = await read();
    expect(first.itemIds).toBeUndefined();
    expect(first.totalCount).toBe(5);
    expect(first.page.articles.map(a => a.id)).toEqual(legacy.itemIds.slice(0, 2));
    const cursor = first.page.nextCursor;
    expect((await read()).page.nextCursor).toBe(cursor);
    expect(cache.size).toBe(1);
    await read({ cursor }, 403, userId + 1);
    await read({ cursor, sort: 'quality' }, 409);
    await db.Article.update({ status: 'read' }, { where: { userId, id: first.page.itemIds[0] } });
    expect((await read()).totalCount).toBe(4);
    const second = await read({ cursor });
    expect(second.page.itemIds).toEqual(legacy.itemIds.slice(2, 4));
    const last = await read({ cursor: second.page.nextCursor });
    expect(last.page).toMatchObject({ itemIds: legacy.itemIds.slice(4), hasMore: false, nextCursor: null });
    await db.Article.update({ filteredInd: true }, { where: { userId, id: second.page.itemIds[0] } });
    expect((await read({ cursor })).page.articles).toHaveLength(1);
    cache.clear();
    expect((await read({ cursor }, 410)).error.restartRequired).toBe(true);
  });
});
