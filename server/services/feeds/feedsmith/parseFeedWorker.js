import { withCrawlConfiguration } from '../../../config/crawlSettings.js';
// Each message supplies its own source, URL and configuration snapshot.

import { parentPort, resourceLimits } from 'node:worker_threads';
import { parseFeedSourceSync } from './parseFeedSync.js';

// Serializes worker errors without exposing worker-specific instances.
const serializeError = error => ({
  name: error?.name || 'Error',
  code: error?.code || null,
  message: error?.message || 'Feed parsing failed',
  field: error?.field || null,
  limit: error?.limit || null
});

parentPort.on('message', ({ source, feedUrl, crawlOverrides }) => {
  try {
    const parsedFeed = withCrawlConfiguration(crawlOverrides, () => parseFeedSourceSync(source, { feedUrl }));
    // Avoid holding a large archive's heap for the rest of the crawl.
    const heapBudget = resourceLimits.maxOldGenerationSizeMb * 1024 ** 2;
    const retire = process.memoryUsage().heapUsed > heapBudget / 2;
    parentPort.postMessage({ parsedFeed, retire });
  } catch (error) {
    parentPort.postMessage({ error: serializeError(error) });
  }
});
