import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import mcp from '../../routes/mcp.js';
import { createAuthenticatedSession } from '../../services/auth/session.js';
import db from '../../models/index.js';
import { postAgent } from '../../controllers/agent.js';
import { postAgentTool } from '../../controllers/agentTools.js';
import { requireAgentToolToken } from '../../services/agent/toolAuthentication.js';

const listen = async app => {
  const listener = app.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  return listener;
};
const url = listener => `http://127.0.0.1:${listener.address().port}`;
const close = listener => new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));

describe('server and inference agent boundary', () => {
  it('publishes the full catalog and scopes SDK calls to the signed-in account', async () => {
    const owner = await db.User.create({ username: `client-${randomUUID()}` });
    const other = await db.User.create({ username: `other-${randomUUID()}` });
    await db.Category.bulkCreate([{ userId: owner.id, name: 'Books' }, { userId: other.id, name: 'Private' }]);
    const { token } = await createAuthenticatedSession(owner);
    const server = await listen(express().use(express.json()).use('/mcp', mcp));
    const client = new Client({ name: 'rssmonster-test', version: '1' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`${url(server)}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } }
      }));
      expect(client.getInstructions()).toContain('RSSMonster');
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(19);
      const result = await client.callTool({ name: 'categories', arguments: {} });
      expect(result.structuredContent.data.categories.map(category => category.name)).toEqual(['Books']);
    } finally {
      await client.close();
      await close(server);
    }
  });

  it('streams an inference run and retrieves only the authenticated user data', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const user = await db.User.create({ username: `boundary-${randomUUID()}` });
    const other = await db.User.create({ username: `boundary-other-${randomUUID()}` });
    const category = await db.Category.create({ userId: user.id, name: 'Owner' });
    const otherCategory = await db.Category.create({ userId: other.id, name: 'Other' });
    await db.Feed.bulkCreate([
      { userId: user.id, categoryId: category.id, feedName: 'Owner news', url: 'https://owner.example/rss' },
      { userId: other.id, categoryId: otherCategory.id, feedName: 'Private news', url: 'https://other.example/rss' }
    ]);
    const serverApp = express();
    serverApp.use(express.json());
    serverApp.post('/api/agent/tools', requireAgentToolToken, postAgentTool);
    serverApp.post('/chat', (req, _res, next) => { req.userData = { userId: user.id }; next(); }, postAgent);
    const server = await listen(serverApp);
    let inference;
    try {
      const inferenceApp = express();
      inferenceApp.use(express.json({ limit: '1mb' }));
      // The external inference boundary is a protocol fixture. Its actual SDK loop
      // is tested in inference/, whose dependencies are installed independently in CI.
      inferenceApp.post('/api/assistant/run/stream', async (req, res) => {
        expect(req.headers['x-inference-api-key']).toBe('boundary-key');
        expect(req.body.tools).toHaveLength(11);
        const input = { feedName: 'news' };
        const name = 'search_feed_by_name';
        const callback = await fetch(`${url(server)}/api/agent/tools`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${req.body.toolToken}` },
          body: JSON.stringify({ name, input })
        });
        expect(callback.status).toBe(200);
        const { result } = await callback.json();
        expect(JSON.stringify(result)).toContain('Owner news');
        expect(JSON.stringify(result)).not.toContain('Private news');
        res.setHeader('Content-Type', 'application/x-ndjson');
        const text = '<p>Owner news</p><script>unsafe</script>';
        for (const event of [
          { type: 'tool_status', name, status: 'started' },
          { type: 'text', output: text },
          { type: 'complete', finalOutput: text, agentSetupMs: 1,
            toolResults: [{ name, input, result }], toolDurations: [{ name, durationMs: 1 }] }
        ]) res.write(`${JSON.stringify(event)}\n`);
        res.end();
      });
      inference = await listen(inferenceApp);
      vi.stubEnv('INFERENCE_BASE_URL', url(inference));
      vi.stubEnv('INFERENCE_API_KEY', 'boundary-key');
      const result = await request(serverApp).post('/chat').send({ input: 'Find news feeds' });
      expect(result.status).toBe(200);
      expect(result.text).toContain('event: tool_status');
      expect(result.text).toContain('event: history');
      expect(result.text).toContain('event: complete\ndata: {"output":"<p>Owner news</p>"}');
      expect(result.text).not.toContain('Private news');
      expect(result.text).not.toContain('boundary-key');
      expect(result.text).not.toContain('<script>');
    } finally {
      vi.unstubAllEnvs();
      if (inference) await close(inference);
      await close(server);
    }
  });
});
