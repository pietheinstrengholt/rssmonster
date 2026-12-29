import { requestInferenceJson, requestInferenceStream } from '../../inference/inferenceClient.js';

// The classification route accepts 100 KiB. Preserve the first 3,500 characters
// used by extractive summaries and the final 500 used by generation and scoring.
const classificationPayload = input => {
  const { text } = input;
  if (text.length <= 4000) return input;
  return { ...input, text: `${text.slice(0, 3500)}\n...\n${text.slice(-500)}`.toWellFormed() };
};

// This adapter knows only the RSSMonster inference HTTP contract, never model providers.
export const createInferenceProvider = ({ json = requestInferenceJson, stream = requestInferenceStream } = {}) => ({
  embedTexts: (texts, { independent, ...options } = {}) => json('/api/embeddings',
    independent ? { texts, independent } : { texts }, { ...options, circuitKey: 'embeddings' }),
  getEmbeddingInfo: (options = {}) => json('/api/embeddings/info', undefined, {
    ...options, circuitKey: 'embeddings', method: 'GET'
  }),
  classifyArticle: (input, options = {}) => json('/api/classifications/article', classificationPayload(input), {
    ...options, circuitKey: 'classification'
  }),
  generateSmartFolderRecommendations: (input, options = {}) => json('/api/smart-folder-recommendations', input, {
    ...options, circuitKey: 'smart-folders'
  }),
  rediscoverFeed: (input, options = {}) => json('/api/feed-rediscovery', input, {
    ...options, circuitKey: 'feed-rediscovery'
  }),
  generateSemanticLabels: (input, options = {}) => json('/api/semantic-labels', input, {
    ...options, circuitKey: 'semantic-labels'
  }),
  assistantChat: (request, options = {}) => json('/api/assistant/model', { request }, {
    ...options, circuitKey: 'assistant'
  }),
  assistantStream: (request, options = {}) => stream('/api/assistant/model/stream', { request }, { ...options, circuitKey: 'assistant' }),
  assistantRunStream: (request, options = {}) => stream('/api/assistant/run/stream', request, { ...options, circuitKey: 'assistant' }),
  getCapabilities: (options = {}) => json('/api/capabilities', undefined, {
    ...options, method: 'GET', circuitKey: 'capabilities'
  }),
  getHealth: (options = {}) => json('/health', undefined, {
    ...options, method: 'GET', circuitKey: 'health', includeHttpStatus: true
  }),
  getReadiness: (options = {}) => json('/ready', undefined, {
    ...options, method: 'GET', circuitKey: 'readiness', includeHttpStatus: true
  })
});

export default createInferenceProvider();
