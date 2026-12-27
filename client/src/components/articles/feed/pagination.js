import { loadUnreadBaseline, saveUnreadBaseline, newerUnreadSelection } from '../../../services/unreadBaseline.js';
import { withArticleDateFilters } from '../../../services/articleDateRange.js';
import { resolveCollectionSelection } from '../../../services/articleCollectionState.js';
import { ageCutoffOptionsForOldest } from '../../../services/articleAgeCutoff.js';
import {
  fetchArticleDetails,
  fetchArticleIds,
  fetchNewerArticleCount,
  fetchArticlePage
} from '../../../api/articles.js';
import {
  appendLegacyPage, cursorCollection, emptyCollection, finiteCount, MissingArticleDetailsError, prepareLegacyCollection
} from './collection.js';

const COMPUTED_SORT_PATTERN = /(?:^|\s)sort:(?:topStories|recommended|quality)(?:\s|$)/i;
const RUNTIME_FILTER_PATTERN = /(?:^|\s)(?:quality|freshness):/i;

// Returns whether the active selection can use database keyset pagination.
export const supportsArticleCursorPagination = selection => {
  const sort = String(selection?.sort || 'desc').toLowerCase();
  const search = String(selection?.search || '');
  return ['asc', 'desc'].includes(sort)
    && !COMPUTED_SORT_PATTERN.test(search)
    && !RUNTIME_FILTER_PATTERN.test(search);
};

// Publishes arrivals separately from the last full unread collection boundary.
const setNewerArticleCount = (context, count) => {
  context.newerArticleCount = count;
  context.newerArticlesAvailable = count > 0;
  context.overviewStore.setCurrentSelectionNewArticleCount(count);
};

// Creates article request and pagination state for the active feed selection.
export function createArticleFeedPaginationState() {
  return {
    ...emptyCollection(),
    newerArticlesAvailable: false,
    newerArticleCount: 0,
    highestLoadedUnreadArticleId: null,
    showingNewOnly: false,
    hasLoadedContent: false,
    isLoading: false,
    paginationRequestActive: false,
    blockedCollectionId: null,
    loadMoreArmed: true,
    loadMoreIntersecting: false,
    loadMoreEntriesAfter: 0,
    activeRequestId: 0,
    activeNewerArticlesRequestId: 0,
    activeReaderRecommendationRequestId: 0
  };
}

const acceptUnreadCollection = (context, response, selection, newOnly) => {
  context.loadedSelection = { ...selection };
  context.showingNewOnly = newOnly;
  if (selection.status !== 'unread') return;
  if (newOnly) {
    setNewerArticleCount(context, context.totalCount);
    return;
  }
  // An age-limited subset must not advance the full unread-list baseline.
  if (selection.publishedAfter) return;
  // Legacy ID responses contain the full ordered result; cursor responses supply its unread maximum.
  const highestId = response.data.snapshot?.highestUnreadArticleId
    ?? (response.data.itemIds || []).reduce((max, id) => Math.max(max, Number(id)), 0);
  context.highestLoadedUnreadArticleId = highestId;
  saveUnreadBaseline(context.authStore?.userId, selection, highestId);
};

const requestInitialCollection = async (data, pageSize, ageCutoff, isCurrent) => {
  const requestData = data.status === 'unread'
    ? { ...data, includeOldestPublishedAt: true, ageCutoff }
    : data;
  if (!supportsArticleCursorPagination(data)) return fetchArticleIds(requestData);
  try {
    return await fetchArticlePage(requestData, { pageSize });
  } catch (error) {
    if (!isCurrent() || error?.response?.status !== 422) throw error;
    return fetchArticleIds(requestData);
  }
};

const resetUnavailableAgeCutoff = (selectionStore, response) => {
  if (!Object.hasOwn(response.data, 'oldestPublishedAt')) return false;
  const values = ageCutoffOptionsForOldest(response.data.oldestPublishedAt).map(option => option.value);
  if (values.includes(selectionStore.ageCutoff)) return false;
  selectionStore.setAgeCutoff('all');
  return true;
};

// Navigation clears the old selection immediately. A refresh keeps it until
// the complete replacement has passed validation, including legacy details.
async function replaceCollection(data, { newOnly = false } = {}, refresh) {
  if (this.offlineReadingStore?.readOnly) return this.loadOfflineArticles();
  const selection = withArticleDateFilters(data, this.selectionStore);
  const requestId = ++this.activeRequestId;
  const isCurrent = () => requestId === this.activeRequestId;
  const stale = refresh ? false : null;
  try {
    if (!refresh) {
      this.showingNewOnly = newOnly;
      if (!newOnly) this.highestLoadedUnreadArticleId = loadUnreadBaseline(this.authStore?.userId, selection);
      await this.resetCollectionState();
      if (!isCurrent()) return stale;
      this.scrollArticleListToTop();
      this.hasLoadedContent = false;
    }
    this.isLoading = true;
    const pageSize = this.fetchCount;
    const sort = selection.sort ?? this.selectionStore.currentSelection.sort;
    const response = await requestInitialCollection(selection, pageSize, this.selectionStore.ageCutoff, isCurrent);
    if (!isCurrent() || resetUnavailableAgeCutoff(this.selectionStore, response)) return stale;
    const prepared = response.data.paginationVersion === 1
      ? { ...cursorCollection(response.data), cursorPageSize: pageSize }
      : await prepareLegacyCollection(response.data, pageSize, sort);
    if (!isCurrent()) return stale;
    if (refresh) {
      await this.resetCollectionState();
      if (!isCurrent()) return stale;
    }
    Object.assign(this, prepared);
    acceptUnreadCollection(this, response, selection, newOnly);
    this.hasLoadedContent = true;
    await this.$nextTick();
    if (!isCurrent()) return stale;
    this.observeArticles();
    this.observeLoadMoreSentinel();
    this.scrollArticleListToTop();
    return true;
  } catch (error) {
    if (!isCurrent()) return stale;
    if (refresh) {
      console.error('Error refreshing articles:', error);
      throw error;
    }
    console.warn('Article fetch failed', error?.message);
    this.paginationError = 'Could not load articles. Please try again.';
    return false;
  } finally {
    if (isCurrent()) this.isLoading = false;
  }
}

export const articleFeedPaginationMethods = {
  async loadOfflineArticles() {
    const requestId = ++this.activeRequestId;
    this.isLoading = true;
    try {
      const articles = await this.offlineReadingStore.loadSnapshot();
      if (requestId !== this.activeRequestId) return false;
      await this.resetCollectionState();
      if (requestId !== this.activeRequestId) return false;
      this.articles = articles;
      this.container = articles.map(article => article.id);
      this.totalCount = articles.length;
      this.distance = articles.length;
      this.hasMore = false;
      this.hasLoadedContent = true;
      this.$nextTick(() => this.observeArticles());
      return true;
    } catch (error) {
      if (requestId === this.activeRequestId) this.paginationError = `Could not load downloaded articles: ${error.message}`;
      return false;
    } finally {
      if (requestId === this.activeRequestId) this.isLoading = false;
    }
  },
  fetchArticleIds(data, options) {
    return replaceCollection.call(this, data, options, false);
  },

  refreshArticleIds(data, options) {
    return replaceCollection.call(this, data, options, true);
  },

  handleLoadMoreIntersections(entries) {
    const currentEntries = entries.filter(entry => (
      entry.target === this.observedLoadMoreSentinel && entry.time >= this.loadMoreEntriesAfter
    )).sort((a, b) => a.time - b.time);
    let entered = false;
    for (const entry of currentEntries) {
      // A new observer's initial notification establishes geometry, not a rearm condition.
      if (!entry.isIntersecting && this.loadMoreObservationReady && this.loadMoreIntersecting) {
        this.loadMoreArmed = true;
      }
      if (!entry.isIntersecting) entered = false;
      else if (!this.loadMoreObservationReady || !this.loadMoreIntersecting) entered = true;
      this.loadMoreObservationReady = true;
      this.loadMoreIntersecting = entry.isIntersecting;
    }
    // Preserve fast exit/re-entry transitions, but request at most once for the whole batch.
    if (this.paginationError || !entered || !this.loadMoreArmed) return;
    if (this.isLoading || !this.hasLoadedContent || !this.hasMore) return;
    if (this.paginationRequestActive) {
      // Only a replacement can be ready while another collection owns the page lock.
      this.blockedCollectionId = this.activeRequestId;
      return;
    }
    this.loadMoreArmed = false;
    this.getContent();
  },

  async getContent(requestId = this.activeRequestId) {
    if (this.isLoading || this.paginationRequestActive || !this.hasMore) return;
    this.retryContinuation = false;
    this.loadMoreArmed = false;
    this.paginationRequestActive = true;
    this.isLoading = true;
    try {
      if (this.usesCursorPagination) {
        const response = await fetchArticlePage(resolveCollectionSelection(this), {
          // The server binds each cursor to the original page size, even across layout changes.
          pageSize: this.cursorPageSize ?? this.fetchCount,
          cursor: this.nextCursor
        });
        if (requestId !== this.activeRequestId) return;
        Object.assign(this, cursorCollection(response.data, { articles: this.articles, container: this.container }));
      } else {
        const ids = this.legacyItemIds.slice(this.distance, this.distance + this.fetchCount);
        const { sort, viewMode } = this.selectionStore.currentSelection;
        const response = await fetchArticleDetails(ids, sort, viewMode);
        if (requestId !== this.activeRequestId) return;
        const { articles, container, distance, legacyItemIds } = this;
        Object.assign(this, appendLegacyPage({ articles, container, distance, legacyItemIds }, ids, response.data));
      }

      this.hasLoadedContent = true;
      this.$nextTick(() => {
        this.observeArticles();
        this.observeLoadMoreSentinel();
      });
    } catch (error) {
      if (requestId !== this.activeRequestId) return;
      if (this.usesCursorPagination && error?.response?.data?.error?.restartRequired === true) {
        this.paginationError = null;
        return this.retryPagination();
      }
      // A deleted legacy ID cannot be recovered by requesting the same static list again.
      this.retryContinuation = this.usesCursorPagination || !(error instanceof MissingArticleDetailsError);
      this.paginationError = 'Could not load more articles.';
      console.error('Error fetching article details:', error);
    } finally {
      this.paginationRequestActive = false;
      const blocked = this.blockedCollectionId;
      this.blockedCollectionId = null;
      if (requestId === this.activeRequestId) this.isLoading = false;
      else if (blocked === this.activeRequestId && this.loadMoreIntersecting && this.loadMoreArmed
        && !this.paginationError && this.hasLoadedContent) void this.getContent();
    }
  },

  async retryPagination() {
    if (this.paginationError && (this.isLoading || this.paginationRequestActive)) return;
    if (this.retryContinuation && this.hasMore) return this.getContent();
    this.paginationError = null;
    try {
      return await this.refreshArticleIds(resolveCollectionSelection(this), { newOnly: this.showingNewOnly });
    } catch {
      this.paginationError = 'Could not reload the article list.';
      return false;
    }
  },

  async showNewArticles() {
    const selection = newerUnreadSelection(this.selectionStore.currentSelection, this.highestLoadedUnreadArticleId);
    if (!selection) return this.showFullUnreadList();
    try {
      const loaded = await this.refreshArticleIds(selection, { newOnly: true });
      if (loaded && this.totalCount === 0) return this.showFullUnreadList();
      return loaded;
    } catch {
      this.paginationError = 'Could not load new articles. Please try again.';
      return false;
    }
  },

  async reloadDateFilters() {
    const newOnly = this.showingNewOnly;
    const selection = newOnly
      ? newerUnreadSelection(this.selectionStore.currentSelection, this.highestLoadedUnreadArticleId)
      : this.selectionStore.currentSelection;
    return this.fetchArticleIds(selection || this.selectionStore.currentSelection, { newOnly: newOnly && Boolean(selection) });
  },

  async showFullUnreadList() {
    try {
      return await this.refreshArticleIds(this.selectionStore.currentSelection);
    } catch {
      this.paginationError = 'Could not reload the article list. Please try again.';
      return false;
    }
  },

  async checkForNewerArticles() {
    if (this.offlineReadingStore?.readOnly) return false;
    if (this.isLoading) return false;
    const requestId = ++this.activeNewerArticlesRequestId;
    const collectionRequestId = this.activeRequestId;
    const selection = withArticleDateFilters(this.selectionStore.currentSelection, this.selectionStore);
    const selectionKey = JSON.stringify(this.selectionStore.currentSelection);
    const snapshotMaxArticleId = this.highestLoadedUnreadArticleId;
    if (selection.status !== 'unread' || snapshotMaxArticleId === null) {
      setNewerArticleCount(this, 0);
      return false;
    }

    try {
      const response = await fetchNewerArticleCount(
        selection,
        snapshotMaxArticleId
      );
      if (
        requestId !== this.activeNewerArticlesRequestId
        || collectionRequestId !== this.activeRequestId
        || selectionKey !== JSON.stringify(this.selectionStore.currentSelection)
        || snapshotMaxArticleId !== this.highestLoadedUnreadArticleId
      ) return false;
      setNewerArticleCount(this, finiteCount(response.data.newerArticleCount));
      return this.newerArticlesAvailable;
    } catch {
      if (requestId === this.activeNewerArticlesRequestId && collectionRequestId === this.activeRequestId) {
        setNewerArticleCount(this, 0);
      }
      return false;
    }
  },

  async loadReaderRecommendationArticle(articleId) {
    const requestId = ++this.activeReaderRecommendationRequestId;
    const existingArticle = this.articles.find(article => String(article.id) === String(articleId));
    if (existingArticle) return existingArticle;
    const collectionRequestId = this.activeRequestId;
    const response = await fetchArticleDetails([articleId], this.selectionStore.currentSelection.sort);
    if (requestId !== this.activeReaderRecommendationRequestId || collectionRequestId !== this.activeRequestId) return null;
    const article = response.data?.[0];
    if (!article) return null;
    const readerArticle = { ...article, readerRecommendationInd: true };
    this.articles = [...this.articles, readerArticle];
    return readerArticle;
  },

  resetPaginationState() {
    // A replacement collection gets its own entry permission; an older request keeps its lock.
    this.loadMoreArmed = true;
    this.loadMoreIntersecting = false;
    this.loadMoreEntriesAfter = performance.now();
    this.loadMoreObserver?.takeRecords();
    this.activeReaderRecommendationRequestId += 1;
    this.activeNewerArticlesRequestId += 1;
    Object.assign(this, emptyCollection());
    setNewerArticleCount(this, 0);
  }
};
