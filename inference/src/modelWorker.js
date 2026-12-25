import { parentPort, workerData } from 'node:worker_threads';
import { createQwenEmbeddingProvider } from './embeddings/providers/qwenEmbeddingProvider.js';
import { createQwenGenerationProvider } from './generation/providers/qwenGenerationProvider.js';
import { createModernBertArticleScoringProvider } from './classifications/providers/modernBertArticleScoringProvider.js';

export const serveModels = (port, providers) => {
  const methods = { embedding: 'embed', scoring: 'score', generation: 'generate' };
  port.on('message', async ({ capability, operation, input }) => {
    try {
      const provider = providers[capability];
      const method = operation === 'initialize' ? 'initialize' : methods[capability];
      const result = await provider[method](input);
      port.postMessage({ result });
    } catch (error) {
      port.postMessage({ error });
    }
  });
};

if (workerData?.localModels) {
  // Request and queue diagnostics belong to the HTTP thread.
  const environment = { ...process.env, INFERENCE_DEBUG: 'false' };
  serveModels(parentPort, {
    embedding: createQwenEmbeddingProvider({ environment }),
    scoring: createModernBertArticleScoringProvider({ environment }),
    generation: createQwenGenerationProvider({ environment })
  });
}
