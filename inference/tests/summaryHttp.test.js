import { afterEach, expect, it, vi } from 'vitest';
import request from 'supertest';

const generate = vi.hoisted(() => vi.fn());
vi.mock('../src/modelExecutor.js', () => ({
  modelExecutor: { model: capability => ({
    run: capability === 'generation' ? generate : async () => ({ qualityScore: 90 }),
    isLoaded: () => true
  }) }
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  generate.mockReset();
});

const article = { text: 'Confidential source. Another sentence. Final fact. '.repeat(12), categories: ['News'] };

it.each([
  ['', 'empty'],
  ['private response', 'malformed'],
  ['null', 'invalid_shape'],
  ['{"contentSummaryBullets":42}', 'invalid_shape'],
  ['{"contentSummaryBullets":[]}', 'empty_array'],
  ['{"contentSummaryBullets":[null," "]}', 'filtered'],
  ['{"contentSummaryBullets":["unfinished', 'limit_incomplete']
])('retries an empty local summary once and extracts facts without leaking content (%s)', async (text, reason) => {
  vi.stubEnv('GENERATION_PROVIDER', 'local');
  vi.stubEnv('CLASSIFICATION_PROVIDER', 'local');
  vi.stubEnv('INFERENCE_DEBUG', 'true');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  generate.mockImplementation(async ({ maxNewTokens }) => ({
    text, completionTokens: reason === 'limit_incomplete' ? maxNewTokens : 12
  }));
  const { createApp } = await import('../src/app.js');
  const response = await request(createApp()).post('/api/classifications/article').send(article);
  expect(response.status).toBe(200);
  expect(response.body.contentSummaryBullets).toEqual(['Confidential source.', 'Another sentence.', 'Final fact.']);
  expect(response.body.tags).toEqual([]);
  expect(generate).toHaveBeenCalledTimes(2);
  const logs = JSON.stringify(log.mock.calls);
  expect(logs).toContain('outcome=' + reason);
  expect(logs).toContain('completionTokens=');
  expect(logs).not.toMatch(/Confidential source|private response|unfinished/);
});

it('retains only complete facts from a capped local response and reports recovery', async () => {
  vi.stubEnv('GENERATION_PROVIDER', 'local');
  vi.stubEnv('CLASSIFICATION_PROVIDER', 'local');
  vi.stubEnv('INFERENCE_DEBUG', 'true');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  generate.mockImplementation(async ({ maxNewTokens }) => ({
    text: JSON.stringify({ contentSummaryBullets: ['One, two', 'A "quote"', 'Three', 'unfinished'] }).slice(0, -4),
    completionTokens: maxNewTokens
  }));
  const { createApp } = await import('../src/app.js');
  const response = await request(createApp()).post('/api/classifications/article').send(article);
  expect(response.body.contentSummaryBullets).toEqual(['One, two', 'A "quote"', 'Three']);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(log.mock.calls)).toContain('parse=recovered');
});

it('allows one embedding handoff while keeping generation and health responsive', async () => {
  vi.stubEnv('GENERATION_PROVIDER', 'local');
  vi.stubEnv('CLASSIFICATION_PROVIDER', 'local');
  vi.stubEnv('EMBEDDING_PROVIDER', 'local');
  vi.stubEnv('INFERENCE_DEBUG', 'true');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const { createApp } = await import('../src/app.js');
  const order = [];
  const first = Promise.withResolvers();
  const provider = {
    getMetadata: () => ({ modelId: 'test' }),
    isLoaded: () => true,
    embed: async ([text]) => {
      order.push(text);
      if (text === 'first') await first.promise;
      return [[1]];
    }
  };
  generate.mockImplementation(async () => {
    order.push('summary');
    return { text: '{"contentSummaryBullets":["a"]}', completionTokens: 10 };
  });
  const app = createApp({ provider });
  const post = (path, body) => request(app).post('/api/' + path).send(body).then(response => response.status);
  const pending = count => log.mock.calls.some(([line]) =>
    line.includes('embedding-queue stage=queued') && line.includes('pending=' + count));
  const requests = [post('embeddings', { texts: ['first'] })];
  try {
    await vi.waitFor(() => expect(order).toEqual(['first']));
    requests.push(post('embeddings', { texts: ['second'] }));
    await vi.waitFor(() => expect(pending(1)).toBe(true));
    requests.push(post('embeddings', { texts: ['third'] }));
    requests.push(post('classifications/article', article));
    await vi.waitFor(() => {
      expect(pending(2)).toBe(true);
      expect(JSON.stringify(log.mock.calls)).toContain('generation-queue stage=inference_started');
    });
    await request(app).get('/health').expect(200);
  } finally {
    first.resolve();
  }
  expect(await Promise.all(requests)).toEqual([200, 200, 200, 200]);
  expect(order).toEqual(['first', 'second', 'summary', 'third']);
});

it('counts summary outcomes from HTTP requests even when debug logging is off', async () => {
  vi.stubEnv('GENERATION_PROVIDER', 'local');
  vi.stubEnv('CLASSIFICATION_PROVIDER', 'local');
  vi.stubEnv('INFERENCE_DEBUG', 'false');
  const { createApp } = await import('../src/app.js');
  const { startResourceMonitor } = await import('../src/resourceMonitor.js');
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const logger = { log: vi.fn() };
  const stop = startResourceMonitor(logger);
  try {
    vi.advanceTimersByTime(60000);
    generate.mockResolvedValue({ text: 'not JSON', completionTokens: 11 });
    await request(createApp()).post('/api/classifications/article').send(article).expect(200);
    vi.advanceTimersByTime(60000);
    expect(logger.log.mock.lastCall[1].summaries).toMatchObject({ malformed: { count: 2, completionTokens: 22 } });
    expect(logger.log.mock.lastCall[1].articleGeneration).toEqual({ retries: 1, fallbacks: 1, incomplete: 0 });
    vi.advanceTimersByTime(60000);
    expect(logger.log.mock.lastCall[1].summaries).toEqual({});
    expect(logger.log.mock.lastCall[1].articleGeneration).toEqual({ retries: 0, fallbacks: 0, incomplete: 0 });
    await request(createApp()).post('/api/classifications/article').send({ text: '!'.repeat(500) }).expect(200);
    vi.advanceTimersByTime(60000);
    expect(logger.log.mock.lastCall[1].articleGeneration).toEqual({ retries: 1, fallbacks: 1, incomplete: 1 });
  } finally {
    stop();
    vi.useRealTimers();
  }
});
