import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { handleReadingChange } from '../src/store/readingSession.js';
import { useOfflineReadingStore } from '../src/store/offlineReading.js';
import { useOverviewStore } from '../src/store/overview.js';
import { useSelectionStore } from '../src/store/selection.js';
import { useUiStore } from '../src/store/ui.js';
import { articleStateActions } from '../src/services/articleStateActions.js';
import { offlineDatabase } from '../src/services/offlineDatabase.js';
import { fetchSettings } from '../src/api/settings';
import {
  fetchOverview,
  fetchOverviewCounts,
  fetchOverviewLite
} from '../src/api/manager';
import { fetchSmartFolders, fetchSmartFolderCounts } from '../src/api/smartfolders';
import { fetchTopTags } from '../src/api/tags';

vi.mock('../src/api/settings', () => ({
  fetchSettings: vi.fn()
}));

vi.mock('../src/api/manager', () => ({
  fetchOverview: vi.fn(),
  fetchOverviewCounts: vi.fn(),
  fetchOverviewLite: vi.fn()
}));

vi.mock('../src/api/smartfolders', () => ({
  fetchSmartFolders: vi.fn(),
  fetchSmartFolderCounts: vi.fn()
}));

vi.mock('../src/api/tags', () => ({
  fetchTopTags: vi.fn()
}));

// This function creates a response whose completion is controlled by an ordering test.
const deferred = () => {
  let resolve;
  const promise = new Promise(resolvePromise => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

// Creates a fresh real Pinia overview store for overview and count tests.
const createStore = () => {
  setActivePinia(createPinia());
  return useOverviewStore();
};

// Builds a complete overview response with optionally overridden fields.
const createOverview = (overrides = {}) => ({
  briefingCount: 2,
  briefingSelectionPeriod: '7d',
  briefingIncludeOnlyUnreadArticles: false,
  briefingMarkAsReadOnScroll: false,
  briefingPrioritizeHighTrust: false,
  unreadCount: 5,
  readCount: 4,
  savedCount: 3,
  hotCount: 2,
  openedOriginalCount: 1,
  categories: [{
    id: 1,
    briefingCount: 2,
    unreadCount: 5,
    readCount: 4,
    savedCount: 3,
    feeds: [{
      id: 10,
      categoryId: 1,
      briefingCount: 2,
      unreadCount: 5,
      readCount: 4,
      savedCount: 3
    }]
  }],
  ...overrides
});

beforeEach(() => {
  vi.clearAllMocks();
  fetchSettings.mockResolvedValue({
    data: {
      themeMode: 'dark',
      viewMode: 'headlines',
      grouping: 'event',
      sort: 'quality'
    }
  });
  fetchOverview.mockResolvedValue({ data: createOverview() });
  fetchOverviewLite.mockResolvedValue({
    data: { categories: createOverview().categories }
  });
  fetchOverviewCounts.mockResolvedValue({ data: createOverview() });
  fetchTopTags.mockResolvedValue({ data: { tags: [] } });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('data store overview and count behavior', () => {
  // Verifies initial overview loading applies settings, normalized structure, and counters.
  it('initializes settings and a full overview', async () => {
    const store = createStore();

    await store.fetchOverview({ initial: true });

    expect(fetchSettings).toHaveBeenCalledOnce();
    expect(fetchOverview).toHaveBeenCalledWith(
      expect.objectContaining({
        viewMode: 'headlines',
        grouping: 'event',
        sort: 'quality'
      })
    );
    expect(useUiStore().themeMode).toBe('dark');
    expect(store.categories[0].feeds[0]).toMatchObject({
      briefingCount: 2,
      unreadCount: 5,
      readCount: 4,
      savedCount: 3,
      errorCount: 0
    });
    expect(store.unreadCount).toBe(5);
    expect(store.unreadsSinceLastUpdate).toBe(0);
  });

  // Verifies ordinary and forced overview updates calculate unread deltas correctly.
  it('tracks unread deltas unless the refresh is forced', () => {
    const store = createStore();
    useOverviewStore().$patch({ unreadCount: 3, unreadsSinceLastUpdate: 8 });

    store.updateOverview(createOverview({ unreadCount: 7 }));
    expect(store.unreadsSinceLastUpdate).toBe(4);

    store.updateOverview(createOverview({ unreadCount: 9 }), {
      forceUpdate: true
    });
    expect(store.unreadsSinceLastUpdate).toBe(0);
  });

  // Verifies split overview loading publishes structure before background counts.
  it('loads split overview structure and then refreshes counts', async () => {
    const store = createStore();
    fetchOverviewLite.mockResolvedValue({
      data: {
        categories: [{
          id: 2,
          name: 'Technology',
          feeds: [{ id: 20, feedName: 'Example Feed', unreadCount: -4 }]
        }]
      }
    });
    let resolveCounts;
    // Holds counts until the structure-only state has been asserted.
    fetchOverviewCounts.mockReturnValue(new Promise(resolve => {
      resolveCounts = resolve;
    }));

    await store.fetchOverviewSplit({ forceUpdate: true });

    expect(store.categories[0].feeds[0].unreadCount).toBe(0);
    resolveCounts({
      data: createOverview({
        unreadCount: 11,
        categories: [{
          id: 2,
          unreadCount: 11,
          feeds: [{ id: 20, unreadCount: 11 }]
        }]
      })
    });

    await vi.waitFor(() => {
      expect(store.unreadCount).toBe(11);
    });
    expect(store.categories[0].feeds[0]).toMatchObject({
      feedName: 'Example Feed',
      unreadCount: 11,
      readCount: 0,
      savedCount: 0,
      errorCount: 0
    });
    expect(store.categories[0].name).toBe('Technology');
  });

  // Verifies initial split counts establish a baseline before later background changes are announced.
  it('does not report the initial unread total as newly fetched articles', async () => {
    const store = createStore();
    fetchOverviewCounts
      .mockResolvedValueOnce({ data: createOverview({ unreadCount: 5 }) })
      .mockResolvedValueOnce({ data: createOverview({ unreadCount: 8 }) });

    await store.fetchOverviewSplit({ initial: true });
    await vi.waitFor(() => {
      expect(store.overviewCountsStatus).toBe('success');
    });

    expect(store.unreadCount).toBe(5);
    expect(store.unreadsSinceLastUpdate).toBe(0);

    await store.fetchOverviewCounts();

    expect(store.unreadCount).toBe(8);
    expect(store.unreadsSinceLastUpdate).toBe(3);
  });

  // Verifies Briefing preferences settle before the shell can mount its initial article feed.
  it('waits for initial Briefing filters before completing split overview loading', async () => {
    const counts = deferred();
    fetchSettings.mockResolvedValueOnce({
      data: {
        status: 'briefing',
        themeMode: 'system'
      }
    });
    fetchOverviewCounts.mockReturnValueOnce(counts.promise);
    const store = createStore();
    const selectionStore = useSelectionStore();
    let overviewResolved = false;

    const overviewRequest = store.fetchOverviewSplit({ initial: true }).then(result => {
      overviewResolved = true;
      return result;
    });
    await vi.waitFor(() => expect(fetchOverviewCounts).toHaveBeenCalledOnce());

    expect(overviewResolved).toBe(false);
    expect(selectionStore.currentSelection.search).toBeNull();

    counts.resolve({
      data: createOverview({
        briefingSelectionPeriod: '24h',
        briefingIncludeOnlyUnreadArticles: true,
        briefingPrioritizeHighTrust: true
      })
    });

    await expect(overviewRequest).resolves.toBe(true);
    expect(selectionStore.currentSelection.search)
      .toBe('briefing:true unread:true @today sort:recommended');
  });

  // Verifies count-free structure refreshes retain known counts when the count refresh fails.
  it('preserves existing category and feed counts across overview-lite refresh failure', async () => {
    const store = createStore();
    store.$patch({
      unreadCount: 5,
      readCount: 4,
      savedCount: 3,
      categories: [{
        id: 1,
        unreadCount: 5,
        readCount: 4,
        savedCount: 3,
        hotCount: 2,
        openedOriginalCount: 1,
        feeds: [{
          id: 10,
          unreadCount: 5,
          readCount: 4,
          savedCount: 3,
          hotCount: 2,
          openedOriginalCount: 1
        }]
      }]
    });
    fetchOverviewLite.mockResolvedValueOnce({
      data: {
        categories: [{
          id: 1,
          unreadCount: 0,
          readCount: 0,
          savedCount: 0,
          feeds: [
            { id: 10, unreadCount: 0, readCount: 0, savedCount: 0 },
            { id: 11, unreadCount: 0, readCount: 0, savedCount: 0 }
          ]
        }, {
          id: 2,
          unreadCount: 0,
          feeds: [{ id: 20, unreadCount: 0 }]
        }]
      }
    });
    fetchOverviewCounts.mockRejectedValueOnce(new Error('counts unavailable'));

    await store.fetchOverviewSplit();
    await vi.waitFor(() => {
      expect(store.overviewCountsStatus).toBe('error');
    });

    expect(store).toMatchObject({ unreadCount: 5, readCount: 4, savedCount: 3 });
    expect(store.categories[0]).toMatchObject({
      unreadCount: 5,
      readCount: 4,
      savedCount: 3,
      hotCount: 2,
      openedOriginalCount: 1
    });
    expect(store.categories[0].feeds[0]).toMatchObject({
      unreadCount: 5,
      readCount: 4,
      savedCount: 3,
      hotCount: 2,
      openedOriginalCount: 1
    });
    expect(store.categories[0].feeds[1]).toMatchObject({
      unreadCount: 0,
      readCount: 0,
      savedCount: 0
    });
    expect(store.categories[1]).toMatchObject({ unreadCount: 0, readCount: 0 });
  });

  // Verifies initial Top Tags wait for persisted grouping instead of using the default.
  it('starts initial Top Tags only after settings establish grouping', async () => {
    const settings = deferred();
    fetchSettings.mockReturnValueOnce(settings.promise);
    const store = createStore();

    const overviewRequest = store.fetchOverviewSplit({ initial: true });
    expect(fetchTopTags).not.toHaveBeenCalled();

    settings.resolve({ data: { grouping: 'event' } });
    await overviewRequest;

    expect(fetchTopTags).toHaveBeenCalledOnce();
    expect(fetchTopTags).toHaveBeenCalledWith({
      grouping: 'event',
      includeDevelopingEvents: false,
      status: 'unread'
    });
  });

  // Verifies count-free structure starts without waiting for persisted selection settings.
  it('requests initial overview structure concurrently with settings', async () => {
    const settings = deferred();
    fetchSettings.mockReturnValueOnce(settings.promise);
    const store = createStore();

    const overviewRequest = store.fetchOverviewSplit({ initial: true });

    expect(fetchSettings).toHaveBeenCalledOnce();
    expect(fetchOverviewLite).toHaveBeenCalledOnce();
    expect(store.categories).toEqual([]);

    settings.resolve({ data: { grouping: 'event' } });
    await overviewRequest;

    expect(store.categories).toHaveLength(1);
  });

  // Verifies collection changes refresh scoped tags, including Daily Briefing.
  it('refreshes Top Tags when the article status changes', async () => {
    const store = createStore();
    const selectionStore = useSelectionStore();
    fetchTopTags.mockResolvedValueOnce({
      data: { tags: [{ name: 'security', count: 3 }] }
    });

    selectionStore.setSelectedStatus('saved');
    await vi.waitFor(() => {
      expect(fetchTopTags).toHaveBeenCalledWith({
        grouping: 'none',
        includeDevelopingEvents: false,
        status: 'saved'
      });
    });
    expect(store.topTags).toEqual([{ name: 'security', count: 3 }]);

    fetchTopTags.mockClear();
    selectionStore.setSelectedStatus('briefing');
    await vi.waitFor(() => {
      expect(fetchTopTags).toHaveBeenCalledWith({
        grouping: 'event',
        includeDevelopingEvents: false,
        status: 'briefing'
      });
    });
    expect(store.topTags).toEqual([]);
  });

  // Verifies active Briefing membership preference changes refresh its tag snapshot.
  it('refreshes Daily Briefing tags when eligibility preferences change', async () => {
    createStore();
    const selectionStore = useSelectionStore();
    selectionStore.setSelectedStatus('briefing');
    await vi.waitFor(() => expect(fetchTopTags).toHaveBeenCalled());
    fetchTopTags.mockClear();

    selectionStore.setBriefingFilters({
      selectionPeriod: '24h',
      includeOnlyUnreadArticles: true,
      markAsReadOnScroll: true,
      prioritizeHighTrust: false
    });
    await vi.waitFor(() => {
      expect(fetchTopTags).toHaveBeenCalledWith({
        grouping: 'event',
        includeDevelopingEvents: false,
        status: 'briefing'
      });
    });

    fetchTopTags.mockClear();
    selectionStore.refreshBriefingSelection();
    await vi.waitFor(() => expect(fetchTopTags).toHaveBeenCalledOnce());
  });

  // Verifies settings responses cannot inject persistence or unrelated fields into selection state.
  it('whitelists settings fields before updating current selection', async () => {
    fetchSettings.mockResolvedValueOnce({
      data: {
        AIEnabled: true,
        grouping: 'event',
        startupViewMode: 'default',
        themeMode: 'dark',
        unrelatedField: 'private',
        userId: 42,
        viewMode: 'reader'
      }
    });
    createStore();
    const selectionStore = useSelectionStore();

    await selectionStore.fetchSettings();

    expect(selectionStore.currentSelection).toMatchObject({
      AIEnabled: true,
      grouping: 'event',
      viewMode: 'reader'
    });
    expect(selectionStore.currentSelection).not.toHaveProperty('startupViewMode');
    expect(selectionStore.currentSelection).not.toHaveProperty('themeMode');
    expect(selectionStore.currentSelection).not.toHaveProperty('unrelatedField');
    expect(selectionStore.currentSelection).not.toHaveProperty('userId');
    expect(useUiStore().themeMode).toBe('dark');
  });

  it('reports a superseded pull refresh instead of acknowledging stale overview data', async () => {
    const store = createStore();
    const old = deferred();
    fetchOverview.mockReturnValueOnce(old.promise);
    const refresh = store.fetchOverview({ forceUpdate: true });
    fetchOverview.mockResolvedValueOnce({ data: createOverview({ unreadCount: 6 }) });
    await store.fetchOverview();
    old.resolve({ data: createOverview({ unreadCount: 9 }) });
    expect(await refresh).toBe(false);
    expect(store.unreadCount).toBe(6);
  });

  // Verifies stale split responses cannot overwrite a newer overview request.
  it('ignores stale split overview responses', async () => {
    const store = createStore();
    let resolveFirst;
    // Holds the first overview until a newer request has completed.
    const firstResponse = new Promise(resolve => {
      resolveFirst = resolve;
    });
    fetchOverviewLite
      .mockReturnValueOnce(firstResponse)
      .mockResolvedValueOnce({
        data: { categories: [{ id: 2, feeds: [] }] }
      });
    // Keeps background count refreshes from replacing the structure under test.
    fetchOverviewCounts.mockReturnValue(new Promise(() => {}));

    const firstRequest = store.fetchOverviewSplit();
    await store.fetchOverviewSplit();
    resolveFirst({
      data: { categories: [{ id: 1, feeds: [] }] }
    });
    await firstRequest;

    expect(store.categories.map(category => category.id)).toEqual([2]);
  });

  // Verifies Briefing filters normalize periods and update only active Briefing searches.
  it('builds Briefing searches with allowed periods and preferences', () => {
    createStore();
    const store = useSelectionStore();

    store.setSelectedStatus('briefing');
    expect(store.currentSelection.search).toBe('briefing:true @lastweek sort:recommended');
    expect(store.currentSelection.sort).toBe('recommended');
    expect(store.currentSelection.grouping).toBe('event');

    store.setBriefingFilters({
      selectionPeriod: '24h',
      includeOnlyUnreadArticles: true,
      markAsReadOnScroll: true,
      prioritizeHighTrust: true
    });
    expect(store.briefingSelectionPeriod).toBe('24h');
    expect(store.briefingMarkAsReadOnScroll).toBe(true);
    expect(store.currentSelection.search)
      .toBe('briefing:true unread:true @today sort:recommended');

    store.setBriefingSelectionPeriod('invalid');
    expect(store.briefingSelectionPeriod).toBe('7d');
    expect(store.currentSelection.search)
      .toBe('briefing:true unread:true @lastweek sort:recommended');

    const revision = store.currentSelection.briefingRevision;
    store.refreshBriefingSelection();
    expect(store.currentSelection.briefingRevision).toBe(revision + 1);

    store.setSelectedStatus('unread');
    store.refreshBriefingSelection();
    expect(store.currentSelection.briefingRevision).toBe(revision + 1);
  });

  // Verifies read transitions reconcile global, category, and feed counts without going negative.
  it('increases and decreases read counts with zero clamping', () => {
    const store = createStore();
    store.updateOverview(createOverview());
    const article = {
      feedId: 10,
      feed: { categoryId: 1 }
    };

    store.increaseReadCount(article);
    expect(store).toMatchObject({ unreadCount: 4, readCount: 5 });
    expect(store.categories[0]).toMatchObject({
      unreadCount: 4,
      readCount: 5
    });
    expect(store.categories[0].feeds[0]).toMatchObject({
      unreadCount: 4,
      readCount: 5
    });

    store.decreaseReadCount(article);
    expect(store).toMatchObject({ unreadCount: 5, readCount: 4 });

    useOverviewStore().$patch({ unreadCount: 0, readCount: 0 });
    store.categories[0].unreadCount = 0;
    store.categories[0].readCount = 0;
    store.categories[0].feeds[0].unreadCount = 0;
    store.categories[0].feeds[0].readCount = 0;
    store.increaseReadCount(article);
    store.decreaseReadCount(article);
    expect(store).toMatchObject({ unreadCount: 0, readCount: 0 });
  });

  // Verifies Smart Folder counts respond immediately and stale responses cannot undo the change.
  it('decrements the active Smart Folder and debounces an authoritative count refresh', async () => {
    vi.useFakeTimers();
    const staleCounts = deferred();
    fetchSmartFolderCounts
      .mockReturnValueOnce(staleCounts.promise)
      .mockResolvedValueOnce({
        data: { smartFolders: [{ id: 7, ArticleCount: 2 }] }
      });
    const store = createStore();
    const selectionStore = useSelectionStore();
    store.smartFolders = [{ id: 7, ArticleCount: 5 }];
    selectionStore.setSmartFolder({
      id: '7',
      query: 'unread:true',
      markAsReadOnScroll: true
    });

    const staleRequest = store.fetchSmartFolderCounts();
    expect(store.decreaseActiveSmartFolderCount(7)).toBe(true);
    expect(store.smartFolders[0].ArticleCount).toBe(4);

    staleCounts.resolve({
      data: { smartFolders: [{ id: 7, ArticleCount: 9 }] }
    });
    expect(await staleRequest).toBe(false);
    expect(store.smartFolders[0].ArticleCount).toBe(4);

    await vi.advanceTimersByTimeAsync(500);

    expect(fetchSmartFolderCounts).toHaveBeenCalledTimes(2);
    expect(store.smartFolders[0].ArticleCount).toBe(2);
  });

  it.each(['unread:true title:"Windows 11" sort:recommended limit:50', 'unread:true'])(
    'waits for the server at the result cap and resumes immediate decrements below it (%s)', async query => {
      vi.useFakeTimers();
      const store = createStore();
      const folder = { id: 7, query, limitCount: query.includes('limit:') ? 100 : 50, ArticleCount: 50 };
      store.smartFolders = [folder];
      useSelectionStore().setSmartFolder(folder);
      fetchSmartFolderCounts
        .mockResolvedValueOnce({ data: { smartFolders: [{ id: 7, ArticleCount: 50 }] } })
        .mockResolvedValueOnce({ data: { smartFolders: [{ id: 7, ArticleCount: 38 }] } });

      store.decreaseActiveSmartFolderCount(7, { deferRefresh: true });
      expect(store.smartFolders[0].ArticleCount).toBe(50);
      await store.fetchSmartFolderCounts({ progress: true });
      expect(store.smartFolders[0].ArticleCount).toBe(50);
      store.decreaseActiveSmartFolderCount(7);
      await vi.advanceTimersByTimeAsync(500);
      expect(store.smartFolders[0].ArticleCount).toBe(38);
      store.decreaseActiveSmartFolderCount(7);
      expect(store.smartFolders[0].ArticleCount).toBe(37);
    }
  );

  it.each([
    ['saved:true', 5],
    ['title:"unread:true"', 5],
    ['unread:true read:true', 5],
    ['read:false', 4]
  ])('only decrements unread-only results for %s before the server responds', async (query, expected) => {
    vi.useFakeTimers();
    const store = createStore();
    store.smartFolders = [{ id: 7, ArticleCount: 5 }];
    useSelectionStore().setSmartFolder({ id: 7, query, limitCount: 5 });
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [{ id: 7, ArticleCount: 5 }] } });

    store.decreaseActiveSmartFolderCount(7);
    expect(store.smartFolders[0].ArticleCount).toBe(expected);
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
    expect(store.smartFolders[0].ArticleCount).toBe(5);
  });

  it('clamps active Smart Folder counts and ignores non-folder selections', () => {
    vi.useFakeTimers();
    const store = createStore();
    const selectionStore = useSelectionStore();
    store.smartFolders = [{ id: 7, ArticleCount: 0 }];

    expect(store.decreaseActiveSmartFolderCount(7)).toBe(false);
    selectionStore.setSmartFolder({ id: 7, query: 'unread:true' });
    expect(store.decreaseActiveSmartFolderCount(7)).toBe(true);
    expect(store.smartFolders[0].ArticleCount).toBe(0);
  });

  it('still refreshes active Smart Folder counts while folder structure is unavailable', async () => {
    vi.useFakeTimers();
    fetchSmartFolderCounts.mockResolvedValue({
      data: { smartFolders: [{ id: 7, ArticleCount: 0 }] }
    });
    const store = createStore();
    const selectionStore = useSelectionStore();
    selectionStore.setSmartFolder({ id: 7, query: 'unread:true' });

    expect(store.decreaseActiveSmartFolderCount(7)).toBe(false);
    await vi.advanceTimersByTimeAsync(500);

    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
  });

  it('coalesces repeated Smart Folder decrements into one trailing refresh', async () => {
    vi.useFakeTimers();
    fetchSmartFolderCounts.mockResolvedValue({
      data: { smartFolders: [{ id: 7, ArticleCount: 1 }] }
    });
    const store = createStore();
    const selectionStore = useSelectionStore();
    store.smartFolders = [{ id: 7, ArticleCount: 3 }];
    selectionStore.setSmartFolder({ id: 7, query: 'unread:true' });

    store.decreaseActiveSmartFolderCount(7);
    await vi.advanceTimersByTimeAsync(300);
    store.decreaseActiveSmartFolderCount(7);

    expect(store.smartFolders[0].ArticleCount).toBe(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(fetchSmartFolderCounts).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
  });

  it('keeps optimistic counts during a retry and accepts the acknowledged snapshot', async () => {
    const store = createStore();
    store.smartFolders = [{ id: 7, ArticleCount: 12 }];
    store.setSmartFolders([{ id: 7, name: 'Updated' }]);
    vi.stubGlobal('indexedDB', {});
    articleStateActions.setSession({ userId: 1, apiOrigin: 'https://reader.example' }, 0);
    const actions = vi.spyOn(offlineDatabase, 'getActions')
      .mockResolvedValueOnce([{ kind: 'set-status', state: 'dispatched' }])
      .mockResolvedValueOnce([]);
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [{ id: 7, ArticleCount: 11 }] } });
    try {
      await store.fetchSmartFolderCounts();
      expect(fetchSmartFolderCounts).not.toHaveBeenCalled();
      expect(store.smartFolders[0].ArticleCount).toBe(12);
      expect(await store.fetchSmartFolderCounts()).toBe(true);
      expect(store.smartFolders[0].ArticleCount).toBe(11);
    } finally {
      actions.mockRestore();
      articleStateActions.clearSession();
      vi.unstubAllGlobals();
    }
  });

  it('preserves unavailable counts, accepts a genuine zero and recovers on retry', async () => {
    const store = createStore();
    store.setSmartFolders([{ id: 1, ArticleCount: 7 }, { id: 2, ArticleCount: 4 }, { id: 3 }]);
    fetchSmartFolderCounts.mockResolvedValueOnce({ data: { smartFolders: [
      { id: 1, ArticleCount: null }, { id: 2, ArticleCount: 0 }, { id: 3, ArticleCount: null }
    ] } });
    await store.fetchSmartFolderCounts();
    expect(store.smartFolders.map(folder => folder.ArticleCount)).toEqual([7, 0, null]);
    expect(store.smartFolderCountsStatus).toBe('error');
    fetchSmartFolderCounts.mockResolvedValueOnce({ data: { smartFolders: [
      { id: 1, ArticleCount: 0 }, { id: 2, ArticleCount: 0 }, { id: 3, ArticleCount: 2 }
    ] } });
    await store.fetchSmartFolderCounts();
    expect(store.smartFolderCountsStatus).toBe('success');
    expect(store.smartFolders.map(folder => folder.ArticleCount)).toEqual([0, 0, 2]);
  });

  it('refreshes an edited active folder across tabs and clears a deleted one', async () => {
    const store = createStore();
    const offline = useOfflineReadingStore();
    const selection = useSelectionStore();
    const account = { userId: 1, apiOrigin: 'https://reader.example' };
    offline.account = account;
    store.setSmartFolders([{ id: 1, query: 'saved:true' }]);
    selection.setSmartFolder(store.smartFolders[0]);
    const event = { detail: { account, remote: true, foldersChanged: true } };
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [] } });
    fetchSmartFolders.mockResolvedValueOnce({ data: { revision: 'new', smartFolders: [{ id: 1, query: 'unread:true' }] } })
      .mockResolvedValueOnce({ data: { revision: 'empty', smartFolders: [] } });
    await handleReadingChange(offline, event);
    expect(selection.currentSelection.search).toContain('unread:true');
    await handleReadingChange(offline, event);
    expect(selection.currentSelection.smartFolderId).toBeNull();
    expect(store.smartFoldersRevision).toBe('empty');
  });

  it('waits for durable read assignments before showing initial unread totals', async () => {
    const store = createStore();
    useOfflineReadingStore().pendingCount = 2;
    useSelectionStore().currentSelection.status = 'unread';
    const available = vi.spyOn(articleStateActions, 'available').mockReturnValue(true);
    const pending = vi.spyOn(articleStateActions, 'hasPendingStatus').mockResolvedValue(true);
    try {
      expect(await store.fetchOverviewCounts({ initial: true })).toBe(false);
      expect(fetchOverviewCounts).not.toHaveBeenCalled();
      expect(store.hasOverviewCounts).toBe(false);
      pending.mockResolvedValue(false);
      await store.fetchOverviewCounts({ reconciling: true });
      expect(store.hasOverviewCounts).toBe(true);
      expect(store.unreadCount).toBe(5);
    } finally {
      available.mockRestore();
      pending.mockRestore();
    }
  });

  it('does not diagnose missing Category metadata on a cold offline snapshot', () => {
    const store = createStore();
    const offline = useOfflineReadingStore();
    offline.readOnly = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const row = { id: 1, feedId: 10, feed: { categoryId: 21 } };
    store.increaseReadCount(row);
    store.decreaseReadCount(row);
    expect(warn).not.toHaveBeenCalled();
    offline.readOnly = false;
    store.increaseReadCount(row);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('protects global, Category and Feed counts from pending and in-flight polls', async () => {
    const store = createStore();
    store.updateOverview(createOverview());
    const slow = deferred();
    fetchOverviewCounts.mockReturnValueOnce(slow.promise);
    const poll = store.fetchOverviewCounts();
    store.increaseReadCount({ id: 7, feedId: 10, feed: { categoryId: 1 } });
    slow.resolve({ data: createOverview() });
    expect(await poll).toBe(false);
    const available = vi.spyOn(articleStateActions, 'available').mockReturnValue(true);
    const pending = vi.spyOn(articleStateActions, 'hasPendingStatus').mockResolvedValue(true);
    try {
      await store.fetchOverviewSplit();
      await flushPromises();
      await store.fetchOverview({ forceUpdate: true });
      expect(fetchOverviewCounts).toHaveBeenCalledOnce();
      for (const owner of [store, store.categories[0], store.categories[0].feeds[0]]) {
        expect(owner).toMatchObject({ unreadCount: 4, readCount: 5 });
      }
      expect(store.overviewCountsStatus).not.toBe('loading');
      pending.mockResolvedValue(false);
      expect(await store.fetchOverviewCounts()).toBe(true);
      expect(store.unreadCount).toBe(5);
    } finally {
      available.mockRestore();
      pending.mockRestore();
    }
  });

  it('preserves the Assistant through polling, delayed counts and full overview updates', async () => {
    const store = createStore();
    const ui = useUiStore();
    ui.setChatAssistantOpen(true);
    fetchOverviewLite.mockResolvedValueOnce({ data: { categories: [] } });
    const counts = Promise.withResolvers();
    fetchOverviewCounts.mockReturnValueOnce(counts.promise);
    await store.fetchOverviewSplit();
    expect(ui.chatAssistantOpen).toBe(true);
    counts.resolve({ data: createOverview() });
    await flushPromises();
    expect(ui.chatAssistantOpen).toBe(true);
    store.updateOverview(createOverview());
    expect(ui.chatAssistantOpen).toBe(true);
  });

  it('refreshes only folders dependent on first seen, including changes from another tab', () => {
    const store = createStore();
    const offline = useOfflineReadingStore();
    const account = { userId: 1, apiOrigin: 'https://reader.example' };
    offline.account = account;
    const schedule = vi.spyOn(store, 'scheduleSmartFolderCountsRefresh').mockImplementation(() => {});
    const detail = { account, remote: true, firstSeenChanged: true };
    store.smartFolders = [{ query: 'title:"seen:true" "seen:false"' }];
    handleReadingChange(offline, { detail });
    expect(schedule).not.toHaveBeenCalled();
    for (const query of ['seen:false', 'seen:true', 'firstSeen:7d']) {
      store.smartFolders = [{ query }];
      handleReadingChange(offline, { detail });
    }
    expect(schedule).toHaveBeenCalledTimes(3);
  });

  it('discovers a first folder and refreshes changed definitions only for a new revision', async () => {
    const store = createStore();
    store.smartFoldersRevision = 'empty';
    const folder = { id: 7, name: 'Today', query: 'unread:true', limitCount: 20 };
    fetchSmartFolderCounts.mockResolvedValue({ data: { revision: 'new', smartFolders: [{ id: 7, ArticleCount: 12 }] } });
    fetchSmartFolders.mockResolvedValue({ data: { revision: 'new', smartFolders: [folder] } });
    await store.pollSmartFolderCounts();
    expect(store.smartFolders).toEqual([{ ...folder, ArticleCount: 12 }]);
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
    await store.fetchSmartFolderCounts();
    expect(fetchSmartFolders).toHaveBeenCalledOnce();
    useSelectionStore().setSmartFolder(folder);
    fetchSmartFolders.mockResolvedValue({ data: { revision: 'deleted', smartFolders: [] } });
    fetchSmartFolderCounts.mockResolvedValue({ data: { revision: 'deleted', smartFolders: [] } });
    await store.fetchSmartFolderCounts();
    expect(store.smartFolders).toEqual([]);
    expect(useSelectionStore().currentSelection.smartFolderId).toBeNull();
  });

  it('refreshes folders inside the poll interval only when the overview changes', async () => {
    const store = createStore();
    store.smartFolders = [{ id: 1 }];
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [{ id: 1, ArticleCount: 13 }] } });
    await store.fetchOverviewCounts({ initial: true });
    await store.pollSmartFolderCounts();
    await store.fetchOverviewSplit();
    await flushPromises();
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();

    fetchOverviewCounts.mockResolvedValue({ data: createOverview({ unreadCount: 0 }) });
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [{ id: 1, ArticleCount: 0 }] } });
    await store.fetchOverviewSplit();
    await flushPromises();
    expect(fetchSmartFolderCounts).toHaveBeenCalledTimes(2);
    expect(store.smartFolders[0].ArticleCount).toBe(0);
  });

  it('limits periodic count reconciliation and skips empty, pending and in-flight refreshes', async () => {
    vi.useFakeTimers();
    const store = createStore();
    store.smartFolders = [];
    await store.pollSmartFolderCounts();
    expect(fetchSmartFolderCounts).not.toHaveBeenCalled();
    store.smartFolders = [{ id: 1 }];
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [{ id: 1, ArticleCount: 7 }] } });
    await store.pollSmartFolderCounts();
    await vi.advanceTimersByTimeAsync(240000);
    await store.pollSmartFolderCounts();
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(60000);
    store.smartFolderCountsStatus = 'loading';
    await store.pollSmartFolderCounts();
    store.smartFolderCountsStatus = 'idle';
    store.scheduleSmartFolderCountsRefresh();
    await store.pollSmartFolderCounts();
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchSmartFolderCounts).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(300000);
    await store.pollSmartFolderCounts();
    expect(fetchSmartFolderCounts).toHaveBeenCalledTimes(3);
  });

  it('refreshes a peer after a crawl even during the Smart Folder polling cooldown', async () => {
    vi.useFakeTimers();
    const store = createStore();
    const offline = useOfflineReadingStore();
    const account = { userId: 1, apiOrigin: 'https://reader.example', accountKey: 'owner' };
    offline.account = account;
    store.smartFolders = [{ id: 37, name: 'Windows 11', ArticleCount: 0 }];
    fetchSmartFolderCounts
      .mockResolvedValueOnce({ data: { smartFolders: [{ id: 37, ArticleCount: 0 }] } })
      .mockResolvedValueOnce({ data: { smartFolders: [{ id: 37, ArticleCount: 3 }] } });
    await store.fetchSmartFolderCounts();
    const notify = account => handleReadingChange(offline, { detail: { account, remote: true, countsChanged: true } });
    notify({ ...account, accountKey: 'other' });
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
    notify(account);
    notify(account);
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchSmartFolderCounts).toHaveBeenCalledTimes(2);
    expect(fetchOverviewCounts).toHaveBeenCalledOnce();
    expect(store.smartFolders[0].ArticleCount).toBe(3);
  });

  it('coalesces remote confirmed changes without refreshing for attention', async () => {
    vi.useFakeTimers();
    const store = createStore();
    const offline = useOfflineReadingStore();
    const account = { userId: 1, apiOrigin: 'https://reader.example' };
    offline.account = account;
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [] } });
    useUiStore().setChatAssistantOpen(true);
    store.unreadsSinceLastUpdate = 3;
    const detail = { account, remote: true, articles: [{ id: 1, attentionBucket: 1 }] };
    handleReadingChange(offline, { detail });
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchOverviewCounts).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) handleReadingChange(offline, { detail: { ...detail, countsChanged: true } });
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchOverviewCounts).toHaveBeenCalledOnce();
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
    expect(useUiStore().chatAssistantOpen).toBe(true);
    expect(store.unreadsSinceLastUpdate).toBe(3);
    expect(store.unreadCount).toBe(5);
  });

  it('coalesces cross-tab acknowledgements without checking for arrivals after ordinary reads', async () => {
    vi.useFakeTimers();
    const store = createStore();
    const offline = useOfflineReadingStore();
    const account = { userId: 1, apiOrigin: 'https://reader.example' };
    offline.account = account;
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [] } });
    const detail = { account, remote: true, synchronized: true };
    const revision = store.articleAvailabilityRevision;
    handleReadingChange(offline, { detail: { account, remote: true, sent: [{ kind: 'set-status', value: 'read' }] } });
    for (let i = 0; i < 3; i++) handleReadingChange(offline, { detail });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchOverviewCounts).toHaveBeenCalledOnce();
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchOverviewCounts).toHaveBeenCalledOnce();
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
    expect(store.articleAvailabilityRevision).toBe(revision);
    await store.fetchOverviewCounts();
    expect(store.articleAvailabilityRevision).toBe(revision + 1);
  });

  it('waits for a newer save before refreshing counts from a peer acknowledgement', async () => {
    vi.useFakeTimers();
    const store = createStore();
    const offline = useOfflineReadingStore();
    const account = { userId: 1, apiOrigin: 'https://reader.example' };
    offline.account = account;
    store.updateOverview(createOverview({ savedCount: 1 }));
    const save = { kind: 'set-saved', articleId: 42, value: true };
    const pending = vi.spyOn(articleStateActions, 'pendingActions').mockResolvedValue([{ ...save, value: false }]);
    fetchOverviewCounts.mockResolvedValue({ data: createOverview({ savedCount: 0 }) });
    try {
      handleReadingChange(offline, { detail: { account, remote: true, sent: [save] } });
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetchOverviewCounts).not.toHaveBeenCalled();
      pending.mockResolvedValue([]);
      handleReadingChange(offline, { detail: { account, remote: true, sent: [{ ...save, value: false }] } });
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetchOverviewCounts).toHaveBeenCalledOnce();
      expect(store.savedCount).toBe(0);
    } finally { pending.mockRestore(); }
  });

  it('refreshes peer counts during continuous scroll acknowledgements without waiting for an empty queue', async () => {
    vi.useFakeTimers();
    const store = createStore();
    const offline = useOfflineReadingStore();
    const account = { userId: 1, apiOrigin: 'https://reader.example' };
    offline.account = account;
    store.updateOverview(createOverview());
    store.smartFolders = [{ id: 7, ArticleCount: 9 }];
    const sent = [{ kind: 'set-status', automatic: true, value: 'read' }];
    const pending = vi.spyOn(articleStateActions, 'pendingActions').mockResolvedValue(sent);
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [{ id: 7, ArticleCount: 4 }] } });
    fetchOverviewCounts.mockResolvedValue({ data: createOverview({ unreadCount: 4 }) });
    try {
      for (let i = 0; i < 10; i++) {
        expect(fetchSmartFolderCounts).not.toHaveBeenCalled();
        handleReadingChange(offline, { detail: { account, remote: true, sent } });
        await vi.advanceTimersByTimeAsync(100);
      }
      expect(store.unreadCount).toBe(4);
      expect(store.smartFolders[0].ArticleCount).toBe(4);
      expect(fetchOverviewCounts).toHaveBeenCalledOnce();
      expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
    } finally { pending.mockRestore(); }
  });

  it('keeps optimistic counts until the local read is acknowledged, then follows a still-scrolling peer', async () => {
    vi.useFakeTimers();
    const store = createStore();
    const offline = useOfflineReadingStore();
    const account = { userId: 1, apiOrigin: 'https://reader.example' };
    offline.account = account;
    store.updateOverview(createOverview());
    store.smartFolders = [{ id: 7, ArticleCount: 5 }, { id: 8, ArticleCount: 5 }];
    useSelectionStore().setSmartFolder({ id: 7, query: 'unread:true', markAsReadOnScroll: true });
    store.increaseReadCount({ id: 42, feedId: 10, feed: { categoryId: 1 } });
    store.decreaseActiveSmartFolderCount(7, { deferRefresh: true });
    const read = { kind: 'set-status', automatic: true, value: 'read', articleId: 42 };
    const pending = vi.spyOn(articleStateActions, 'pendingActions').mockResolvedValue([read]);
    const acknowledge = () => handleReadingChange(offline, { detail: { account, remote: true, sent: [read] } });
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [{ id: 7, ArticleCount: 5 }, { id: 8, ArticleCount: 3 }] } });
    try {
      acknowledge();
      await vi.advanceTimersByTimeAsync(1000);
      expect(store.unreadCount).toBe(4);
      expect(store.smartFolders.map(folder => folder.ArticleCount)).toEqual([4, 3]);
      pending.mockResolvedValue([{ ...read, articleId: 99 }]);
      fetchOverviewCounts.mockResolvedValue({ data: createOverview({ unreadCount: 2 }) });
      fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [{ id: 7, ArticleCount: 2 }, { id: 8, ArticleCount: 1 }] } });
      acknowledge();
      await vi.advanceTimersByTimeAsync(1000);
      expect(store.unreadCount).toBe(2);
      expect(store.smartFolders.map(folder => folder.ArticleCount)).toEqual([2, 1]);
    } finally { pending.mockRestore(); }
  });

  it('leaves manual unread assignments and a replacement session out of scroll refreshes', async () => {
    vi.useFakeTimers();
    const store = createStore();
    const offline = useOfflineReadingStore();
    const account = { userId: 1, apiOrigin: 'https://reader.example' };
    offline.account = account;
    store.smartFolders = [{ id: 7, ArticleCount: 9 }];
    const pending = vi.spyOn(articleStateActions, 'pendingActions')
      .mockResolvedValueOnce([{ kind: 'set-status', value: 'unread', articleId: 42 }])
      .mockResolvedValue([]);
    const event = { detail: { account, remote: true, sent: [{ kind: 'set-status', value: 'read', automatic: true }] } };
    try {
      handleReadingChange(offline, event);
      await vi.advanceTimersByTimeAsync(1000);
      expect(store.smartFolders[0].ArticleCount).toBe(9);
      handleReadingChange(offline, event);
      store.resetSessionState();
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetchSmartFolderCounts).not.toHaveBeenCalled();
      expect(fetchOverviewCounts).not.toHaveBeenCalled();
    } finally { pending.mockRestore(); }
  });

  it('refreshes both count snapshots when another tab finishes synchronization for this account', async () => {
    vi.useFakeTimers();
    const store = createStore();
    const offline = useOfflineReadingStore();
    const account = { userId: 1, apiOrigin: 'https://reader.example' };
    offline.account = account;
    store.smartFolders = [{ id: 7, ArticleCount: 0 }];
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [{ id: 7, ArticleCount: 4 }] } });

    handleReadingChange(offline, { detail: { account, synchronized: true } });
    handleReadingChange(offline, { detail: { account, remote: true, synchronized: false } });
    handleReadingChange(offline, { detail: { account: { ...account, userId: 2 }, remote: true, synchronized: true } });
    expect(fetchSmartFolderCounts).not.toHaveBeenCalled();
    expect(fetchOverviewCounts).not.toHaveBeenCalled();

    handleReadingChange(offline, { detail: { account, remote: true, synchronized: true } });
    await vi.advanceTimersByTimeAsync(500);
    expect(store.smartFolders[0].ArticleCount).toBe(4);
    expect(store.unreadCount).toBe(5);
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
    expect(fetchOverviewCounts).toHaveBeenCalledOnce();
  });

  it('coalesces reads across separate Pinia action proxies', async () => {
    vi.useFakeTimers();
    const store = createStore();
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [] } });

    new Proxy(store, {}).scheduleSmartFolderCountsRefresh();
    await vi.advanceTimersByTimeAsync(300);
    new Proxy(store, {}).scheduleSmartFolderCountsRefresh();
    await vi.advanceTimersByTimeAsync(500);

    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
  });

  it('cancels a scheduled Smart Folder count refresh during session reset', async () => {
    vi.useFakeTimers();
    const store = createStore();
    const selectionStore = useSelectionStore();
    store.smartFolders = [{ id: 7, ArticleCount: 3 }];
    selectionStore.setSmartFolder({ id: 7, query: 'unread:true' });

    store.decreaseActiveSmartFolderCount(7);
    store.resetSessionState();
    await vi.advanceTimersByTimeAsync(500);

    expect(fetchSmartFolderCounts).not.toHaveBeenCalled();
    expect(store.smartFolders).toEqual([]);
  });

  // Verifies scroll-reading reconciles the displayed unread-only Briefing group once.
  it('decrements briefing counts only for an active unread-only Briefing', () => {
    const store = createStore();
    const selectionStore = useSelectionStore();
    store.updateOverview(createOverview({ briefingIncludeOnlyUnreadArticles: true }));
    selectionStore.currentSelection.status = 'briefing';
    const article = {
      feedId: 10,
      feed: { categoryId: 1 }
    };

    expect(store.decreaseBriefingCount(article)).toBe(true);
    expect(store.briefingCount).toBe(1);
    expect(store.categories[0].briefingCount).toBe(1);
    expect(store.categories[0].feeds[0].briefingCount).toBe(1);

    selectionStore.briefingIncludeOnlyUnreadArticles = false;

    expect(store.decreaseBriefingCount(article)).toBe(false);
    expect(store.briefingCount).toBe(1);
    expect(store.categories[0].briefingCount).toBe(1);
    expect(store.categories[0].feeds[0].briefingCount).toBe(1);
  });

  // Verifies global read counts survive missing ownership while mixed IDs reconcile nested counts.
  it('handles missing ownership and mixed identifier types safely', () => {
    const store = createStore();
    store.updateOverview(createOverview());
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    store.increaseReadCount({
      feedId: 10,
      feed: { categoryId: 999 }
    });
    expect(store).toMatchObject({ unreadCount: 4, readCount: 5 });

    store.decreaseReadCount({
      feedId: 999,
      feed: { categoryId: 1 }
    });
    expect(store).toMatchObject({ unreadCount: 5, readCount: 4 });
    expect(store.categories[0]).toMatchObject({ unreadCount: 6, readCount: 3 });

    store.increaseReadCount({
      feedId: '10',
      Feed: { categoryId: '1' }
    });
    expect(store.categories[0]).toMatchObject({ unreadCount: 5, readCount: 4 });
    expect(store.categories[0].feeds[0]).toMatchObject({ unreadCount: 4, readCount: 5 });

    store.applySavedDelta({
      categoryId: '1',
      feedId: '10',
      delta: 2
    });

    expect(warn).toHaveBeenCalledTimes(2);
    expect(store.savedCount).toBe(5);
    expect(store.categories[0].savedCount).toBe(5);
    expect(store.categories[0].feeds[0].savedCount).toBe(5);
  });

  // Verifies compatibility saved actions clamp totals and error state can be reset.
  it('clamps saved wrappers and manages fatal errors', () => {
    const store = createStore();

    store.decreaseSavedCount();
    expect(store.savedCount).toBe(0);
    store.increaseSavedCount();
    expect(store.savedCount).toBe(1);

    const uiStore = useUiStore();
    const error = new Error('fatal');
    uiStore.setFatalError(error);
    expect(uiStore.fatalError).toBe(error);
    uiStore.clearFatalError();
    expect(uiStore.fatalError).toBeNull();
  });

  // Verifies overview API failures reject without partially replacing existing state.
  it('preserves state when full overview loading fails', async () => {
    const store = createStore();
    useOverviewStore().$patch({
      unreadCount: 9,
      categories: [{ id: 8, feeds: [] }]
    });
    fetchOverview.mockRejectedValue(new Error('offline'));

    await expect(store.fetchOverview()).rejects.toThrow('offline');

    expect(store.unreadCount).toBe(9);
    expect(store.categories.map(category => category.id)).toEqual([8]);
  });
});

it.each([
  ['fetchOverviewSplit', fetchOverviewLite],
  ['fetchOverview', fetchOverview]
])('discards a late %s failure after a newer overview succeeds', async (method, request) => {
  const store = createStore();
  const old = Promise.withResolvers();
  request.mockReturnValueOnce(old.promise);
  const refresh = store[method]();
  await store[method]();
  old.reject(new Error('Earlier request failed'));
  await expect(refresh).resolves.toBe(false);
  expect(store.overviewStructureStatus).toBe('success');
});

it('refreshes throttled peer counts after the deadline and cancels retries on reset', async () => {
  vi.useFakeTimers();
  try {
    const store = createStore();
    const limited = { response: { status: 429, headers: { 'retry-after': '5' } } };
    fetchOverviewCounts.mockClear().mockRejectedValueOnce(limited).mockResolvedValue({ data: createOverview() });
    fetchSmartFolderCounts.mockClear().mockRejectedValueOnce(limited).mockResolvedValue({ data: { smartFolders: [] } });
    const refresh = () => Promise.all([store.fetchOverviewCounts({ background: true }), store.fetchSmartFolderCounts({ background: true })]);
    await refresh();
    await vi.advanceTimersByTimeAsync(4999);
    expect(fetchOverviewCounts).toHaveBeenCalledOnce();
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchOverviewCounts).toHaveBeenCalledTimes(2);
    expect(fetchSmartFolderCounts).toHaveBeenCalledTimes(2);
    fetchOverviewCounts.mockRejectedValueOnce(limited);
    fetchSmartFolderCounts.mockRejectedValueOnce(limited);
    await refresh();
    store.resetSessionState();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchOverviewCounts).toHaveBeenCalledTimes(3);
    expect(fetchSmartFolderCounts).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});
