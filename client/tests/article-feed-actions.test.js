import { beforeEach, describe, expect, it, vi } from 'vitest';

import ArticleFeed from '../src/components/articles/ArticleFeed.vue';
import {
  markAsSaved,
  markManyAsSaved,
  markManyOpenedOriginal
} from '../src/api/articles';
import { notifyActionError } from '../src/services/actionNotifications.js';
import { createFocusedStores } from './helpers/focusedStores.js';

vi.mock('../src/api/articles', () => ({
  fetchArticleIds: vi.fn(),
  fetchArticlePage: vi.fn(),
  fetchArticleDetails: vi.fn(),
  markAllAsRead: vi.fn(),
  markArticlesAsRead: vi.fn(),
  markArticleUnread: vi.fn(),
  markArticleSeen: vi.fn(),
  markAsSaved: vi.fn(),
  markManyAsSaved: vi.fn(),
  markManyOpenedOriginal: vi.fn()
}));

vi.mock('../src/services/actionNotifications.js', () => ({
  notifyActionError: vi.fn()
}));

// Creates an ArticleFeed method context with observable store actions and events.
const createContext = (overrides = {}) => {
  const stores = createFocusedStores({
    overview: {
      currentSelection: { viewMode: 'reader' },
      smartFolders: [],
      applySavedDelta: vi.fn(),
      fetchSmartFolders: vi.fn().mockResolvedValue()
    },
    selection: {
      currentSelection: { viewMode: 'reader' },
      resetArticleFilters: vi.fn(),
      setSmartFolder: vi.fn()
    },
    ui: {
      setSearchQuery: vi.fn()
    }
  });
  return {
    ...stores,
    articles: [
      { id: 1, savedInd: 0, openedOriginalCount: 0 },
      { id: 2, savedInd: 1, openedOriginalCount: 1 }
    ],
    pendingSavedArticleIds: new Set(),
    showSmartFoldersOverview: false,
    $emit: vi.fn(),
    ...ArticleFeed.methods,
    getVisibleReaderArticles: () => [{ id: 1 }],
    ...overrides
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('ArticleFeed actions', () => {
  it.each([null, 7])('counts only the three loaded unread Articles at completion (folder %s)', smartFolderId => {
    const context = createContext({
      selectionStore: { currentSelection: { status: 'unread', smartFolderId } },
      overviewStore: { unreadCount: 23, smartFolders: [{ id: 7, ArticleCount: 23 }] },
      hasMore: false, totalCount: 50, container: Array.from({ length: 50 }, (_, i) => i + 1),
      articles: Array.from({ length: 50 }, (_, i) => ({ id: i + 1, status: i < 47 ? 'read' : 'unread' }))
    });
    context.articles.push({ id: 51, status: 'unread', clusterParentId: 50 });
    expect(ArticleFeed.computed.currentViewUnreadCount.call(context)).toBe(3);
  });

  it('keeps the end action available when a folder count failed but loaded Articles are unread', () => {
    const context = createContext({
      selectionStore: { currentSelection: { status: 'unread', smartFolderId: 7 } },
      overviewStore: { smartFolders: [{ id: 7, ArticleCount: null }] },
      container: [1, 2],
      articles: [
        { id: '1', status: 'unread' }, { id: 2, status: 'read' },
        { id: 3, status: 'unread', clusterParentId: 1 }
      ]
    });
    expect(ArticleFeed.computed.currentViewUnreadCount.call(context)).toBe(1);
    context.overviewStore.smartFolders[0].ArticleCount = 0;
    expect(ArticleFeed.computed.currentViewUnreadCount.call(context)).toBe(0);
  });

  it('covers collection counts for smart folders, feeds, categories, and global unread scope', () => {
    const currentViewUnreadCount = ArticleFeed.computed.currentViewUnreadCount;
    const context = createContext({
      container: [1, 2],
      overviewStore: {
        unreadCount: 19,
        smartFolders: [{ id: 7, ArticleCount: 8 }],
        categories: [{
          id: 10,
          unreadCount: 6,
          feeds: [{ id: 11, unreadCount: 4 }]
        }]
      },
      selectionStore: {
        currentSelection: {
          status: 'unread', smartFolderId: 7, categoryId: '%', feedId: '%'
        }
      }
    });

    expect(currentViewUnreadCount.call(context)).toBe(8);
    context.selectionStore.currentSelection = {
      status: 'unread', smartFolderId: 99, categoryId: '%', feedId: '%'
    };
    expect(currentViewUnreadCount.call(context)).toBe(0);
    context.selectionStore.currentSelection = {
      status: 'unread', smartFolderId: null, categoryId: 10, feedId: 11
    };
    expect(currentViewUnreadCount.call(context)).toBe(4);
    context.selectionStore.currentSelection.feedId = 99;
    expect(currentViewUnreadCount.call(context)).toBe(0);
    context.selectionStore.currentSelection.feedId = '%';
    expect(currentViewUnreadCount.call(context)).toBe(6);
    context.selectionStore.currentSelection.categoryId = '%';
    expect(currentViewUnreadCount.call(context)).toBe(19);
  });

  it('routes watcher callbacks and reconnects replacement scroll surfaces', () => {
    const previousRoot = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    };
    const nextRoot = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    };
    const context = createContext({
      scrollContainer: previousRoot,
      handleScroll: vi.fn(),
      checkForNewerArticles: vi.fn(),
      reconnectLayoutObservers: vi.fn(),
      connectScrollContainer: ArticleFeed.methods.connectScrollContainer
    });

    ArticleFeed.watch['overviewStore.articleAvailabilityRevision'].call(context);
    ArticleFeed.watch.scrollRoot.call(context, nextRoot);

    expect(context.checkForNewerArticles).toHaveBeenCalledOnce();
    expect(previousRoot.removeEventListener).toHaveBeenCalledWith('scroll', context.handleScroll);
    expect(nextRoot.addEventListener).toHaveBeenCalledWith('scroll', context.handleScroll, { passive: true });
    context.connectScrollContainer(nextRoot);
    expect(nextRoot.addEventListener).toHaveBeenCalledOnce();
  });

  it('tracks scroll direction and exposes tag-specific empty-state actions', () => {
    const context = createContext({
      scrollContainer: { scrollTop: 0 },
      prevScroll: 0,
      scrollDirection: 'up'
    });
    const setTag = vi.spyOn(context.selectionStore, 'setTag').mockImplementation(() => {});
    const setSelectedStatus = vi.spyOn(context.selectionStore, 'setSelectedStatus').mockImplementation(() => {});

    context.handleScroll();
    context.scrollContainer.scrollTop = 250;
    context.handleScroll();
    context.scrollContainer.scrollTop = 200;
    context.handleScroll();
    context.clearTag();
    context.viewTagStatus('read');

    expect(context.$emit).toHaveBeenCalledWith('mobile-toolbar-visibility', true);
    expect(context.$emit).toHaveBeenCalledWith('mobile-toolbar-visibility', false);
    expect(context.scrollDirection).toBe('up');
    expect(setTag).toHaveBeenCalledWith('');
    expect(setSelectedStatus).toHaveBeenCalledWith('read');
  });

  // Verifies global shortcuts emit reload and search-focus actions.
  it('handles global shortcuts while ignoring editable or modified events', () => {
    const context = createContext();
    const reloadEvent = {
      key: 'R',
      target: document.body,
      preventDefault: vi.fn()
    };
    const focusListener = vi.fn();
    window.addEventListener('rssmonster:focus-search', focusListener);

    context.handleGlobalShortcut(reloadEvent);
    context.handleGlobalShortcut({
      key: '/',
      target: document.body,
      preventDefault: vi.fn()
    });
    context.handleGlobalShortcut({
      key: 'R',
      ctrlKey: true,
      target: document.body,
      preventDefault: vi.fn()
    });
    context.handleGlobalShortcut({
      key: 'R',
      target: document.createElement('input'),
      preventDefault: vi.fn()
    });

    expect(reloadEvent.preventDefault).toHaveBeenCalledOnce();
    expect(context.$emit).toHaveBeenCalledWith('forceReload');
    expect(focusListener).toHaveBeenCalledOnce();
    expect(context.$emit).toHaveBeenCalledTimes(1);
    window.removeEventListener('rssmonster:focus-search', focusListener);
  });

  // Verifies single-article saved changes reconcile local and overview state.
  it('toggles a saved and ignores missing articles', async () => {
    const context = createContext();
    markAsSaved.mockResolvedValue({
      data: { id: 1, feedId: 10, feed: { categoryId: 20 }, savedInd: 1 }
    });

    await context.toggleShortcutArticleSaved({ id: 1 });
    await context.toggleShortcutArticleSaved({ id: 99 });

    expect(markAsSaved).toHaveBeenCalledWith(1, 'mark', expect.objectContaining({ id: expect.any(Number) }));
    expect(context.overviewStore.applySavedDelta).toHaveBeenCalledWith({
      categoryId: 20,
      feedId: 10,
      delta: 1
    });
    expect(context.articles[0].savedInd).toBe(1);
    expect(markAsSaved).toHaveBeenCalledOnce();
  });

  // Verifies repeated keyboard shortcuts cannot submit duplicate saved mutations.
  it('guards duplicate keyboard saved requests while persistence is pending', async () => {
    let resolveSaved;
    const pendingSaved = new Promise(resolve => {
      resolveSaved = resolve;
    });
    const context = createContext();
    markAsSaved.mockReturnValue(pendingSaved);

    const firstMutation = context.toggleShortcutArticleSaved({ id: 1 });
    const secondMutation = context.toggleShortcutArticleSaved({ id: 1 });

    expect(markAsSaved).toHaveBeenCalledOnce();
    expect(context.pendingSavedArticleIds).toContain('1');

    resolveSaved({
      data: {
        id: 1,
        feedId: 10,
        feed: { categoryId: 20 },
        savedInd: 1
      }
    });
    await Promise.all([firstMutation, secondMutation]);

    expect(context.overviewStore.applySavedDelta).toHaveBeenCalledOnce();
    expect(context.pendingSavedArticleIds.size).toBe(0);
  });

  // Verifies saved failures preserve state and produce an actionable notification.
  it('reports saved failures without mutating the article', async () => {
    const context = createContext();
    const error = new Error('offline');
    markAsSaved.mockRejectedValue(error);

    await context.toggleShortcutArticleSaved({ id: 1 });

    expect(context.articles[0].savedInd).toBe(0);
    expect(context.overviewStore.applySavedDelta).not.toHaveBeenCalled();
    expect(notifyActionError).toHaveBeenCalledWith(
      'Could not update saved status. Please try again.',
      error
    );
  });

  // Verifies reader bulk saved and click actions only send meaningful work.
  it('saved only eligible articles and applies click responses', async () => {
    const context = createContext();
    markManyAsSaved.mockResolvedValue({
      data: {
        articles: [{ id: 1, feedId: 10, feed: { categoryId: 20 }, savedInd: 1 }]
      }
    });
    markManyOpenedOriginal.mockResolvedValue({
      data: {
        articles: [
          { id: 1, openedOriginalCount: 2 },
          { id: 2, openedOriginalCount: 3 }
        ]
      }
    });

    await context.savedReaderArticles(context.articles);
    await context.markReaderArticlesOpenedOriginal(context.articles);
    await context.savedReaderArticles([{ id: 2, savedInd: 1 }]);
    await context.markReaderArticlesOpenedOriginal([]);

    expect(markManyAsSaved).toHaveBeenCalledWith([1], 'mark', expect.arrayContaining([expect.objectContaining({ id: expect.any(Number) })]));
    expect(markManyAsSaved).toHaveBeenCalledOnce();
    expect(markManyOpenedOriginal).toHaveBeenCalledWith([1, 2]);
    expect(markManyOpenedOriginal).toHaveBeenCalledOnce();
    expect(context.articles.map(article => article.openedOriginalCount)).toEqual([2, 3]);
  });

  // Verifies bulk actions route by action and guard unsupported view modes.
  it('routes bulk actions and guards unsupported view modes', async () => {
    const context = createContext({
      savedReaderArticles: vi.fn().mockResolvedValue(),
      markReaderArticlesOpenedOriginal: vi.fn().mockResolvedValue(),
      getReaderBulkReadArticles: vi.fn().mockReturnValue([{ id: 2 }]),
      markReaderArticlesRead: vi.fn().mockResolvedValue()
    });

    await ArticleFeed.methods.handleReaderBulkAction.call(context, {
      action: 'saved-visible',
      selectedArticleId: 1
    });
    await ArticleFeed.methods.handleReaderBulkAction.call(context, {
      action: 'mark-visible-opened-original',
      selectedArticleId: 1
    });
    await ArticleFeed.methods.handleReaderBulkAction.call(context, {
      action: 'mark-below-read',
      selectedArticleId: 1
    });

    expect(context.savedReaderArticles).toHaveBeenCalledWith([{ id: 1 }]);
    expect(context.markReaderArticlesOpenedOriginal).toHaveBeenCalledWith([{ id: 1 }]);
    expect(context.markReaderArticlesRead).toHaveBeenCalledWith([{ id: 2 }]);

    context.selectionStore.currentSelection.viewMode = 'unsupported';
    await ArticleFeed.methods.handleReaderBulkAction.call(context, {
      action: 'saved-visible',
      selectedArticleId: 1
    });
    expect(context.savedReaderArticles).toHaveBeenCalledOnce();
  });

  // Verifies bulk failures are contained and surfaced to the user.
  it('reports reader bulk action failures', async () => {
    const error = new Error('bulk failed');
    const context = createContext({
      savedReaderArticles: vi.fn().mockRejectedValue(error)
    });

    await ArticleFeed.methods.handleReaderBulkAction.call(context, {
      action: 'saved-visible',
      selectedArticleId: 1
    });

    expect(notifyActionError).toHaveBeenCalledWith(
      'Could not update the selected articles. Please try again.',
      error
    );
  });

  // Verifies filter clearing and Smart Folder navigation use store contracts.
  it('clears filters and navigates Smart Folders through store actions', async () => {
    const context = createContext();
    const folder = { id: 5, query: 'unread:true' };

    context.clearFilters();
    await context.openSmartFolders();
    context.selectSmartFolderFromOverview(folder);

    expect(context.uiStore.setSearchQuery).toHaveBeenCalledWith('');
    expect(context.selectionStore.resetArticleFilters).toHaveBeenCalledOnce();
    expect(context.overviewStore.fetchSmartFolders).toHaveBeenCalledOnce();
    expect(context.selectionStore.setSmartFolder).toHaveBeenCalledWith(folder);
    expect(context.showSmartFoldersOverview).toBe(false);
  });

  it.each(['unmatched phrase', 'unread:true title:Science'])('clears search %s while preserving the selection', query => {
    const context = createContext();
    context.selectionStore.setCurrentSelection({ status: 'unread', search: query, feedId: 12, tag: 'science' });

    context.clearSearch();

    expect(context.selectionStore.currentSelection).toMatchObject({
      status: 'unread', search: null, feedId: 12, tag: 'science'
    });
    expect(context.uiStore.setSearchQuery).toHaveBeenCalledWith('');
  });

  // Verifies local response helpers update only matching articles and emit refresh actions.
  it('updates matching article state and emits refresh events', () => {
    const pool = new Set([1, 2]);
    const context = createContext({ container: [1, 2], totalCount: 2, pool });

    context.updateSavedInd({ id: 99, savedInd: 1 });
    context.updateOpenedOriginalInd({ id: 99, openedOriginalCount: 4 });
    context.removeArticle({ id: 1 });
    context.forceReload();
    context.refreshFeeds();

    expect(context.articles.map(article => article.id)).toEqual([2]);
    expect(context.container).toEqual([2]);
    expect(context.totalCount).toBe(1);
    expect(pool.has(1)).toBe(false);
    expect(context.$emit).toHaveBeenCalledWith('forceReload');
    expect(context.$emit).toHaveBeenCalledWith('refresh-feeds');

    context.removeArticle({ id: 99 });
    expect(console.error).toHaveBeenCalledWith('Could not find article to remove:', 99);
  });
});
