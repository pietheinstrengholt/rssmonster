import { modelExecutor } from '../../modelExecutor.js';
import { getEmbeddingConfig } from '../../config/config.js';
import { createOpenAIEmbeddingProvider } from './openaiEmbeddingProvider.js';
import { createQwenEmbeddingProvider } from './qwenEmbeddingProvider.js';

export const createEmbeddingProvider = (environment = process.env) => {
  const { provider } = getEmbeddingConfig(environment);
  if (provider !== 'local') return createOpenAIEmbeddingProvider({ environment });
  // Explicit environments belong to standalone callers. The worker inherits the server environment.
  if (environment !== process.env) return createQwenEmbeddingProvider({ environment });
  const execution = modelExecutor.model('embedding');
  const { getMetadata } = createQwenEmbeddingProvider({ environment });
  return Object.freeze({
    initialize: execution.initialize,
    isLoaded: execution.isLoaded,
    embed: execution.run,
    getMetadata
  });
};
