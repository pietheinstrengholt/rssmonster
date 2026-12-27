import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({ generate: vi.fn() }));

vi.mock('../src/generation/providers/qwenGenerationProvider.js', () => ({
  default: {
    generate: mocked.generate,
    initialize: vi.fn(),
    getMetadata: () => ({ modelId: 'qwen/generation-model' }),
    isLoaded: () => true
  }
}));

describe('Qwen generation routing', () => {
  beforeEach(() => {
    vi.resetModules();
    mocked.generate.mockReset();
    vi.stubEnv('GENERATION_PROVIDER', 'local');
    vi.stubEnv('EMBEDDING_API_KEY', '');
    vi.stubEnv('EMBEDDING_BASE_URL', 'https://api.openai.com/v1');
vi.stubEnv('GENERATION_API_KEY', '');
    vi.stubEnv('GENERATION_BASE_URL', 'https://api.openai.com/v1');
vi.stubEnv('CLASSIFICATION_API_KEY', '');
    vi.stubEnv('CLASSIFICATION_BASE_URL', 'https://api.openai.com/v1');
vi.stubEnv('ASSISTANT_API_KEY', '');
    vi.stubEnv('ASSISTANT_BASE_URL', 'https://api.openai.com/v1');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('uses Qwen for article summaries and tags without an OpenAI key', async () => {
    mocked.generate.mockResolvedValueOnce({
      text: JSON.stringify({
        contentSummaryBullets: ['One', 'Two', 'Three'],
        keywords: 'Qwen, 模型, Qwen, local inference'
      }),
      completionTokens: 50
    });
    const { default: analyze } = await import('../src/classifications/articleClassificationService.js');
    const controller = new AbortController();
    const result = await analyze({
      text: 'Article content '.repeat(40),
      title: 'Generated locally',
      language: 'nl-NL',
      categories: []
    }, { requestId: 'article-request', signal: controller.signal });

    expect(result.contentSummaryBullets).toEqual(['One', 'Two', 'Three']);
    expect(result.tags).toEqual(['qwen', '模型', 'local inference']);
    expect(mocked.generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      requestId: 'article-request',
      signal: controller.signal,
      operation: 'article-bullet-summary',
      prompt: expect.stringContaining('Article language hint: nl-NL.')
    }));
  });

  it('preserves usable tags and replaces repeated facts with one alternate completion', async () => {
    mocked.generate
      .mockResolvedValueOnce('{"contentSummaryBullets":["One","One","One"],"keywords":["AI","News / Science",7]}')
      .mockResolvedValueOnce('{"contentSummaryBullets":["One","Two","Three"],"keywords":"other"}');
    const { default: analyze } = await import('../src/classifications/articleClassificationService.js');
    const result = await analyze({ text: 'Article content '.repeat(40) });
    expect(result.contentSummaryBullets).toEqual(['One', 'Two', 'Three']);
    expect(result.tags).toEqual(['ai', 'news', 'science']);
    expect(mocked.generate).toHaveBeenCalledTimes(2);
    expect(mocked.generate.mock.calls[0][0].prompt).not.toEqual(mocked.generate.mock.calls[1][0].prompt);
  });

  it('retains capped facts and recovers only usable keywords', async () => {
    mocked.generate
      .mockResolvedValueOnce({ text: '{"contentSummaryBullets":["One","Two","Three"],"keywords":"cut', completionTokens: 176 })
      .mockResolvedValueOnce('{"keywords":"keyword, Qwen, qwen, inference"}');
    const { default: analyze } = await import('../src/classifications/articleClassificationService.js');
    const result = await analyze({ text: 'Article content '.repeat(40) });
    expect(result.contentSummaryBullets).toEqual(['One', 'Two', 'Three']);
    expect(result.tags).toEqual(['qwen', 'inference']);
    expect(mocked.generate).toHaveBeenCalledTimes(2);
  });

  it('extracts missing fields from the source after two unusable completions', async () => {
    mocked.generate.mockResolvedValue('invalid JSON');
    const { default: analyze } = await import('../src/classifications/articleClassificationService.js');
    const result = await analyze({
      title: 'NS opens Utrecht station',
      text: 'Services began today. Trains run hourly. More routes will follow. ' + 'Details. '.repeat(60)
    });
    expect(result.contentSummaryBullets).toEqual(['Services began today.', 'Trains run hourly.', 'More routes will follow.']);
    expect(result.tags).toEqual(['opens', 'utrecht', 'station']);
    expect(mocked.generate).toHaveBeenCalledTimes(2);
  });

  it('uses Qwen for Smart Folder recommendations', async () => {
    mocked.generate.mockResolvedValue(JSON.stringify({
      smartFolders: [{ name: 'AI', query: 'ai', reason: 'Frequent topic' }]
    }));
    const { getSmartFolderRecommendations } = await import(
      '../src/smartFolderRecommendations/smartFolderRecommendationService.js'
    );

    await expect(getSmartFolderRecommendations(
      { insights: {} },
      { requestId: 'folder-request' }
    )).resolves.toMatchObject({
      smartFolders: [{ name: 'AI', query: 'ai' }]
    });
    expect(mocked.generate).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'folder-request',
      operation: 'smart-folder-recommendations'
    }));
  });

  it('uses Qwen for feed rediscovery', async () => {
    mocked.generate.mockResolvedValue(JSON.stringify({
      url: 'https://example.com/feed.xml',
      confidence: 0.9,
      reason: 'Official replacement feed.'
    }));
    const { rediscoverRssUrl } = await import(
      '../src/feedRediscovery/feedRediscoveryService.js'
    );

    await expect(rediscoverRssUrl({
      feedName: 'Example',
      websiteUrl: 'https://example.com',
      oldRssUrl: 'https://example.com/old.xml'
    }, { requestId: 'rediscovery-request' }))
      .resolves.toMatchObject({ url: 'https://example.com/feed.xml' });
    expect(mocked.generate).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'rediscovery-request',
      operation: 'feed-rediscovery'
    }));
  });
});
