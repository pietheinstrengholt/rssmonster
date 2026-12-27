import { AsyncLocalStorage } from 'node:async_hooks';

// One immutable override snapshot per crawl; never mutate process.env or share snapshots across runs.
const crawlSettings = new AsyncLocalStorage();
export const getCrawlOverrides = () => crawlSettings.getStore();
// Single-setting reads avoid copying the entire process environment per request.
export const getCrawlSetting = (key, environment) => {
  if (environment !== undefined) return environment[key];
  const overrides = getCrawlOverrides();
  return overrides && Object.hasOwn(overrides, key) ? overrides[key] : process.env[key];
};
export const getCrawlEnvironment = () => ({ ...process.env, ...getCrawlOverrides() });
export const withCrawlConfiguration = (overrides, operation) =>
  crawlSettings.run(Object.freeze({ ...overrides }), operation);
