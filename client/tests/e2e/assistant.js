import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { session } from './session.js';
import { createApp } from '../../../inference/src/app.js';
import { createAssistantAgentService } from '../../../inference/src/assistant/assistantAgentService.js';
import { createAssistantModelService } from '../../../inference/src/assistant/assistantModelService.js';

// Replace only the model. The real SDK, tool callback, pagination, link validation
// and SSE stream still have to work for the browser to receive clickable results.
const model = {
  async *getStreamedResponse({ input }) {
    const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
    const previous = input.find(item => item.role === 'assistant' && item.type === 'message');
    const cursor = previous?.content[0].text.match(/"nextCursor":"([^"]+)"/)?.[1];
    if (input.at(-1).role === 'user') {
      yield { type: 'response_done', response: { id: 'search', usage, output: [{
        type: 'function_call', name: 'search_articles', callId: 'page', arguments: JSON.stringify({ limit: 2, cursor })
      }] } };
      return;
    }
    const { data } = JSON.parse(input.at(-1).output.text);
    const html = '<ol>' + data.articles.map(({ title }) => `<li>${title}</li>`).join('') + '</ol>';
    yield { type: 'output_text_delta', delta: html };
    yield { type: 'response_done', response: { id: 'result', usage, output: [{
      type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: html }]
    }] } };
  }
};

function assistantInference(url) {
  const live = process.env.RSSMONSTER_LIVE_ASSISTANT === '1';
  const config = live ? parseEnv(readFileSync(new URL('../../../inference/.env', import.meta.url), 'utf8')) : {};
  const environment = {
    ASSISTANT_PROVIDER: 'openai-compatible', ASSISTANT_MODEL: 'gpt-6-luna', ASSISTANT_REASONING_EFFORT: 'none',
    ASSISTANT_BASE_URL: live ? config.ASSISTANT_BASE_URL : 'https://example.invalid/v1',
    ASSISTANT_API_KEY: live ? config.ASSISTANT_API_KEY : 'fixture',
    ASSISTANT_TOOL_URL: url + '/api/agent/tools'
  };
  const modelService = live ? createAssistantModelService({ environment }) : { getModel: () => model };
  return createApp({ environment, assistantAgentService: createAssistantAgentService({ environment, modelService }) });
}

test('Chat keeps the next page across desktop and phone navigation', async t => {
  const { page, articles } = await session(t, { assistantInference, size: 6, scroll: false });
  const chat = page.locator('.toolbar-chat-button');
  const field = page.locator('#chatTextarea');
  const answers = page.locator('.assistant-message-content');
  async function ask(question, start) {
    await field.fill(question);
    await field.press('Enter');
    const answer = answers.nth(start / 2);
    await answer.waitFor();
    await page.locator('#inputArea .loading-spinner').waitFor({ state: 'hidden', timeout: 30000 });
    assert.deepEqual(await answer.locator('a').evaluateAll(nodes => nodes.map(a => a.href)),
      articles.slice(start, start + 2).map(a => a.url));
    assert.ok((await answer.boundingBox()).y < page.viewportSize().height);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await chat.click();
  await ask('Show me my two most recently published articles with links.', 0);
  await chat.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  await page.getByRole('button', { name: 'Open Chat', exact: true }).click();
  await answers.first().waitFor();
  await ask('And the next two with links?', 2);
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  assert.equal(await answers.count(), 0);
});
