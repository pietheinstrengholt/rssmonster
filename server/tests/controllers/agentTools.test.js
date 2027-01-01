import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import db from '../../models/index.js';
import { createAgentToolToken, requireAgentToolToken } from '../../services/agent/toolAuthentication.js';
import { postAgentTool } from '../../controllers/agentTools.js';
import { createRssMonsterToolRegistry } from '../../services/agent/rssMonsterAgentTools.js';
import { getJwtSecret } from '../../config/auth.js';

const app = express();
app.use(express.json());
app.post('/tools', requireAgentToolToken, postAgentTool);
let owner;
let other;
const call = (token, name, input = {}) => request(app).post('/tools')
  .set('Authorization', `Bearer ${token}`).send({ name, input });
const tokenFor = (user, tools = ['current_time', 'search_feed_by_name']) => createAgentToolToken({ userId: user.id }, tools);

describe('authenticated agent tool callbacks', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    owner = await db.User.create({ username: `agent-owner-${randomUUID()}` });
    other = await db.User.create({ username: `agent-other-${randomUUID()}` });
  });

  it('can only propose a refresh through the model callback', async () => {
    const token = tokenFor(owner, ['crawl']);
    expect((await call(token, 'crawl')).status).toBe(400);
    const limited = await call(token, 'crawl', { scope: 'subset' });
    expect(limited.body.result.data.requiresConfirmation).toBe(false);
    const response = await call(token, 'crawl', { scope: 'all' });
    expect(response.body.result.data).toEqual({ requiresConfirmation: true });
    expect(await db.CrawlRun.count({ where: { userId: owner.id } })).toBe(0);
  });

  it('counts only visible tags and sorts by the requested timestamp', async () => {
    const userId = owner.id;
    const category = await db.Category.create({ userId, name: 'Science' });
    const feed = await db.Feed.create({ userId, categoryId: category.id, feedName: 'Daily', url: 'https://daily.example' });
    const { handlers } = createRssMonsterToolRegistry(userId);
    for (const [title, day, filteredInd] of [['Old', 1, false], ['New', 2, false], ['Hidden', 3, true]]) {
      const article = await db.Article.create({ userId, feedId: feed.id, title, filteredInd, savedInd: 1,
        publishedAt: new Date(Date.UTC(2026, 1, 4 - day)), savedAt: new Date(Date.UTC(2026, 1, day)) });
      await db.Tag.create({ userId, articleId: article.id, name: filteredInd ? 'hidden' : 'visible' });
    }
    expect((await handlers.get('popular_tags')({})).data.popularTags).toEqual([{ name: 'visible', count: 2 }]);
    expect((await handlers.get('search_tag_by_keyword')({ keyword: 'hid' })).data.tags).toEqual([]);
    const result = await handlers.get('search_articles')({ dateBasis: 'saved', saved: true });
    expect(result.data.articles.map(a => a.title)).toEqual(['New', 'Old']);
    for (const [tool, filters] of [['articles_by_feed_id', { feedId: feed.id }],
      ['search_articles_by_time', { from: '2026-01-01T00:00:00Z' }]]) {
      const page = await handlers.get(tool)({ ...filters, dateBasis: 'saved' });
      expect(page.data.articles.map(a => new Date(a.matchedAt).getUTCDate())).toEqual([2, 1]);
    }
    const opened = await handlers.get('search_articles')({ openedOriginal: true, dateBasis: 'read',
      from: '2026-01-01T00:00:00Z' });
    expect(opened.data.dateNote).toContain('readAt');
    expect(opened.data.dateNote).toContain('click time');
    const lookup = await handlers.get('search_feed_by_name')({ feedName: 'Science' });
    expect(lookup.data.categories).toEqual([{ id: category.id, name: 'Science' }]);
    const feeds = await handlers.get('feeds')({});
    expect(feeds.data.feeds[0]).not.toHaveProperty('authenticationUsername');
    expect((await handlers.get('search_feed_by_name')({ feedName: 'Daily' })).data.matches[0].categoryName).toBe('Science');
  });

  it('exports serializable schemas for all shared tools and validates input on the server', async () => {
    const registry = createRssMonsterToolRegistry(owner.id);
    expect(JSON.parse(JSON.stringify(registry.definitions))).toHaveLength(19);
    const result = await call(tokenFor(owner), 'current_time');
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ result: { ok: true, data: { now: expect.any(String) } } });
    expect((await call(tokenFor(owner), 'current_time', { userId: other.id })).status).toBe(400);
    expect((await call(tokenFor(owner), 'search_feed_by_name', { feedName: 123 })).status).toBe(400);
  });

  it('keeps database results scoped to the token owner', async () => {
    const ownerCategory = await db.Category.create({ userId: owner.id, name: 'Owner' });
    const otherCategory = await db.Category.create({ userId: other.id, name: 'Other' });
    await db.Feed.bulkCreate([
      { userId: owner.id, categoryId: ownerCategory.id, feedName: 'Owner news', url: 'https://owner.example/rss' },
      { userId: other.id, categoryId: otherCategory.id, feedName: 'Private news', url: 'https://other.example/rss' }
    ]);
    const result = await call(tokenFor(owner), 'search_feed_by_name', { feedName: 'news' });
    expect(result.status).toBe(200);
    expect(JSON.stringify(result.body)).toContain('Owner news');
    expect(JSON.stringify(result.body)).not.toContain('Private news');
  });

  it('returns the tagged article through articles_by_tag without exposing createdAt', async () => {
    const userId = owner.id;
    const category = await db.Category.create({ userId, name: 'News' });
    const feed = await db.Feed.create({
      userId, categoryId: category.id, feedName: 'News', url: 'https://news.example/rss'
    });
    const article = await db.Article.create({
      userId, feedId: feed.id, title: 'Weekly pick', status: 'unread', publishedAt: new Date()
    });
    await db.Tag.create({ userId, articleId: article.id, name: 'weekly-pick' });

    const token = tokenFor(owner, ['articles_by_tag']);
    const { body } = await call(token, 'articles_by_tag', { tag: 'weekly-pick' });
    expect(body.result).toMatchObject({
      ok: true,
      data: { articles: [{ id: article.id, title: 'Weekly pick' }] }
    });
    expect(body.result.data.articles[0]).not.toHaveProperty('createdAt');
  });

  it('rejects normal login tokens and prevents callback tokens from becoming login tokens', async () => {
    const normal = jwt.sign({ userId: owner.id, accountKey: owner.accountKey }, getJwtSecret());
    expect((await call(normal, 'current_time')).status).toBe(401);
    expect(() => jwt.verify(tokenFor(owner), getJwtSecret())).toThrow();
    expect((await request(app).post('/tools').send({ name: 'current_time' })).status).toBe(401);
  });

  it('rejects expired, tampered and out-of-scope tokens', async () => {
    const token = tokenFor(owner, ['current_time']);
    expect((await call(token, 'crawl')).status).toBe(403);
    expect((await call(token.slice(0, -5) + 'xxxxx', 'current_time')).status).toBe(401);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 301_000);
      expect((await call(token, 'current_time')).status).toBe(401);
    } finally {
      vi.useRealTimers();
    }
  });

  it('invalidates callbacks after password changes or account deletion', async () => {
    const token = tokenFor(owner);
    await owner.update({ passwordChangedAt: new Date() });
    expect((await call(token, 'current_time')).status).toBe(401);
    const otherToken = tokenFor(other);
    await other.destroy();
    expect((await call(otherToken, 'current_time')).status).toBe(401);
  });

  it('rejects unknown tool names without executing a handler', async () => {
    expect((await call(tokenFor(owner, ['unknown']), 'unknown')).status).toBe(404);
  });
});
