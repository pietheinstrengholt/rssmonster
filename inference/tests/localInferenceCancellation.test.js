import { describe, expect, it, vi } from 'vitest';
import { createEmbeddingService } from '../src/embeddings/embeddingService.js';
import { createQwenGenerationProvider } from '../src/generation/providers/qwenGenerationProvider.js';
import { createModernBertArticleScoringProvider } from '../src/classifications/providers/modernBertArticleScoringProvider.js';
import { runLocalInference } from '../src/queue/localInferencePriorityGate.js';

describe('cancellation while waiting for another local model', () => {
  it.each(['generation', 'scoring', 'embedding'])('never starts cancelled %s work', async capability => {
    const release = Promise.withResolvers();
    const holding = runLocalInference(() => release.promise, { priority: 100 });
    const controller = new AbortController();
    const { signal } = controller;
    const dependencies = { configureCache: vi.fn(), logger: { log: vi.fn() } };
    const embed = vi.fn();
    const requests = {
      generation: () => createQwenGenerationProvider({ dependencies }).generate({ signal }),
      scoring: () => createModernBertArticleScoringProvider({ dependencies }).score({ signal, text: 'sample' }),
      embedding: () => createEmbeddingService({
        environment: { EMBEDDING_PROVIDER: 'local' },
        provider: { embed, getMetadata: () => ({}) }
      }).embed(['sample'], { signal })
    };
    try {
      const result = requests[capability]();
      controller.abort();
      await expect(result).rejects.toMatchObject({ name: 'InferenceQueueAbortError' });
    } finally {
      release.resolve();
      await holding;
    }
    await runLocalInference(() => {}, { priority: 0 });
    expect(dependencies.configureCache).not.toHaveBeenCalled();
    expect(embed).not.toHaveBeenCalled();
  });
});
