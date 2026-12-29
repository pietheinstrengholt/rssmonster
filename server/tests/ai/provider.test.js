import { describe, expect, it, vi } from 'vitest';
import { createInferenceProvider } from '../../services/ai/providers/inference.js';

describe('RSSMonster inference provider adapter', () => {
  it.each([
    ['embedTexts', ['text'], '/api/embeddings', { texts: ['text'] }, 'embeddings'],
    ['classifyArticle', { text: 'Article' }, '/api/classifications/article', { text: 'Article' }, 'classification'],
    ['generateSmartFolderRecommendations', { insights: {} }, '/api/smart-folder-recommendations', { insights: {} }, 'smart-folders'],
    ['rediscoverFeed', { feedName: 'Feed' }, '/api/feed-rediscovery', { feedName: 'Feed' }, 'feed-rediscovery'],
    ['generateSemanticLabels', { event: true }, '/api/semantic-labels', { event: true }, 'semantic-labels'],
    ['assistantChat', { input: [] }, '/api/assistant/model', { request: { input: [] } }, 'assistant']
  ])('maps %s to the established route and circuit without retries', async (method, input, path, payload, circuitKey) => {
    const json = vi.fn().mockResolvedValue({ result: true });
    const inference = createInferenceProvider({ json, stream: vi.fn() });
    const options = { requestId: 'adapter-request', signal: new AbortController().signal, timeoutMs: 10 };
    await expect(inference[method](input, options)).resolves.toEqual({ result: true });
    expect(json).toHaveBeenCalledExactlyOnceWith(path, payload, { ...options, circuitKey });
  });
  it('keeps long article classification within the JSON limit and preserves both ends and metadata', async () => {
    const json = vi.fn();
    const provider = createInferenceProvider({ json });
    const opening = 'A'.repeat(3500);
    const ending = 'Z'.repeat(500);
    const text = opening + '界'.repeat(35000) + ending;
    const metadata = { title: 'News', feedName: 'Daily', categories: ['World'], language: 'en' };
    const input = { ...metadata, text };

    await provider.classifyArticle(input);

    const [, body] = json.mock.calls[0];
    expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThanOrEqual(100 * 1024);
    expect(body).toMatchObject(metadata);
    expect(body.text.startsWith(opening)).toBe(true);
    expect(body.text.endsWith(ending)).toBe(true);
    expect(input.text).toBe(text);
  });

  it('maps administrative GETs and NDJSON streaming without changing options', async () => {
    const json = vi.fn();
    const stream = vi.fn();
    const inference = createInferenceProvider({ json, stream });
    const options = { requestId: 'admin-request' };
    await inference.getEmbeddingInfo(options);
    await inference.getHealth(options);
    await inference.getReadiness(options);
    expect(json.mock.calls).toEqual([
      ['/api/embeddings/info', undefined, { ...options, method: 'GET', circuitKey: 'embeddings' }],
      ['/health', undefined, { ...options, method: 'GET', circuitKey: 'health', includeHttpStatus: true }],
      ['/ready', undefined, { ...options, method: 'GET', circuitKey: 'readiness', includeHttpStatus: true }]
    ]);
    inference.assistantStream({ input: [] }, options);
    expect(stream).toHaveBeenCalledExactlyOnceWith('/api/assistant/model/stream', { request: { input: [] } }, { ...options, circuitKey: 'assistant' });
  });
});
