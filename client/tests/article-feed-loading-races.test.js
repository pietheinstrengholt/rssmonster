import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deferred } from './helpers/deferred.js';
import ArticleFeed from '../src/components/articles/ArticleFeed.vue';
import {
  fetchArticleDetails,
  fetchArticleIds,
  fetchNewerArticleCount,
  fetchArticlePage,
  markArticlesAsRead
} from '../src/api/articles';
import { useSelectionStore } from '../src/store/selection.js';
import { createFocusedStores } from './helpers/focusedStores.js';

vi.mock('../src/api/articles', () => ({
  fetchArticleDetails: vi.fn(),
  fetchArticleIds: vi.fn(),
  fetchNewerArticleCount: vi.fn(),
  fetchArticlePage: vi.fn(),
  markAllAsRead: vi.fn(),
  markArticleSeen: vi.fn(),
  markArticleUnread: vi.fn(),
  markArticlesAsRead: vi.fn(),
  markAsSaved: vi.fn(),
  markManyAsSaved: vi.fn(),
  markManyOpenedOriginal: vi.fn()
}));

// This function creates the component state needed by article loading methods.
const createLoadingContext = (dataStore = {
  currentSelection: { status: 'unread', viewMode: 'expanded', sort: 'desc' },
  increaseReadCount: vi.fn()
}) => {
  const stores = createFocusedStores({
    overview: {
      increaseReadCount: dataStore.increaseReadCount || vi.fn(),
      decreaseActiveSmartFolderCount: vi.fn()
    },
    selection: {
      currentSelection: dataStore.currentSelection
    }
  });
  if (dataStore.$id === 'selection') {
    stores.selectionStore = dataStore;
  }
  const context = {
    ...stores,
    ...ArticleFeed.data(),
    fetchCount: 20,
    $nextTick: callback => callback ? callback() : Promise.resolve(),
    observeArticles: vi.fn(),
    observeLoadMoreSentinel: vi.fn()
  };

  context.resetVisibilityTracking = () => ArticleFeed.methods.resetVisibilityTracking.call(context);
  context.resetReadTracking = () => ArticleFeed.methods.resetReadTracking.call(context);
  context.resetPaginationState = () => ArticleFeed.methods.resetPaginationState.call(context);
  context.resetCollectionState = () => ArticleFeed.methods.resetCollectionState.call(context);
  context.getContent = requestId => ArticleFeed.methods.getContent.call(context, requestId);
  context.refreshArticleIds = (data, options) => ArticleFeed.methods.refreshArticleIds.call(context, data, options);
  context.showFullUnreadList = () => ArticleFeed.methods.showFullUnreadList.call(context);
  context.retryPagination = () => ArticleFeed.methods.retryPagination.call(context);
  context.scrollArticleListToTop = vi.fn();
  context.updateArticleStatusLocal = article =>
    ArticleFeed.methods.updateArticleStatusLocal.call(context, article);

  return context;
};

beforeEach(() => {
  vi.clearAllMocks();
  fetchArticlePage.mockImplementation((...args) => fetchArticleIds(...args));
});

describe('ArticleFeed loading races', () => {
  it.each([1, 2, 3, 5])('preserves balanced Recommended order across pages of %i and a failed retry', async pageSize => {
    const ids = [1, 2, 7, 3, 4, 8, 5, 6];
    fetchArticleIds.mockResolvedValueOnce({ data: { itemIds: ids } });
    fetchArticleDetails.mockImplementation(async requested => ({
      data: [...requested].reverse().map(id => ({ id, feedId: id <= 6 ? 1 : id }))
    }));
    const context = createLoadingContext({ currentSelection: { status: 'unread', sort: 'recommended' } });
    context.fetchCount = pageSize;
    await ArticleFeed.methods.fetchArticleIds.call(context, context.selectionStore.currentSelection);
    expect(context.usesCursorPagination).toBe(false);
    const distance = context.distance;
    fetchArticleDetails.mockRejectedValueOnce(new Error('temporary failure'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await context.getContent();
    expect(context.distance).toBe(distance);
    const failedIds = fetchArticleDetails.mock.calls.at(-1)[0];
    await context.getContent();
    expect(fetchArticleDetails.mock.calls.at(-1)[0]).toEqual(failedIds);
    for (let page = 0; context.hasMore && page < ids.length; page++) await context.getContent();
    expect(context.hasMore).toBe(false);
    expect(context.articles.map(article => article.id)).toEqual(ids);
    expect(context.container).toEqual(ids);
    expect(new Set(context.container).size).toBe(ids.length);
  });

  it.each(['desc', 'recommended'])('shows an initial %s load failure and recovers through retry', async sort => {
    const request = sort === 'desc' ? fetchArticlePage : fetchArticleIds;
    request.mockRejectedValueOnce(new Error('HTTP 500'));
    const context = createLoadingContext({ currentSelection: { status: 'unread', sort } });

    expect(await ArticleFeed.methods.fetchArticleIds.call(context, context.selectionStore.currentSelection)).toBe(false);
    expect(context.hasLoadedContent).toBe(false);
    expect(context.isLoading).toBe(false);
    expect(context.paginationError).toBe('Could not load articles. Please try again.');

    request.mockRejectedValueOnce(new Error('Still unavailable'));
    expect(await context.retryPagination()).toBe(false);
    expect(context.hasLoadedContent).toBe(false);
    expect(context.paginationError).toBe('Could not reload the article list.');

    request.mockResolvedValueOnce({ data: { itemIds: [], firstPage: [] } });
    expect(await context.retryPagination()).toBe(true);
    expect(context.hasLoadedContent).toBe(true);
    expect(context.paginationError).toBeNull();
    expect(context.articles).toEqual([]);
  });

  it('skips obsolete scroll and network work if another selection wins during reset', async () => {
    const context = createLoadingContext();
    fetchArticlePage.mockResolvedValueOnce({ data: { itemIds: [] } });
    const first = ArticleFeed.methods.fetchArticleIds.call(context, { feedId: '1' });
    const second = ArticleFeed.methods.fetchArticleIds.call(context, { feedId: '2' });
    expect(await first).toBeNull();
    expect(await second).toBe(true);
    expect(fetchArticlePage).toHaveBeenCalledOnce();
    expect(context.scrollArticleListToTop).toHaveBeenCalledTimes(2);
  });

  it('does not request a fallback manifest after a cursor rejection for an obsolete selection', async () => {
    const context = createLoadingContext();
    const page = deferred();
    fetchArticlePage.mockReturnValueOnce(page.promise);
    const refresh = context.refreshArticleIds(context.selectionStore.currentSelection);
    context.activeRequestId++;
    page.reject({ response: { status: 422 } });
    expect(await refresh).toBe(false);
    expect(fetchArticleIds).not.toHaveBeenCalled();
  });

  it('uses the requested legacy page size when the layout changes before refresh completes', async () => {
    const context = createLoadingContext();
    context.fetchCount = 1;
    fetchArticleIds.mockResolvedValueOnce({ data: { itemIds: [1, 2], firstPage: [{ id: 1 }] } });
    const refresh = context.refreshArticleIds({ status: 'unread', sort: 'recommended' });
    context.fetchCount = 2;
    expect(await refresh).toBe(true);
    expect(context.container).toEqual([1]);
    expect(context.hasMore).toBe(true);
    fetchArticleDetails.mockResolvedValueOnce({ data: [{ id: 2 }] });
    await context.getContent();
    expect(context.container).toEqual([1, 2]);
  });

  it('ignores an initial load failure from an obsolete selection', async () => {
    const previousRequest = deferred();
    fetchArticlePage.mockReturnValueOnce(previousRequest.promise);
    const context = createLoadingContext();
    const loading = ArticleFeed.methods.fetchArticleIds.call(context, context.selectionStore.currentSelection);
    await flushPromises();
    context.activeRequestId++;
    previousRequest.reject(new Error('Old request failed'));

    expect(await loading).toBeNull();
    expect(context.paginationError).toBeNull();
  });

  it('installs an initial cursor page without materializing the complete result manifest', async () => {
    fetchArticlePage.mockResolvedValueOnce({
      data: {
        paginationVersion: 1,
        totalCount: 42,
        sourceCount: 3,
        snapshot: { snapshotMaxArticleId: 900 },
        page: {
          itemIds: [9, 8],
          articles: [{ id: 9 }, { id: 8 }],
          hasMore: true,
          nextCursor: 'next-page'
        }
      }
    });
    const context = createLoadingContext();

    await ArticleFeed.methods.fetchArticleIds.call(context, context.selectionStore.currentSelection);

    expect(context.container).toEqual([9, 8]);
    expect(context.articles).toEqual([{ id: 9 }, { id: 8 }]);
    expect(context.totalCount).toBe(42);
    expect(context.hasMore).toBe(true);
    expect(context.nextCursor).toBe('next-page');
    expect(context.snapshotMaxArticleId).toBe(900);
    expect(fetchArticleDetails).not.toHaveBeenCalled();
  });

  it('appends and deduplicates a subsequent cursor page', async () => {
    fetchArticlePage.mockResolvedValueOnce({
      data: {
        paginationVersion: 1,
        totalCount: 3,
        sourceCount: 1,
        snapshot: { snapshotMaxArticleId: 20 },
        page: {
          itemIds: [2, 3],
          articles: [{ id: 2 }, { id: 3 }],
          hasMore: false,
          nextCursor: null
        }
      }
    });
    const context = createLoadingContext();
    context.container = [1, 2];
    context.articles = [{ id: 1 }, { id: 2 }];
    context.usesCursorPagination = true;
    context.hasMore = true;
    context.nextCursor = 'cursor-one';

    await context.getContent();

    expect(fetchArticlePage).toHaveBeenCalledWith(context.selectionStore.currentSelection, {
      pageSize: 20,
      cursor: 'cursor-one'
    });
    expect(context.container).toEqual([1, 2, 3]);
    expect(context.articles).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(context.hasMore).toBe(false);
  });

  it('finishes cleanly when a cursor page becomes empty after deletions', async () => {
    fetchArticlePage.mockResolvedValueOnce({
      data: {
        paginationVersion: 1,
        totalCount: 2,
        snapshot: { snapshotMaxArticleId: 20 },
        page: { itemIds: [], articles: [], hasMore: false, nextCursor: null }
      }
    });
    const context = createLoadingContext();
    context.usesCursorPagination = true;
    context.hasMore = true;
    context.nextCursor = 'cursor-after-delete';

    await context.getContent();

    expect(context.container).toEqual([]);
    expect(context.hasMore).toBe(false);
    expect(context.isLoading).toBe(false);
  });

  it('restarts the snapshot after a restartable continuation cursor failure', async () => {
    const expired = Object.assign(new Error('expired cursor'), {
      response: {
        status: 410,
        data: { error: { code: 'CURSOR_EXPIRED', restartRequired: true } }
      }
    });
    fetchArticlePage
      .mockRejectedValueOnce(expired)
      .mockResolvedValueOnce({
        data: {
          paginationVersion: 1,
          totalCount: 1,
          sourceCount: 1,
          snapshot: { snapshotMaxArticleId: 30 },
          page: {
            itemIds: [3],
            articles: [{ id: 3, title: 'Fresh snapshot' }],
            hasMore: false,
            nextCursor: null
          }
        }
      });
    const context = createLoadingContext();
    context.container = [1, 2];
    context.articles = [{ id: 1 }, { id: 2 }];
    context.usesCursorPagination = true;
    context.hasMore = true;
    context.nextCursor = 'expired-cursor';

    await context.getContent();

    expect(fetchArticlePage).toHaveBeenNthCalledWith(1, context.selectionStore.currentSelection, {
      pageSize: 20,
      cursor: 'expired-cursor'
    });
    expect(fetchArticlePage).toHaveBeenNthCalledWith(2, {
      ...context.selectionStore.currentSelection,
      includeOldestPublishedAt: true,
      ageCutoff: 'all'
    }, {
      pageSize: 20
    });
    expect(context.container).toEqual([3]);
    expect(context.articles).toEqual([{ id: 3, title: 'Fresh snapshot' }]);
    expect(context.nextCursor).toBeNull();
    expect(context.hasMore).toBe(false);
    expect(context.paginationError).toBeNull();
  });

  it.each(['cursor', 'legacy'])('retries an incomplete %s page without claiming completion', async mode => {
    const context = createLoadingContext();
    Object.assign(context, {
      articles: [{ id: 1, status: 'unread' }], container: [1], distance: 1, totalCount: 3,
      hasLoadedContent: true, hasMore: true, usesCursorPagination: mode === 'cursor',
      nextCursor: 'last', legacyItemIds: [1, 2, 3]
    });
    if (mode === 'legacy') context.selectionStore.currentSelection.sort = 'recommended';
    const details = [{ id: 2 }];
    if (mode === 'cursor') {
      fetchArticlePage.mockResolvedValueOnce({ data: { page: { itemIds: [2, 3], articles: details, hasMore: false } } });
    } else fetchArticleDetails.mockResolvedValueOnce({ data: details });
    await context.getContent();
    expect(context.paginationError).toBeTruthy();
    expect(context.container).toEqual([1]);
    expect(context.distance).toBe(1);
    for (const layout of ['streamCollectionProgress', 'readerCollectionProgress']) {
      expect(ArticleFeed.computed[layout].call(context).hasReachedEnd).toBe(false);
    }
    if (mode === 'cursor') {
      fetchArticlePage.mockResolvedValueOnce({ data: { page: { itemIds: [2, 3], articles: [{ id: 2 }, { id: 3 }], hasMore: false } } });
    } else {
      fetchArticleIds.mockResolvedValueOnce({ data: { itemIds: [1, 2], firstPage: [{ id: 1 }, { id: 2 }] } });
    }
    await context.retryPagination();
    expect(context.container).toEqual(mode === 'cursor' ? [1, 2, 3] : [1, 2]);
    expect(context.paginationError).toBeNull();
  });

  it('waits for automatic reads before offering completion in either layout', async () => {
    const context = createLoadingContext();
    const read = deferred();
    Object.assign(context, { hasLoadedContent: true, totalCount: 2, distance: 2,
      container: [1, 2], articles: [{ id: 1 }, { id: 2 }], markArticleSeen: () => read.promise });
    const saving = ArticleFeed.methods.addToPool.call(context, 1);
    const progress = () => ['streamCollectionProgress', 'readerCollectionProgress']
      .map(layout => ArticleFeed.computed[layout].call(context));
    for (const state of progress()) expect(state).toMatchObject({ hasReachedEnd: false, updatingReadStatus: true });
    read.resolve(true);
    await saving;
    for (const state of progress()) expect(state).toMatchObject({ hasReachedEnd: true, updatingReadStatus: false });
  });

  it('keeps the new folder protected when both folders are saving the same Article', async () => {
    const context = createLoadingContext();
    const previous = deferred();
    const current = deferred();
    context.markArticleSeen = vi.fn().mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise);
    const first = ArticleFeed.methods.addToPool.call(context, 1);
    context.resetReadTracking();
    const second = ArticleFeed.methods.addToPool.call(context, 1);
    previous.resolve(true);
    await first;
    expect(ArticleFeed.computed.streamCollectionProgress.call(context).updatingReadStatus).toBe(true);
    expect(context.pool.has(1)).toBe(false);
    current.resolve(true);
    await second;
    expect(ArticleFeed.computed.streamCollectionProgress.call(context).updatingReadStatus).toBe(false);
  });

  it.each([19, 20, 21, 40, 41, 50, 60, 70])('only completes after all %i Articles arrive', async count => {
    for (const cursor of [true, false]) {
      const context = createLoadingContext();
      const ids = Array.from({ length: count }, (_, i) => i + 1);
      Object.assign(context, { hasLoadedContent: true, hasMore: true, totalCount: count,
        legacyItemIds: ids, usesCursorPagination: cursor });
      for (let offset = 0; offset < count; offset += 20) {
        const itemIds = ids.slice(offset, offset + 20);
        const articles = itemIds.map(id => ({ id }));
        const hasMore = offset + 20 < count;
        if (cursor) fetchArticlePage.mockResolvedValueOnce({ data: { totalCount: count,
          page: { articles, itemIds, hasMore, nextCursor: hasMore ? String(offset + 20) : null } } });
        else fetchArticleDetails.mockResolvedValueOnce({ data: articles });
        const pending = context.getContent();
        expect(ArticleFeed.computed.streamCollectionProgress.call(context).hasReachedEnd).toBe(false);
        await pending;
        expect(context.container).toEqual(ids.slice(0, offset + 20));
        expect(ArticleFeed.computed.streamCollectionProgress.call(context).hasReachedEnd).toBe(!hasMore);
      }
    }
  });

  it('rejects a cursor with no continuation token before replacing visible content', async () => {
    const context = createLoadingContext();
    context.articles = [{ id: 1 }];
    fetchArticlePage.mockResolvedValueOnce({ data: { paginationVersion: 1,
      page: { itemIds: [2], articles: [{ id: 2 }], hasMore: true, nextCursor: null }
    } });
    await expect(context.refreshArticleIds(context.selectionStore.currentSelection)).rejects.toThrow();
    expect(context.articles).toEqual([{ id: 1 }]);
  });

  it('stops sentinel retries and exposes a manual retry after a continuation failure', async () => {
    const failure = new Error('temporary cursor failure');
    fetchArticlePage
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce({
        data: {
          paginationVersion: 1,
          totalCount: 1,
          snapshot: { snapshotMaxArticleId: 40 },
          page: {
            itemIds: [4],
            articles: [{ id: 4 }],
            hasMore: false,
            nextCursor: null
          }
        }
      });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = createLoadingContext();
    context.usesCursorPagination = true;
    context.hasMore = true;
    context.nextCursor = 'failed-cursor';
    context.hasLoadedContent = true;

    await context.getContent();
    ArticleFeed.methods.handleLoadMoreIntersections.call(context, [{ isIntersecting: true }]);

    expect(fetchArticlePage).toHaveBeenCalledOnce();
    expect(context.hasMore).toBe(true);
    expect(context.nextCursor).toBe('failed-cursor');
    expect(context.paginationError).toBe('Could not load more articles.');

    await context.retryPagination();

    expect(fetchArticlePage).toHaveBeenCalledTimes(2);
    expect(fetchArticlePage.mock.calls[1][1].cursor).toBe('failed-cursor');
    expect(context.container).toEqual([4]);
    expect(context.paginationError).toBeNull();
  });

  it('shows newer articles only when the active selection has matches after the snapshot', async () => {
    fetchNewerArticleCount
      .mockResolvedValueOnce({ data: { newerArticleCount: 0 } })
      .mockResolvedValueOnce({ data: { newerArticleCount: 2 } });
    const context = createLoadingContext();
    context.snapshotMaxArticleId = 999;
    context.highestLoadedUnreadArticleId = 100;
    context.overviewStore.unreadsSinceLastUpdate = 3;

    await ArticleFeed.methods.checkForNewerArticles.call(context);

    expect(fetchNewerArticleCount).toHaveBeenCalledWith(
      context.selectionStore.currentSelection,
      100
    );
    expect(context.newerArticlesAvailable).toBe(false);
    expect(context.newerArticleCount).toBe(0);
    expect(context.overviewStore.currentSelectionNewArticleCount).toBe(0);

    await ArticleFeed.methods.checkForNewerArticles.call(context);

    expect(context.newerArticlesAvailable).toBe(true);
    expect(context.newerArticleCount).toBe(2);
    expect(context.overviewStore.currentSelectionNewArticleCount).toBe(2);
  });

  it('uses the unread baseline for query-scoped arrival checks and clears it on refresh', async () => {
    const context = createLoadingContext({ currentSelection: {
      status: 'unread', sort: 'recommended', grouping: 'event', search: 'science'
    } });
    fetchArticleIds.mockResolvedValue({ data: {
      itemIds: [], firstPage: [], snapshot: { snapshotMaxArticleId: 999, highestUnreadArticleId: 100 }
    } });
    await ArticleFeed.methods.fetchArticleIds.call(context, context.selectionStore.currentSelection);
    fetchNewerArticleCount.mockResolvedValue({ data: { newerArticleCount: 2 } });

    await ArticleFeed.methods.checkForNewerArticles.call(context);

    expect(fetchNewerArticleCount).toHaveBeenCalledWith(context.selectionStore.currentSelection, 100);
    expect(context.overviewStore.currentSelectionNewArticleCount).toBe(2);
    await context.refreshArticleIds(context.selectionStore.currentSelection);
    expect(context.overviewStore.currentSelectionNewArticleCount).toBe(0);
  });

  it('ignores an old arrival check after switching queries with the same snapshot boundary', async () => {
    const context = createLoadingContext();
    context.snapshotMaxArticleId = 999;
    context.highestLoadedUnreadArticleId = 100;
    const pending = deferred();
    fetchNewerArticleCount.mockReturnValue(pending.promise);
    const check = ArticleFeed.methods.checkForNewerArticles.call(context);
    context.selectionStore.currentSelection = { status: 'saved' };
    pending.resolve({ data: { newerArticleCount: 3 } });
    await check;

    expect(context.newerArticleCount).toBe(0);
    expect(context.overviewStore.currentSelectionNewArticleCount).toBe(0);
  });

  it('preserves rendered articles until a database refresh can replace them atomically', async () => {
    const refreshRequest = deferred();
    fetchArticleIds.mockReturnValueOnce(refreshRequest.promise);
    const context = createLoadingContext();
    context.container = [1];
    context.articles = [{ id: 1, title: 'Existing article' }];
    context.hasLoadedContent = true;

    const refresh = ArticleFeed.methods.refreshArticleIds.call(
      context,
      context.selectionStore.currentSelection
    );

    expect(context.articles).toEqual([{ id: 1, title: 'Existing article' }]);
    expect(context.hasLoadedContent).toBe(true);

    refreshRequest.resolve({
      data: {
        itemIds: [2],
        firstPage: [{ id: 2, title: 'New article' }],
        sourceCount: 1
      }
    });
    await refresh;

    expect(context.container).toEqual([2]);
    expect(context.articles).toEqual([{ id: 2, title: 'New article' }]);
    expect(context.currentViewSourceCount).toBe(1);
    expect(context.distance).toBe(1);
    expect(context.hasLoadedContent).toBe(true);
    expect(context.scrollArticleListToTop).toHaveBeenCalledOnce();
  });

  it('keeps a newer selection when older legacy details arrive last', async () => {
    const details = deferred();
    const context = createLoadingContext();
    fetchArticleIds.mockResolvedValueOnce({ data: { itemIds: [1] } })
      .mockResolvedValueOnce({ data: { itemIds: [2], firstPage: [{ id: 2 }] } });
    fetchArticleDetails.mockReturnValueOnce(details.promise);
    const selection = { status: 'unread', sort: 'recommended' };
    const older = context.refreshArticleIds({ ...selection, feedId: '1' });
    await vi.waitFor(() => expect(fetchArticleDetails).toHaveBeenCalled());
    await context.refreshArticleIds({ ...selection, feedId: '2' });
    details.resolve({ data: [{ id: 1 }] });
    expect(await older).toBe(false);
    expect(context.articles).toEqual([{ id: 2 }]);
    expect(context.container).toEqual([2]);
  });

  it('refreshes a legacy collection without enumerating the component instance', async () => {
    fetchArticleIds.mockResolvedValueOnce({
      data: {
        itemIds: [2, 3],
        sourceCount: 1
      }
    });
    fetchArticleDetails.mockResolvedValueOnce({
      data: [{ id: 2, title: 'Fetched legacy article' }, { id: 3 }]
    });
    const context = createLoadingContext();
    const componentInstance = new Proxy(context, {
      ownKeys: () => {
        throw new Error('component instance keys must not be enumerated');
      }
    });

    await ArticleFeed.methods.refreshArticleIds.call(
      componentInstance,
      context.selectionStore.currentSelection
    );

    expect(fetchArticleDetails).toHaveBeenCalledWith([2, 3], 'desc');
    expect(context.container).toEqual([2, 3]);
    expect(context.articles).toEqual([{ id: 2, title: 'Fetched legacy article' }, { id: 3 }]);
    expect(context.legacyItemIds).toEqual([2, 3]);
    expect(context.distance).toBe(2);
    expect(context.hasMore).toBe(false);
  });

  it('keeps existing articles and reports a current database refresh failure', async () => {
    const failure = new Error('refresh unavailable');
    fetchArticleIds.mockRejectedValueOnce(failure);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = createLoadingContext();
    context.container = [1];
    context.articles = [{ id: 1, title: 'Existing article' }];
    context.hasLoadedContent = true;

    await expect(ArticleFeed.methods.refreshArticleIds.call(
      context,
      context.selectionStore.currentSelection
    )).rejects.toBe(failure);

    expect(context.container).toEqual([1]);
    expect(context.articles).toEqual([{ id: 1, title: 'Existing article' }]);
    expect(context.hasLoadedContent).toBe(true);
    expect(context.isLoading).toBe(false);
  });

  it('does not let a stale database refresh replace a newer selection', async () => {
    const refreshRequest = deferred();
    fetchArticleIds
      .mockReturnValueOnce(refreshRequest.promise)
      .mockResolvedValueOnce({
        data: {
          itemIds: [2],
          firstPage: [{ id: 2, title: 'New selection' }]
        }
      });
    const context = createLoadingContext();
    context.container = [1];
    context.articles = [{ id: 1, title: 'Existing article' }];

    const refresh = ArticleFeed.methods.refreshArticleIds.call(context, { feedId: '1', sort: 'desc' });
    await ArticleFeed.methods.fetchArticleIds.call(context, { feedId: '2', sort: 'desc' });
    refreshRequest.resolve({
      data: {
        itemIds: [3],
        firstPage: [{ id: 3, title: 'Stale refresh' }]
      }
    });
    await refresh;

    expect(context.container).toEqual([2]);
    expect(context.articles).toEqual([{ id: 2, title: 'New selection' }]);
  });

  it('keeps only the newest article ID response after rapid selection changes', async () => {
    const olderRequest = deferred();
    const newerRequest = deferred();
    fetchArticleIds
      .mockReturnValueOnce(olderRequest.promise)
      .mockReturnValueOnce(newerRequest.promise);
    const context = createLoadingContext();

    const olderLoad = ArticleFeed.methods.fetchArticleIds.call(context, { feedId: '1' });
    await flushPromises();
    const newerLoad = ArticleFeed.methods.fetchArticleIds.call(context, { feedId: '2' });

    newerRequest.resolve({
      data: {
        itemIds: [202],
        firstPage: [{ id: 202, title: 'New selection' }],
        sourceCount: 1
      }
    });
    await newerLoad;
    olderRequest.resolve({
      data: {
        itemIds: [101],
        firstPage: [{ id: 101, title: 'Stale selection' }],
        sourceCount: 9
      }
    });
    await olderLoad;

    expect(context.container).toEqual([202]);
    expect(context.articles).toEqual([{ id: 202, title: 'New selection' }]);
    expect(context.currentViewSourceCount).toBe(1);
    expect(context.isLoading).toBe(false);
  });

  it('resets remaining pool state for a full reload without marking articles as read', async () => {
    fetchArticleIds.mockResolvedValueOnce({
      data: {
        itemIds: [2, 3],
        firstPage: [{ id: 2, title: 'Still unread' }]
      }
    });
    const context = createLoadingContext();
    context.fetchCount = 1;
    context.container = [1, 2, 3];
    context.articles = [{ id: 1 }, { id: 2 }];
    context.pool = new Set([1]);

    await ArticleFeed.methods.fetchArticleIds.call(
      context,
      context.selectionStore.currentSelection
    );

    expect(context.container).toEqual([2]);
    expect(context.legacyItemIds).toEqual([2, 3]);
    expect(context.pool).toEqual(new Set());
    expect(context.scrollArticleListToTop).toHaveBeenCalledTimes(2);
    expect(markArticlesAsRead).not.toHaveBeenCalled();
  });

  it('resets both article-pane and page scroll roots for a rebuilt collection', () => {
    const articlePane = document.createElement('main');
    const scrollToTop = vi.fn();
    articlePane.scrollTop = 240;
    document.documentElement.scrollTop = 240;
    document.body.scrollTop = 240;
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 240 });
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    const context = {
      $refs: { articleLayout: { scrollToTop } },
      scrollContainer: articlePane,
      scrollResetFrameId: null,
      scrollResetTimeoutId: null
    };
    ArticleFeed.methods.scrollArticleListToTop.call(context);

    expect(scrollToTop).toHaveBeenCalledOnce();
    expect(articlePane.scrollTop).toBe(0);
    expect(document.documentElement.scrollTop).toBe(0);
    expect(document.body.scrollTop).toBe(0);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });

    window.cancelAnimationFrame(context.scrollResetFrameId);
    window.clearTimeout(context.scrollResetTimeoutId);
    scrollTo.mockRestore();
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
  });

  it('resets the browser scroll surface when window scrollY is already zero', () => {
    document.documentElement.scrollTop = 12;
    document.body.scrollTop = 12;
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    const context = {
      $refs: {},
      scrollContainer: null,
      scrollResetFrameId: null,
      scrollResetTimeoutId: null
    };
    ArticleFeed.methods.scrollArticleListToTop.call(context);

    expect(document.documentElement.scrollTop).toBe(0);
    expect(document.body.scrollTop).toBe(0);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });

    window.cancelAnimationFrame(context.scrollResetFrameId);
    window.clearTimeout(context.scrollResetTimeoutId);
    scrollTo.mockRestore();
  });

  it('reapplies the scroll reset after browser layout frames settle', () => {
    const frames = [];
    const requestAnimationFrame = vi.spyOn(window, 'requestAnimationFrame')
      .mockImplementation(callback => {
        frames.push(callback);
        return frames.length;
      });
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const context = {
      $refs: {},
      scrollContainer: null,
      scrollResetFrameId: null,
      scrollResetTimeoutId: null
    };

    ArticleFeed.methods.scrollArticleListToTop.call(context);
    expect(scrollTo).toHaveBeenCalledTimes(1);

    document.documentElement.scrollTop = 9;
    frames.shift()();
    expect(document.documentElement.scrollTop).toBe(0);
    expect(scrollTo).toHaveBeenCalledTimes(2);

    document.documentElement.scrollTop = 5;
    frames.shift()();
    expect(document.documentElement.scrollTop).toBe(0);
    expect(scrollTo).toHaveBeenCalledTimes(3);
    expect(context.scrollResetFrameId).toBeNull();

    requestAnimationFrame.mockRestore();
    window.clearTimeout(context.scrollResetTimeoutId);
    scrollTo.mockRestore();
  });

  it('reapplies the scroll reset after the iOS viewport settles', () => {
    vi.useFakeTimers();
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const context = {
      $refs: {},
      scrollContainer: null,
      scrollResetFrameId: null,
      scrollResetTimeoutId: null
    };

    ArticleFeed.methods.scrollArticleListToTop.call(context);
    document.documentElement.scrollTop = 11;
    vi.advanceTimersByTime(250);

    expect(document.documentElement.scrollTop).toBe(0);
    expect(scrollTo).toHaveBeenCalledTimes(4);
    expect(context.scrollResetTimeoutId).toBeNull();

    window.cancelAnimationFrame(context.scrollResetFrameId);
    scrollTo.mockRestore();
    vi.useRealTimers();
  });

  it('does not append stale detail responses after the selection changes', async () => {
    const staleDetails = deferred();
    fetchArticleIds
      .mockResolvedValueOnce({ data: { itemIds: [101] } })
      .mockResolvedValueOnce({
        data: {
          itemIds: [202],
          firstPage: [{ id: 202, title: 'Current article' }]
        }
      });
    fetchArticleDetails.mockReturnValueOnce(staleDetails.promise);
    const context = createLoadingContext();

    const staleLoad = ArticleFeed.methods.fetchArticleIds.call(context, { feedId: '1' });
    await vi.waitFor(() => expect(fetchArticleDetails).toHaveBeenCalledOnce());

    await ArticleFeed.methods.fetchArticleIds.call(context, { feedId: '2' });
    staleDetails.resolve({ data: [{ id: 101, title: 'Stale article' }] });
    await staleLoad;

    expect(context.container).toEqual([202]);
    expect(context.articles).toEqual([{ id: 202, title: 'Current article' }]);
    expect(context.distance).toBe(1);
  });

  it('keeps an empty detail response for nonempty IDs retryable', async () => {
    fetchArticleIds.mockResolvedValueOnce({ data: { itemIds: [1, 2] } });
    fetchArticleDetails.mockResolvedValueOnce({ data: [] });
    const context = createLoadingContext();

    await ArticleFeed.methods.fetchArticleIds.call(context, { categoryId: '%' });

    expect(fetchArticleDetails).toHaveBeenCalledWith([1, 2], 'desc');
    expect(context.distance).toBe(0);
    expect(context.hasLoadedContent).toBe(false);
    expect(context.paginationError).toBeTruthy();
    expect(context.isLoading).toBe(false);
  });

  // This test exercises the article-detail contract through a real Pinia data store.
  it.each(['TrUsT', 'AtTeNtIoN'])('requests article details with newest fallback for removed sort %s', async sort => {
    setActivePinia(createPinia());
    const selectionStore = useSelectionStore();
    selectionStore.setCurrentSelection({ sort });
    fetchArticleDetails.mockResolvedValueOnce({ data: [] });
    const context = createLoadingContext(selectionStore);
    context.legacyItemIds = [7];
    context.hasMore = true;

    await context.getContent();

    expect(selectionStore.currentSelection.sort).toBe('desc');
    expect(fetchArticleDetails).toHaveBeenCalledWith([7], 'desc', 'expanded');
  });

  it('loads another page only when the sentinel intersects and loading is ready', () => {
    const context = createLoadingContext();
    context.hasMore = true;
    context.hasLoadedContent = true;
    context.observedLoadMoreSentinel = document.createElement('div');
    context.getContent = vi.fn();
    const intersect = isIntersecting => ArticleFeed.methods.handleLoadMoreIntersections.call(context, [{
      target: context.observedLoadMoreSentinel, time: performance.now(), isIntersecting
    }]);

    intersect(false);
    context.isLoading = true;
    intersect(true);
    context.isLoading = false;
    context.hasLoadedContent = false;
    intersect(true);
    context.hasLoadedContent = true;
    intersect(false);
    intersect(true);
    intersect(true);

    expect(context.getContent).toHaveBeenCalledOnce();
  });

  describe.each(['cursor', 'legacy'])('%s sentinel pagination', mode => {
    const prepare = () => {
      const context = createLoadingContext();
      context.hasLoadedContent = true;
      context.hasMore = true;
      context.usesCursorPagination = mode === 'cursor';
      context.nextCursor = 'first-cursor';
      context.legacyItemIds = [1, 21, 41];
      if (mode === 'legacy') context.fetchCount = 1;
      context.observedLoadMoreSentinel = document.createElement('div');
      const intersect = (isIntersecting, extra = {}) => ArticleFeed.methods.handleLoadMoreIntersections.call(context, [{
        target: context.observedLoadMoreSentinel, time: performance.now(), isIntersecting, ...extra
      }]);
      const api = mode === 'cursor' ? fetchArticlePage : fetchArticleDetails;
      const response = (articles, hasMore = true) => mode === 'cursor'
        ? { data: { totalCount: 60, page: { itemIds: articles.map(article => article.id), articles,
          hasMore, nextCursor: hasMore ? 'next-cursor' : null } } }
        : { data: articles };
      return { context, intersect, api, response };
    };

    it('keeps one page in flight and does not cascade after a short append', async () => {
      const { context, intersect, api, response } = prepare();
      const page = deferred();
      api.mockReturnValueOnce(page.promise);
      intersect(true);
      intersect(true);
      await context.getContent();
      expect(api).toHaveBeenCalledOnce();

      // One rendered article is deliberately too short to move the sentinel out of the zone.
      page.resolve(response([{ id: 1 }]));
      await flushPromises();
      intersect(true);
      intersect(true);
      expect(context.articles.map(article => article.id)).toEqual([1]);
      expect(context.hasMore).toBe(true);
      expect(api).toHaveBeenCalledOnce();

      api.mockResolvedValueOnce(response([{ id: 21 }]));
      intersect(false);
      intersect(true);
      await flushPromises();
      expect(api).toHaveBeenCalledTimes(2);
      if (mode === 'cursor') expect(api.mock.calls[1][1].cursor).toBe('next-cursor');
      else expect(api.mock.calls[1][0]).toEqual([21]);
    });

    it('allows an explicit load after an empty rendered page without automatically filling the viewport', async () => {
      const { context, intersect, api, response } = prepare();
      if (mode === 'legacy') context.legacyItemIds = [21, 41];
      api.mockResolvedValueOnce(response([]));
      intersect(true);
      await flushPromises();
      intersect(true);
      expect(context.hasMore).toBe(true);
      expect(api).toHaveBeenCalledOnce();
      api.mockResolvedValueOnce(response([{ id: 21 }]));
      await context.getContent();
      intersect(true);
      expect(api).toHaveBeenCalledTimes(2);
      expect(context.articles.map(article => article.id)).toEqual([21]);
    });

    it('stops at the terminal page', async () => {
      const { context, intersect, api, response } = prepare();
      context.legacyItemIds = [1];
      api.mockResolvedValueOnce(response([{ id: 1 }], false));
      intersect(true);
      await flushPromises();
      intersect(false);
      intersect(true);
      await context.getContent();
      expect(context.hasMore).toBe(false);
      expect(api).toHaveBeenCalledOnce();
      if (mode === 'cursor') expect(context.nextCursor).toBeNull();
    });

    it('releases the request lock on failure without rearming the sentinel', async () => {
      const { context, intersect, api } = prepare();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      api.mockRejectedValueOnce(new Error('unavailable'));
      intersect(true);
      await flushPromises();
      intersect(true);
      expect(context.isLoading).toBe(false);
      expect(context.paginationRequestActive).toBe(false);
      expect(context.loadMoreArmed).toBe(false);
      expect(api).toHaveBeenCalledOnce();
      expect(context.hasMore).toBe(true);
      expect(context.paginationError).toBe('Could not load more articles.');
    });

    it('keeps the request lock across a collection reset and ignores the stale response', async () => {
      const { context, intersect, api, response } = prepare();
      const page = deferred();
      api.mockReturnValueOnce(page.promise);
      intersect(true);
      const oldEntryTime = performance.now();
      context.activeRequestId++;
      context.resetCollectionState();
      context.articles = [{ id: 99 }];
      context.hasMore = true;
      context.isLoading = false;
      intersect(true, { time: oldEntryTime });
      await context.getContent();
      expect(api).toHaveBeenCalledOnce();
      expect(context.paginationRequestActive).toBe(true);
      context.isLoading = true; // The replacement request owns loading now.
      page.resolve(response([{ id: 1 }]));
      await flushPromises();
      expect(context.articles.map(article => article.id)).toEqual([99]);
      expect(context.isLoading).toBe(true);
      expect(context.paginationRequestActive).toBe(false);
    });

    it.each([true, false])('rechecks a new collection blocked by the old page while visible: %s', async visible => {
      const { context, intersect, api, response } = prepare();
      const page = deferred();
      api.mockReturnValueOnce(page.promise);
      if (visible) api.mockResolvedValueOnce(response([{ id: 21 }], false));
      intersect(true);
      context.activeRequestId++;
      context.resetCollectionState();
      Object.assign(context, { hasMore: true, isLoading: false, hasLoadedContent: true,
        usesCursorPagination: mode === 'cursor', nextCursor: 'replacement', legacyItemIds: [21] });
      intersect(true);
      if (!visible) intersect(false);
      expect(api).toHaveBeenCalledOnce();
      page.resolve(response([{ id: 1 }]));
      await flushPromises();
      expect(api).toHaveBeenCalledTimes(visible ? 2 : 1);
      expect(context.articles.map(article => article.id)).toEqual(visible ? [21] : []);
    });

    it('does not replay an entry received while a page is loading', async () => {
      const { intersect, api, response } = prepare();
      const page = deferred();
      api.mockReturnValueOnce(page.promise);
      intersect(true);
      intersect(false);
      intersect(true);
      page.resolve(response([{ id: 1 }]));
      await flushPromises();
      expect(api).toHaveBeenCalledOnce();
    });
  });

  it('releases the loading guard after a detail failure so pagination can retry', async () => {
    const failure = new Error('temporary detail failure');
    fetchArticleDetails
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce({ data: [{ id: 1, title: 'Recovered article' }] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = createLoadingContext();
    context.legacyItemIds = [1];
    context.hasMore = true;

    await context.getContent();

    expect(context.isLoading).toBe(false);
    expect(context.distance).toBe(0);
    expect(console.error).toHaveBeenCalledWith(
      'Error fetching article details:',
      failure
    );

    await context.getContent();

    expect(context.articles).toEqual([{ id: 1, title: 'Recovered article' }]);
    expect(context.distance).toBe(1);
    expect(context.isLoading).toBe(false);
  });

  it('loads a recommendation through article details and selects it in the existing Reader', async () => {
    fetchArticleDetails.mockResolvedValueOnce({
      data: [{ id: 9, title: 'Recommended article' }]
    });
    const selectArticle = vi.fn();
    const context = createLoadingContext();
    context.isReaderLayoutActive = true;
    context.$refs = { articleLayout: { selectArticle } };
    context.loadReaderRecommendationArticle = articleId => (
      ArticleFeed.methods.loadReaderRecommendationArticle.call(context, articleId)
    );

    await ArticleFeed.methods.openReaderRecommendation.call(context, 9);

    expect(fetchArticleDetails).toHaveBeenCalledWith([9], 'desc');
    expect(context.articles).toEqual([{
      id: 9,
      title: 'Recommended article',
      readerRecommendationInd: true
    }]);
    expect(selectArticle).toHaveBeenCalledWith(9);
  });

  it('reconciles every article returned as read by the server', async () => {
    const context = createLoadingContext();
    context.articles = [
      { id: 1, status: 'unread' },
      { id: 2, status: 'unread' }
    ];

    ArticleFeed.methods.applyArticleSeenResponse.call(context, {
      id: 1,
      status: 'read',
      readArticles: [
        { id: 1, status: 'read' },
        { id: 2, status: 'read' }
      ]
    }, { updateReadCounts: true });
    await flushPromises();

    expect(context.articles.map(article => article.status)).toEqual(['read', 'read']);
    expect(context.overviewStore.increaseReadCount).toHaveBeenCalledTimes(2);
    expect(context.overviewStore.decreaseActiveSmartFolderCount).toHaveBeenCalledOnce();
  });
});

it.each(['fetchArticleIds', 'refreshArticleIds'])('keeps the cursor page size from %s when switching layouts', async method => {
  const context = createLoadingContext();
  const page = (id, hasMore) => ({ data: {
    paginationVersion: 1, totalCount: 2,
    page: { itemIds: [id], articles: [{ id }], hasMore, nextCursor: hasMore ? 'next' : null }
  } });
  fetchArticlePage.mockResolvedValueOnce(page(1, true)).mockResolvedValueOnce(page(2, false));
  await ArticleFeed.methods[method].call(context, context.selectionStore.currentSelection);
  context.fetchCount = 50;
  await context.getContent();
  expect(fetchArticlePage).toHaveBeenLastCalledWith(expect.anything(), { pageSize: 20, cursor: 'next' });
  expect(context.container).toEqual([1, 2]);
});
