import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import db from '../../models/index.js';
import { matchArticleDuplicate } from '../../services/crawl/identity/articleDuplicateMatcher.js';
import { findFeedTitleCandidates } from '../../services/crawl/identity/findExistingArticle.js';
import createArticleCacheLoader from '../../services/crawl/runtime/articleCacheLoader.js';
import updateArticle from '../../services/crawl/persistence/updateArticle.js';

const { Article, Category, Feed, User, sequelize } = db;

describe('Article identity and duplicate lookup boundaries', () => {
  const users = [];
  let feed, sibling, foreign, filtered, active;
  const title = 'A sufficiently long fallback title';
  const publishedAt = new Date('2026-07-14T00:00:00Z');
  const createFeed = async (user, name) => {
    const category = await Category.create({ userId: user.id, name });
    return Feed.create({ userId: user.id, categoryId: category.id, feedName: name, url: `https://test.example/${name}` });
  };
  const create = (owner, fields) => Article.create({
    userId: owner.userId, feedId: owner.id, title, publishedAt, status: 'unread', ...fields
  });

  beforeAll(async () => {
    for (const suffix of ['owner', 'other']) {
      users.push(await User.create({ username: `duplicate-${suffix}-${Date.now()}`, password: 'test-password' }));
    }
    feed = await createFeed(users[0], 'current');
    sibling = await createFeed(users[0], 'sibling');
    foreign = await createFeed(users[1], 'foreign');
    filtered = await create(feed, {
      url: 'https://test.example/filtered', filteredInd: true, contentTextHash: 'hidden', contentSourceHash: 'hidden-source'
    });
    active = await create(sibling, {
      url: 'https://test.example/sibling', contentTextHash: 'visible', contentSourceHash: 'original'
    });
    await create(foreign, { contentTextHash: 'foreign', contentSourceHash: 'foreign-source' });
  });

  afterAll(async () => {
    for (const user of users) await user.destroy();
  });

  const lookup = (values, cache) => matchArticleDuplicate({ userId: feed.userId, feedId: feed.id, ...values }, cache);

  it('limits visible and original content to active Articles of the same user', async () => {
    expect(await lookup({ contentTextHash: 'hidden', contentSourceHash: 'hidden-source' })).toBeNull();
    expect(await lookup({ contentTextHash: 'foreign', contentSourceHash: 'foreign-source' })).toBeNull();
    expect(await lookup({ contentSourceHash: 'original' })).toMatchObject({ matchedArticleId: active.id, scope: 'user' });
  });

  it('limits title fallback to active Articles in the same Feed and user', async () => {
    const identity = { feedId: feed.id, userId: feed.userId, title, publishedAt };
    expect(await findFeedTitleCandidates(identity, 7)).toEqual([]);
    expect(await findFeedTitleCandidates({ ...identity, feedId: foreign.id }, 7)).toEqual([]);
    expect(await findFeedTitleCandidates({ ...identity, feedId: sibling.id }, 7)).toMatchObject([{ id: active.id }]);
  });

  it('includes filtered URLs but excludes other Feeds and users', async () => {
    for (const field of ['normalizedUrlHash', 'urlHash']) {
      expect(await lookup({ [field]: filtered[field] })).toMatchObject({ matchedArticleId: filtered.id, reason: field });
      expect(await lookup({ [field]: active[field] })).toBeNull();
      expect(await lookup({ [field]: filtered[field], userId: foreign.userId })).toBeNull();
    }
  });

  it('keeps database content ahead of cached URLs and cache ahead of the same database key', async () => {
    const cache = { findByFeedNormalizedUrlHash: () => ({ id: 999 }) };
    const hashes = { normalizedUrlHash: filtered.normalizedUrlHash, urlHash: filtered.urlHash };
    expect(await lookup({ ...hashes, contentTextHash: 'visible' }, cache)).toMatchObject({ matchedArticleId: active.id });
    expect(await lookup({ ...hashes, contentTextHash: 'absent' }, cache)).toMatchObject({ matchedArticleId: 999 });
  });

  it('checks all four missing hashes in one statement', async () => {
    const queries = vi.spyOn(sequelize, 'query');
    try {
      expect(await lookup({ contentTextHash: 'x', contentSourceHash: 'y', normalizedUrlHash: 'z', urlHash: 'w' })).toBeNull();
      expect(queries).toHaveBeenCalledTimes(1);
    } finally {
      queries.mockRestore();
    }
  });

  it.each([null, new Date()])('checks complete IDs and URL suffixes with initial import date %s', async initialImportCompletedAt => {
    const owner = await createFeed(users[0], initialImportCompletedAt ? 'established' : 'initial');
    owner.initialImportCompletedAt = initialImportCompletedAt;
    const prefix = '😀'.repeat(255) + "publisher's :url $feedId";
    const stable = await create(owner, { externalId: prefix + '1', externalIdType: 'guid' });
    const link = 'https://test.example/story-92af41c7d8';
    const legacy = await create(owner, { externalId: '92af41c7d8', externalIdType: 'url-suffix-hash', url: link });
    const data = { externalIdType: 'guid', link, title };
    expect((await updateArticle(owner, { ...data, externalId: prefix + '1' })).article.id).toBe(stable.id);
    expect((await updateArticle(owner, { ...data, externalId: prefix + '2' })).article.id).toBe(legacy.id);
    const collision = { ...data, externalId: prefix + '3', link: 'https://other.example/story-92af41c7d8' };
    expect((await updateArticle(owner, collision)).matched).toBe(false);
  });

  it('reuses seeds for one Feed and sees changes when loading a new snapshot', async () => {
    const url = 'https://example.test/linked';
    const article = await create(sibling, { contentTextHash: 'recent', publishedAt: new Date() });
    await db.Hotlink.bulkCreate([feed, sibling, foreign].map(source => ({
      userId: source.userId, feedId: source.id, url
    })));
    const load = createArticleCacheLoader(feed);
    const first = await load();
    expect(await load()).toBe(first);
    expect(first.hotlinkCountCache.count(url, feed.id)).toBe(1);
    expect(first.duplicateCache.findByUserContentTextHash('recent')).toEqual({ id: article.id });
    await article.update({ filteredInd: true });
    await db.Hotlink.create({ userId: sibling.userId, feedId: sibling.id, url: url + '?utm_source=new' });
    const next = await createArticleCacheLoader(feed)();
    expect(next.hotlinkCountCache.count(url, feed.id)).toBe(2);
    expect(next.duplicateCache.findByUserContentTextHash('recent')).toBeNull();
  });

  it('prefers a stable ID over a legacy normalized URL in one statement', async () => {
    const link = 'https://test.example/legacy';
    const stable = await create(feed, { externalId: 'publisher', externalIdType: 'guid' });
    const legacy = await create(feed, { externalId: link, externalIdType: 'normalized-url', url: link });
    const queries = vi.spyOn(sequelize, 'query');
    try {
      const data = { externalId: 'publisher', externalIdType: 'guid', link, title };
      expect((await updateArticle(feed, data)).article.id).toBe(stable.id);
      expect((await updateArticle(feed, { ...data, externalId: 'replacement' })).article.id).toBe(legacy.id);
      expect(queries).toHaveBeenCalledTimes(2);
    } finally {
      queries.mockRestore();
    }
  });
});
