import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  articleFeedReadStateMethods,
  createArticleFeedReadState
} from '../src/components/articles/feed/readState.js';
import { articleFeedVisibilityMethods, createArticleFeedVisibilityState } from '../src/components/articles/feed/visibilityTracking.js';
import {
  queueArticleObservation,
  markArticlesAsRead,
  markArticleSeen,
  markArticleUnread
} from '../src/api/articles.js';
import { fetchSmartFolderCounts } from '../src/api/smartfolders.js';
import { notifyActionError } from '../src/services/actionNotifications.js';
import { createFocusedStores } from './helpers/focusedStores.js';

vi.mock('../src/api/articles.js', () => ({
  queueArticleObservation: vi.fn(),
  markAllAsRead: vi.fn(),
  markArticlesAsRead: vi.fn(),
  markArticleSeen: vi.fn(),
  markArticleUnread: vi.fn()
}));

vi.mock('../src/api/smartfolders.js', () => ({
  fetchSmartFolderCounts: vi.fn()
}));

vi.mock('../src/services/actionNotifications.js', () => ({
  notifyActionError: vi.fn()
}));

// Creates a complete read-state context with observable store reconciliation.
const createContext = (overrides = {}, overview) => {
  const stores = createFocusedStores({
    auth: { token: 'active' },
    overview: overview ?? {
      increaseReadCount: vi.fn(),
      decreaseBriefingCount: vi.fn(),
      decreaseActiveSmartFolderCount: vi.fn(),
      decreaseReadCount: vi.fn(),
      fetchOverviewSplit: vi.fn().mockResolvedValue()
    },
    selection: {
      currentSelection: {
        viewMode: 'expanded',
        grouping: 'event',
        status: 'unread'
      }
    }
  });
  return {
    ...stores,
    ...createArticleFeedReadState(),
  articles: [
    {
      id: 1,
      status: 'unread',
      publishedAt: '2026-07-03T00:00:00Z',
      feedId: 10,
      feed: { categoryId: 100 }
    },
    {
      id: 2,
      status: 'read',
      publishedAt: '2026-07-02T00:00:00Z',
      feedId: 10,
      feed: { categoryId: 100 }
    },
    {
      id: 3,
      status: 'unread',
      publishedAt: '2026-07-01T00:00:00Z',
      feedId: 11,
      feed: { categoryId: 100 }
    }
  ],
  container: [1, 2, 3],
    addToPool: vi.fn(),
    ...articleFeedReadStateMethods,
    ...overrides
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
});

describe('article feed read-state reconciliation', () => {
  it('does not reassign an already-read row in an unread snapshot after replay', async () => {
    const context = createContext();
    context.selectionStore.currentSelection.grouping = 'none';
    expect(await context.markArticleSeen(2, 0, { recordObservation: false })).toBe(true);
    expect(markArticleSeen).not.toHaveBeenCalled();
    markArticleSeen.mockResolvedValueOnce({ data: { id: 2, status: 'read' } });
    await context.markArticleSeen(2, 3, { recordObservation: true, engagedSeconds: 2 });
    expect(markArticleSeen).toHaveBeenCalledWith(2, expect.objectContaining({
      markRead: false, visibleSeconds: 3, engagedSeconds: 2
    }), expect.any(Object), false);
    expect(context.overviewStore.increaseReadCount).not.toHaveBeenCalled();
  });

  it('queues independent Reader evidence without sending the read through the online lease', async () => {
    const context = createContext({ offlineReadingStore: { account: { userId: 1 } } });
    Object.assign(context.selectionStore.currentSelection, { viewMode: 'reader', grouping: 'none' });
    queueArticleObservation.mockReturnValueOnce(true);
    markArticleSeen.mockResolvedValueOnce({ queued: true, data: { ...context.articles[0], status: 'read' } });
    await context.markArticleSeen(1, 4, { recordObservation: true, readingWordCount: 123, engagedSeconds: 3 });
    expect(queueArticleObservation).toHaveBeenCalledExactlyOnceWith({ articleId: 1, visibleSeconds: 4, readingWordCount: 123, engagedSeconds: 3 });
    expect(markArticleSeen).toHaveBeenCalledWith(1, expect.objectContaining({
      markRead: true, recordObservation: false
    }), expect.any(Object), true);
    expect(context.overviewStore.increaseReadCount).toHaveBeenCalledOnce();
  });

  it('refreshes overlapping Smart Folders after scrolling outside a folder', async () => {
    vi.useFakeTimers();
    const context = createContext({}, {
      smartFolders: [{ id: 7, ArticleCount: 5 }, { id: 8, ArticleCount: 2 }],
      categories: [{ id: 100, feeds: [{ id: 10 }, { id: 11 }] }]
    });
    markArticleSeen.mockImplementation(async (id, payload, article) => ({
      data: { ...article, status: 'read' }
    }));
    fetchSmartFolderCounts.mockResolvedValue({
      data: { smartFolders: [{ id: 7, ArticleCount: 3 }, { id: 8, ArticleCount: 1 }] }
    });

    await context.markArticleSeen(1, 3, { markAsReadOnScroll: true });
    await vi.advanceTimersByTimeAsync(300);
    await context.markArticleSeen(3, 3, { markAsReadOnScroll: true });
    await vi.advanceTimersByTimeAsync(499);
    expect(fetchSmartFolderCounts).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();

    expect(context.overviewStore.smartFolders.map(folder => folder.ArticleCount)).toEqual([3, 1]);
  });

  it.each(['scroll', 'toggle', 'headlines', 'open'])('protects the new folder during a pending %s read', async action => {
    vi.useFakeTimers();
    const context = createContext({}, {
      smartFolders: [{ id: 7, ArticleCount: 5 }, { id: 8, ArticleCount: 2 }],
      categories: [{ id: 100, feeds: [{ id: 10 }] }]
    });
    const { selectionStore, overviewStore } = context;
    if (action === 'headlines' || action === 'open') selectionStore.currentSelection.viewMode = 'headlines';
    selectionStore.setSmartFolder({ id: 7, query: 'unread:true', markAsReadOnScroll: true });
    markArticleSeen.mockResolvedValue({ data: { ...context.articles[0], status: 'read' } });
    fetchSmartFolderCounts.mockResolvedValue({
      data: { smartFolders: [{ id: 7, ArticleCount: 4 }, { id: 8, ArticleCount: 2 }] }
    });

    const actions = {
      scroll: () => context.markArticleSeen(1, 3),
      toggle: () => context.toggleArticleReadStatus(context.articles[0]),
      headlines: () => context.toggleHeadlinesArticleReadStatus(context.articles[0]),
      open: () => context.markHeadlinesArticleRead(1)
    };
    const pending = actions[action]();
    selectionStore.setSmartFolder({ id: 8, query: 'unread:true' });
    await pending;

    expect(overviewStore.smartFolders[1].ArticleCount).toBe(2);
    await vi.advanceTimersByTimeAsync(500);
    expect(overviewStore.smartFolders[0].ArticleCount).toBe(4);
  });

  it.each(['expanded', 'headlines'])('refreshes Smart Folders after marking unread in %s', async viewMode => {
    vi.useFakeTimers();
    const context = createContext({}, {
      smartFolders: [{ id: 7, ArticleCount: 1 }],
      categories: [{ id: 100, feeds: [{ id: 10 }] }]
    });
    context.selectionStore.currentSelection.viewMode = viewMode;
    markArticleUnread.mockResolvedValue({ data: { ...context.articles[1], status: 'unread' } });
    fetchSmartFolderCounts.mockResolvedValue({ data: { smartFolders: [{ id: 7, ArticleCount: 2 }] } });

    await context.toggleShortcutArticleReadStatus(context.articles[1]);
    await vi.advanceTimersByTimeAsync(500);
    expect(context.overviewStore.smartFolders[0].ArticleCount).toBe(2);
  });

  it('does not count the same read twice when no Article changed on the server', async () => {
    vi.useFakeTimers();
    const context = createContext({}, { smartFolders: [{ id: 7, ArticleCount: 4 }] });
    context.selectionStore.setSmartFolder({ id: 7, query: 'unread:true', markAsReadOnScroll: true });
    markArticleSeen.mockResolvedValue({ data: { id: 1, status: 'read', readArticles: [] } });

    await context.markArticleSeen(1, 3);

    expect(context.articles[0].status).toBe('read');
    expect(context.overviewStore.smartFolders[0].ArticleCount).toBe(4);
  });

  it('keeps queued reads visible across a stale response and a pending debounce', async () => {
    vi.useFakeTimers();
    const context = createContext({}, {
      smartFolders: [{ id: 7, ArticleCount: 22 }],
      categories: [{ id: 100, feeds: [{ id: 10 }] }]
    });
    const { overviewStore, selectionStore } = context;
    selectionStore.setSmartFolder({ id: 7, query: 'unread:true', markAsReadOnScroll: true });
    const stale = Promise.withResolvers();
    fetchSmartFolderCounts.mockReturnValueOnce(stale.promise);
    const loading = overviewStore.fetchSmartFolderCounts();
    markArticleSeen.mockResolvedValue({ queued: true, data: { ...context.articles[0], status: 'read' } });

    await context.markArticleSeen(1, 3);
    stale.resolve({ data: { smartFolders: [{ id: 7, ArticleCount: 22 }] } });
    expect(await loading).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchSmartFolderCounts).toHaveBeenCalledOnce();
    expect(overviewStore.smartFolders[0].ArticleCount).toBe(21);
  });

  it.each(['unread', 'bulk'])('cancels a scheduled refresh for queued %s changes', async action => {
    vi.useFakeTimers();
    const context = createContext();
    context.overviewStore.scheduleSmartFolderCountsRefresh();
    if (action === 'unread') {
      markArticleUnread.mockResolvedValue({ queued: true, data: { ...context.articles[1], status: 'unread' } });
      await context.toggleArticleReadStatus(context.articles[1]);
    } else {
      markArticlesAsRead.mockResolvedValue({ queued: true, data: { articles: [{ id: 1, status: 'read' }] } });
      await context.markReaderArticlesRead([context.articles[0]]);
      expect(context.articles[0].status).toBe('read');
    }
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchSmartFolderCounts).not.toHaveBeenCalled();
    expect(context.overviewStore.fetchOverviewSplit).not.toHaveBeenCalled();
  });

  it('leaves offline count refreshes to synchronization', async () => {
    vi.useFakeTimers();
    const context = createContext({ offlineReadingStore: { readOnly: true } }, {
      smartFolders: [{ id: 7, ArticleCount: 4 }],
      categories: [{ id: 100, feeds: [{ id: 10 }] }]
    });
    markArticleSeen.mockResolvedValue({ data: { ...context.articles[0], status: 'read' } });

    await context.markArticleSeen(1, 3, { markAsReadOnScroll: true });
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchSmartFolderCounts).not.toHaveBeenCalled();
  });

  it.each(['read', 'hot'])('skips empty viewport exits in %s but records first exposure', async status => {
    const context = createContext({ ...createArticleFeedVisibilityState(), ...articleFeedVisibilityMethods });
    context.selectionStore.setCurrentSelection({ status });
    markArticleSeen.mockResolvedValue({ data: context.articles[1] });

    context.visibleDuration.set(2, 0);
    await context.addToPool(2);
    await context.addToPool(1);

    expect(markArticleSeen).toHaveBeenCalledOnce();
    expect(markArticleSeen).toHaveBeenCalledWith(2, expect.objectContaining({
      markRead: false, recordObservation: true, visibleSeconds: 0
    }), expect.any(Object), false);
  });

  it('keeps a manually unread article unread while scrolling until the collection resets', async () => {
    const context = createContext({ ...createArticleFeedVisibilityState(), ...articleFeedVisibilityMethods });
    markArticleUnread.mockResolvedValue({ data: { ...context.articles[1], status: 'unread' } });
    markArticleSeen.mockResolvedValue({ data: { id: 2, status: 'unread' } });

    await context.toggleArticleReadStatus({ id: 2, status: 'read' });
    context.visibleDuration.set(2, 1000);
    await context.addToPool(2);

    expect(context.articles[1].status).toBe('unread');
    expect(markArticleSeen).toHaveBeenCalledWith(2, expect.objectContaining({ markRead: false }), expect.objectContaining({ id: expect.any(Number) }), false);
    expect(context.manualUnreadArticleIds.has(2)).toBe(true);

    context.resetReadTracking();
    markArticleSeen.mockResolvedValue({ data: { id: 2, status: 'read', readArticles: [context.articles[1]] } });
    await context.addToPool(2);

    expect(markArticleSeen).toHaveBeenLastCalledWith(2, expect.objectContaining({ markRead: true }), expect.objectContaining({ id: expect.any(Number) }), true);
    expect(context.articles[1].status).toBe('read');
  });

  it.each(['unread', 'scroll', 'attention'])('drops deferred %s work when the account session changes', async operation => {
    const pending = Promise.withResolvers();
    const context = createContext({
      ...createArticleFeedVisibilityState(), ...articleFeedVisibilityMethods,
      offlineReadingStore: { sessionId: 1 }, seenPersistenceQueue: pending.promise
    });
    context.visibleDuration.set(1, 2000);
    markArticleSeen.mockResolvedValue({ data: context.articles[0] });
    markArticleUnread.mockResolvedValue({ data: { ...context.articles[1], status: 'unread' } });

    const saving = operation === 'unread' ? context.toggleArticleReadStatus({ id: 2, status: 'read' })
      : operation === 'scroll' ? context.addToPool(1) : context.flushReadingTime();
    context.offlineReadingStore.sessionId++;
    pending.resolve();
    await saving;

    expect(markArticleSeen).not.toHaveBeenCalled();
    expect(markArticleUnread).not.toHaveBeenCalled();
    expect(context.overviewStore.decreaseReadCount).not.toHaveBeenCalled();
  });

  it('ignores a late unread response after switching accounts', async () => {
    const context = createContext({ offlineReadingStore: { sessionId: 1 } });
    const pending = Promise.withResolvers();
    markArticleUnread.mockReturnValueOnce(pending.promise);
    const saving = context.toggleArticleReadStatus({ id: 2, status: 'read' });
    context.offlineReadingStore.sessionId++;
    pending.resolve({ data: { id: 2, status: 'unread' } });
    await saving;
    expect(context.articles[1].status).toBe('read');
    expect(context.overviewStore.decreaseReadCount).not.toHaveBeenCalled();
  });

  it('restores Feed and Category counts when switching folders before a manual unread is saved', async () => {
    const context = createContext({}, {
      readCount: 1, unreadCount: 0,
      categories: [{ id: 100, readCount: 1, unreadCount: 0, feeds: [{ id: 10, readCount: 1, unreadCount: 0 }] }]
    });
    const pending = Promise.withResolvers();
    context.seenPersistenceQueue = pending.promise;
    markArticleUnread.mockImplementationOnce(async (id, article) => ({
      queued: true, data: { ...article, status: 'unread' }
    }));

    const saving = context.toggleArticleReadStatus({ id: 2, status: 'read' });
    context.articles = [];
    pending.resolve();
    await saving;

    const category = context.overviewStore.categories[0];
    for (const owner of [context.overviewStore, category, category.feeds[0]]) {
      expect(owner).toMatchObject({ readCount: 0, unreadCount: 1 });
    }
  });

  it('lets an in-flight automatic read finish before saving a manual unread choice', async () => {
    const context = createContext({ ...createArticleFeedVisibilityState(), ...articleFeedVisibilityMethods });
    let finishAutomaticRead;
    markArticleSeen.mockImplementation(() => new Promise(resolve => {
      finishAutomaticRead = resolve;
    }));
    markArticleUnread.mockResolvedValue({ data: { ...context.articles[1], status: 'unread' } });

    const scrolling = context.addToPool(2);
    const manualUnread = context.toggleArticleReadStatus({ id: 2, status: 'read' });
    expect(markArticleUnread).not.toHaveBeenCalled();

    finishAutomaticRead({ data: { id: 2, status: 'read' } });
    await Promise.all([scrolling, manualUnread]);

    expect(markArticleUnread).toHaveBeenCalledWith(2, expect.objectContaining({ id: expect.any(Number) }));
    expect(context.articles[1].status).toBe('unread');
  });

  it('keeps an unread Event sibling out of automatic grouped read transitions', async () => {
    const context = createContext();
    context.manualUnreadArticleIds.add(2);
    markArticleSeen.mockResolvedValue({ data: { id: 1, status: 'read', readArticles: [context.articles[0]] } });

    await context.markArticleSeen(1, 3);

    expect(markArticleSeen).toHaveBeenCalledWith(1, expect.objectContaining({
      grouping: 'none', markRead: true
    }), expect.objectContaining({ id: expect.any(Number) }), true);
  });

  it('keeps a manually unread Event sibling unread when leaving another Headlines article', async () => {
    const context = createContext();
    context.selectionStore.setCurrentSelection({ viewMode: 'headlines' });
    markArticleUnread.mockResolvedValue({ data: { ...context.articles[1], status: 'unread' } });
    markArticleSeen.mockImplementation(async (id, { grouping }) => ({
      data: {
        id, status: 'read',
        readArticles: grouping === 'event'
          ? context.articles.map(article => ({ ...article, status: 'read' }))
          : [{ ...context.articles.find(article => article.id === id), status: 'read' }]
      }
    }));

    await context.toggleHeadlinesArticleReadStatus({ id: 2, status: 'read' });
    await context.handleHeadlinesArticleOpened({ id: 1 });
    await context.handleHeadlinesArticleOpened({ id: 3 });

    expect(context.articles[0].status).toBe('read');
    expect(context.articles[1].status).toBe('unread');
    expect(context.articles[2].status).toBe('unread');
  });

  it('keeps accumulated attention separate from a deliberate zero-second mark-read', async () => {
    const context = createContext({ ...createArticleFeedVisibilityState(), ...articleFeedVisibilityMethods });
    const clock = vi.spyOn(performance, 'now').mockReturnValue(20000);
    context.visibleSince.set(1, 0);
    context.readingWordCounts.set(1, 100);
    markArticleSeen.mockResolvedValue({ data: { id: 1, status: 'read' } });
    await context.toggleArticleReadStatus({ id: 1, status: 'unread' });
    await context.finishReadingSession();
    expect(markArticleSeen).toHaveBeenNthCalledWith(1, 1, expect.objectContaining({ visibleSeconds: 0, recordObservation: false, markRead: true }), expect.objectContaining({ id: expect.any(Number) }));
    expect(markArticleSeen).toHaveBeenNthCalledWith(2, 1, expect.objectContaining({ visibleSeconds: 20, readingWordCount: 100, recordObservation: true, markRead: false }), expect.objectContaining({ id: expect.any(Number) }), false);
    clock.mockRestore();
  });

  it('saves attention in the captured grouping without marking an unread article read', async () => {
    const context = createContext();
    markArticleSeen.mockResolvedValue({ data: { id: 1, status: 'unread', attentionBucket: 3 } });
    await context.markArticleSeen(1, 120, { attentionOnly: true, selection: { grouping: 'none', status: 'unread' } });
    expect(markArticleSeen).toHaveBeenCalledWith(1, { grouping: 'none', visibleSeconds: 120, selectedStatus: 'read', recordObservation: true, markRead: false }, expect.objectContaining({ id: expect.any(Number) }), false);
    expect(context.articles[0].status).toBe('unread');
    expect(context.overviewStore.increaseReadCount).not.toHaveBeenCalled();
  });

  // Verifies reader navigation pools only a previous unread article.
  it('marks a previous reader article once and ignores other modes or completed articles', () => {
    const context = createContext();

    context.markReaderPreviousArticleRead(1);
    expect(context.addToPool).not.toHaveBeenCalled();

    context.selectionStore.currentSelection.viewMode = 'reader';
    context.markReaderPreviousArticleRead('1');
    context.markReaderPreviousArticleRead(2);
    context.pool.add(3);
    context.markReaderPreviousArticleRead(3);

    expect(context.addToPool).toHaveBeenCalledOnce();
    expect(context.addToPool).toHaveBeenCalledWith(1, { readerExit: true });
  });

  // Verifies seen responses update every returned article and only reconcile requested counts.
  it('persists seen state and reconciles related read articles', async () => {
    const context = createContext();
    markArticleSeen.mockResolvedValue({
      data: {
        id: 1,
        status: 'read',
        firstSeen: '2026-07-31T10:00:00Z',
        readArticles: [
          { id: 1, feedId: 10, feed: { categoryId: 100 } },
          { id: 3, feedId: 11, feed: { categoryId: 100 } }
        ]
      }
    });

    const persisted = await context.markArticleSeen(1, 4);

    expect(persisted).toBe(true);
    expect(markArticleSeen).toHaveBeenCalledWith(1, {
      grouping: 'event',
      visibleSeconds: 4,
      recordObservation: true,
      markRead: true,
      selectedStatus: 'unread'
    }, expect.objectContaining({ id: expect.any(Number) }), true);
    expect(context.articles.map(article => article.status)).toEqual(['read', 'read', 'read']);
    expect(context.overviewStore.increaseReadCount).toHaveBeenCalledTimes(2);
    expect(context.overviewStore.decreaseActiveSmartFolderCount).toHaveBeenCalledOnce();
  });

  // Verifies the persistence boundary cannot mark unread Smart Folder articles when disabled.
  it('records disabled Smart Folder articles as seen without marking them read', async () => {
    const context = createContext();
    context.selectionStore.setSmartFolder({
      id: 7,
      query: 'unread:true',
      markAsReadOnScroll: false
    });
    markArticleSeen.mockResolvedValue({
      data: {
        ...context.articles[0],
        firstSeen: '2026-08-08T10:00:00Z'
      }
    });

    const persisted = await context.markArticleSeen(1, 3);

    expect(persisted).toBe(true);
    expect(markArticleSeen).toHaveBeenCalledWith(1, {
      grouping: 'none',
      visibleSeconds: 3,
      recordObservation: true,
      markRead: false,
      selectedStatus: 'read'
    }, expect.objectContaining({ id: expect.any(Number) }), false);
    expect(context.articles[0].status).toBe('unread');
    expect(context.overviewStore.increaseReadCount).not.toHaveBeenCalled();
    expect(context.overviewStore.decreaseActiveSmartFolderCount).not.toHaveBeenCalled();
  });

  // Verifies an enabled Smart Folder uses the automatic unread transition and count path.
  it('marks enabled Smart Folder articles read and reconciles its count', async () => {
    const context = createContext();
    context.selectionStore.setSmartFolder({
      id: 7,
      query: 'unread:true',
      markAsReadOnScroll: true
    });
    markArticleSeen.mockResolvedValue({
      data: {
        ...context.articles[0],
        status: 'read',
        readArticles: [context.articles[0]]
      }
    });

    await context.markArticleSeen(1, 3);

    expect(markArticleSeen).toHaveBeenCalledWith(1, {
      grouping: 'none',
      visibleSeconds: 3,
      recordObservation: true,
      markRead: true,
      selectedStatus: 'unread'
    }, expect.objectContaining({ id: expect.any(Number) }), true);
    expect(context.articles[0].status).toBe('read');
    expect(context.overviewStore.increaseReadCount).toHaveBeenCalledOnce();
    expect(context.overviewStore.decreaseActiveSmartFolderCount).toHaveBeenCalledOnce();
  });

  // Verifies an explicit read command bypasses only the automatic-scrolling preference.
  it('keeps explicit mark-as-read available in a disabled Smart Folder', async () => {
    const context = createContext();
    context.selectionStore.setSmartFolder({
      id: 7,
      query: 'unread:true',
      markAsReadOnScroll: false
    });
    markArticleSeen.mockResolvedValue({
      data: {
        ...context.articles[0],
        status: 'read',
        readArticles: [context.articles[0]]
      }
    });

    await context.toggleArticleReadStatus({ id: 1, status: 'unread' });

    expect(markArticleSeen).toHaveBeenCalledWith(1, {
      grouping: 'none',
      visibleSeconds: 0,
      recordObservation: false,
      markRead: true,
      selectedStatus: 'unread'
    }, expect.objectContaining({ id: expect.any(Number) }));
    expect(context.articles[0].status).toBe('read');
    expect(context.overviewStore.increaseReadCount).toHaveBeenCalledOnce();
    expect(context.overviewStore.decreaseActiveSmartFolderCount).toHaveBeenCalledOnce();
  });

  // Verifies Briefing scrolling translates its enabled preference into an unread transition.
  it('marks passed briefing articles read and reconciles unread counts', async () => {
    const context = createContext();
    context.selectionStore.currentSelection.status = 'briefing';
    context.selectionStore.briefingIncludeOnlyUnreadArticles = true;
    context.selectionStore.briefingMarkAsReadOnScroll = true;
    markArticleSeen.mockResolvedValue({
      data: {
        ...context.articles[0],
        status: 'read',
        readArticles: [context.articles[0], context.articles[2]]
      }
    });

    const persisted = await context.markArticleSeen(1, 3);

    expect(persisted).toBe(true);
    expect(markArticleSeen).toHaveBeenCalledWith(1, {
      grouping: 'event',
      visibleSeconds: 3,
      recordObservation: true,
      markRead: true,
      selectedStatus: 'unread'
    }, expect.objectContaining({ id: expect.any(Number) }), true);
    expect(context.articles[0].status).toBe('read');
    expect(context.overviewStore.increaseReadCount).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, feedId: 10 })
    );
    expect(context.overviewStore.increaseReadCount).toHaveBeenCalledTimes(2);
    expect(context.overviewStore.decreaseBriefingCount).toHaveBeenCalledOnce();
    expect(context.overviewStore.decreaseBriefingCount).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, feedId: 10 })
    );
  });

  // Verifies Briefing keeps read transitions disabled when its own preference is off.
  it('records passed briefing articles as seen without changing unread counts when disabled', async () => {
    const context = createContext();
    context.selectionStore.currentSelection.status = 'briefing';
    context.selectionStore.briefingMarkAsReadOnScroll = false;
    markArticleSeen.mockResolvedValue({
      data: {
        ...context.articles[0],
        firstSeen: '2026-08-08T10:00:00Z'
      }
    });

    const persisted = await context.markArticleSeen(1, 3);

    expect(persisted).toBe(true);
    expect(markArticleSeen).toHaveBeenCalledWith(1, {
      grouping: 'event',
      visibleSeconds: 3,
      recordObservation: true,
      markRead: false,
      selectedStatus: 'briefing'
    }, expect.objectContaining({ id: expect.any(Number) }), false);
    expect(context.articles[0].status).toBe('unread');
    expect(context.overviewStore.increaseReadCount).not.toHaveBeenCalled();
  });

  it.each(['desktop', 'mobile'].flatMap(layout =>
    [true, false].map(enabled => ({ layout, enabled }))
  ))('respects scroll marking preference $enabled for $layout headlines', async ({ layout, enabled }) => {
    const context = createContext({
      ...createArticleFeedVisibilityState(),
      ...articleFeedVisibilityMethods,
      isDesktopReaderWidth: layout === 'desktop',
      getReadingViewportTop: () => 0
    });
    context.selectionStore.currentSelection.viewMode = 'headlines';
    context.selectionStore.currentSelection.markAsReadOnScroll = enabled;
    markArticleSeen.mockResolvedValue({
      data: { ...context.articles[0], status: 'read', readArticles: [context.articles[0]] }
    });
    const entry = { target: { id: 'article-1' }, isIntersecting: true,
      boundingClientRect: { bottom: 40 } };
    context.observedArticleElements.set("1", entry.target);
    context.handleArticleIntersections([entry]);
    expect(markArticleSeen).not.toHaveBeenCalled();

    context.handleArticleIntersections([{ ...entry, isIntersecting: false,
      boundingClientRect: { bottom: -1 } }]);
    await context.seenPersistenceQueue;

    expect(context.articles[0].status).toBe(enabled ? 'read' : 'unread');
    if (enabled) {
      expect(markArticleSeen).toHaveBeenCalledWith(1, expect.objectContaining({ markRead: true }), expect.objectContaining({ id: expect.any(Number) }), true);
      expect(context.overviewStore.increaseReadCount).toHaveBeenCalledOnce();
    } else {
      expect(markArticleSeen).not.toHaveBeenCalled();
      expect(context.overviewStore.increaseReadCount).not.toHaveBeenCalled();
    }
  });

  // Verifies a transient automatic read failure is retried without duplicating count updates.
  it('retries a transient automatic seen failure before committing the pool entry', async () => {
    vi.useFakeTimers();
    const context = createContext({
      visibleSince: new Map(),
      visibleDuration: new Map([[1, 1200]])
    });
    const error = new Error('timeout');
    markArticleSeen
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce({
        data: {
          ...context.articles[0],
          status: 'read',
          readArticles: [context.articles[0]]
        }
      });

    const persistence = articleFeedVisibilityMethods.addToPool.call(context, 1);
    await vi.runAllTimersAsync();
    await persistence;

    expect(markArticleSeen).toHaveBeenCalledTimes(2);
    expect(context.pool).toContain(1);
    expect(context.pendingSeenArticleIds.size).toBe(0);
    expect(context.seenPersistenceAttempts.has(1)).toBe(false);
    expect(context.overviewStore.increaseReadCount).toHaveBeenCalledOnce();
  });

  // Verifies automatic seen persistence stops after its retry budget is exhausted.
  it('bounds automatic seen retries and leaves failed articles outside the pool', async () => {
    vi.useFakeTimers();
    const context = createContext({
      visibleSince: new Map(),
      visibleDuration: new Map()
    });
    markArticleSeen.mockRejectedValue(new Error('offline'));

    const persistence = articleFeedVisibilityMethods.addToPool.call(context, 1);
    await vi.runAllTimersAsync();
    await persistence;
    await articleFeedVisibilityMethods.addToPool.call(context, 1);

    expect(markArticleSeen).toHaveBeenCalledTimes(3);
    expect(context.pool).not.toContain(1);
    expect(context.pendingSeenArticleIds.size).toBe(0);
    expect(context.seenPersistenceAttempts.get(1)).toBe(3);
    expect(context.overviewStore.increaseReadCount).not.toHaveBeenCalled();
  });

  it.each([false, true])('keeps Feed and Category counts aligned after switching folders during a queued read (retry: %s)', async retry => {
    vi.useFakeTimers();
    const context = createContext({
      ...createArticleFeedVisibilityState(),
      ...articleFeedVisibilityMethods
    }, {
      unreadCount: 6, readCount: 0,
      categories: [{ id: 100, unreadCount: 6, readCount: 0, feeds: [
        { id: 10, unreadCount: 3, readCount: 0 },
        { id: 11, unreadCount: 3, readCount: 0 }
      ] }],
      smartFolders: [{ id: 7, ArticleCount: 4 }, { id: 8, ArticleCount: 2 }]
    });
    const { overviewStore, selectionStore } = context;
    selectionStore.setSmartFolder({ id: 7, query: 'unread:true', markAsReadOnScroll: true });
    const first = Promise.withResolvers();
    markArticleSeen.mockReturnValueOnce(first.promise);
    if (retry) markArticleSeen.mockRejectedValueOnce(new Error('timeout'));
    markArticleSeen.mockImplementationOnce(async (id, payload, article) => ({
      queued: true, data: { ...article, status: 'read' }
    }));

    const reads = [context.addToPool(1), context.addToPool(3)];
    const original = context.articles[0];
    selectionStore.setSmartFolder({ id: 8, query: 'unread:true' });
    context.resetReadTracking();
    context.articles = [{ id: 9, status: 'unread' }];
    first.resolve({ queued: true, data: { ...original, status: 'read' } });
    await vi.runAllTimersAsync();
    await Promise.all(reads);

    expect(overviewStore).toMatchObject({
      unreadCount: 4, readCount: 2,
      categories: [{ unreadCount: 4, readCount: 2, feeds: [
        { id: 10, unreadCount: 2, readCount: 1 },
        { id: 11, unreadCount: 2, readCount: 1 }
      ] }]
    });
    expect(overviewStore.smartFolders[1].ArticleCount).toBe(2);
  });

  // Verifies one observer batch cannot issue overlapping grouped article writes.
  it('serializes automatic seen persistence across passed articles', async () => {
    let resolveFirstRequest;
    const firstRequest = new Promise(resolve => {
      resolveFirstRequest = resolve;
    });
    const context = createContext({
      visibleSince: new Map(),
      visibleDuration: new Map()
    });
    context.articles[1].status = 'unread';
    markArticleSeen
      .mockReturnValueOnce(firstRequest)
      .mockResolvedValueOnce({
        data: { ...context.articles[1], status: 'read' }
      });

    const firstPersistence = articleFeedVisibilityMethods.addToPool.call(context, 1);
    const secondPersistence = articleFeedVisibilityMethods.addToPool.call(context, 2);
    await Promise.resolve();

    expect(markArticleSeen).toHaveBeenCalledOnce();
    expect(markArticleSeen).toHaveBeenCalledWith(1, expect.any(Object), expect.objectContaining({ id: expect.any(Number) }), true);

    resolveFirstRequest({
      data: { ...context.articles[0], status: 'read' }
    });
    await Promise.all([firstPersistence, secondPersistence]);

    expect(markArticleSeen).toHaveBeenCalledTimes(2);
    expect(markArticleSeen.mock.calls[1][0]).toBe(2);
    expect(context.pool).toEqual(new Set([1, 2]));
  });

  // Verifies headlines navigation reads the previous item and clears the active item on close.
  it('handles headlines article open, close, and duplicate in-flight requests', async () => {
    const context = createContext();
    context.selectionStore.currentSelection.viewMode = 'headlines';
    context.activeHeadlinesArticleId = 1;
    markArticleSeen.mockResolvedValue({
      data: {
        ...context.articles[0],
        status: 'read'
      }
    });

    await context.handleHeadlinesArticleOpened({ id: 3 });
    context.handleHeadlinesArticleClosed({ id: '3' });

    expect(markArticleSeen).toHaveBeenCalledWith(1, {
      grouping: 'event',
      visibleSeconds: 0,
      recordObservation: false,
      markRead: true,
      selectedStatus: 'unread'
    }, expect.objectContaining({ id: expect.any(Number) }));
    expect(context.pool).toContain(1);
    expect(context.activeHeadlinesArticleId).toBeNull();
    expect(context.pendingReadStatusArticleIds.size).toBe(0);

    context.pendingReadStatusArticleIds.add(3);
    await context.markHeadlinesArticleRead(3);
    expect(markArticleSeen).toHaveBeenCalledOnce();
  });

  // Verifies headlines toggles update counts, pool membership, and active selection.
  it('toggles headlines articles between unread and read', async () => {
    const context = createContext();
    context.selectionStore.currentSelection.viewMode = 'headlines';
    context.activeHeadlinesArticleId = 2;
    context.pool.add(2);
    markArticleUnread.mockResolvedValue({
      data: { ...context.articles[1], status: 'unread' }
    });
    markArticleSeen.mockResolvedValue({
      data: { ...context.articles[0], status: 'read' }
    });

    await context.toggleHeadlinesArticleReadStatus({ id: 2, status: 'read' });
    await context.toggleHeadlinesArticleReadStatus({ id: 1, status: 'unread' });

    expect(markArticleUnread).toHaveBeenCalledWith(2, expect.objectContaining({ id: expect.any(Number) }));
    expect(context.overviewStore.decreaseReadCount).toHaveBeenCalledOnce();
    expect(context.pool).not.toContain(2);
    expect(context.activeHeadlinesArticleId).toBeNull();
    expect(context.pool).toContain(1);
    expect(context.overviewStore.increaseReadCount).toHaveBeenCalledOnce();
  });

  // Verifies shortcut routing and duplicate-submit protection across view modes.
  it('routes shortcut toggles and prevents duplicate read-status requests', async () => {
    const context = createContext();
    context.toggleHeadlinesArticleReadStatus = vi.fn().mockResolvedValue();
    context.toggleArticleReadStatus = vi.fn().mockResolvedValue();

    context.selectionStore.currentSelection.viewMode = 'headlines';
    await articleFeedReadStateMethods.toggleShortcutArticleReadStatus.call(
      context,
      { id: 1, status: 'unread' }
    );
    context.selectionStore.currentSelection.viewMode = 'reader';
    await articleFeedReadStateMethods.toggleShortcutArticleReadStatus.call(
      context,
      { id: 2, status: 'read' }
    );

    expect(context.toggleHeadlinesArticleReadStatus).toHaveBeenCalledWith({
      id: 1,
      status: 'unread'
    });
    expect(context.toggleArticleReadStatus).toHaveBeenCalledWith({
      id: 2,
      status: 'read'
    });

    const realContext = createContext();
    realContext.pendingReadStatusArticleIds.add(1);
    await realContext.toggleArticleReadStatus({ id: 1, status: 'unread' });
    expect(markArticleSeen).not.toHaveBeenCalled();
  });

  // Verifies reader bulk targeting respects position and publication time.
  it('selects visible, positional, and older reader articles', () => {
    const context = createContext({ getVisibleReaderArticles: () => [{ id: 2 }] });

    expect(context.getReaderBulkReadArticles('mark-visible-read', 2)).toEqual([{ id: 2 }]);
    expect(context.getReaderBulkReadArticles('mark-above-read', 2).map(article => article.id))
      .toEqual([1]);
    expect(context.getReaderBulkReadArticles('mark-below-read', 2).map(article => article.id))
      .toEqual([3]);
    expect(context.getReaderBulkReadArticles('mark-older-read', 1).map(article => article.id))
      .toEqual([2, 3]);
    expect(context.getReaderBulkReadArticles('mark-above-read', 99)).toEqual([]);
    expect(context.articlePublishedTime({ publishedAt: 'invalid' })).toBeNaN();
  });

  // Verifies bulk read persistence skips completed articles and refreshes overview counts.
  it('marks only unread reader articles and applies returned state', async () => {
    const context = createContext();
    markArticlesAsRead.mockResolvedValue({
      data: {
        articles: [
          { ...context.articles[0], status: 'read' },
          { ...context.articles[2], status: 'read' }
        ]
      }
    });

    await context.markReaderArticlesRead(context.articles);

    expect(markArticlesAsRead).toHaveBeenCalledWith([1, 3], 'none', expect.arrayContaining([expect.objectContaining({ id: 1 }), expect.objectContaining({ id: 3 })]));
    expect(context.pool).toEqual(new Set([1, 3]));
    expect(context.overviewStore.fetchOverviewSplit).toHaveBeenCalledWith({
      forceUpdate: true
    });
  });

  // Verifies failed toggles preserve local state, release guards, and notify the user.
  it('preserves local state and reports failed read-status toggles', async () => {
    const context = createContext();
    const before = structuredClone(context.articles);
    const error = new Error('offline');
    markArticleSeen.mockRejectedValue(error);

    await context.toggleArticleReadStatus({ id: 1, status: 'unread' });

    expect(context.articles).toEqual(before);
    expect(context.pendingReadStatusArticleIds.size).toBe(0);
    expect(notifyActionError).toHaveBeenCalledWith(
      'Could not update the article status. Please try again.',
      error
    );
  });
});


it('queues automatic offline read state without carrying reading evidence or Event expansion', async () => {
  const context = createContext({ offlineReadingStore: { readOnly: true } });
  markArticleSeen.mockResolvedValue({ data: { ...context.articles[0], status: 'read' } });
  expect(await context.markArticleSeen(1, 120, { markAsReadOnScroll: true, readingWordCount: 400 })).toBe(true);
  expect(markArticleSeen).toHaveBeenCalledWith(1, expect.objectContaining({ grouping: 'none', visibleSeconds: 0, recordObservation: false, markRead: true }), expect.objectContaining({ id: 1 }), true);
  expect(markArticleSeen.mock.calls[0][1]).not.toHaveProperty('readingWordCount');
  markArticleSeen.mockClear();
  expect(await context.markArticleSeen(1, 120, { attentionOnly: true })).toBe(false);
  expect(markArticleSeen).not.toHaveBeenCalled();
});
