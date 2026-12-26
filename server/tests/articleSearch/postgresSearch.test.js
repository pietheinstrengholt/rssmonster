import { beforeAll, describe, expect, it } from 'vitest';
import db from '../../models/index.js';
import { searchArticles } from '../../services/articleSearch/articleSearch.service.js';

const reader = async username => {
  const { id: userId } = await db.User.create({ username });
  const { id: categoryId } = await db.Category.create({ userId, name: 'Search' });
  const { id: feedId } = await db.Feed.create({
    userId, categoryId, feedName: username, url: `https://${username}.test/feed`
  });
  return { userId, feedId };
};

describe('PostgreSQL Article search', () => {
  let owner, first, second, third;
  const search = (expression, options) => searchArticles({
    userId: owner.userId, status: '%', sort: 'desc', search: expression, ...options
  });

  beforeAll(async () => {
    owner = await reader('search-owner');
    const other = await reader('search-neighbor');
    const shared = { ...owner, title: 'Café C++', contentText: 'Aurora light', publishedAt: new Date() };
    [first, second, third] = await db.Article.bulkCreate([
      { ...shared, title: 'Café C++ daily', contentText: 'Preaurora light 東京', savedInd: 1 },
      { ...shared, contentText: 'Aurora bright light', contentOriginal: '<div class="publisheronly"></div>' },
      { ...shared, title: 'Aurora light', contentText: null },
      { ...shared, filteredInd: true },
      { ...shared, ...other }
    ]);
    await db.Article.create({ ...shared, duplicateOfArticleId: first.id });
    const event = await db.Event.create({
      userId: owner.userId, representativeArticleId: second.id, articleCount: 2
    });
    await db.Article.update({ eventId: event.id }, { where: { id: [first.id, second.id] } });
  });

  it('preserves substrings, short words, accents, punctuation and visible text', async () => {
    for (const [expression, ids] of [
      ['aurora', [third.id, second.id, first.id]],
      ['"Aurora light"', [third.id, first.id]],
      ['title:"CAFÉ C++" bright 東京', [second.id, first.id]],
      ['title:cafe', []],
      ['C++ 東京', [first.id]],
      ['AI', [first.id]],
      ['publisheronly', []],
      ['aurora saved:false', [third.id, second.id]],
      ['aurora grouping:event', [third.id, second.id]]
    ]) {
      expect((await search(expression)).itemIds, expression).toEqual(ids);
    }
  });

  it('keeps publication ties stable across cursor pages', async () => {
    const { page, totalCount } = await search('aurora', { pagination: { pageSize: 2 } });
    expect(totalCount).toBe(3);
    expect(page.itemIds).toEqual([third.id, second.id]);
    const next = await search('aurora', { pagination: { pageSize: 2, cursor: page.nextCursor } });
    expect(next.page.itemIds).toEqual([first.id]);
    expect(next.page.hasMore).toBe(false);
  });

  it('replays the Phase 0 descending unread Report page', async () => {
    const published = Date.now();
    const reports = await db.Article.bulkCreate(Array.from({ length: 21 }, (_, i) => ({
      ...owner, title: `Report ${i}`, status: 'unread', publishedAt: new Date(published - i * 60000)
    })));
    const { page } = await search('title:Report unread:true', { pagination: { pageSize: 20 } });
    expect(page.itemIds).toEqual(reports.slice(0, 20).map(row => row.id));
    expect(page.hasMore).toBe(true);
  });

  it('removes stale title and body matches on revision', async () => {
    const article = await db.Article.create({
      ...owner, title: 'Winterstorm', contentText: 'Snowfall', publishedAt: new Date()
    });
    expect((await search('winterstorm snowfall')).itemIds).toEqual([article.id]);
    await article.update({ title: 'Springtime', contentText: 'Rainfall' });
    expect((await search('winterstorm')).itemIds).toEqual([]);
    expect((await search('snowfall')).itemIds).toEqual([]);
    expect((await search('springtime rainfall')).itemIds).toEqual([article.id]);
  });
});
