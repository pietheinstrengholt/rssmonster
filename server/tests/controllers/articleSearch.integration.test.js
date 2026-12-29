import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { getJwtSecret } from '../../config/auth.js';
import { createRssMonsterMcpServer } from '../../controllers/mcp.js';
import db from '../../models/index.js';
import articleRoutes from '../../routes/article.js';

describe('Unicode Article search', () => {
  const searches = ['İstanbul', 'istanbul', 'Istanbul', 'Ærø', 'ærø', 'ÆRØ'];
  let user;
  let article;

  beforeAll(async () => {
    user = await db.User.create({ username: randomUUID(), password: 'test', feverCredentialHash: randomUUID() });
    const userId = user.id;
    const category = await db.Category.create({ userId, name: 'Travel' });
    const feed = await db.Feed.create({
      userId, categoryId: category.id, feedName: 'Travel', url: 'https://example.com/travel.xml'
    });
    const defaults = { userId, feedId: feed.id, status: 'unread', publishedAt: new Date() };
    article = await db.Article.create({ ...defaults, title: 'Ferries in İstanbul', contentText: 'Ærø timetable' });
    await db.Article.create({ ...defaults, title: 'Other routes' });
  });

  it.each(searches)('finds %s through reader search', async search => {
    const app = express();
    app.use('/api/articles', articleRoutes);
    const token = jwt.sign({ userId: user.id, accountKey: user.accountKey }, getJwtSecret());
    const response = await request(app).get('/api/articles')
      .set('Authorization', `Bearer ${token}`)
      .query({ search, persistSettings: false })
      .expect(200);
    expect(response.body.itemIds).toEqual([article.id]);
  });

  it.each(searches.flatMap(search => [
    ['search_articles', { query: search }],
    ['search_articles_by_keyword', { search }]
  ]))('finds matching Articles through MCP %s with %j', async (name, args) => {
    const server = createRssMonsterMcpServer(user.id);
    const client = new Client({ name: 'search-test', version: '1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const result = await client.callTool({ name, arguments: args });
      expect(result.structuredContent.data.articles.map(item => item.id)).toEqual([article.id]);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
