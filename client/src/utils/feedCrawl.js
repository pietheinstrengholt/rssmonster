// A failed first attempt is a health issue, even if the initial import never completed.
export const isWaitingForInitialCrawl = feed =>
  feed.status === 'active' && Boolean(feed.nextFetchAt) &&
  feed.lastAttemptAt === null && feed.initialImportCompletedAt === null;
