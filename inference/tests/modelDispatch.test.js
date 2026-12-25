import { expect, it, vi } from 'vitest';
import { createEmbeddingProvider } from '../src/embeddings/providers/index.js';
import generation from '../src/generation/providers/qwenGenerationProvider.js';
import scoring from '../src/classifications/providers/modernBertArticleScoringProvider.js';

const dispatch = vi.hoisted(() => vi.fn());
vi.mock('../src/modelExecutor.js', () => ({
  modelExecutor: {
    model: capability => ({
      initialize: () => dispatch(capability, 'load'),
      isLoaded: () => true,
      run: input => dispatch(capability, input)
    })
  }
}));

it('routes local service calls through the worker without forwarding cancellation or queue metadata', async () => {
  vi.stubEnv('EMBEDDING_PROVIDER', 'local');
  try {
    const embedding = createEmbeddingProvider();
    const options = { signal: new AbortController().signal, requestId: 'test', operation: 'sample' };
    for (const provider of [embedding, generation, scoring]) {
      await provider.initialize();
      expect(provider.isLoaded()).toBe(true);
    }
    await embedding.embed(['sample']);
    await generation.generate({ ...options, prompt: 'example' });
    await scoring.score({ ...options, text: 'sample' });
    expect(dispatch.mock.calls).toEqual([
      ['embedding', 'load'], ['generation', 'load'], ['scoring', 'load'],
      ['embedding', ['sample']], ['generation', { prompt: 'example' }], ['scoring', { text: 'sample' }]
    ]);
  } finally {
    vi.unstubAllEnvs();
  }
});
