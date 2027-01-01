import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const mocks = vi.hoisted(() => ({ clients: [], assistants: [], localGenerate: vi.fn(), localScore: vi.fn() }));
vi.mock('openai', () => ({
  default: vi.fn(function Client(options) {
    this.options = options;
    this.chat = { completions: { create: vi.fn().mockResolvedValue({ choices: [{ message: { content: JSON.stringify({
      contentSummaryBullets: ['summary'], tags: ['tag'], advertisementScore: 80,
      toneScore: 90, qualityScore: 80, smartFolders: [], url: null, event: 'Example event'
    }) } }] }) } };
    this.embeddings = { create: vi.fn().mockResolvedValue({ data: [{ embedding: [0.1, 0.2] }] }) };
    mocks.clients.push(this);
  })
}));
vi.mock('@openai/agents', () => ({
  NoopTrace: class {},
  withTrace: (_, run) => run(),
  OpenAIProvider: vi.fn(function Provider(options) {
    this.options = options;
    this.getModel = vi.fn(() => ({ getResponse: vi.fn().mockResolvedValue({ output: [] }) }));
    mocks.assistants.push(this);
  })
}));
vi.mock('../src/generation/providers/qwenGenerationProvider.js', () => ({ default: { generate: mocks.localGenerate } }));
vi.mock('../src/classifications/providers/modernBertArticleScoringProvider.js', () => ({ default: { score: mocks.localScore } }));

beforeEach(() => {
  vi.resetModules();
  mocks.clients.length = 0;
  mocks.assistants.length = 0;
  mocks.localGenerate.mockReset().mockResolvedValue('{}');
  mocks.localScore.mockReset();
  vi.stubEnv('EMBEDDING_API_KEY', '');
    vi.stubEnv('EMBEDDING_BASE_URL', 'https://api.openai.com/v1');
vi.stubEnv('GENERATION_API_KEY', '');
    vi.stubEnv('GENERATION_BASE_URL', 'https://api.openai.com/v1');
vi.stubEnv('CLASSIFICATION_API_KEY', '');
    vi.stubEnv('CLASSIFICATION_BASE_URL', 'https://api.openai.com/v1');
vi.stubEnv('ASSISTANT_API_KEY', '');
    vi.stubEnv('ASSISTANT_BASE_URL', 'https://api.openai.com/v1');
  vi.stubEnv('EMBEDDING_BASE_URL', '');
vi.stubEnv('GENERATION_BASE_URL', '');
vi.stubEnv('CLASSIFICATION_BASE_URL', '');
vi.stubEnv('ASSISTANT_BASE_URL', '');
  for (const capability of ['EMBEDDING', 'GENERATION', 'CLASSIFICATION', 'ASSISTANT']) {
    vi.stubEnv(`${capability}_PROVIDER`, 'openai-compatible');
    vi.stubEnv(`${capability}_BASE_URL`, `http://${capability.toLowerCase()}.example/v1`);
    vi.stubEnv(`${capability}_API_KEY`, `${capability}-secret`);
    vi.stubEnv(`${capability}_MODEL`, `${capability}-model`);
  }
  vi.stubEnv('EMBEDDING_DIMENSIONS', '2');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const callsFor = capability => mocks.clients
  .filter(client => client.options.baseURL === `http://${capability.toLowerCase()}.example/v1`)
  .flatMap(client => client.chat.completions.create.mock.calls.map(([body]) => body));

describe('independent compatible capability routing', () => {
  it.each([['', ''], ['none', 'low'], ['none', ''], ['', 'none']])(
    'routes capabilities independently with generation effort=%s and scoring effort=%s', async (generationEffort, classificationEffort) => {
    vi.stubEnv('GENERATION_REASONING_EFFORT', generationEffort);
    vi.stubEnv('CLASSIFICATION_REASONING_EFFORT', classificationEffort);
    const { default: analyze } = await import('../src/classifications/articleClassificationService.js');
    const { getSmartFolderRecommendations } = await import('../src/smartFolderRecommendations/smartFolderRecommendationService.js');
    const { rediscoverRssUrl } = await import('../src/feedRediscovery/feedRediscoveryService.js');
    const { generateSemanticLabels } = await import('../src/semanticLabels/semanticLabelService.js');
    const { createEmbeddingProvider } = await import('../src/embeddings/providers/index.js');
    const { createAssistantModelService } = await import('../src/assistant/assistantModelService.js');
    const result = await analyze({ text: 'Article content '.repeat(50) });
    expect(result).toMatchObject({ contentSummaryBullets: ['summary'], tags: ['tag'], qualityScore: 80 });
    await getSmartFolderRecommendations({ insights: {} });
    await rediscoverRssUrl({ feedName: 'Feed', websiteUrl: 'https://feed.example', oldRssUrl: 'https://feed.example/rss' });
    await generateSemanticLabels({ context: 'Example article', event: true });
    await expect(createEmbeddingProvider().embed(['text'])).resolves.toEqual([[0.1, 0.2]]);
    await createAssistantModelService().respond({ request: {} });

    expect(callsFor('GENERATION')).toHaveLength(5);
    expect(callsFor('GENERATION').every(body => body.model === 'GENERATION-model')).toBe(true);
    expect(callsFor('CLASSIFICATION')).toHaveLength(1);
    expect(callsFor('CLASSIFICATION')[0].model).toBe('CLASSIFICATION-model');
    for (const [capability, effort] of [['GENERATION', generationEffort], ['CLASSIFICATION', classificationEffort]]) {
      for (const body of callsFor(capability)) {
        if (effort) expect(body.reasoning_effort).toBe(effort);
        else expect(body).not.toHaveProperty('reasoning_effort');
      }
    }
    for (const client of mocks.clients) {
      const capability = new URL(client.options.baseURL).hostname.split('.')[0].toUpperCase();
      expect(client.options.apiKey).toBe(`${capability}-secret`);
    }
    const embedding = mocks.clients.find(client => client.options.apiKey === 'EMBEDDING-secret');
    expect(embedding.embeddings.create).toHaveBeenCalledWith({ model: 'EMBEDDING-model', input: ['text'], encoding_format: 'float' });
    expect(mocks.assistants[0].options).toEqual({ apiKey: 'ASSISTANT-secret', baseURL: 'http://assistant.example/v1', useResponses: false });
    expect(mocks.assistants[0].getModel).toHaveBeenCalledWith('ASSISTANT-model');
    expect(mocks.localGenerate).not.toHaveBeenCalled();
    expect(mocks.localScore).not.toHaveBeenCalled();
  });

  it('runs external classification with local generation and no generation credentials', async () => {
    vi.stubEnv('GENERATION_PROVIDER', 'local');
    vi.stubEnv('GENERATION_API_KEY', '');
    const { default: analyze } = await import('../src/classifications/articleClassificationService.js');
    expect(await analyze({ text: 'Article content '.repeat(50) })).toMatchObject({ qualityScore: 80 });
    expect(callsFor('CLASSIFICATION')).toHaveLength(1);
    expect(callsFor('GENERATION')).toHaveLength(0);
    expect(mocks.localGenerate).toHaveBeenCalledTimes(2);
  });

  it('runs external generation with local classification and no classification credentials', async () => {
    vi.stubEnv('CLASSIFICATION_PROVIDER', 'local');
    vi.stubEnv('CLASSIFICATION_API_KEY', '');
    mocks.localScore.mockResolvedValue({ advertisementScore: 80, toneScore: 80, qualityScore: 80 });
    const { default: analyze } = await import('../src/classifications/articleClassificationService.js');
    await analyze({ text: 'Article content '.repeat(50) });
    expect(callsFor('GENERATION')).toHaveLength(2);
    expect(callsFor('CLASSIFICATION')).toHaveLength(0);
    expect(mocks.localScore).toHaveBeenCalledOnce();
  });

  it('preserves the safe HTTP failure and request ID contract for external scoring', async () => {
    const output = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { createApp } = await import('../src/app.js');
      const app = createApp({ logger: output });
      const client = mocks.clients.find(client => client.options.apiKey === 'CLASSIFICATION-secret');
      client.chat.completions.create.mockRejectedValue(new Error('secret prompt and response https://host/v1?token=private'));
      const response = await request(app).post('/api/classifications/article')
        .set('X-Request-ID', 'independent-provider-failure').send({ text: 'Article content '.repeat(20) });
      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Internal server error' });
      expect(response.headers['x-request-id']).toBe('independent-provider-failure');
      expect(JSON.stringify([...output.error.mock.calls, ...errorSpy.mock.calls])).not.toMatch(/secret|prompt|private/);
    } finally { errorSpy.mockRestore(); }
  });
});


describe('truncated structured responses', () => {
  it('correlates the budget diagnostic with the failed HTTP request', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = { error: vi.fn(), log: vi.fn() };
    const { createApp } = await import('../src/app.js');
    const app = createApp({ logger });
    for (const client of mocks.clients) {
      client.chat.completions.create.mockResolvedValue({
        choices: [{ finish_reason: 'length', message: { content: '', reasoning: 'private trace' } }],
        usage: { completion_tokens: 96 }
      });
    }
    const response = await request(app).post('/api/semantic-labels')
      .set('X-Request-ID', 'structured-budget-test').send({ context: 'private input', island: true });
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'Semantic labeling failed' });
    expect(warn.mock.calls[0][1]).toMatchObject({
      code: 'INFERENCE_COMPLETION_BUDGET_EXHAUSTED', requestId: 'structured-budget-test',
      operation: 'semantic-labels', completionTokens: 96, hasReasoning: true
    });
    expect(logger.error.mock.calls[0][1]).toMatchObject({ code: 'INFERENCE_COMPLETION_BUDGET_EXHAUSTED' });
    expect(JSON.stringify([...warn.mock.calls, ...logger.error.mock.calls])).not.toContain('private');
  });

  it.each([
    ['semanticLabels/semanticLabelService.js', 'generateSemanticLabels', { context: 'Test evidence', island: true }],
    ['classifications/articleClassificationService.js', 'generateBulletSummary', { text: 'Test', categories: [] }],
    ['classifications/articleClassificationService.js', 'generateTags', { text: 'Test', categories: [] }],
    ['classifications/articleClassificationService.js', 'scoreArticle', { text: 'Test', categories: [] }],
    ['smartFolderRecommendations/smartFolderRecommendationService.js', 'getSmartFolderRecommendations', { insights: {} }],
    ['feedRediscovery/feedRediscoveryService.js', 'rediscoverRssUrl', { websiteUrl: 'https://example.com' }]
  ])('%s rejects a reasoning-only completion instead of returning fallback values', async (path, operation, input) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const service = await import(/* @vite-ignore */ `../src/${path}`);
    for (const client of mocks.clients) {
      client.chat.completions.create.mockResolvedValue({
        choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: 'private reasoning' } }]
      });
    }
    await expect(service[operation](input)).rejects.toMatchObject({ code: 'INFERENCE_COMPLETION_BUDGET_EXHAUSTED' });
    const diagnostic = console.warn.mock.calls.find(([message]) => message.includes('Structured completion'));
    expect(diagnostic[1]).toMatchObject({ hasReasoning: true, finishReason: 'length' });
    expect(JSON.stringify(console.warn.mock.calls)).not.toContain('private reasoning');
  });
});
