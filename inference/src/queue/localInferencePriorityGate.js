import { createInferenceWorkQueue } from './inferenceWorkQueue.js';

export const LOCAL_INFERENCE_PRIORITIES = Object.freeze({
  embedding: 100,
  scoring: 20,
  generation: 10
});

// Serializes local model execution so pending embeddings win shared CPU/model resources.
const localInferenceQueue = createInferenceWorkQueue({
  concurrency: 1,
  cancelPendingOnly: true,
  maximumPending: 64
});

// Keep only aggregate timings for the fixed set of local capabilities.
const totals = new Map();
export const takeLocalInferenceMetrics = () => {
  const snapshot = Object.fromEntries(totals);
  totals.clear();
  return snapshot;
};

export const runLocalInference = (task, options) => {
  const queued = performance.now();
  const capability = Object.keys(LOCAL_INFERENCE_PRIORITIES)
    .find(key => LOCAL_INFERENCE_PRIORITIES[key] === options.priority);
  return localInferenceQueue.enqueue(async () => {
    const started = performance.now();
    try {
      return await task();
    } finally {
      const stats = totals.get(capability) || { executions: 0, waitMs: 0, executionMs: 0 };
      stats.executions++;
      stats.waitMs += Math.round(started - queued);
      stats.executionMs += Math.round(performance.now() - started);
      totals.set(capability, stats);
    }
  }, options);
};
