import { describe, it, expect, beforeAll, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import db from '../../models/index.js';
import { searchArticles } from '../../services/articleSearch/articleSearch.service.js';

const {
  sequelize,
  User,
  Category,
  Feed,
  Article,
  Event,
  Tag,
  Setting,
  BriefingPreference
} = db;

describe('articleSearch.service', () => {
  let user;
  let category;
  let feed;
  const articles = {};

  it('matches the overall quality filter to the public score and Smart Folder threshold', async () => {
    const scores = [
      { qualityScore: 40, toneScore: 70, advertisementScore: 100 },
      { qualityScore: 80, toneScore: 40, advertisementScore: 50 },
      { qualityScore: 60, toneScore: 80, advertisementScore: 90 }
    ];
    const rows = await Article.bulkCreate(scores.map((values, index) => ({
      ...values, userId: user.id, feedId: feed.id, title: `overallqualityfixture ${index}`,
      status: 'unread', aiAnalysisStatus: 'complete', publishedAt: new Date()
    })));
    const options = { userId: user.id, search: 'overallqualityfixture', status: '%', grouping: 'none', sort: 'desc' };
    try {
      expect(rows.map(row => row.quality * 100)).toEqual([62.5, 62.5, 72.5]);
      expect((await searchArticles({ ...options, minQualityScore: 63 })).itemIds).toEqual([rows[1].id]);
      expect((await searchArticles({ ...options, minOverallQualityScore: 63 })).itemIds).toEqual([rows[2].id]);
      expect((await searchArticles({ ...options, search: 'overallqualityfixture quality:>=0.63' })).itemIds).toEqual([rows[2].id]);
      await Setting.update({ minOverallQualityScore: 73 }, { where: { userId: user.id } });
      expect((await searchArticles(options)).itemIds).toEqual([]);
      expect((await searchArticles({ ...options, minOverallQualityScore: 0 })).itemIds).toHaveLength(3);
    } finally {
      await Setting.update({ minOverallQualityScore: 0 }, { where: { userId: user.id } });
      await Article.destroy({ where: { id: rows.map(row => row.id) } });
    }
  });

  it.each([null, { pageSize: 20 }])('keeps the saved view when an older article request finishes (%j)', async pagination => {
    await Setting.update({ viewMode: 'reader' }, { where: { userId: user.id } });
    await searchArticles({ userId: user.id, viewMode: 'summarized', persistSettings: true, pagination });
    expect((await Setting.findOne({ where: { userId: user.id } })).viewMode).toBe('reader');
  });

  it.each(['topStories', 'recommended'])('promotes Hot articles in %s database results', async sort => {
    const values = {
      userId: user.id, feedId: feed.id, status: 'unread',
      publishedAt: new Date(), qualityScore: 75, toneScore: 75, advertisementScore: 75
    };
    const hot = await Article.create({ ...values, title: 'Hot ranking regression', hotInd: 1 });
    const ordinary = await Article.create({ ...values, title: 'Ordinary ranking regression' });
    // Keep freshness equal while comparing the Hot boost and deterministic tie-break.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(values.publishedAt.getTime());
    try {
      const rank = async () => (await searchArticles({ userId: user.id, status: 'unread', sort }))
        .itemIds.filter(id => [hot.id, ordinary.id].includes(id));
      expect(await rank()).toEqual([hot.id, ordinary.id]);
      await hot.update({ hotInd: 0 });
      expect(await rank()).toEqual([ordinary.id, hot.id]);
    } finally {
      clock.mockRestore();
      await hot.destroy();
      await ordinary.destroy();
    }
  });

  beforeAll(async () => {
    await sequelize.authenticate();

    // ---- User ----
    const password = 'secret';
    const hash = await bcrypt.hash(password, 10);
    user = await User.create({
      username: 'searchtestuser',
      password,
      feverCredentialHash: hash,
      role: 'user'
    });

    // ---- Category ----
    category = await Category.create({
      userId: user.id,
      name: 'Search Test Category',
      categoryOrder: 0
    });

    // ---- Feed ----
    feed = await Feed.create({
      userId: user.id,
      categoryId: category.id,
      feedName: 'Search Test Feed',
      url: 'https://example.com/search-test.xml'
    });

    // ---- Settings (default score thresholds) ----
    await Setting.create({
      userId: user.id,
      categoryId: '%',
      feedId: '%',
      status: 'unread',
      sort: 'desc',
      minAdvertisementScore: 0,
      minToneScore: 0,
      minQualityScore: 0,
      viewMode: 'expanded',
      grouping: 'none'
    });

    // ---- Articles with diverse properties ----
    const now = new Date();
    const hoursAgo = (h) => new Date(now.getTime() - h * 60 * 60 * 1000);

    articles.recent = await Article.create({
      userId: user.id,
      feedId: feed.id,
      url: 'https://example.com/article-recent',
      title: 'Breaking: JavaScript Framework Released',
      description: 'A new JavaScript framework has been released today.',
      contentOriginal: '<p>A new JavaScript framework has been released today with exciting features.</p>',
      contentHtml: 'A new JavaScript framework has been released today with exciting features.',
      status: 'unread',
      firstSeen: hoursAgo(0.5),
      publishedAt: hoursAgo(1),
      advertisementScore: 90,
      toneScore: 80,
      qualityScore: 85
    });

    articles.old = await Article.create({
      userId: user.id,
      feedId: feed.id,
      url: 'https://example.com/article-old',
      title: 'Python Tips and Tricks',
      description: 'A collection of Python programming tips.',
      contentOriginal: '<p>Here are some useful Python programming tips and tricks for developers.</p>',
      contentHtml: 'Here are some useful Python programming tips and tricks for developers.',
      status: 'unread',
      publishedAt: hoursAgo(72),
      advertisementScore: 70,
      toneScore: 70,
      qualityScore: 70
    });

    articles.saved = await Article.create({
      userId: user.id,
      feedId: feed.id,
      url: 'https://example.com/article-saved',
      title: 'Rust Memory Safety Guide',
      description: 'Understanding memory safety in Rust programming language.',
      contentOriginal: '<p>Rust provides memory safety without garbage collection through its ownership system.</p>',
      contentHtml: 'Rust provides memory safety without garbage collection through its ownership system.',
      status: 'read',
      savedInd: 1,
      firstSeen: hoursAgo(23),
      publishedAt: hoursAgo(24),
      advertisementScore: 95,
      toneScore: 90,
      qualityScore: 90
    });

    articles.openedOriginal = await Article.create({
      userId: user.id,
      feedId: feed.id,
      url: 'https://example.com/article-opened-original',
      title: 'Docker Container Best Practices',
      description: 'Best practices for Docker containers in production.',
      contentOriginal: '<p>Learn the best practices for running Docker containers in production environments.</p>',
      contentHtml: 'Learn the best practices for running Docker containers in production environments.',
      status: 'read',
      openedOriginalCount: 3,
      publishedAt: hoursAgo(48),
      advertisementScore: 80,
      toneScore: 75,
      qualityScore: 80
    });

    articles.lowQuality = await Article.create({
      userId: user.id,
      feedId: feed.id,
      url: 'https://example.com/article-low-quality',
      title: 'BUY NOW Amazing Product Deal!!!',
      description: 'Incredible limited time offer on amazing products.',
      contentOriginal: '<p>Buy our amazing product now! Limited time offer! Act fast!</p>',
      contentHtml: 'Buy our amazing product now! Limited time offer! Act fast!',
      status: 'unread',
      publishedAt: hoursAgo(6),
      advertisementScore: 10,
      toneScore: 30,
      qualityScore: 20
    });

    articles.discarded = await Article.create({
      userId: user.id,
      feedId: feed.id,
      url: 'https://example.com/article-discarded',
      title: 'Discard-rule article',
      description: 'This row is retained for ingestion history.',
      contentOriginal: '<p>This row must stay hidden from normal queries.</p>',
      contentHtml: 'This row must stay hidden from normal queries.',
      status: 'unread',
      filteredInd: true,
      publishedAt: hoursAgo(2),
      advertisementScore: 90,
      toneScore: 90,
      qualityScore: 90
    });

    // ---- Tags ----
    await Tag.create({ articleId: articles.recent.id, userId: user.id, name: 'javascript' });
    await Tag.create({ articleId: articles.recent.id, userId: user.id, name: 'framework' });
    await Tag.create({ articleId: articles.saved.id, userId: user.id, name: 'rust' });
    await Tag.create({ articleId: articles.openedOriginal.id, userId: user.id, name: 'docker' });
  });

  it.each([null, { pageSize: 1 }])('filters newer unread IDs within the selected feed and text scope (%j)', async pagination => {
    const result = await searchArticles({
      userId: user.id, categoryId: category.id, feedId: feed.id,
      status: 'unread', search: `unread:true read:false id:>${articles.recent.id} title:Product`,
      sort: 'asc', persistSettings: false, includeSnapshot: true, pagination
    });
    expect(result.page?.itemIds ?? result.itemIds).toEqual([articles.lowQuality.id]);
  });

  it.each([null, { pageSize: 1 }])('reports the maximum unread result ID separately from the library snapshot (%j)', async pagination => {
    const result = await searchArticles({
      userId: user.id, status: 'unread', sort: 'asc',
      persistSettings: false, includeSnapshot: true, pagination
    });
    expect(result.snapshot.highestUnreadArticleId).toBe(articles.lowQuality.id);
    expect(result.snapshot.snapshotMaxArticleId).toBeGreaterThan(articles.lowQuality.id);
  });

  it('computes the unread baseline within a limited result window', async () => {
    const result = await searchArticles({
      userId: user.id, status: 'unread', search: 'unread:true sort:asc limit:1',
      persistSettings: false, includeSnapshot: true, pagination: { pageSize: 1 }
    });
    expect(result.snapshot.highestUnreadArticleId).toBe(Number(result.page.itemIds[0]));
  });

  describe('debug logging', () => {
    it('suppresses article search debug logs outside development mode', async () => {
      const originalNodeEnv = process.env.NODE_ENV;
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      try {
        process.env.NODE_ENV = 'production';
        await searchArticles({ userId: user.id });
        expect(logSpy).not.toHaveBeenCalled();
      } finally {
        process.env.NODE_ENV = originalNodeEnv;
        logSpy.mockRestore();
      }
    });
  });

  // ============================
  // Basic queries
  // ============================

  describe('basic queries', () => {
    it('returns unread articles by default', async () => {
      const result = await searchArticles({ userId: user.id });
      // recent, old, lowQuality are unread
      expect(result.itemIds).toContain(articles.recent.id);
      expect(result.itemIds).toContain(articles.old.id);
      expect(result.itemIds).toContain(articles.lowQuality.id);
      // saved and openedOriginal are read
      expect(result.itemIds).not.toContain(articles.saved.id);
      expect(result.itemIds).not.toContain(articles.openedOriginal.id);
      expect(result.itemIds).not.toContain(articles.discarded.id);
    });

    it('throws when userId is missing', async () => {
      await expect(searchArticles({})).rejects.toThrow('Missing userId');
    });

    it('returns all statuses when status is %', async () => {
      const result = await searchArticles({ userId: user.id, status: '%' });
      expect(result.itemIds.length).toBe(5);
      expect(result.itemIds).not.toContain(articles.discarded.id);
    });

    it('returns saved articles when status is saved', async () => {
      const result = await searchArticles({ userId: user.id, status: 'saved' });
      expect(result.itemIds).toContain(articles.saved.id);
      expect(result.itemIds.length).toBe(1);
    });

    it('does not map a retired status to saved', async () => {
      const result = await searchArticles({ userId: user.id, status: 'star' });
      expect(result.itemIds).not.toEqual([articles.saved.id]);
    });

    // Verifies Hot status composes with both category and feed source scopes.
    it('returns only Hot articles from the selected category or feed', async () => {
      const testSuffix = `${Date.now()}-${Math.random()}`;
      const scopedCategory = await Category.create({
        userId: user.id,
        name: `Hot Scope ${testSuffix}`,
        categoryOrder: 1
      });
      const scopedFeeds = [];
      const scopedArticles = [];

      try {
        scopedFeeds.push(
          await Feed.create({
            userId: user.id,
            categoryId: scopedCategory.id,
            feedName: `Hot Feed A ${testSuffix}`,
            url: `https://example.com/hot-feed-a-${testSuffix}.xml`
          }),
          await Feed.create({
            userId: user.id,
            categoryId: scopedCategory.id,
            feedName: `Hot Feed B ${testSuffix}`,
            url: `https://example.com/hot-feed-b-${testSuffix}.xml`
          })
        );
        for (const [index, scopedFeed] of scopedFeeds.entries()) {
          scopedArticles.push(await Article.create({
            userId: user.id,
            feedId: scopedFeed.id,
            url: `https://example.com/hot-article-${index}-${testSuffix}`,
            title: `Scoped Hot article ${index}`,
            status: 'unread',
            hotInd: 1,
            publishedAt: new Date(),
            advertisementScore: 80,
            toneScore: 80,
            qualityScore: 80
          }));
        }

        const categoryResult = await searchArticles({
          userId: user.id,
          categoryId: scopedCategory.id,
          feedId: '%',
          status: 'hot'
        });
        const feedResult = await searchArticles({
          userId: user.id,
          categoryId: scopedCategory.id,
          feedId: scopedFeeds[0].id,
          status: 'hot'
        });

        expect(categoryResult.itemIds).toEqual(expect.arrayContaining(
          scopedArticles.map(article => article.id)
        ));
        expect(categoryResult.itemIds).toHaveLength(2);
        expect(feedResult.itemIds).toEqual([scopedArticles[0].id]);
      } finally {
        await Article.destroy({ where: { id: scopedArticles.map(article => article.id) } });
        await Feed.destroy({ where: { id: scopedFeeds.map(scopedFeed => scopedFeed.id) } });
        await Category.destroy({ where: { id: scopedCategory.id } });
      }
    });
  });

  // ============================
  // Text search
  // ============================

  describe('text search', () => {
    it('searches title and content with unquoted words', async () => {
      const result = await searchArticles({ userId: user.id, search: 'JavaScript', status: '%' });
      expect(result.itemIds).toContain(articles.recent.id);
    });

    it('searches with quoted exact phrase', async () => {
      const result = await searchArticles({ userId: user.id, search: '"memory safety"', status: '%' });
      expect(result.itemIds).toContain(articles.saved.id);
      expect(result.itemIds).not.toContain(articles.recent.id);
    });

    it('requires every free word alongside an exact phrase', async () => {
      const search = async query => (await searchArticles({ userId: user.id, search: query, status: '%' })).itemIds;
      expect(await search('rust "memory safety" guide')).toEqual([articles.saved.id]);
      expect(await search('"memory safety" rust missingword')).toEqual([]);
      expect(await search('missingword "memory safety"')).toEqual([]);
    });

    it('distinguishes an adjacent quoted phrase from required unquoted terms', async () => {
      const fixtures = await Article.bulkCreate([
        {
          userId: user.id,
          feedId: feed.id,
          url: 'https://example.com/windows-11-adjacent',
          title: 'Windows 11 launch details',
          contentText: 'Microsoft describes the new operating system release.',
          status: 'unread',
          publishedAt: new Date(),
          advertisementScore: 90,
          toneScore: 90,
          qualityScore: 90
        },
        {
          userId: user.id,
          feedId: feed.id,
          url: 'https://example.com/windows-terms-separated',
          title: 'Windows loads 11 times faster',
          contentText: 'A benchmark of startup performance.',
          status: 'unread',
          publishedAt: new Date(),
          advertisementScore: 90,
          toneScore: 90,
          qualityScore: 90
        },
        {
          userId: user.id,
          feedId: feed.id,
          url: 'https://example.com/windows-terms-split',
          title: 'Windows receives another update',
          contentText: 'Version 11 remains supported.',
          status: 'unread',
          publishedAt: new Date(),
          advertisementScore: 90,
          toneScore: 90,
          qualityScore: 90
        }
      ]);

      try {
        const phrase = await searchArticles({ userId: user.id, search: '"windows 11"', status: '%' });
        const terms = await searchArticles({ userId: user.id, search: 'windows 11', status: '%' });

        expect(phrase.itemIds).toContain(fixtures[0].id);
        expect(phrase.itemIds).not.toContain(fixtures[1].id);
        expect(phrase.itemIds).not.toContain(fixtures[2].id);
        expect(terms.itemIds).toEqual(expect.arrayContaining(fixtures.map(article => article.id)));
      } finally {
        await Article.destroy({ where: { id: fixtures.map(article => article.id) } });
      }
    });

    it('combines title: filter with text search', async () => {
      const result = await searchArticles({ userId: user.id, search: 'title:Docker', status: '%' });
      expect(result.itemIds).toContain(articles.openedOriginal.id);
      expect(result.itemIds).not.toContain(articles.recent.id);
    });

    it('supports title:"exact phrase" filter', async () => {
      const result = await searchArticles({ userId: user.id, search: 'title:"Python Tips"', status: '%' });
      expect(result.itemIds).toContain(articles.old.id);
      expect(result.itemIds.length).toBe(1);
    });

    it('keeps Smart Folder counts aligned with an unread recommended title search', async () => {
      const query = 'unread:true title:"Windows 11" sort:recommended limit:50';
      const matchingArticle = await Article.create({
        userId: user.id,
        feedId: feed.id,
        url: 'https://example.com/windows-11-smart-folder',
        title: 'Windows 11 feature update',
        contentText: 'A matching operating system update.',
        status: 'unread',
        publishedAt: new Date(),
        advertisementScore: 90,
        toneScore: 90,
        qualityScore: 90
      });

      try {
        const countResult = await searchArticles({
          userId: user.id,
          search: query,
          status: 'unread',
          smartFolderSearch: true,
          limitCount: 50,
          countOnly: true
        });
        const articleResult = await searchArticles({
          userId: user.id,
          search: query,
          status: 'unread',
          grouping: 'none'
        });

        expect(countResult.articleCount).toBe(1);
        expect(articleResult.itemIds).toEqual([matchingArticle.id]);
      } finally {
        await matchingArticle.destroy();
      }
    });
  });

  // ============================
  // Field filters via search string
  // ============================

  describe('field filters', () => {
    it('matches a base language and its variants, but scopes a regional code to that region', async () => {
      const rows = await Article.bulkCreate(['en', 'en-US', 'EN-gb', 'eng', 'nl-NL', null].map(language => ({
        userId: user.id, feedId: feed.id, title: 'LanguageCheck ' + language, language,
        status: 'unread', publishedAt: new Date()
      })));
      try {
        const ids = async language => (await searchArticles({
          userId: user.id, status: '%', search: `title:LanguageCheck language:${language} sort:asc`
        })).itemIds;
        expect(await ids('EN')).toEqual(rows.slice(0, 3).map(row => row.id));
        expect(await ids('en-us')).toEqual([rows[1].id]);
        expect(await ids('en-GB')).toEqual([rows[2].id]);
        expect(await ids('eng')).toEqual([rows[3].id]);
        expect(await ids('nl')).toEqual([rows[4].id]);
        expect(await ids('nl-BE')).toEqual([]);
      } finally {
        await Article.destroy({ where: { id: rows.map(row => row.id) } });
      }
    });

    it('filters by saved:true', async () => {
      const result = await searchArticles({ userId: user.id, search: 'saved:true' });
      expect(result.itemIds).toContain(articles.saved.id);
      result.itemIds.forEach(id => {
        expect(id).toBe(articles.saved.id);
      });
    });

    it('treats a retired operator as literal interactive search text', async () => {
      const result = await searchArticles({ userId: user.id, search: 'star:true' });
      expect(result.itemIds).toEqual([]);
    });

    it('filters by unread:true', async () => {
      const result = await searchArticles({ userId: user.id, search: 'unread:true' });
      expect(result.itemIds).toContain(articles.recent.id);
      expect(result.itemIds).not.toContain(articles.saved.id);
      expect(result.itemIds).not.toContain(articles.openedOriginal.id);
    });

    it('filters by read:true', async () => {
      const result = await searchArticles({ userId: user.id, search: 'read:true' });
      expect(result.itemIds).toContain(articles.saved.id);
      expect(result.itemIds).toContain(articles.openedOriginal.id);
      expect(result.itemIds).not.toContain(articles.recent.id);
    });

    it('filters by openedOriginal:true', async () => {
      const result = await searchArticles({ userId: user.id, search: 'openedOriginal:true' });
      expect(result.itemIds).toContain(articles.openedOriginal.id);
      expect(result.itemIds).not.toContain(articles.recent.id);
    });

    it('filters by seen:true and seen:false', async () => {
      const seenResult = await searchArticles({ userId: user.id, search: 'seen:true', status: '%' });
      expect(seenResult.itemIds).toContain(articles.recent.id);
      expect(seenResult.itemIds).toContain(articles.saved.id);
      expect(seenResult.itemIds).not.toContain(articles.old.id);

      const unseenResult = await searchArticles({ userId: user.id, search: 'seen:false', status: '%' });
      expect(unseenResult.itemIds).toContain(articles.old.id);
      expect(unseenResult.itemIds).not.toContain(articles.recent.id);
      expect(unseenResult.itemIds).not.toContain(articles.saved.id);
    });

    it('combines multiple field filters', async () => {
      const result = await searchArticles({ userId: user.id, search: 'saved:true read:true' });
      expect(result.itemIds).toContain(articles.saved.id);
      // openedOriginal is read but not saved
      expect(result.itemIds).not.toContain(articles.openedOriginal.id);
    });
  });

  describe('island filtering', () => {
    it('returns only the unread non-representative article selected by its event', async () => {
      const createdArticles = [];
      let developingEvent;
      let readDevelopingEvent;

      try {
        for (const values of [
          { slug: 'representative', status: 'unread' },
          { slug: 'developing', status: 'unread' },
          { slug: 'read-representative', status: 'unread' },
          { slug: 'read-developing', status: 'read' }
        ]) {
          createdArticles.push(await Article.create({
            userId: user.id,
            feedId: feed.id,
            url: `https://example.com/article-${values.slug}`,
            title: `Developing filter ${values.slug}`,
            status: values.status,
            publishedAt: new Date(),
            advertisementScore: 80,
            toneScore: 80,
            qualityScore: 80
          }));
        }

        const [representative, developing, readRepresentative, readDeveloping] = createdArticles;
        developingEvent = await Event.create({
          userId: user.id,
          representativeArticleId: representative.id,
          developingArticleId: developing.id,
          articleCount: 2
        });
        readDevelopingEvent = await Event.create({
          userId: user.id,
          representativeArticleId: readRepresentative.id,
          developingArticleId: readDeveloping.id,
          articleCount: 2
        });
        await representative.update({ eventId: developingEvent.id });
        await developing.update({ eventId: developingEvent.id });
        await readRepresentative.update({ eventId: readDevelopingEvent.id });
        await readDeveloping.update({ eventId: readDevelopingEvent.id });

        const included = await searchArticles({
          userId: user.id,
          search: 'developing:true',
          status: '%',
          grouping: 'none',
          includeDevelopingEvents: false,
          persistSettings: true
        });
        const excluded = await searchArticles({
          userId: user.id,
          search: 'developing:false',
          status: '%'
        });

        expect(included.itemIds).toEqual([developing.id]);
        expect(excluded.itemIds).not.toContain(developing.id);
        expect(excluded.itemIds).toContain(representative.id);
        expect(excluded.itemIds).toContain(readDeveloping.id);
        const persistedSettings = await Setting.findOne({ where: { userId: user.id } });
        expect(persistedSettings.grouping).toBe('event');
        expect(Boolean(persistedSettings.includeDevelopingEvents)).toBe(true);
      } finally {
        if (developingEvent) await developingEvent.destroy();
        if (readDevelopingEvent) await readDevelopingEvent.destroy();
        for (const article of createdArticles) {
          await article.destroy();
        }
        await Setting.update(
          { grouping: 'none', includeDevelopingEvents: false },
          { where: { userId: user.id } }
        );
      }
    });
  });

  describe('briefing filtering', () => {
    it('combines Hot status, nonzero interest scores and multi-article event membership', async () => {
      const createdArticles = [];
      const createdEvents = [];

      try {
        const articleValues = [
          { slug: 'positive-interest', interestScore: 0.7 },
          { slug: 'negative-interest', interestScore: -0.4 },
          { slug: 'event-member-one', interestScore: 0 },
          { slug: 'event-member-two', interestScore: 0 },
          { slug: 'single-event', interestScore: 0 },
          { slug: 'not-briefing', interestScore: 0 },
          { slug: 'hot-standalone', interestScore: 0, hotInd: 1 }
        ];

        for (const values of articleValues) {
          createdArticles.push(await Article.create({
            userId: user.id,
            feedId: feed.id,
            url: `https://example.com/article-briefing-${values.slug}`,
            title: `Briefing test ${values.slug}`,
            contentOriginal: `<p>Briefing test ${values.slug}.</p>`,
            contentHtml: `Briefing test ${values.slug}.`,
            status: 'unread',
            publishedAt: new Date(),
            advertisementScore: 80,
            toneScore: 80,
            qualityScore: 80,
            interestScore: values.interestScore,
            hotInd: values.hotInd ?? 0
          }));
        }

        const [positiveInterest, negativeInterest, eventMemberOne, eventMemberTwo, singleEvent, notBriefing, hotStandalone] = createdArticles;
        const multiArticleEvent = await Event.create({
          userId: user.id,
          representativeArticleId: eventMemberOne.id,
          articleCount: 2
        });
        const singletonEvent = await Event.create({
          userId: user.id,
          representativeArticleId: singleEvent.id,
          articleCount: 1
        });
        createdEvents.push(multiArticleEvent, singletonEvent);

        await eventMemberOne.update({ eventId: multiArticleEvent.id });
        await eventMemberTwo.update({ eventId: multiArticleEvent.id });
        await singleEvent.update({ eventId: singletonEvent.id });

        const included = await searchArticles({
          userId: user.id,
          search: 'briefing:true',
          status: '%'
        });
        const includedByStatus = await searchArticles({
          userId: user.id,
          status: 'briefing'
        });
        const excluded = await searchArticles({
          userId: user.id,
          search: 'briefing:false',
          status: '%'
        });

        expect(included.itemIds).toContain(hotStandalone.id);
        expect(included.itemIds).toContain(positiveInterest.id);
        expect(included.itemIds).toContain(negativeInterest.id);
        expect(included.itemIds).toContain(eventMemberOne.id);
        expect(included.itemIds).toContain(eventMemberTwo.id);
        expect(included.itemIds).not.toContain(singleEvent.id);
        expect(included.itemIds).not.toContain(notBriefing.id);
        expect(includedByStatus.itemIds).toContain(hotStandalone.id);
        expect(includedByStatus.itemIds).toContain(positiveInterest.id);
        expect(includedByStatus.itemIds).toContain(negativeInterest.id);
        expect(includedByStatus.itemIds).toContain(eventMemberOne.id);
        expect(includedByStatus.itemIds).not.toContain(eventMemberTwo.id);

        expect(excluded.itemIds).not.toContain(hotStandalone.id);
        expect(excluded.itemIds).not.toContain(positiveInterest.id);
        expect(excluded.itemIds).not.toContain(negativeInterest.id);
        expect(excluded.itemIds).not.toContain(eventMemberOne.id);
        expect(excluded.itemIds).not.toContain(eventMemberTwo.id);
        expect(excluded.itemIds).toContain(singleEvent.id);
        expect(excluded.itemIds).toContain(notBriefing.id);

        const countResult = await searchArticles({
          userId: user.id,
          search: 'briefing:true',
          status: '%',
          countOnly: true
        });
        expect(countResult.articleCount).toBe(included.itemIds.length);
      } finally {
        for (const event of createdEvents) {
          await event.destroy();
        }
        for (const article of createdArticles) {
          await article.destroy();
        }
      }
    });
  });

  // ============================
  // Score thresholds
  // ============================

  describe('score thresholds', () => {
    it.each(['quality:nope', 'freshness:nope'])(
      'keeps the default unread scope for malformed numeric filter %s',
      async malformedFilter => {
        const result = await searchArticles({ userId: user.id, search: malformedFilter });

        expect(result.itemIds).toContain(articles.recent.id);
        expect(result.itemIds).not.toContain(articles.saved.id);
        expect(result.itemIds).not.toContain(articles.openedOriginal.id);
      }
    );

    it('still relaxes the default status for a valid numeric filter', async () => {
      const result = await searchArticles({ userId: user.id, search: 'quality:>=0' });

      expect(result.itemIds).toContain(articles.recent.id);
      expect(result.itemIds).toContain(articles.saved.id);
      expect(result.itemIds).toContain(articles.openedOriginal.id);
    });

    it('filters out articles below minAdvertisementScore', async () => {
      const result = await searchArticles({
        userId: user.id,
        status: '%',
        minAdvertisementScore: 50
      });
      // lowQuality has advertisementScore=10, should be filtered out
      expect(result.itemIds).not.toContain(articles.lowQuality.id);
      expect(result.itemIds).toContain(articles.recent.id);
    });

    it('filters out articles below minQualityScore', async () => {
      const result = await searchArticles({
        userId: user.id,
        status: '%',
        minQualityScore: 50
      });
      // lowQuality has qualityScore=20
      expect(result.itemIds).not.toContain(articles.lowQuality.id);
      expect(result.itemIds).toContain(articles.saved.id);
    });

    it('filters out articles below minToneScore', async () => {
      const result = await searchArticles({
        userId: user.id,
        status: '%',
        minToneScore: 60
      });
      // lowQuality has toneScore=30
      expect(result.itemIds).not.toContain(articles.lowQuality.id);
      expect(result.itemIds).toContain(articles.recent.id);
    });

    it('applies all score thresholds together', async () => {
      const result = await searchArticles({
        userId: user.id,
        status: '%',
        minAdvertisementScore: 70,
        minToneScore: 70,
        minQualityScore: 70
      });
      // Only articles meeting all three thresholds
      expect(result.itemIds).toContain(articles.old.id); // 70/70/70
      expect(result.itemIds).toContain(articles.saved.id); // 95/90/90
      expect(result.itemIds).toContain(articles.recent.id); // 90/80/85
      expect(result.itemIds).toContain(articles.openedOriginal.id); // 80/75/80
      expect(result.itemIds).not.toContain(articles.lowQuality.id); // 10/30/20
    });

    it('keeps pending analysis visible under high score thresholds', async () => {
      const pendingArticle = await Article.create({
        userId: user.id,
        feedId: feed.id,
        url: 'https://example.com/article-pending-analysis-thresholds',
        title: 'Pending optional analysis remains visible',
        status: 'unread',
        publishedAt: new Date(),
        aiAnalysisStatus: 'pending',
        advertisementScore: 0,
        toneScore: 0,
        qualityScore: 0
      });

      try {
        const result = await searchArticles({
          userId: user.id,
          status: '%',
          minAdvertisementScore: 99,
          minToneScore: 99,
          minQualityScore: 99
        });

        expect(result.itemIds).toContain(pendingArticle.id);
        expect(result.itemIds).not.toContain(articles.recent.id);
      } finally {
        await pendingArticle.destroy();
      }
    });

    it.each(['pending', 'failed'])(
      'enforces action-owned score overrides while %s inference remains unresolved',
      async aiAnalysisStatus => {
        const suffix = `${aiAnalysisStatus}-${Date.now()}`;
        const unresolvedArticle = await Article.create({
          userId: user.id,
          feedId: feed.id,
          url: `https://example.com/article-unresolved-${suffix}`,
          title: `Unresolved ${aiAnalysisStatus} analysis`,
          status: 'unread',
          publishedAt: new Date(),
          aiAnalysisStatus,
          advertisementScore: 0,
          toneScore: 0,
          qualityScore: 0
        });
        const advertisementActionArticle = await Article.create({
          userId: user.id,
          feedId: feed.id,
          url: `https://example.com/article-ad-action-${suffix}`,
          title: `Advertisement action ${aiAnalysisStatus}`,
          status: 'unread',
          publishedAt: new Date(),
          aiAnalysisStatus,
          advertisementScore: 0,
          advertisementScoreActionOverrideInd: true,
          toneScore: 100,
          qualityScore: 100
        });
        const qualityActionArticle = await Article.create({
          userId: user.id,
          feedId: feed.id,
          url: `https://example.com/article-quality-action-${suffix}`,
          title: `Quality action ${aiAnalysisStatus}`,
          status: 'unread',
          publishedAt: new Date(),
          aiAnalysisStatus,
          advertisementScore: 100,
          toneScore: 100,
          qualityScore: 0,
          qualityScoreActionOverrideInd: true
        });

        try {
          const result = await searchArticles({
            userId: user.id,
            status: '%',
            minAdvertisementScore: 99,
            minToneScore: 99,
            minQualityScore: 99
          });

          expect(result.itemIds).toContain(unresolvedArticle.id);
          expect(result.itemIds).not.toContain(advertisementActionArticle.id);
          expect(result.itemIds).not.toContain(qualityActionArticle.id);
        } finally {
          await Promise.all([
            unresolvedArticle.destroy(),
            advertisementActionArticle.destroy(),
            qualityActionArticle.destroy()
          ]);
        }
      }
    );

    it.each([false, true])('excludes unresolved scores from explicit quality filters (Smart Folder %s)', async smartFolderSearch => {
      const rows = await Article.bulkCreate(['complete', 'pending', 'processing', 'failed'].map(aiAnalysisStatus => ({
        userId: user.id, feedId: feed.id, title: 'QualityCheck ' + aiAnalysisStatus,
        status: 'unread', publishedAt: new Date(), aiAnalysisStatus,
        qualityScore: 50, toneScore: 50, advertisementScore: 50
      })));
      try {
        for (const comparison of ['0.5', '>=0.5', '=0.5', '<0.6', '<=0.5', '>0.4']) {
          const result = await searchArticles({
            userId: user.id, search: `title:QualityCheck quality:${comparison}`, status: '%', smartFolderSearch
          });
          expect(result.itemIds).toEqual([rows[0].id]);
        }
      } finally {
        await Article.destroy({ where: { id: rows.map(row => row.id) } });
      }
    });
  });

  // ============================
  // Tag filtering
  // ============================

  describe('tag filtering', () => {
    it('filters by tag parameter', async () => {
      const result = await searchArticles({ userId: user.id, tag: 'javascript', status: '%' });
      expect(result.itemIds).toContain(articles.recent.id);
      expect(result.itemIds.length).toBe(1);
    });

    it('filters by tag: search token', async () => {
      const result = await searchArticles({ userId: user.id, search: 'tag:rust', status: '%' });
      expect(result.itemIds).toContain(articles.saved.id);
      expect(result.itemIds.length).toBe(1);
    });

    it('tag: search token overrides tag parameter', async () => {
      const result = await searchArticles({ userId: user.id, search: 'tag:docker', tag: 'javascript', status: '%' });
      expect(result.itemIds).toContain(articles.openedOriginal.id);
      expect(result.itemIds).not.toContain(articles.recent.id);
    });
  });

  // ============================
  // Sort
  // ============================

  describe('sorting', () => {
    it('sorts by publishedAt DESC by default', async () => {
      const result = await searchArticles({ userId: user.id, status: '%' });
      // Articles should be newest first
      const recentIdx = result.itemIds.indexOf(articles.recent.id);
      const oldIdx = result.itemIds.indexOf(articles.old.id);
      expect(recentIdx).toBeLessThan(oldIdx);
    });

    it('sorts by publishedAt ASC when specified', async () => {
      const result = await searchArticles({ userId: user.id, sort: 'asc', status: '%' });
      const recentIdx = result.itemIds.indexOf(articles.recent.id);
      const oldIdx = result.itemIds.indexOf(articles.old.id);
      expect(oldIdx).toBeLessThan(recentIdx);
    });

    it('sort: search token overrides sort parameter', async () => {
      const result = await searchArticles({ userId: user.id, search: 'sort:asc', sort: 'desc', status: '%' });
      const recentIdx = result.itemIds.indexOf(articles.recent.id);
      const oldIdx = result.itemIds.indexOf(articles.old.id);
      expect(oldIdx).toBeLessThan(recentIdx);
    });

    it.each(['asc', 'quality', 'recommended', 'topStories'])('reports the effective %s sort for results and empty tags', async sort => {
      for (const search of [`sort:${sort}`, `tag:missingtag sort:${sort}`]) {
        const result = await searchArticles({ userId: user.id, search, sort: 'desc', status: '%' });
        expect(result.query.sort).toBe(sort);
      }
    });

    it('sorts Quality by combined article quality and feed trust', async () => {
      const testSuffix = `${Date.now()}-${Math.random()}`;
      const highTrustFeed = await Feed.create({
        userId: user.id,
        categoryId: category.id,
        feedName: 'High Trust Feed',
        url: `https://example.com/high-trust-${testSuffix}.xml`,
        feedTrust: 0.9
      });
      const lowTrustFeed = await Feed.create({
        userId: user.id,
        categoryId: category.id,
        feedName: 'Low Trust Feed',
        url: `https://example.com/low-trust-${testSuffix}.xml`,
        feedTrust: 0.2
      });
      const sharedPublishedAt = new Date('2026-01-02T12:00:00.000Z');
      const createdArticles = [];

      try {
        const highTrustOlder = await Article.create({
          userId: user.id,
          feedId: highTrustFeed.id,
          url: `https://example.com/high-trust-older-${testSuffix}`,
          title: 'High trust older article',
          status: 'unread',
          publishedAt: new Date('2026-01-01T12:00:00.000Z')
        });
        const highTrustTieFirst = await Article.create({
          userId: user.id,
          feedId: highTrustFeed.id,
          url: `https://example.com/high-trust-tie-first-${testSuffix}`,
          title: 'High trust tie first article',
          status: 'unread',
          publishedAt: sharedPublishedAt
        });
        const highTrustTieSecond = await Article.create({
          userId: user.id,
          feedId: highTrustFeed.id,
          url: `https://example.com/high-trust-tie-second-${testSuffix}`,
          title: 'High trust tie second article',
          status: 'unread',
          publishedAt: sharedPublishedAt
        });
        const lowTrustNewest = await Article.create({
          userId: user.id,
          feedId: lowTrustFeed.id,
          url: `https://example.com/low-trust-newest-${testSuffix}`,
          title: 'Low trust newest article',
          status: 'unread',
          publishedAt: new Date('2026-01-03T12:00:00.000Z')
        });
        createdArticles.push(
          highTrustOlder,
          highTrustTieFirst,
          highTrustTieSecond,
          lowTrustNewest
        );

        const result = await searchArticles({
          userId: user.id,
          sort: 'quality',
          status: '%'
        });

        await Setting.update(
          { startupViewMode: 'default' },
          { where: { userId: user.id } }
        );

        const overrideResult = await searchArticles({
          userId: user.id,
          search: 'sort:quality',
          sort: 'asc',
          status: '%',
          includeDevelopingEvents: true,
          persistSettings: true
        });

        expect(result.itemIds.indexOf(highTrustOlder.id))
          .toBeLessThan(result.itemIds.indexOf(lowTrustNewest.id));
        expect(overrideResult.itemIds.indexOf(highTrustOlder.id))
          .toBeLessThan(overrideResult.itemIds.indexOf(lowTrustNewest.id));

        const persistedSetting = await Setting.findOne({ where: { userId: user.id } });
        expect(persistedSetting.sort).toBe('quality');
        expect(Boolean(persistedSetting.includeDevelopingEvents)).toBe(true);
        expect(persistedSetting.startupViewMode).toBe('default');
      } finally {
        await Article.destroy({ where: { id: createdArticles.map(article => article.id) } });
        await Feed.destroy({ where: { id: [highTrustFeed.id, lowTrustFeed.id] } });
        await Setting.update(
          { sort: 'desc', includeDevelopingEvents: false, startupViewMode: 'last-used' },
          { where: { userId: user.id } }
        );
      }
    });

    it('sorts intelligent API modes using loaded cluster attributes', async () => {
      let lowCoverageArticle;
      let highCoverageArticle;
      let lowCluster;
      let highCluster;

      try {
        const now = new Date();
        lowCoverageArticle = await Article.create({
          userId: user.id,
          feedId: feed.id,
          url: 'https://example.com/article-importance-low-coverage',
          title: 'Local incident report',
          description: 'Single-source local incident report',
          contentOriginal: '<p>Single-source local incident report.</p>',
          contentHtml: 'Single-source local incident report.',
          status: 'unread',
          publishedAt: now,
          advertisementScore: 75,
          toneScore: 75,
          qualityScore: 75
        });

        highCoverageArticle = await Article.create({
          userId: user.id,
          feedId: feed.id,
          url: 'https://example.com/article-importance-high-coverage',
          title: 'Major event covered widely',
          description: 'Multi-source reporting of a major event',
          contentOriginal: '<p>Multi-source reporting of a major event.</p>',
          contentHtml: 'Multi-source reporting of a major event.',
          status: 'unread',
          publishedAt: now,
          advertisementScore: 75,
          toneScore: 75,
          qualityScore: 75
        });

        lowCluster = await Event.create({
          userId: user.id,
          representativeArticleId: lowCoverageArticle.id,
          articleCount: 2,
          sourceCount: 1,
          sourceDiversityScore: 0.69,
          eventStrength: 0.4
        });

        highCluster = await Event.create({
          userId: user.id,
          representativeArticleId: highCoverageArticle.id,
          articleCount: 30,
          sourceCount: 8,
          sourceDiversityScore: 2.4,
          eventStrength: 0.9
        });

        await lowCoverageArticle.update({ eventId: lowCluster.id });
        await highCoverageArticle.update({ eventId: highCluster.id });

        const recommended = await searchArticles({
          userId: user.id,
          status: 'unread',
          sort: 'recommended'
        });
        const topStories = await searchArticles({
          userId: user.id,
          status: 'unread',
          sort: 'topStories'
        });
        const lowCoverageIdx = recommended.itemIds.indexOf(lowCoverageArticle.id);
        const highCoverageIdx = recommended.itemIds.indexOf(highCoverageArticle.id);

        expect(highCoverageIdx).toBeGreaterThanOrEqual(0);
        expect(lowCoverageIdx).toBeGreaterThanOrEqual(0);
        expect(highCoverageIdx).toBeLessThan(lowCoverageIdx);
        expect(topStories.itemIds.indexOf(highCoverageArticle.id))
          .toBeLessThan(topStories.itemIds.indexOf(lowCoverageArticle.id));
      } finally {
        if (lowCluster) {
          await Event.destroy({ where: { id: lowCluster.id } });
        }
        if (highCluster) {
          await Event.destroy({ where: { id: highCluster.id } });
        }
        if (lowCoverageArticle) {
          await Article.destroy({ where: { id: lowCoverageArticle.id } });
        }
        if (highCoverageArticle) {
          await Article.destroy({ where: { id: highCoverageArticle.id } });
        }
      }
    });

    it('keeps Recommended personalized when high-trust preferences are enabled', async () => {
      const testSuffix = `${Date.now()}-${Math.random()}`;
      const highTrustFeed = await Feed.create({
        userId: user.id,
        categoryId: category.id,
        feedName: 'Recommendation High Trust Feed',
        url: `https://example.com/recommended-high-trust-${testSuffix}.xml`,
        feedTrust: 0.9
      });
      const lowTrustFeed = await Feed.create({
        userId: user.id,
        categoryId: category.id,
        feedName: 'Recommendation Low Trust Feed',
        url: `https://example.com/recommended-low-trust-${testSuffix}.xml`,
        feedTrust: 0.1
      });
      const sharedPublishedAt = new Date();
      const highTrustArticle = await Article.create({
        userId: user.id,
        feedId: highTrustFeed.id,
        url: `https://example.com/recommended-high-trust-${testSuffix}`,
        title: 'High trust recommendation candidate',
        status: 'unread',
        publishedAt: sharedPublishedAt,
        advertisementScore: 70,
        toneScore: 70,
        qualityScore: 70,
        interestScore: 0.1
      });
      const lowTrustArticle = await Article.create({
        userId: user.id,
        feedId: lowTrustFeed.id,
        url: `https://example.com/recommended-low-trust-${testSuffix}`,
        title: 'Low trust recommendation candidate',
        status: 'unread',
        publishedAt: sharedPublishedAt,
        advertisementScore: 70,
        toneScore: 70,
        qualityScore: 70,
        interestScore: 0.5
      });
      const [briefingPreference, briefingPreferenceCreated] =
        await BriefingPreference.findOrCreate({
          where: { userId: user.id },
          defaults: { prioritizeHighTrust: false }
        });
      const originalBriefingPrioritizeHighTrust = Boolean(
        briefingPreference.prioritizeHighTrust
      );

      try {
        await Setting.update(
          { prioritizeHighTrust: true },
          { where: { userId: user.id } }
        );
        await briefingPreference.update({ prioritizeHighTrust: true });

        const results = Object.fromEntries(await Promise.all(
          ['recommended', 'desc', 'asc', 'quality'].map(async sortValue => [
            sortValue,
            await searchArticles({
              userId: user.id,
              status: 'unread',
              sort: sortValue
            })
          ])
        ));
        const briefingRecommended = await searchArticles({
          userId: user.id,
          status: 'briefing',
          sort: 'recommended'
        });

        expect(results.recommended.itemIds.indexOf(lowTrustArticle.id))
          .toBeLessThan(results.recommended.itemIds.indexOf(highTrustArticle.id));
        expect(briefingRecommended.itemIds.indexOf(lowTrustArticle.id))
          .toBeLessThan(briefingRecommended.itemIds.indexOf(highTrustArticle.id));

        for (const trustWeightedSort of ['desc', 'asc', 'quality']) {
          expect(results[trustWeightedSort].itemIds.indexOf(highTrustArticle.id))
            .toBeLessThan(results[trustWeightedSort].itemIds.indexOf(lowTrustArticle.id));
        }

        await Setting.update(
          { prioritizeHighTrust: false },
          { where: { userId: user.id } }
        );
        const recommendedWithoutPreference = await searchArticles({
          userId: user.id,
          status: 'unread',
          sort: 'recommended'
        });

        expect(recommendedWithoutPreference.itemIds.indexOf(lowTrustArticle.id))
          .toBeLessThan(recommendedWithoutPreference.itemIds.indexOf(highTrustArticle.id));
      } finally {
        await Setting.update(
          { prioritizeHighTrust: false },
          { where: { userId: user.id } }
        );
        if (briefingPreferenceCreated) {
          await briefingPreference.destroy();
        } else {
          await briefingPreference.update({
            prioritizeHighTrust: originalBriefingPrioritizeHighTrust
          });
        }
        await Article.destroy({
          where: { id: [highTrustArticle.id, lowTrustArticle.id] }
        });
        await Feed.destroy({
          where: { id: [highTrustFeed.id, lowTrustFeed.id] }
        });
      }
    });
  });

  // ============================
  // Limit
  // ============================

  describe('limit', () => {
    it('respects limit: search token', async () => {
      const result = await searchArticles({ userId: user.id, search: 'limit:2', status: '%' });
      expect(result.itemIds.length).toBe(2);
    });

    it('respects limitCount for smart folders', async () => {
      const result = await searchArticles({
        userId: user.id,
        status: '%',
        smartFolderSearch: true,
        limitCount: 3
      });
      expect(result.itemIds.length).toBe(3);
    });

    it('caps countOnly smart folder results with limitCount', async () => {
      const result = await searchArticles({
        userId: user.id,
        status: '%',
        smartFolderSearch: true,
        limitCount: 3,
        countOnly: true
      });
      expect(result.articleCount).toBe(3);
      expect(result).not.toHaveProperty('itemIds');
    });

    it('allows trusted internal callers to clamp an expression result limit', async () => {
      const result = await searchArticles({
        userId: user.id,
        search: 'limit:4',
        status: '%',
        executionBounds: { maxResults: 2, maxCandidates: 5 }
      });

      expect(result.itemIds).toHaveLength(2);
    });

    it('rejects invalid internal execution bounds', async () => {
      await expect(searchArticles({
        userId: user.id,
        executionBounds: { maxResults: 50, maxCandidates: 49 }
      })).rejects.toThrow('Invalid article search execution bounds');
    });
  });

  // ============================
  // Date filters
  // ============================

  describe('date filters', () => {
    it.each(['@2026-02-31', '@2026-99-99'])(
      'keeps the default unread scope for invalid calendar date %s',
      async invalidDate => {
        const result = await searchArticles({ userId: user.id, search: invalidDate });

        expect(result.itemIds).toContain(articles.recent.id);
        expect(result.itemIds).not.toContain(articles.saved.id);
        expect(result.itemIds).not.toContain(articles.openedOriginal.id);
      }
    );

    it('filters by @today (last 24h)', async () => {
      const result = await searchArticles({ userId: user.id, search: '@today', status: '%' });
      // recent (1h ago) and lowQuality (6h ago) are within 24h
      expect(result.itemIds).toContain(articles.recent.id);
      expect(result.itemIds).toContain(articles.lowQuality.id);
      // old (72h ago) is not within 24h
      expect(result.itemIds).not.toContain(articles.old.id);
    });

    it('filters by @lastweek', async () => {
      const result = await searchArticles({ userId: user.id, search: '@lastweek', status: '%' });
      // All articles are within 7 days
      expect(result.itemIds.length).toBe(5);
    });
  });

  // ============================
  // Response shape
  // ============================

  describe('response shape', () => {
    it('returns query metadata and itemIds array', async () => {
      const result = await searchArticles({ userId: user.id });
      expect(result).toHaveProperty('query');
      expect(result).toHaveProperty('itemIds');
      expect(result.query).toHaveProperty('userId', user.id);
      expect(Array.isArray(result.itemIds)).toBe(true);
    });

    it('echoes back search string in response', async () => {
      const result = await searchArticles({ userId: user.id, search: 'hello' });
      expect(result.query.search).toBe('hello');
    });

    it('echoes back tag filter in response', async () => {
      const result = await searchArticles({ userId: user.id, search: 'tag:docker', status: '%' });
      expect(result.query.tag).toBe('docker');
    });

    it('echoes back date token in response', async () => {
      const result = await searchArticles({ userId: user.id, search: '@today', status: '%' });
      expect(result.query.date).toBe('today');
    });

    it('returns articleCount without itemIds for countOnly queries', async () => {
      const result = await searchArticles({ userId: user.id, status: '%', countOnly: true });
      expect(result).toHaveProperty('query');
      expect(result.articleCount).toBe(5);
      expect(result).not.toHaveProperty('itemIds');
    });

    it('reuses explicit Smart Folder thresholds and feed scope without lookup queries', async () => {
      const settingLookup = vi.spyOn(Setting, 'findOne');
      const feedLookup = vi.spyOn(Feed, 'findAll');

      try {
        const result = await searchArticles({
          userId: user.id,
          minAdvertisementScore: 0,
          minToneScore: 0,
          minQualityScore: 0,
          minOverallQualityScore: 0,
          resolvedFeedIds: [feed.id],
          smartFolderSearch: true,
          countOnly: true
        });

        expect(result.articleCount).toBe(3);
        expect(settingLookup).not.toHaveBeenCalled();
        expect(feedLookup).not.toHaveBeenCalled();
      } finally {
        settingLookup.mockRestore();
        feedLookup.mockRestore();
      }
    });

    it('returns zero for countOnly tag queries without matches', async () => {
      const result = await searchArticles({
        userId: user.id,
        search: 'tag:missing',
        status: '%',
        countOnly: true
      });
      expect(result.articleCount).toBe(0);
      expect(result).not.toHaveProperty('itemIds');
    });
  });
});
