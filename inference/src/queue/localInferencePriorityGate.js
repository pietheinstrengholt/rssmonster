import { createInferenceWorkQueue } from './inferenceWorkQueue.js';

export const LOCAL_INFERENCE_PRIORITIES = Object.freeze({
  embedding: 100,
  scoring: 20,
  generation: 10
});

// Serializes local model execution so pending embeddings win shared CPU/model resources.
const localInferenceQueue = createInferenceWorkQueue({
  concurrency: 1,
  handoffPriority: LOCAL_INFERENCE_PRIORITIES.embedding,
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
  const execute = async () => {
    const started = performance.now();
    try {
      return await task();
    } finally {
      const stats = totals.get(capability) || { executions: 0, waitMs: 0, maxWaitMs: 0, executionMs: 0 };
      stats.executions++;
      const waitMs = Math.round(started - queued);
      stats.waitMs += waitMs;
      stats.maxWaitMs = Math.max(stats.maxWaitMs, waitMs);
      stats.executionMs += Math.round(performance.now() - started);
      totals.set(capability, stats);
    }
  };
  // Dedicated workers are already bounded by their provider queue.
  return options.dedicated ? execute() : localInferenceQueue.enqueue(execute, options);
};
