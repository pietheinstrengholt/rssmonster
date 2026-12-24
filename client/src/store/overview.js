import { defineStore } from 'pinia';
import {
  fetchSmartFolders as fetchSmartFoldersAPI,
  fetchSmartFolderCounts as fetchSmartFolderCountsAPI
} from '../api/smartfolders';
import { fetchTopTags as fetchTopTagsAPI } from '../api/tags';
import {
  fetchOverview as fetchOverviewAPI,
  fetchOverviewLite as fetchOverviewLiteAPI,
  fetchOverviewCounts as fetchOverviewCountsAPI
} from '../api/manager';
import { articleStateActions } from '../services/articleStateActions.js';
import { smartFolderRequiresUnread } from '../services/smartFolderPresentation.js';
import { normalizeResourceError } from './resourceState.js';
import { useSelectionStore } from './selection.js';
import { useUiStore } from './ui.js';

const COUNT_FIELDS = [
  'briefingCount',
  'unreadCount',
  'readCount',
  'savedCount',
  'hotCount',
  'openedOriginalCount'
];
const OVERVIEW_COUNT_FIELDS = [...COUNT_FIELDS];
const SMART_FOLDER_COUNT_REFRESH_DELAY_MS = 500;
const smartFolderCountRefreshRuntimeByStore = new WeakMap();

// This function returns the non-reactive debounce timer owned by one overview store.
const getSmartFolderCountRefreshRuntime = ({ $state }) => {
  // Pinia devtools wrap each action in a new proxy, but the state is shared.
  if (!smartFolderCountRefreshRuntimeByStore.has($state)) {
    smartFolderCountRefreshRuntimeByStore.set($state, { timer: null });
  }

  return smartFolderCountRefreshRuntimeByStore.get($state);
};

// This function compares identifiers consistently across numeric API data and string selections.
const idsMatch = (left, right) => String(left) === String(right);

// This function converts count values to nonnegative finite numbers.
const normalizeCount = value => Math.max(Number(value) || 0, 0);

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

// This function creates navigation, counter, and resource state for one user session.
const initialOverviewState = () => ({
  categories: [],
  smartFolders: [],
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

    // This action makes every overview resource request from the previous session obsolete.
    invalidateSessionRequests() {
      this.cancelScheduledSmartFolderCountsRefresh();
      this.overviewStructureRequestId++;
      this.overviewCountsRequestId++;
      this.smartFoldersRequestId++;
      this.smartFolderCountsRequestId++;
      this.topTagsRequestId++;
    },

    // This action clears user overview data and resource state while retaining invalidation generations.
    resetSessionState() {
      this.cancelScheduledSmartFolderCountsRefresh();
      const requestIds = {
        overviewStructureRequestId: this.overviewStructureRequestId,
        overviewCountsRequestId: this.overviewCountsRequestId,
        smartFoldersRequestId: this.smartFoldersRequestId,
        smartFolderCountsRequestId: this.smartFolderCountsRequestId,
        topTagsRequestId: this.topTagsRequestId
      };
      this.$patch({
        ...initialOverviewState(),
        ...requestIds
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
        if (countsRequestId === this.overviewCountsRequestId) {
          this.updateOverviewCounts(data, { initial, forceUpdate });
          this.overviewCountsStatus = 'success';
        }
      } catch (error) {
        if (structureRequestId === this.overviewStructureRequestId) {
          this.overviewStructureStatus = 'error';
          this.overviewStructureError = normalizeResourceError(error);
        }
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
        const overviewStructurePromise = fetchOverviewLiteAPI();
        if (initial) {
          await Promise.all([
            selectionStore.fetchSettings(),
            overviewStructurePromise
          ]);
          if (requestId !== this.overviewStructureRequestId) return false;
          if (topTagsRequestId === this.topTagsRequestId) {
            void this.fetchTopTags();
          }
        }
        if (requestId !== this.overviewStructureRequestId) return false;

        const { data } = await overviewStructurePromise;
        if (requestId !== this.overviewStructureRequestId) return false;

        this.updateOverviewStructure(data, { initial, forceUpdate });
        this.overviewStructureStatus = 'success';
        const countsRequest = this.fetchOverviewCounts({ initial, forceUpdate });
        // Initial Briefing content must wait until its server-owned filters stabilize selection.
        if (initial && selectionStore.currentSelection.status === 'briefing') {
          await countsRequest;
        }
        return true;
      } catch (error) {
        if (requestId === this.overviewStructureRequestId) {
          this.overviewStructureStatus = 'error';
          this.overviewStructureError = normalizeResourceError(error);
        }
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
      this.unreadCount = unreadCount;
      this.readCount = readCount;
      this.savedCount = savedCount;
      this.hotCount = hotCount;
      this.openedOriginalCount = openedOriginalCount;
      this.categories = normalizeCategories(categories);
      this.articleAvailabilityRevision += 1;
      useUiStore().setChatAssistantOpen(false);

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
      useUiStore().setChatAssistantOpen(false);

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
      { initial = false, forceUpdate = false } = {}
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
      this.unreadCount = unreadCount;
      this.readCount = readCount;
      this.savedCount = savedCount;
      this.hotCount = hotCount;
      this.openedOriginalCount = openedOriginalCount;
      this.categories = mergeOverviewCounts(this.categories, categories);
      this.articleAvailabilityRevision += 1;
      useUiStore().setChatAssistantOpen(false);

      if (initial || forceUpdate) {
        this.unreadsSinceLastUpdate = 0;
        return;
      }

      this.unreadsSinceLastUpdate = unreadCount - previousUnreadCount;
    },

    // Hydrate folder structure from the existing fetch or bulk-save response.
    setSmartFolders(folders) {
      const counts = new Map(this.smartFolders.map(folder => [folder.id, folder.ArticleCount]));
      this.smartFolders = folders.map(folder => ({ ...folder, ArticleCount: folder.ArticleCount ?? counts.get(folder.id) ?? 0 }));
    },

    // This action fetches smart-folder structure with request-ordered background counts.
    async fetchSmartFolders() {
      const requestId = ++this.smartFoldersRequestId;
      ++this.smartFolderCountsRequestId;
      this.smartFoldersStatus = 'loading';
      this.smartFoldersError = null;
      this.smartFolderCountsStatus = 'idle';
      this.smartFolderCountsError = null;

      try {
        const { data } = await fetchSmartFoldersAPI();
        if (requestId !== this.smartFoldersRequestId) return false;

        this.setSmartFolders(data.smartFolders || []);
        this.smartFoldersStatus = 'success';
        void this.fetchSmartFolderCounts();
        return true;
      } catch (error) {
        if (requestId === this.smartFoldersRequestId) {
          this.smartFoldersStatus = 'error';
          this.smartFoldersError = normalizeResourceError(error);
        }
        throw error;
      }
    },

    // This action refreshes Smart Folder counts without hiding cached folders.
    async fetchSmartFolderCounts() {
      this.cancelScheduledSmartFolderCountsRefresh();
      const requestId = ++this.smartFolderCountsRequestId;
      this.smartFolderCountsStatus = 'loading';
      this.smartFolderCountsError = null;

      try {
        // Explicit reloads and direct reads can overlap a queued read waiting for retry.
        if (articleStateActions.available() && await articleStateActions.hasPendingStatus()) {
          if (requestId === this.smartFolderCountsRequestId) this.smartFolderCountsStatus = 'idle';
          return false;
        }
        if (requestId !== this.smartFolderCountsRequestId) return false;
        const { data } = await fetchSmartFolderCountsAPI();
        if (requestId !== this.smartFolderCountsRequestId) return false;

        const countMap = new Map(
          (data.smartFolders || []).map(folder => [folder.id, folder.ArticleCount ?? 0])
        );
        this.smartFolders = this.smartFolders.map(folder => ({
            ...folder,
            ArticleCount: countMap.get(folder.id) ?? folder.ArticleCount ?? 0
        }));
        this.smartFolderCountsStatus = 'success';
        return true;
      } catch (error) {
        if (requestId === this.smartFolderCountsRequestId) {
          this.smartFolderCountsStatus = 'error';
          this.smartFolderCountsError = normalizeResourceError(error);
        }
        return false;
      }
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
    scheduleSmartFolderCountsRefresh() {
      const runtime = getSmartFolderCountRefreshRuntime(this);
      ++this.smartFolderCountsRequestId;
      clearTimeout(runtime.timer);
      runtime.timer = setTimeout(() => {
        runtime.timer = null;
        void this.fetchSmartFolderCounts();
      }, SMART_FOLDER_COUNT_REFRESH_DELAY_MS);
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
    async fetchOverviewCounts({ initial = false, forceUpdate = false } = {}) {
      const requestId = ++this.overviewCountsRequestId;
      const selectionStore = useSelectionStore();
      this.overviewCountsStatus = 'loading';
      this.overviewCountsError = null;

      try {
        const { data } = await fetchOverviewCountsAPI(selectionStore.currentSelection);
        if (requestId !== this.overviewCountsRequestId) return false;

        this.updateOverviewCounts(data, { initial, forceUpdate });
        this.overviewCountsStatus = 'success';
        return true;
      } catch (error) {
        if (requestId === this.overviewCountsRequestId) {
          this.overviewCountsStatus = 'error';
          this.overviewCountsError = normalizeResourceError(error);
        }
        return false;
      }
    },

    // This action reconciles one saved transition across global, category, and feed counts.
    applySavedDelta({ categoryId, feedId, delta }) {
      const safeDelta = Number(delta) || 0;
      if (!safeDelta) return;

      this.savedCount = normalizeCount(this.savedCount + safeDelta);
      const category = this.categories.find(item => idsMatch(item.id, categoryId));
      if (!category) return;

      category.savedCount = normalizeCount(category.savedCount + safeDelta);
      const feed = category.feeds.find(item => idsMatch(item.id, feedId));
      if (feed) {
        feed.savedCount = normalizeCount(feed.savedCount + safeDelta);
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
      const categoryId = article.feed?.categoryId ?? article.Feed?.categoryId;
      const category = this.categories.find(
        item => idsMatch(item.id, categoryId)
      );
      if (!category) {
        console.warn('[increaseReadCount] Category not found for categoryId:', categoryId);
      }

      const feed = category?.feeds?.find(item => idsMatch(item.id, article.feedId));
      if (category && !feed) {
        console.warn('[increaseReadCount] Feed not found for feedId:', article.feedId);
      }

      if (category?.unreadCount > 0) {
        category.unreadCount--;
        category.readCount++;
      }
      if (feed?.unreadCount > 0) {
        feed.unreadCount--;
        feed.readCount++;
      }
      if (this.unreadCount > 0) {
        this.unreadCount--;
        this.readCount++;
      }
    },

    // Refresh overlapping folders even when the user has left the original selection.
    decreaseActiveSmartFolderCount(originFolderId, { deferRefresh = false } = {}) {
      const { smartFolderId, search } = useSelectionStore().currentSelection;
      if (deferRefresh) this.deferSmartFolderCountsRefresh();
      else this.scheduleSmartFolderCountsRefresh();
      if (smartFolderId === null || !idsMatch(smartFolderId, originFolderId) || !smartFolderRequiresUnread(search)) return false;

      const smartFolder = this.smartFolders.find(folder =>
        idsMatch(folder.id, smartFolderId)
      );

      if (smartFolder) {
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
      const category = this.categories.find(item => idsMatch(item.id, categoryId));
      const feed = category?.feeds?.find(item => idsMatch(item.id, article.feedId));

      this.briefingCount = normalizeCount(this.briefingCount - 1);
      if (category) {
        category.briefingCount = normalizeCount(category.briefingCount - 1);
      }
      if (feed) {
        feed.briefingCount = normalizeCount(feed.briefingCount - 1);
      }
      return true;
    },

    // This action reconciles a read-to-unread transition across owned counters.
    decreaseReadCount(article) {
      const categoryId = article.feed?.categoryId ?? article.Feed?.categoryId;
      const category = this.categories.find(
        item => idsMatch(item.id, categoryId)
      );
      if (!category) {
        console.warn('[decreaseReadCount] Category not found for categoryId:', categoryId);
      }

      const feed = category?.feeds?.find(item => idsMatch(item.id, article.feedId));
      if (category && !feed) {
        console.warn('[decreaseReadCount] Feed not found for feedId:', article.feedId);
      }

      if (category?.readCount > 0) {
        category.readCount--;
        category.unreadCount++;
      }
      if (feed?.readCount > 0) {
        feed.readCount--;
        feed.unreadCount++;
      }
      if (this.readCount > 0) {
        this.readCount--;
        this.unreadCount++;
      }
    }
  }
});
