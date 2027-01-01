import { once } from 'node:events';
import { createServer } from 'node:http';
import { expect, it } from 'vitest';
import { createAssistantModelService } from '../src/assistant/assistantModelService.js';

it('runs Chat Completions outside a Runner without exporting traces', async () => {
  const endpoint = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'test', model: 'gpt-6-luna', object: 'chat.completion', created: 1,
      choices: [{ index: 0, message: { role: 'assistant', content: 'Orchid' }, finish_reason: 'stop' }] }));
  }).listen(0, '127.0.0.1');
  await once(endpoint, 'listening');
  try {
    const service = createAssistantModelService({ environment: {
      ASSISTANT_PROVIDER: 'openai-compatible', ASSISTANT_BASE_URL: `http://127.0.0.1:${endpoint.address().port}/v1`,
      ASSISTANT_MODEL: 'gpt-6-luna', ASSISTANT_API_KEY: 'test'
    } });
    const result = await service.respond({ request: { input: 'Name a flower', modelSettings: {},
      tools: [], handoffs: [], outputType: 'text', tracing: false } });
    expect(result.output[0].content[0].text).toBe('Orchid');
  } finally {
    endpoint.close();
  }
});
