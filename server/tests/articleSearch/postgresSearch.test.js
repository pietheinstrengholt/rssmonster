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

  it('intersects Category expressions with Feed scope, visibility and folder counts', async () => {
    const { userId, feedId } = owner;
    const { categoryId } = await db.Feed.findByPk(feedId);
    const foreign = await db.Category.findOne({ where: { userId: { [db.Sequelize.Op.ne]: userId } } });
    const expression = `category:${categoryId} aurora`;
    expect((await search(expression, { pagination: { pageSize: 2 } })).page.itemIds).toEqual([third.id, second.id]);
    expect((await search(expression, { countOnly: true, smartFolderSearch: true, resolvedFeedIds: [feedId] })).articleCount).toBe(3);
    expect((await search(`category:${foreign.id}`, { feedId })).itemIds).toEqual([]);
    expect((await search(expression, { categoryId: foreign.id })).itemIds).toEqual([]);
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

  it('keeps distinct source totals across a capped cursor and returns zeros for empty searches', async () => {
    const { userId, feedId } = owner;
    const { categoryId } = await db.Feed.findByPk(feedId);
    const extra = await db.Feed.create({
      userId, categoryId, feedName: 'Second', url: 'https://second.test/feed'
    });
    await db.Article.bulkCreate([extra.id, feedId, feedId].map((id, i) => ({
      userId, feedId: id, title: `CursorTotals ${i}`, publishedAt: new Date(2026, 0, i + 1)
    })));
    const pagination = { pageSize: 1 };
    const expression = 'CursorTotals limit:2';
    const firstPage = await search(expression, { pagination });
    expect(firstPage).toMatchObject({ totalCount: 2, sourceCount: 2, page: { hasMore: true } });
    const next = await search(expression, { pagination: { ...pagination, cursor: firstPage.page.nextCursor } });
    expect(next).toMatchObject({ totalCount: 2, sourceCount: 2, page: { hasMore: false } });
    expect(await search('absentkeyword', { pagination })).toMatchObject({ totalCount: 0, sourceCount: 0 });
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

it('ranks each Article once using only rule Tags owned by the reader', async () => {
  const owner = await reader('ranking-owner');
  const other = await reader('ranking-neighbor');
  const publishedAt = new Date();
  const [boosted, ordinary] = await db.Article.bulkCreate([
    { ...owner, title: 'Boosted', publishedAt },
    { ...owner, title: 'Ordinary', publishedAt },
    { ...other, title: 'Private', publishedAt }
  ]);
  await db.Tag.bulkCreate([
    { userId: owner.userId, articleId: boosted.id, name: 'one', tagType: 'rule' },
    { userId: owner.userId, articleId: boosted.id, name: 'two', tagType: 'rule' },
    { userId: owner.userId, articleId: ordinary.id, name: 'regular' },
    { userId: other.userId, articleId: ordinary.id, name: 'foreign', tagType: 'rule' }
  ]);

  const result = await searchArticles({ userId: owner.userId, status: '%', sort: 'recommended' });
  expect(result.itemIds).toEqual([boosted.id, ordinary.id]);
});
