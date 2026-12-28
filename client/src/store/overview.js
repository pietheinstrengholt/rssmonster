import { defineStore } from 'pinia';
import { retryAfterMs } from '../services/retryAfter.js';
import {
  saveSmartFolders as saveSmartFoldersAPI,
  fetchSmartFolders as fetchSmartFoldersAPI,
  fetchSmartFolderCounts as fetchSmartFolderCountsAPI
} from '../api/smartfolders';
import { fetchTopTags as fetchTopTagsAPI } from '../api/tags';
import {
  updateFeedOrder,
  fetchOverview as fetchOverviewAPI,
  fetchOverviewLite as fetchOverviewLiteAPI,
  fetchOverviewCounts as fetchOverviewCountsAPI
} from '../api/manager';
import { articleStateActions } from '../services/articleStateActions.js';
import { smartFolderAtLimit, smartFolderRequiresUnread } from '../services/smartFolderPresentation.js';
import { normalizeResourceError } from './resourceState.js';
import { useSelectionStore } from './selection.js';
import { useOfflineReadingStore } from './offlineReading.js';
import { publishOfflineChange } from '../services/offlineCoordination.js';

const COUNT_FIELDS = [
  'briefingCount',
  'unreadCount',
  'readCount',
  'savedCount',
  'hotCount',
  'openedOriginalCount'
];
const OVERVIEW_COUNT_FIELDS = [...COUNT_FIELDS];
const SMART_FOLDER_COUNT_POLL_MS = 5 * 60 * 1000;
const SMART_FOLDER_COUNT_REFRESH_DELAY_MS = 500;
const SCROLL_PROGRESS_REFRESH_MS = 1000;
const smartFolderCountRefreshRuntimeByStore = new WeakMap();

// This function returns the non-reactive debounce timer owned by one overview store.
const getSmartFolderCountRefreshRuntime = ({ $state }) => {
  // Pinia devtools wrap each action in a new proxy, but the state is shared.
  if (!smartFolderCountRefreshRuntimeByStore.has($state)) {
    smartFolderCountRefreshRuntimeByStore.set($state, {
      timer: null, overviewTimer: null, lastCountRequest: null,
      progressTimer: null, progressRequestId: null, localReads: new Set(), optimisticFolders: new Set()
    });
  }

  return smartFolderCountRefreshRuntimeByStore.get($state);
};

// Final reconciliation owns its retry. Independent peer reads have no replay loop.
function retryCountRefresh(overview, error, reconciling, timer, refresh) {
  if (error.response?.status !== 429) return;
  if (reconciling) throw error;
  const delay = retryAfterMs(error);
  if (!delay) return;
  const timers = getSmartFolderCountRefreshRuntime(overview);
  clearTimeout(timers[timer]);
  timers[timer] = setTimeout(refresh, delay);
}

// This function compares identifiers consistently across numeric API data and string selections.
const idsMatch = (left, right) => String(left) === String(right);

// This function converts count values to nonnegative finite numbers.
const normalizeCount = value => Math.max(Number(value) || 0, 0);

const counterOwners = (overview, categoryId, feedId, operation) => {
  const category = overview.categories.find(item => idsMatch(item.id, categoryId));
  const feed = category?.feeds?.find(item => idsMatch(item.id, feedId));
  if (operation && !category) console.warn(`[${operation}] Category not found for categoryId:`, categoryId);
  else if (operation && !feed) console.warn(`[${operation}] Feed not found for feedId:`, feedId);
  return [overview, category, feed].filter(Boolean);
};

// Only move counts where the source still has a contribution. A partial overview
// can have a global total before it has the corresponding Category or Feed.
const transferReadCount = (overview, article, read) => {
  // A cold offline session has downloaded Articles but no account hierarchy.
  if (!overview.hasOverviewCounts && useOfflineReadingStore().readOnly) return;
  getSmartFolderCountRefreshRuntime(overview).localReads.add(String(article.id));
  // A response started before this local transition cannot describe the new counters.
  if (overview.overviewCountsStatus === 'loading') {
    overview.overviewCountsRequestId++;
    overview.overviewCountsStatus = 'idle';
  }
  const categoryId = article.feed?.categoryId ?? article.Feed?.categoryId;
  const from = read ? 'unreadCount' : 'readCount';
  const to = read ? 'readCount' : 'unreadCount';
  const operation = read ? 'increaseReadCount' : 'decreaseReadCount';
  for (const owner of counterOwners(overview, categoryId, article.feedId, operation)) {
    if (owner[from] > 0) {
      owner[from]--;
      owner[to]++;
    }
  }
};

// This function fills missing feed counters without discarding API fields.
const normalizeFeed = (feed = {}) => ({
  ...feed,
  briefingCount: normalizeCount(feed.briefingCount),
  unreadCount: normalizeCount(feed.unreadCount),
  readCount: normalizeCount(feed.readCount),
  savedCount: normalizeCount(feed.savedCount),
  hotCount: normalizeCount(feed.hotCount),
  openedOriginalCount: normalizeCount(feed.openedOriginalCount),
  errorCount: normalizeCount(feed.errorCount)
});

// This function fills missing category collections and counters without discarding API fields.
const normalizeCategory = (category = {}) => ({
  ...category,
  briefingCount: normalizeCount(category.briefingCount),
  unreadCount: normalizeCount(category.unreadCount),
  readCount: normalizeCount(category.readCount),
  savedCount: normalizeCount(category.savedCount),
  hotCount: normalizeCount(category.hotCount),
  openedOriginalCount: normalizeCount(category.openedOriginalCount),
  feeds: (category.feeds || []).map(normalizeFeed)
});

// This function normalizes every category in an overview response.
const normalizeCategories = categories => (categories || []).map(normalizeCategory);

// This function merges count-free structure onto the last authoritative category and feed counts.
const mergeOverviewStructure = (categories, existingCategories) => {
  const categoryCounts = new Map(
    existingCategories.map(category => [String(category.id), category])
  );
  const feedCounts = new Map(
    existingCategories.flatMap(category =>
      (category.feeds || []).map(feed => [String(feed.id), feed])
    )
  );

  return (categories || []).map(category => {
    const existingCategory = categoryCounts.get(String(category.id));
    const mergedCategory = { ...category };
    for (const field of OVERVIEW_COUNT_FIELDS) {
      mergedCategory[field] = normalizeCount(existingCategory?.[field]);
    }
    mergedCategory.feeds = (category.feeds || []).map(feed => {
      const existingFeed = feedCounts.get(String(feed.id));
      const mergedFeed = { ...feed };
      for (const field of OVERVIEW_COUNT_FIELDS) {
        mergedFeed[field] = normalizeCount(existingFeed?.[field]);
      }
      return mergedFeed;
    });
    return normalizeCategory(mergedCategory);
  });
};

// This function overlays a sparse count response onto the cached category and feed structure.
const mergeOverviewCounts = (categories, countCategories) => {
  const categoryCounts = new Map(
    (countCategories || []).map(category => [String(category.id), category])
  );
  const feedCounts = new Map(
    (countCategories || []).flatMap(category =>
      (category.feeds || []).map(feed => [String(feed.id), feed])
    )
  );

  return categories.map(category => {
    const counts = categoryCounts.get(String(category.id));
    const mergedCategory = { ...category };
    for (const field of OVERVIEW_COUNT_FIELDS) {
      mergedCategory[field] = normalizeCount(counts?.[field]);
    }
    mergedCategory.feeds = (category.feeds || []).map(feed => {
      const countsForFeed = feedCounts.get(String(feed.id));
      const mergedFeed = { ...feed };
      for (const field of OVERVIEW_COUNT_FIELDS) {
        mergedFeed[field] = normalizeCount(countsForFeed?.[field]);
      }
      return mergedFeed;
    });
    return normalizeCategory(mergedCategory);
  });
};

// A reload can race replay. Avoid seeding Unread with pre-replay totals.
const shouldCheckPendingStatus = (initial, selection) =>
  (!initial || (selection.status === 'unread' && useOfflineReadingStore().pendingCount > 0)) &&
  articleStateActions.available();

// This function creates navigation, counter, and resource state for one user session.
const initialOverviewState = () => ({
  categories: [],
  smartFolders: [],
  smartFoldersRevision: null,
  topTags: [],
  deletedFeedIds: [],
  briefingCount: 0,
  unreadCount: 0,
  readCount: 0,
  savedCount: 0,
  hotCount: 0,
  openedOriginalCount: 0,
  unreadsSinceLastUpdate: 0,
  currentSelectionNewArticleCount: 0,
  articleAvailabilityRevision: 0,
  overviewStructureStatus: 'idle',
  overviewStructureError: null,
  overviewStructureRequestId: 0,
  hasOverviewCounts: false,
  overviewCountsStatus: 'idle',
  overviewCountsError: null,
  overviewCountsRequestId: 0,
  smartFoldersStatus: 'idle',
  smartFoldersError: null,
  smartFoldersRequestId: 0,
  smartFolderCountsStatus: 'idle',
  smartFolderCountsError: null,
  smartFolderCountsRequestId: 0,
  topTagsStatus: 'idle',
  topTagsError: null,
  topTagsRequestId: 0,
  topTagsScopeStatus: null
});

export const useOverviewStore = defineStore('overview', {
  // This state owns overview structure, navigation metadata, and article counters.
  state: initialOverviewState,

  getters: {
    countsUnavailable: state => useOfflineReadingStore().readOnly || !state.hasOverviewCounts,

    // This getter exposes a display-safe magnitude for newly discovered unread articles.
    normalizedUnreadsSinceLastUpdate: state =>
      Math.trunc(Math.abs(Number(state.unreadsSinceLastUpdate) || 0)),

    // This getter resolves the selected category from selection-owned navigation state.
    selectedCategory(state) {
      const id = Number(useSelectionStore().currentSelection.categoryId);
      return Number.isFinite(id)
        ? state.categories.find(category => idsMatch(category.id, id)) || null
        : null;
    },

    // This getter resolves the selected feed from selection-owned navigation state.
    selectedFeedDetails(state) {
      const selection = useSelectionStore().currentSelection;
      const categoryId = Number(selection.categoryId);
      const feedId = Number(selection.feedId);
      if (!Number.isFinite(categoryId) || !Number.isFinite(feedId)) return null;

      const category = state.categories.find(item => idsMatch(item.id, categoryId));
      const feed = category?.feeds?.find(item => idsMatch(item.id, feedId));
      return feed ? { feed } : null;
    }
  },

  actions: {
    // Publishes arrivals for the active article snapshot independently of global unread totals.
    setCurrentSelectionNewArticleCount(count) {
      this.currentSelectionNewArticleCount = count;
    },

    // Cancel scheduled work and invalidate every in-flight resource in one reset.
    resetSessionState() {
      this.cancelCountProgress();
      this.cancelScheduledSmartFolderCountsRefresh();
      clearTimeout(getSmartFolderCountRefreshRuntime(this).overviewTimer);
      smartFolderCountRefreshRuntimeByStore.delete(this.$state);
      this.$patch({
        ...initialOverviewState(),
        overviewStructureRequestId: this.overviewStructureRequestId + 1,
        overviewCountsRequestId: this.overviewCountsRequestId + 1,
        smartFoldersRequestId: this.smartFoldersRequestId + 1,
        smartFolderCountsRequestId: this.smartFolderCountsRequestId + 1,
        topTagsRequestId: this.topTagsRequestId + 1
      });
    },

    // This action fetches a full overview for the current normalized selection.
    async fetchOverview({ initial = false, forceUpdate = false } = {}) {
      const structureRequestId = ++this.overviewStructureRequestId;
      const countsRequestId = ++this.overviewCountsRequestId;
      const topTagsRequestId = this.topTagsRequestId;
      const selectionStore = useSelectionStore();
      this.overviewStructureStatus = 'loading';
      this.overviewStructureError = null;
      this.overviewCountsStatus = 'loading';
      this.overviewCountsError = null;

      try {
        if (initial) {
          await selectionStore.fetchSettings();
          if (structureRequestId !== this.overviewStructureRequestId) return false;
          if (topTagsRequestId === this.topTagsRequestId) {
            void this.fetchTopTags();
          }
        }
        const { data } = await fetchOverviewAPI(selectionStore.currentSelection);

        if (structureRequestId === this.overviewStructureRequestId) {
          this.updateOverviewStructure(data, { initial, forceUpdate });
          this.overviewStructureStatus = 'success';
        }
        if (shouldCheckPendingStatus(initial, selectionStore.currentSelection) && await articleStateActions.hasPendingStatus()) {
          if (countsRequestId === this.overviewCountsRequestId) this.overviewCountsStatus = 'idle';
          return false;
        }
        if (countsRequestId === this.overviewCountsRequestId) {
          this.updateOverviewCounts(data, { initial, forceUpdate });
          this.overviewCountsStatus = 'success';
        }
        return structureRequestId === this.overviewStructureRequestId && countsRequestId === this.overviewCountsRequestId;
      } catch (error) {
        if (structureRequestId !== this.overviewStructureRequestId) return false;
        this.overviewStructureStatus = 'error';
        this.overviewStructureError = normalizeResourceError(error);
        if (countsRequestId === this.overviewCountsRequestId) {
          this.overviewCountsStatus = 'error';
          this.overviewCountsError = normalizeResourceError(error);
        }
        throw error;
      }
    },

    // This action publishes overview structure before protected background counter updates.
    async fetchOverviewSplit({ initial = false, forceUpdate = false } = {}) {
      const requestId = ++this.overviewStructureRequestId;
      ++this.overviewCountsRequestId;
      const topTagsRequestId = this.topTagsRequestId;
      const selectionStore = useSelectionStore();
      this.overviewStructureStatus = 'loading';
      this.overviewStructureError = null;
      this.overviewCountsStatus = 'idle';
      this.overviewCountsError = null;

      try {
        const structure = fetchOverviewLiteAPI();
        const settings = initial ? selectionStore.fetchSettings({ deferCapabilitiesUntil: structure }) : null;
        const structureReady = Promise.all([structure, settings]).then(([{ data }]) => {
          if (requestId !== this.overviewStructureRequestId) return false;
          this.updateOverviewStructure(data, { initial, forceUpdate });
          this.overviewStructureStatus = 'success';
          return true;
        });

        // Settings determine grouping. Fetch counts immediately, but only apply
        // them once their matching Category and Feed rows have been installed.
        let countsRequest;
        const startCounts = () => {
          if (requestId !== this.overviewStructureRequestId || this.overviewStructureStatus === 'error') return;
          countsRequest = this.fetchOverviewCounts({ initial, forceUpdate, structureReady, checkFolders: !initial && !forceUpdate });
        };
        if (initial) await Promise.all([structureReady, settings.then(startCounts)]);
        else if (await structureReady) startCounts();
        if (requestId !== this.overviewStructureRequestId) return false;
        if (initial && topTagsRequestId === this.topTagsRequestId) void this.fetchTopTags();
        // Initial Briefing content must wait until its server-owned filters stabilize selection.
        if (initial && selectionStore.currentSelection.status === 'briefing') {
          await countsRequest;
        }
        return requestId === this.overviewStructureRequestId;
      } catch (error) {
        if (requestId !== this.overviewStructureRequestId) return false;
        this.overviewStructureStatus = 'error';
        this.overviewStructureError = normalizeResourceError(error);
        throw error;
      }
    },

    // This action replaces overview structure and counters from one complete response.
    updateOverview(
      {
        briefingCount,
        briefingSelectionPeriod,
        briefingIncludeOnlyUnreadArticles,
        briefingMarkAsReadOnScroll,
        briefingPrioritizeHighTrust,
        briefingShowOnlyDevelopingEventArticles,
        unreadCount,
        readCount,
        savedCount,
        hotCount,
        openedOriginalCount,
        categories
      },
      { initial = false, forceUpdate = false } = {}
    ) {
      const previousUnreadCount = this.unreadCount;

      this.briefingCount = briefingCount ?? this.briefingCount;
      useSelectionStore().setBriefingFilters({
        selectionPeriod: briefingSelectionPeriod
          ?? useSelectionStore().briefingSelectionPeriod,
        includeOnlyUnreadArticles: briefingIncludeOnlyUnreadArticles
          ?? useSelectionStore().briefingIncludeOnlyUnreadArticles,
        markAsReadOnScroll: briefingMarkAsReadOnScroll
          ?? useSelectionStore().briefingMarkAsReadOnScroll,
        prioritizeHighTrust: briefingPrioritizeHighTrust
          ?? useSelectionStore().briefingPrioritizeHighTrust,
        showOnlyDevelopingEventArticles: briefingShowOnlyDevelopingEventArticles
          ?? useSelectionStore().briefingShowOnlyDevelopingEventArticles
      });
      this.hasOverviewCounts = true;
      this.unreadCount = unreadCount;
      this.readCount = readCount;
      this.savedCount = savedCount;
      this.hotCount = hotCount;
      this.openedOriginalCount = openedOriginalCount;
      this.categories = normalizeCategories(categories);
      this.articleAvailabilityRevision += 1;

      if (initial || forceUpdate) {
        this.unreadsSinceLastUpdate = 0;
        return;
      }

      this.unreadsSinceLastUpdate = unreadCount - previousUnreadCount;
    },

    // This action replaces overview structure without disturbing existing counters.
    updateOverviewStructure(
      { categories },
      { initial = false, forceUpdate = false } = {}
    ) {
      this.categories = mergeOverviewStructure(categories, this.categories);

      if (initial || forceUpdate) {
        this.unreadsSinceLastUpdate = 0;
      }
    },

    // This action overlays protected overview counters onto the cached structure.
    updateOverviewCounts(
      {
        briefingCount,
        briefingSelectionPeriod,
        briefingIncludeOnlyUnreadArticles,
        briefingMarkAsReadOnScroll,
        briefingPrioritizeHighTrust,
        briefingShowOnlyDevelopingEventArticles,
        unreadCount,
        readCount,
        savedCount,
        hotCount,
        openedOriginalCount,
        categories
      },
      { initial = false, forceUpdate = false, background = false, checkArrivals = true } = {}
    ) {
      const previousUnreadCount = this.unreadCount;
      const selectionStore = useSelectionStore();

      this.briefingCount = briefingCount ?? this.briefingCount;
      selectionStore.setBriefingFilters({
        selectionPeriod: briefingSelectionPeriod ?? selectionStore.briefingSelectionPeriod,
        includeOnlyUnreadArticles: briefingIncludeOnlyUnreadArticles
          ?? selectionStore.briefingIncludeOnlyUnreadArticles,
        markAsReadOnScroll: briefingMarkAsReadOnScroll
          ?? selectionStore.briefingMarkAsReadOnScroll,
        prioritizeHighTrust: briefingPrioritizeHighTrust
          ?? selectionStore.briefingPrioritizeHighTrust,
        showOnlyDevelopingEventArticles: briefingShowOnlyDevelopingEventArticles
          ?? selectionStore.briefingShowOnlyDevelopingEventArticles
      });
      this.hasOverviewCounts = true;
      this.unreadCount = unreadCount;
      this.readCount = readCount;
      this.savedCount = savedCount;
      this.hotCount = hotCount;
      this.openedOriginalCount = openedOriginalCount;
      this.categories = mergeOverviewCounts(this.categories, categories);
      if (checkArrivals || this.currentSelectionNewArticleCount > 0) this.articleAvailabilityRevision += 1;
      if (background) return;

      if (initial || forceUpdate) {
        this.unreadsSinceLastUpdate = 0;
        return;
      }

      this.unreadsSinceLastUpdate = unreadCount - previousUnreadCount;
    },

    // Hydrate folder structure from the existing fetch or bulk-save response.
    setSmartFolders(folders) {
      const previous = new Map(this.smartFolders.map(folder => [folder.id, folder]));
      const selection = useSelectionStore();
      const activeId = selection.currentSelection.smartFolderId;
      this.smartFolders = folders.map(folder => {
        const old = previous.get(folder.id);
        const sameSearch = old?.query === folder.query && old?.limitCount === folder.limitCount;
        return { ...folder, ArticleCount: folder.ArticleCount ?? (sameSearch ? old?.ArticleCount : null) ?? null };
      });
      if (activeId == null) return;
      const active = this.smartFolders.find(folder => folder.id === activeId);
      const old = previous.get(activeId);
      if (!active || !old || ['query', 'limitCount', 'markAsReadOnScroll'].some(key => active[key] !== old[key])) {
        selection.setSmartFolder(active ?? null);
      }
    },

    async saveSmartFolders(folders, revision) {
      const offline = useOfflineReadingStore();
      const sessionId = offline.sessionId;
      const { data } = await saveSmartFoldersAPI(folders, revision);
      if (sessionId !== offline.sessionId) throw new Error('The Smart Folder account changed.');
      ++this.smartFoldersRequestId;
      this.deferSmartFolderCountsRefresh();
      this.smartFoldersRevision = null;
      this.setSmartFolders(data.smartFolders);
      if (offline.account) publishOfflineChange(offline.account, undefined, { foldersChanged: true });
      return data.smartFolders;
    },

    // This action fetches smart-folder structure with request-ordered background counts.
    async fetchSmartFolders({ initial = false } = {}) {
      const requestId = ++this.smartFoldersRequestId;
      ++this.smartFolderCountsRequestId;
      this.smartFoldersStatus = 'loading';
      this.smartFoldersError = null;
      this.smartFolderCountsStatus = 'idle';
      this.smartFolderCountsError = null;

      try {
        const structureReady = fetchSmartFoldersAPI().then(({ data }) => {
          if (requestId !== this.smartFoldersRequestId) return false;
          this.smartFoldersRevision = data.revision;
          this.setSmartFolders(data.smartFolders || []);
          this.smartFoldersStatus = 'success';
          return true;
        });
        if (initial) void this.fetchSmartFolderCounts({ structureReady });
        if (!await structureReady) return false;
        if (!initial) void this.fetchSmartFolderCounts();
        return true;
      } catch (error) {
        if (requestId === this.smartFoldersRequestId) {
          this.smartFoldersStatus = 'error';
          this.smartFoldersError = normalizeResourceError(error);
        }
        throw error;
      }
    },

    // Catch time-based rule changes and updates made outside this browser.
    pollSmartFolderCounts(countsChanged = false) {
      const runtime = getSmartFolderCountRefreshRuntime(this);
      if ((!this.smartFolders.length && !this.smartFoldersRevision) || runtime.timer || this.smartFolderCountsStatus === 'loading') return;
      if (!countsChanged && runtime.lastCountRequest !== null && Date.now() - runtime.lastCountRequest < SMART_FOLDER_COUNT_POLL_MS) return;
      return this.fetchSmartFolderCounts();
    },

    // This action refreshes Smart Folder counts without hiding cached folders.
    async fetchSmartFolderCounts({ structureReady, progress = false, background = false, reconciling = false } = {}) {
      const runtime = getSmartFolderCountRefreshRuntime(this);
      this.cancelScheduledSmartFolderCountsRefresh();
      const requestId = ++this.smartFolderCountsRequestId;
      runtime.progressRequestId = progress ? requestId : null;
      this.smartFolderCountsStatus = 'loading';
      this.smartFolderCountsError = null;

      try {
        // Explicit reloads and direct reads can overlap a queued read waiting for retry.
        if (!progress && articleStateActions.available() && await articleStateActions.hasPendingStatus()) {
          if (requestId === this.smartFolderCountsRequestId) this.smartFolderCountsStatus = 'idle';
          return false;
        }
        if (requestId !== this.smartFolderCountsRequestId) return false;
        getSmartFolderCountRefreshRuntime(this).lastCountRequest = Date.now();
        const account = (progress || background || reconciling) && useOfflineReadingStore().account;
        const { data } = await (account ? fetchSmartFolderCountsAPI(account) : fetchSmartFolderCountsAPI());
        if (structureReady && !await structureReady) return false;
        if (requestId !== this.smartFolderCountsRequestId) return false;

        // Counts from another device can describe different queries for the same IDs.
        if (data.revision && data.revision !== this.smartFoldersRevision) {
          if (this.smartFoldersStatus === 'loading') {
            this.smartFolderCountsStatus = 'idle';
            return false;
          }
          const { data: definitions } = await fetchSmartFoldersAPI();
          if (requestId !== this.smartFolderCountsRequestId) return false;
          this.smartFoldersRevision = definitions.revision;
          this.setSmartFolders(definitions.smartFolders);
          this.smartFoldersStatus = 'success';
          this.smartFoldersError = null;
          if (definitions.revision !== data.revision) {
            this.smartFolderCountsStatus = 'idle';
            this.scheduleSmartFolderCountsRefresh();
            return false;
          }
        }
        const countMap = new Map((data.smartFolders || []).map(folder => [folder.id, folder.ArticleCount]));
        this.smartFolders = this.smartFolders.map(folder => {
          if (progress && runtime.optimisticFolders.has(folder.id)) return folder;
          return { ...folder, ArticleCount: countMap.get(folder.id) ?? folder.ArticleCount ?? null };
        });
        if (!progress) runtime.optimisticFolders.clear();
        if (this.smartFolders.some(folder => countMap.get(folder.id) == null)) {
          this.smartFolderCountsStatus = 'error';
          this.smartFolderCountsError = normalizeResourceError(new Error('Some Smart Folder counts are unavailable.'));
          // Retrying individual searches belongs to the counts UI, not Article replay.
          return true;
        }
        this.smartFolderCountsStatus = 'success';
        return true;
      } catch (error) {
        if (requestId === this.smartFolderCountsRequestId) {
          this.smartFolderCountsStatus = 'error';
          this.smartFolderCountsError = normalizeResourceError(error);
          retryCountRefresh(this, error, reconciling, 'timer', () => void this.fetchSmartFolderCounts({ background: true }));
        }
        return false;
      }
    },

    // Acknowledgements can keep arriving while later reads are queued. Anchor
    // this refresh to the first one so continuous scrolling cannot postpone it.
    scheduleCountProgress() {
      const runtime = getSmartFolderCountRefreshRuntime(this);
      if (runtime.progressTimer !== null) return;
      const timer = setTimeout(async () => {
        try {
          const pending = (await articleStateActions.pendingActions()).filter(action =>
            action.kind === 'set-status' && action.state !== 'failed');
          if (timer !== runtime.progressTimer || navigator.onLine === false ||
            pending.some(action => !action.automatic || action.nextAttemptAt > Date.now())) return;
          // Only the initiating tab applied these deltas. When it stops scrolling,
          // another tab's pending queue must not keep its counters frozen.
          runtime.localReads = new Set(pending.map(action => String(action.articleId)).filter(id => runtime.localReads.has(id)));
          if (!runtime.localReads.size) runtime.optimisticFolders.clear();
          if (!runtime.localReads.size && this.overviewCountsStatus !== 'loading') {
            void this.fetchOverviewCounts({ progress: true, background: true, checkArrivals: false });
          }
          if (this.smartFolders.length && this.smartFolderCountsStatus !== 'loading') {
            void this.fetchSmartFolderCounts({ progress: true });
          }
        } catch {
          // A suspended IndexedDB read leaves the durable final reconciliation in charge.
        } finally {
          if (runtime.progressTimer === timer) runtime.progressTimer = null;
        }
      }, SCROLL_PROGRESS_REFRESH_MS);
      runtime.progressTimer = timer;
    },

    cancelCountProgress() {
      const runtime = getSmartFolderCountRefreshRuntime(this);
      clearTimeout(runtime.progressTimer);
      runtime.progressTimer = null;
    },

    // Direct mutations may arrive in bursts from several tabs.
    scheduleMembershipRefresh({ checkArrivals = true, delay = SMART_FOLDER_COUNT_REFRESH_DELAY_MS } = {}) {
      const runtime = getSmartFolderCountRefreshRuntime(this);
      this.scheduleSmartFolderCountsRefresh(delay);
      clearTimeout(runtime.overviewTimer);
      runtime.overviewTimer = setTimeout(() => {
        runtime.overviewTimer = null;
        // The peer's pendingCount can still reflect the previous batch. The
        // actual status queue is checked inside fetchOverviewCounts.
        if (!delay || !useOfflineReadingStore().pendingCount) void this.fetchOverviewCounts({ background: true, checkArrivals });
      }, delay);
    },

    // This action cancels the trailing Smart Folder count refresh owned by this session.
    cancelScheduledSmartFolderCountsRefresh() {
      const runtime = getSmartFolderCountRefreshRuntime(this);
      clearTimeout(runtime.timer);
      runtime.timer = null;
    },

    // Queued status changes are reconciled by synchronization after acknowledgement.
    deferSmartFolderCountsRefresh() {
      this.cancelScheduledSmartFolderCountsRefresh();
      ++this.smartFolderCountsRequestId;
      if (this.smartFolderCountsStatus === 'loading') this.smartFolderCountsStatus = 'idle';
    },

    // This action invalidates stale count requests and coalesces automatic read updates.
    scheduleSmartFolderCountsRefresh(delay = SMART_FOLDER_COUNT_REFRESH_DELAY_MS) {
      const runtime = getSmartFolderCountRefreshRuntime(this);
      ++this.smartFolderCountsRequestId;
      clearTimeout(runtime.timer);
      runtime.timer = setTimeout(() => {
        runtime.timer = null;
        void this.fetchSmartFolderCounts({ background: true });
      }, delay);
    },

    // This action fetches top tags for the active selection grouping.
    async fetchTopTags() {
      const requestId = ++this.topTagsRequestId;
      this.topTagsStatus = 'loading';
      this.topTagsError = null;
      const selection = useSelectionStore().currentSelection;

      if (this.topTagsScopeStatus !== selection.status) {
        this.topTags = [];
        this.topTagsScopeStatus = selection.status;
      }

      if (!['briefing', 'unread', 'read', 'saved', 'hot', 'openedOriginal'].includes(selection.status)) {
        this.topTags = [];
        this.topTagsStatus = 'success';
        return true;
      }

      try {
        const { data } = await fetchTopTagsAPI({
          grouping: selection.grouping,
          includeDevelopingEvents: selection.includeDevelopingEvents,
          status: selection.status
        });
        if (requestId !== this.topTagsRequestId) return false;

        this.topTags = data.tags || [];
        this.topTagsStatus = 'success';
        return true;
      } catch (error) {
        if (requestId === this.topTagsRequestId) {
          this.topTagsStatus = 'error';
          this.topTagsError = normalizeResourceError(error);
        }
        return false;
      }
    },

    // This action retries sidebar counts through the resource-owned status contract.
    async refreshOverviewCounts() {
      return this.fetchOverviewCounts({ forceUpdate: true });
    },

    // This action refreshes overview counts while preserving the last successful snapshot.
    async fetchOverviewCounts({ structureReady, progress = false, initial = false, forceUpdate = false, background = false, reconciling = false, checkArrivals = true, checkFolders = false } = {}) {
      clearTimeout(getSmartFolderCountRefreshRuntime(this).overviewTimer);
      const requestId = ++this.overviewCountsRequestId;
      const selectionStore = useSelectionStore();
      this.overviewCountsStatus = 'loading';
      this.overviewCountsError = null;

      try {
        if (!progress && shouldCheckPendingStatus(initial, selectionStore.currentSelection) && await articleStateActions.hasPendingStatus()) {
          if (requestId === this.overviewCountsRequestId) this.overviewCountsStatus = 'idle';
          return false;
        }
        if (requestId !== this.overviewCountsRequestId) return false;
        const account = (background || reconciling) && useOfflineReadingStore().account;
        const { data } = await (account ? fetchOverviewCountsAPI(selectionStore.currentSelection, account)
          : fetchOverviewCountsAPI(selectionStore.currentSelection));
        if (structureReady && !await structureReady) return false;
        if (requestId !== this.overviewCountsRequestId) return false;

        if (!progress) getSmartFolderCountRefreshRuntime(this).localReads.clear();
        // Independent clients cannot broadcast their writes to this device.
        const countsChanged = checkFolders && this.hasOverviewCounts && COUNT_FIELDS.some(field => data[field] !== this[field]);
        this.updateOverviewCounts(data, { initial, forceUpdate, background, checkArrivals });
        if (countsChanged) void this.pollSmartFolderCounts(true);
        this.overviewCountsStatus = 'success';
        return true;
      } catch (error) {
        if (requestId === this.overviewCountsRequestId) {
          this.overviewCountsStatus = 'error';
          this.overviewCountsError = normalizeResourceError(error);
          retryCountRefresh(this, error, reconciling, 'overviewTimer', () => void this.fetchOverviewCounts({ background: true, checkArrivals }));
        }
        return false;
      }
    },

    // This action reconciles one saved transition across global, category, and feed counts.
    applySavedDelta({ categoryId, feedId, delta }) {
      const safeDelta = Number(delta) || 0;
      if (!safeDelta) return;

      for (const owner of counterOwners(this, categoryId, feedId)) {
        owner.savedCount = normalizeCount(owner.savedCount + safeDelta);
      }
    },

    // This compatibility action changes only the global saved total.
    increaseSavedCount() {
      this.savedCount = normalizeCount(this.savedCount + 1);
    },

    // This compatibility action changes only the global saved total.
    decreaseSavedCount() {
      this.savedCount = normalizeCount(this.savedCount - 1);
    },

    // This action adds a normalized category returned by the API.
    addCategory(category) {
      const normalized = normalizeCategory(category);
      const existingIndex = this.categories.findIndex(item => idsMatch(item.id, normalized.id));
      if (existingIndex === -1) {
        this.categories.push(normalized);
      } else {
        this.categories.splice(existingIndex, 1, normalized);
      }
      return normalized;
    },

    // This action updates a stored category's API-backed configuration fields.
    updateCategory(categoryId, category = {}) {
      const stored = this.categories.find(item => idsMatch(item.id, categoryId));
      if (!stored) return false;

      if (category.pinned !== undefined) stored.pinned = category.pinned;
      if (category.name !== undefined) stored.name = category.name;
      if (category.iconName !== undefined) stored.iconName = category.iconName;
      if (category.clusteringBehavior !== undefined) stored.clusteringBehavior = category.clusteringBehavior;
      return true;
    },

    // This action removes a category and reconciles its contribution to global counts.
    removeCategory(categoryId) {
      const index = this.categories.findIndex(item => idsMatch(item.id, categoryId));
      if (index === -1) return false;

      const [removed] = this.categories.splice(index, 1);
      for (const field of COUNT_FIELDS) {
        this[field] = normalizeCount(this[field] - normalizeCount(removed[field]));
      }
      return true;
    },

    // This action applies either an ordered category list or an ordered list of category IDs.
    applyCategoryOrder(order = []) {
      const orderedIds = order.map(item => (
        typeof item === 'object' && item !== null ? item.id : item
      ));
      const ordered = orderedIds
        .map(id => this.categories.find(category => idsMatch(category.id, id)))
        .filter(Boolean);
      const includedIds = new Set(ordered.map(category => String(category.id)));
      this.categories = [
        ...ordered,
        ...this.categories.filter(category => !includedIds.has(String(category.id)))
      ];
    },

    async saveFeedOrder(categoryId, visibleFeeds) {
      const category = this.categories.find(item => idsMatch(item.id, categoryId));
      if (!category) return;

      // Keep zero-count and inactive Feeds in their original slots.
      const visibleIds = new Set(visibleFeeds.map(feed => feed.id));
      let index = 0;
      const order = category.feeds.map(feed =>
        visibleIds.has(feed.id) ? visibleFeeds[index++].id : feed.id
      );
      await updateFeedOrder(categoryId, order);

      // A refresh during the save may have replaced Feed objects and their counts.
      const current = this.categories.find(item => idsMatch(item.id, categoryId));
      if (!current) return;
      const positions = new Map(order.map((id, i) => [id, i]));
      current.feeds.sort((a, b) =>
        (positions.get(a.id) ?? order.length) - (positions.get(b.id) ?? order.length)
      );
    },

    // This action adds a normalized feed to an existing category.
    addFeed(categoryId, feed) {
      const category = this.categories.find(item => idsMatch(item.id, categoryId));
      if (!category) return false;

      const normalized = normalizeFeed({ ...feed, categoryId: feed?.categoryId ?? category.id });
      this.deletedFeedIds = this.deletedFeedIds.filter(id => !idsMatch(id, normalized.id));
      const existingIndex = category.feeds.findIndex(item => idsMatch(item.id, normalized.id));
      if (existingIndex === -1) {
        category.feeds.push(normalized);
      } else {
        category.feeds.splice(existingIndex, 1, normalized);
      }
      return true;
    },

    // This action updates or atomically moves a stored feed using an API response.
    updateFeed(feed) {
      const sourceCategory = this.categories.find(category =>
        category.feeds.some(item => idsMatch(item.id, feed?.id))
      );
      const storedFeed = sourceCategory?.feeds.find(item => idsMatch(item.id, feed?.id));
      if (!sourceCategory || !storedFeed) return false;

      const destinationCategory = this.categories.find(category =>
        idsMatch(category.id, feed.categoryId ?? sourceCategory.id)
      );
      if (!destinationCategory) return false;

      if (!idsMatch(sourceCategory.id, destinationCategory.id)) {
        return this.moveFeed(feed.id, destinationCategory.id, feed);
      }

      Object.assign(storedFeed, normalizeFeed({ ...storedFeed, ...feed }));
      return true;
    },

    // This action moves a feed and its counters between existing categories atomically.
    moveFeed(feedId, destinationCategoryId, updates = {}) {
      const sourceCategory = this.categories.find(category =>
        category.feeds.some(item => idsMatch(item.id, feedId))
      );
      const storedFeed = sourceCategory?.feeds.find(item => idsMatch(item.id, feedId));
      const destinationCategory = this.categories.find(category =>
        idsMatch(category.id, destinationCategoryId)
      );
      if (!sourceCategory || !storedFeed || !destinationCategory) return false;

      const updatedFeed = normalizeFeed({
        ...storedFeed,
        ...updates,
        categoryId: updates.categoryId ?? destinationCategory.id
      });
      if (idsMatch(sourceCategory.id, destinationCategory.id)) {
        Object.assign(storedFeed, updatedFeed);
        return true;
      }

      for (const field of COUNT_FIELDS) {
        sourceCategory[field] = normalizeCount(sourceCategory[field] - updatedFeed[field]);
        destinationCategory[field] = normalizeCount(destinationCategory[field] + updatedFeed[field]);
      }
      sourceCategory.feeds = sourceCategory.feeds.filter(item => !idsMatch(item.id, updatedFeed.id));
      destinationCategory.feeds.push(updatedFeed);
      return true;
    },

    // This action removes a feed and reconciles category and global counts.
    removeFeed(feedId) {
      if (!this.deletedFeedIds.some(id => idsMatch(id, feedId))) {
        this.deletedFeedIds.push(feedId);
      }
      const category = this.categories.find(item =>
        item.feeds.some(feed => idsMatch(feed.id, feedId))
      );
      if (!category) return false;

      const feedIndex = category.feeds.findIndex(feed => idsMatch(feed.id, feedId));
      const [removed] = category.feeds.splice(feedIndex, 1);
      for (const field of COUNT_FIELDS) {
        const count = normalizeCount(removed[field]);
        category[field] = normalizeCount(category[field] - count);
        this[field] = normalizeCount(this[field] - count);
      }
      return true;
    },

    // This action reconciles an unread-to-read transition across owned counters.
    increaseReadCount(article) {
      transferReadCount(this, article, true);
    },

    // Refresh overlapping folders even when the user has left the original selection.
    decreaseActiveSmartFolderCount(originFolderId, { deferRefresh = false } = {}) {
      const { smartFolderId, search } = useSelectionStore().currentSelection;
      const runtime = getSmartFolderCountRefreshRuntime(this);
      if (!deferRefresh) this.scheduleSmartFolderCountsRefresh();
      else if (this.smartFolderCountsStatus !== 'loading' || runtime.progressRequestId !== this.smartFolderCountsRequestId) this.deferSmartFolderCountsRefresh();
      if (smartFolderId === null || !idsMatch(smartFolderId, originFolderId) || !smartFolderRequiresUnread(search)) return false;

      const smartFolder = this.smartFolders.find(folder =>
        idsMatch(folder.id, smartFolderId)
      );

      if (smartFolder?.ArticleCount != null && !smartFolderAtLimit(smartFolder)) {
        if (deferRefresh) runtime.optimisticFolders.add(smartFolder.id);
        smartFolder.ArticleCount = normalizeCount(smartFolder.ArticleCount - 1);
      }
      return Boolean(smartFolder);
    },

    // This action removes one displayed unread-only Briefing group from cached counters.
    decreaseBriefingCount(article) {
      const selectionStore = useSelectionStore();
      if (
        selectionStore.currentSelection.status !== 'briefing' ||
        !selectionStore.briefingIncludeOnlyUnreadArticles
      ) {
        return false;
      }

      const categoryId = article.feed?.categoryId ?? article.Feed?.categoryId;
      for (const owner of counterOwners(this, categoryId, article.feedId)) {
        owner.briefingCount = normalizeCount(owner.briefingCount - 1);
      }
      return true;
    },

    // This action reconciles a read-to-unread transition across owned counters.
    decreaseReadCount(article) {
      transferReadCount(this, article, false);
    }
  }
});
