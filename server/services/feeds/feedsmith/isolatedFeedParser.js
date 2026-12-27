import { getCrawlEnvironment, getCrawlOverrides } from '../../../config/crawlSettings.js';
// Supervises parser workers with per-parse deadlines and heap constraints.

import { Worker } from 'node:worker_threads';
import {
  createFeedTimeoutError,
  remainingDeadlineMs,
  resolveDeadlineAt,
  throwIfExecutionExpired
} from '../executionDeadline.js';
import { assertSafeFeedSource } from './parseFeedSync.js';
import { prepareFeedSource } from './xmlCleanup.js';

export const DEFAULT_FEED_PARSER_TIMEOUT_MS = 2000;
export const DEFAULT_FEED_PARSER_MEMORY_MB = 128;

const DEFAULT_WORKER_URL = new URL('./parseFeedWorker.js', import.meta.url);

// Reads one positive parser resource setting.
export const configuredPositiveInteger = (name, fallback) => {
  const value = Number.parseInt(getCrawlEnvironment()[name] || '', 10);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

// Reconstructs a stable application error from worker-safe data.
const workerResultError = value => {
  const error = new Error(value?.message || 'Feed parsing failed');
  error.name = value?.name || 'Error';
  if (value?.code) error.code = value.code;
  if (value?.field) error.field = value.field;
  if (value?.limit) error.limit = value.limit;
  return error;
};

// The crawl scheduler bounds parallelism. Only idle workers belong to this
// pool, so a slow feed never consumes another feed's deadline in a queue.
export const createFeedParserPool = () => {
  const idle = new Map();
  let closed = false;
  return {
    take(memoryMb) {
      for (const [worker, discard] of idle) {
        if (worker.resourceLimits.maxOldGenerationSizeMb !== memoryMb) continue;
        idle.delete(worker);
        worker.off('error', discard);
        worker.off('exit', discard);
        return worker;
      }
    },
    release(worker) {
      if (closed) return false;
      const discard = () => idle.delete(worker);
      worker.once('error', discard);
      worker.once('exit', discard);
      idle.set(worker, discard);
      return true;
    },
    async close() {
      closed = true;
      const terminations = Array.from(idle.keys(), worker => worker.terminate());
      idle.clear();
      await Promise.all(terminations);
    }
  };
};

// Failed and timed-out workers are always terminated before rejecting.
export const parseFeedSourceIsolated = async (source, {
  deadlineAt,
  signal,
  feedUrl = null,
  parserPool = null,
  workerUrl = DEFAULT_WORKER_URL,
  parserTimeoutMs = configuredPositiveInteger(
    'FEED_PARSER_TIMEOUT_MS',
    DEFAULT_FEED_PARSER_TIMEOUT_MS
  ),
  parserMemoryMb = configuredPositiveInteger(
    'FEED_PARSER_MEMORY_MB',
    DEFAULT_FEED_PARSER_MEMORY_MB
  )
} = {}) => {
  throwIfExecutionExpired({ signal, deadlineAt });
  const safeSource = assertSafeFeedSource(prepareFeedSource(source));
  const overallDeadlineAt = resolveDeadlineAt(deadlineAt, parserTimeoutMs);
  const parserDeadlineAt = Math.min(
    overallDeadlineAt,
    Date.now() + parserTimeoutMs
  );
  const request = { source: safeSource, feedUrl, crawlOverrides: getCrawlOverrides() };
  const pool = workerUrl === DEFAULT_WORKER_URL ? parserPool : null;
  const worker = pool?.take(parserMemoryMb) ?? new Worker(workerUrl, {
    execArgv: [],
    workerData: workerUrl === DEFAULT_WORKER_URL ? undefined : request,
    resourceLimits: {
      maxOldGenerationSizeMb: parserMemoryMb,
      maxYoungGenerationSizeMb: Math.max(4, Math.floor(parserMemoryMb / 4)),
      stackSizeMb: 4
    }
  });

  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutError = createFeedTimeoutError('Feed parser CPU deadline expired');

    // Remove only this parse's listeners before the next request.
    const settle = async (error, parsedFeed, retire = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', abortWorker);
      worker.off('message', onMessage);
      if (error || retire || !pool?.release(worker)) await worker.terminate().catch(() => {});
      worker.off('error', failWorker);
      worker.off('exit', onExit);
      if (error) reject(error);
      else resolve(parsedFeed);
    };

    // Terminates worker CPU activity when the parent execution is aborted.
    const abortWorker = () => {
      const error = signal?.reason instanceof Error
        ? signal.reason
        : timeoutError;
      void settle(error);
    };

    const timeoutId = setTimeout(
      () => void settle(timeoutError),
      Math.max(1, remainingDeadlineMs(parserDeadlineAt))
    );
    const onMessage = result => {
      void settle(
        result.error ? workerResultError(result.error) : null,
        result.parsedFeed,
        result.retire
      );
    };
    // Worker failures bypass publisher-format diagnostics and endpoint discovery.
    const failWorker = cause => {
      const error = new Error(cause.message, { cause });
      error.code = cause.code === 'ERR_WORKER_OUT_OF_MEMORY'
        ? 'FEED_INPUT_LIMIT_EXCEEDED'
        : 'FEED_PARSER_WORKER_FAILED';
      void settle(error);
    };
    const onExit = code => {
      if (!settled) {
        failWorker(new Error(`Feed parser worker exited with code ${code}`));
      }
    };
    worker.once('message', onMessage);
    worker.once('error', failWorker);
    worker.once('exit', onExit);
    signal?.addEventListener('abort', abortWorker, { once: true });
    if (signal?.aborted) abortWorker();
    else if (workerUrl === DEFAULT_WORKER_URL) {
      try {
        worker.postMessage(request);
      } catch (error) {
        failWorker(error);
      }
    }
  });
};

export default { parseFeedSourceIsolated };
