// A successful local assignment can still be waiting for synchronization while online.
const deferReadRefresh = (queued, offlineStore) => queued || offlineStore?.readOnly || navigator.onLine === false;

export const refreshReadCounts = overview => Promise.all([
  overview.fetchOverviewSplit({ forceUpdate: true }),
  overview.fetchSmartFolderCounts()
]);

export function reconcileSeenCounts(overview, offlineStore, article, readArticles, { queued, smartFolderId }) {
  if (!readArticles.length) return;
  for (const changed of readArticles) overview.increaseReadCount(changed);
  // An Event can change several Articles but contributes one displayed group.
  overview.decreaseBriefingCount(article);
  overview.decreaseActiveSmartFolderCount(smartFolderId, {
    deferRefresh: deferReadRefresh(queued, offlineStore)
  });
}

export function reconcileUnreadCounts(overview, offlineStore, response) {
  overview.decreaseReadCount(response.data);
  if (deferReadRefresh(response.queued, offlineStore)) overview.deferSmartFolderCountsRefresh();
  else overview.scheduleSmartFolderCountsRefresh();
}

export function reconcileBulkReadCounts(overview, offlineStore, response) {
  if (!deferReadRefresh(response.queued, offlineStore)) return refreshReadCounts(overview);
  overview.deferSmartFolderCountsRefresh();
  for (const article of response.data.articles || []) overview.increaseReadCount(article);
}
