import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import db from '../../models/index.js';
import { parseFeedSource } from '../../services/feeds/feedsmith/parseFeed.js';
import processArticle from '../../services/crawl/orchestration/processArticle.js';
import createArticleDuplicateCache from '../../services/crawl/identity/articleDuplicateCache.js';
import { deletedEntries, rememberDeletedArticle } from '../../services/crawl/identity/deletedArticles.js';

const parseItems = items => parseFeedSource(`<rss version="2.0"><channel>
  <title>News</title>${items}</channel></rss>`).entries;

describe('Article duplicate suppression during ingestion', () => {
  let user;
  let feed;

  beforeEach(async () => {
    user = await db.User.create({ username: `ingestion-${Date.now()}`, password: 'test-password' });
    const category = await db.Category.create({ userId: user.id, name: 'News' });
    feed = await db.Feed.create({ userId: user.id, categoryId: category.id, feedName: 'News',
      url: 'https://news.example/feed.xml', applyAiAnalysis: false });
  });

  afterEach(async () => { await user.destroy(); });

  it('keeps distinct links with the same description label and preserves their text hashes', async () => {
    const entries = parseItems([1, 2, 3].map(id => `<item><title>Story ${id}</title>
      <link>https://news.example/story/${id}</link>
      <description><![CDATA[<a href="https://news.example/discuss/${id}">Comments</a>]]></description>
      </item>`).join(''));
    const cache = createArticleDuplicateCache();
    for (const [index, entry] of entries.entries()) {
      expect(await processArticle(feed, entry, [], index === 2 ? null : cache)).toMatchObject({ newArticles: 1 });
    }
    const rows = await db.Article.findAll({ where: { feedId: feed.id } });
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toMatchObject({ contentText: 'Comments', contentTextHash: expect.any(String) });
  });

  it('still suppresses matching descriptions and normalized Article links', async () => {
    const [original, copy, tracked] = parseItems(`
      <item><guid>first</guid><link>https://news.example/story</link>
        <description>The publisher posted a new release today.</description></item>
      <item><guid>second</guid><link>https://news.example/copy</link>
        <description>The publisher posted a new release today.</description></item>
      <item><guid>third</guid><link>https://news.example/story?utm_source=feed</link>
        <description>Another description for the same link.</description></item>`);
    expect(await processArticle(feed, original, [])).toMatchObject({ newArticles: 1 });
    for (const entry of [copy, tracked]) {
      expect(await processArticle(feed, entry, [])).toMatchObject({ duplicateArticles: 1 });
    }
  });

  it('keeps independent publisher IDs on a shared homepage through recrawls and deletion', async () => {
    const entries = parseItems([1, 2].map(id => `<item><title>Release ${id}</title>
      <guid isPermaLink="false">version-${id}</guid><link>https://news.example/</link>
      <description>Release announcement for version ${id}</description></item>`).join(''));
    const cache = createArticleDuplicateCache();
    for (const entry of entries) {
      expect(await processArticle(feed, entry, [], cache)).toMatchObject({ newArticles: 1 });
    }
    for (const entry of entries) {
      expect(await processArticle(feed, entry, [])).toMatchObject({ newArticles: 0, updatedArticles: 0, errors: 0 });
    }
    const rows = await db.Article.findAll({ where: { feedId: feed.id }, order: [['id', 'ASC']] });
    expect(rows.map(row => row.externalId)).toEqual(['version-1', 'version-2']);
    for (const row of rows) expect(row.url).toBe('https://news.example/');
    const revision = { ...entries[1], title: 'Revised release' };
    expect(await processArticle(feed, revision, [])).toMatchObject({ updatedArticles: 1 });
    expect((await rows[1].reload()).title).toBe('Revised release');
    expect((await rows[0].reload()).title).toBe('Release 1');
    await rememberDeletedArticle(rows[0]);
    await rows[0].destroy();
    expect(await deletedEntries(feed, entries)).toEqual(new Set([entries[0]]));
  });
});
