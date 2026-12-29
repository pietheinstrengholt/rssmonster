import { shouldReadOnScroll } from './observations.js';
import {
  markAllAsRead,
  markArticlesAsRead,
  markArticleSeen,
  queueArticleObservation,
  markArticleUnread
} from '../../../api/articles.js';
import { resolveSnapshotSelection } from '../../../services/articleCollectionState.js';
import { notifyActionError } from '../../../services/actionNotifications.js';
import {
  reconcileSeenCounts, reconcileUnreadCounts, reconcileBulkReadCounts, refreshReadCounts
} from '../../../store/articleCounters.js';

// Creates local read-state reconciliation and in-flight request state.
export function createArticleFeedReadState() {
  return {
    // is used to keep track of which articles are already flagged as passed
    pool: new Set(),
    isFlushed: false,
    activeHeadlinesArticleId: null,
    manualUnreadArticleIds: new Set(),
    pendingReadStatusArticleIds: new Set(),
    pendingSeenArticleIds: new Set(),
    seenPersistenceAttempts: new Map(),
    seenPersistenceQueue: null
  };
}

// Groups local and server read-state reconciliation across feed view modes.
export const articleFeedReadStateMethods = {
  // Clears read-tracking state before a new article collection becomes active.
  resetReadTracking() {
    this.pool = new Set();
    this.activeHeadlinesArticleId = null;
    this.manualUnreadArticleIds.clear();
    this.pendingReadStatusArticleIds.clear();
    this.pendingSeenArticleIds = new Set();
    this.seenPersistenceAttempts = new Map();
    this.seenPersistenceQueue = null;
    this.isFlushed = false;
  },

  // Marks the previously selected reader article as read before navigating away.
  markReaderPreviousArticleRead(articleId) {
    if (this.selectionStore.currentSelection.viewMode !== 'reader') return;

    const normalizedArticleId = Number(articleId);
    const poolArticleId = Number.isFinite(normalizedArticleId) ? normalizedArticleId : articleId;
    if (this.activeReadingArticleId === poolArticleId) this.confirmReadingTime(poolArticleId, performance.now());
    const article = this.articles.find(item => item.id === articleId || item.id === poolArticleId);
    if (!article || article.status === 'read' || this.pool.has(poolArticleId)
      || this.manualUnreadArticleIds.has(poolArticleId)) return;

    this.addToPool(poolArticleId, { readerExit: true });
  },

  // Marks the completed snapshot read without advancing an unread-only Smart Folder.
  async flushPool() {
    const sessionId = this.offlineReadingStore?.sessionId;
    if (this.pendingSeenArticleIds?.size || this.hasMore || this.isLoading || this.paginationRequestActive || this.paginationError) return;
    if ((!this.totalCount && !this.container.length) || this.isFlushed) return;

    if (this.offlineReadingStore?.readOnly || navigator.onLine === false) {
      try {
        await this.markReaderArticlesRead(this.articles);
        if (sessionId !== this.offlineReadingStore?.sessionId) return;
        this.isFlushed = true;
      } catch (error) { notifyActionError('Could not save these read changes on this device.', error); }
      return;
    }
    const { selection, readSelection, restrictToSnapshot, snapshotArticleIds } = resolveSnapshotSelection(this);
    const activeRequestId = this.activeRequestId;

    try {
      await markAllAsRead(readSelection, snapshotArticleIds);
    } catch (error) {
      console.error('Error marking all articles as read:', error);
      notifyActionError('Could not mark these articles as read. Please try again.', error);
      return;
    }

    if (sessionId !== this.offlineReadingStore?.sessionId) return;
    if (activeRequestId !== this.activeRequestId) {
      await refreshReadCounts(this.overviewStore);
      return;
    }

    const snapshotIds = new Set(snapshotArticleIds.map(String));
    this.articles = this.articles.map(article => (
      !restrictToSnapshot || snapshotIds.has(String(article.id))
        ? { ...article, status: 'read' }
        : article
    ));
    // Keep an exhausted unread folder open for “Load more unread articles”.
    // Zero also covers the wait for authoritative folder counts.
    const keepSnapshot = this.remainingFolderMatches != null;
    this.isFlushed = !keepSnapshot;

    try {
      await Promise.all([
        refreshReadCounts(this.overviewStore),
        !keepSnapshot && this.refreshArticleIds(selection, { newOnly: Boolean(this.showingNewOnly) })
      ]);
    } catch (error) {
      console.error('Error refreshing articles after marking all as read:', error);
      notifyActionError('Articles were marked as read, but the list could not be refreshed. Please refresh and try again.', error);
    }
  },

  // Persists an article's seen status and updates local read state.
  async markArticleSeen(articleId, visibleSeconds = 0, options = {}) {
    const sessionId = this.offlineReadingStore?.sessionId;
    const selection = options.selection || this.selectionStore.currentSelection;
    const { smartFolderId } = selection;
    const article = options.article ?? this.articles?.find(item => String(item.id) === String(articleId));
    // Reloaded unread snapshots can still contain rows already covered by replay.
    const alreadyRead = selection.grouping === 'none' && article?.status === 'read';
    const shouldMarkRead = !alreadyRead && shouldReadOnScroll({
      status: selection.status,
      enabled: options.markAsReadOnScroll ?? this.selectionStore.effectiveMarkAsReadOnScroll,
      attentionOnly: options.attentionOnly,
      keptUnread: this.manualUnreadArticleIds.has(Number(articleId))
    });

    const offline = this.offlineReadingStore?.readOnly || navigator.onLine === false;
    if (!shouldMarkRead && options.recordObservation === false) return true;
    if (offline && !shouldMarkRead) return false;

    try {
      // Keep independent Reader evidence off the account lease used by replay.
      const readerExit = selection.viewMode === 'reader' && selection.grouping === 'none'
        && article?.duplicateOfArticleId == null && (shouldMarkRead || alreadyRead);
      let recordObservation = !offline && (options.recordObservation ?? true);
      const engagement = recordObservation && options.engagedSeconds !== undefined
        ? { engagedSeconds: options.engagedSeconds } : {};
      if (recordObservation && (options.attentionOnly || readerExit) && this.offlineReadingStore?.account
        && queueArticleObservation({ articleId: Number(articleId), visibleSeconds, ...engagement, readingWordCount: options.readingWordCount })) {
        if (!shouldMarkRead) return true;
        recordObservation = false;
      }
      const response = await markArticleSeen(articleId, {
        // Event-wide automatic reads must not reach a sibling deliberately kept unread.
        grouping: offline || (shouldMarkRead && this.manualUnreadArticleIds.size > 0) ? 'none' : selection.grouping,
        visibleSeconds: offline ? 0 : visibleSeconds,
        recordObservation,
        ...(recordObservation ? engagement : {}),
        markRead: shouldMarkRead,
        ...(!offline && options.readingWordCount !== undefined ? { readingWordCount: options.readingWordCount } : {}),
        selectedStatus: options.attentionOnly ? 'read' : shouldMarkRead
          ? 'unread'
          : (selection.status === 'unread' ? 'read' : selection.status)
      }, article ?? { id: articleId }, shouldMarkRead);

      if (sessionId !== this.offlineReadingStore?.sessionId) return;
      this.applyArticleSeenResponse(response.data, {
        queued: response.queued,
        smartFolderId,
        updateReadCounts: shouldMarkRead
      });
      return true;
    } catch (error) {
      console.error(`Error recording seen state for article ${articleId}:`, error);
      return false;
    }
  },

  // Applies the server response from marking articles as seen/read.
  applyArticleSeenResponse(updatedArticle, { queued, smartFolderId, updateReadCounts = false } = {}) {
    // Always reflect latest status (and related fields) in local articles array.
    this.updateArticleStatusLocal(updatedArticle);

    // An empty server list means nothing changed. Local assignments omit the list.
    const readArticles = updatedArticle.readArticles ?? (updatedArticle.status === 'read' ? [updatedArticle] : []);

    for (const readArticle of readArticles) {
      this.updateArticleStatusLocal({ id: readArticle.id, status: 'read' });
    }

    if (updateReadCounts) {
      reconcileSeenCounts(this.overviewStore, this.offlineReadingStore, updatedArticle, readArticles, { queued, smartFolderId });
    }
  },

  // Opens a headlines article and marks the previously open unread article as read.
  async handleHeadlinesArticleOpened({ id }) {
    if (this.selectionStore.currentSelection.viewMode !== 'headlines') return;

    const previousArticleId = this.activeHeadlinesArticleId;
    this.activeHeadlinesArticleId = id;

    if (!previousArticleId || String(previousArticleId) === String(id)) return;

    if (this.activeReadingArticleId === Number(previousArticleId)) {
      this.confirmReadingTime(Number(previousArticleId), performance.now());
    }
    const previousArticle = (this.articles || []).find(article => String(article.id) === String(previousArticleId));
    if (!previousArticle || previousArticle.status === 'read'
      || this.manualUnreadArticleIds.has(Number(previousArticleId))) return;

    await this.markHeadlinesArticleRead(previousArticleId);
  },

  // Closes the currently open headlines article content.
  handleHeadlinesArticleClosed({ id }) {
    if (String(this.activeHeadlinesArticleId) === String(id)) {
      this.activeHeadlinesArticleId = null;
    }
  },

  // Marks a headlines article as read and updates local read counts.
  async markHeadlinesArticleRead(articleId) {
    const sessionId = this.offlineReadingStore?.sessionId;
    const pendingArticleId = Number(articleId);
    const normalizedArticleId = Number.isFinite(pendingArticleId) ? pendingArticleId : articleId;
    if (this.pendingReadStatusArticleIds.has(normalizedArticleId)
      || this.manualUnreadArticleIds.has(normalizedArticleId)) return;

    const article = this.articles.find(item => String(item.id) === String(articleId));
    const wasUnread = article?.status !== 'read';
    this.pendingReadStatusArticleIds.add(normalizedArticleId);

    try {
      const { smartFolderId } = this.selectionStore.currentSelection;
      const response = await markArticleSeen(articleId, {
        grouping: this.manualUnreadArticleIds.size > 0 ? 'none' : this.selectionStore.currentSelection.grouping,
        visibleSeconds: 0,
        recordObservation: false,
        markRead: true,
        selectedStatus: 'unread'
      }, (this.articles || []).find(article => String(article.id) === String(articleId)) || { id: articleId });

      if (sessionId !== this.offlineReadingStore?.sessionId) return;
      this.applyArticleSeenResponse(response.data, {
        queued: response.queued,
        smartFolderId,
        updateReadCounts: wasUnread
      });
      this.pool.add(normalizedArticleId);
    } catch (error) {
      console.error('Error marking headlines article as read:', error);
    } finally {
      this.pendingReadStatusArticleIds.delete(normalizedArticleId);
    }
  },

  // Toggles a headlines article between read and unread from the status icon.
  async toggleHeadlinesArticleReadStatus({ id, status }) {
    if (this.selectionStore.currentSelection.viewMode !== 'headlines') return;

    const pendingArticleId = Number(id);
    const normalizedArticleId = Number.isFinite(pendingArticleId) ? pendingArticleId : id;
    if (this.pendingReadStatusArticleIds.has(normalizedArticleId)) return;

    if (String(this.activeHeadlinesArticleId) === String(id)) {
      this.activeHeadlinesArticleId = null;
    }
    await this.toggleArticleReadStatus({ id, status });
  },

  // Toggles an article between read and unread from a keyboard shortcut.
  async toggleShortcutArticleReadStatus({ id, status }) {
    if (this.selectionStore.currentSelection.viewMode === 'headlines') {
      await this.toggleHeadlinesArticleReadStatus({ id, status });
      return;
    }

    await this.toggleArticleReadStatus({ id, status });
  },

  // Toggles an article between read and unread.
  async toggleArticleReadStatus({ id, status }) {
    const sessionId = this.offlineReadingStore?.sessionId;
    const articleId = Number(id);
    const pendingArticleId = Number.isFinite(articleId) ? articleId : id;
    if (this.pendingReadStatusArticleIds.has(pendingArticleId)) return;

    this.pendingReadStatusArticleIds.add(pendingArticleId);

    try {
      if (status === 'read') {
        this.manualUnreadArticleIds.add(pendingArticleId);
        // Navigation can replace the collection while earlier reads finish.
        const article = this.articles?.find(item => String(item.id) === String(id));
        if (this.seenPersistenceQueue) await this.seenPersistenceQueue;
        if (sessionId !== this.offlineReadingStore?.sessionId) return;
        const response = await markArticleUnread(id, article ?? { id });
        if (sessionId !== this.offlineReadingStore?.sessionId) return;
        this.updateArticleStatusLocal(response.data);
        reconcileUnreadCounts(this.overviewStore, this.offlineReadingStore, response);
        this.pool.delete(pendingArticleId);
        return;
      }

      const { smartFolderId } = this.selectionStore.currentSelection;
      const response = await markArticleSeen(id, {
        grouping: this.selectionStore.currentSelection.grouping,
        visibleSeconds: 0,
        recordObservation: false,
        markRead: true,
        selectedStatus: 'unread'
      }, (this.articles || []).find(article => String(article.id) === String(id)) || { id });

      if (sessionId !== this.offlineReadingStore?.sessionId) return;
      this.applyArticleSeenResponse(response.data, { queued: response.queued, smartFolderId, updateReadCounts: status !== 'read' });
      this.manualUnreadArticleIds.delete(pendingArticleId);
      this.pool.add(pendingArticleId);
    } catch (error) {
      if (status === 'read') this.manualUnreadArticleIds.delete(pendingArticleId);
      console.error('Error toggling article read status:', error);
      notifyActionError('Could not update the article status. Please try again.', error);
    } finally {
      this.pendingReadStatusArticleIds.delete(pendingArticleId);
    }
  },

  // Returns the articles targeted by a reader bulk read action.
  getReaderBulkReadArticles(action, selectedArticleId) {
    const selectedIndex = this.articles.findIndex(article => String(article.id) === String(selectedArticleId));

    if (action === 'mark-visible-read') {
      return this.getVisibleReaderArticles();
    }

    if (selectedIndex === -1) {
      return [];
    }

    if (action === 'mark-above-read') {
      return this.articles.slice(0, selectedIndex);
    }

    if (action === 'mark-below-read') {
      return this.articles.slice(selectedIndex + 1);
    }

    if (action === 'mark-older-read') {
      const selectedTime = this.articlePublishedTime(this.articles[selectedIndex]);
      if (!Number.isFinite(selectedTime)) return [];

      return this.articles.filter(article => {
        const articleTime = this.articlePublishedTime(article);
        return Number.isFinite(articleTime) && articleTime < selectedTime;
      });
    }

    return [];
  },

  // Returns an article publication timestamp used for relative bulk actions.
  articlePublishedTime(article) {
    const value = article?.publishedAt;
    const time = Date.parse(value);
    return Number.isFinite(time) ? time : NaN;
  },

  // Marks the provided reader articles as read.
  async markReaderArticlesRead(articles) {
    const sessionId = this.offlineReadingStore?.sessionId;
    const unreadArticles = articles.filter(article => article.status !== 'read');
    if (!unreadArticles.length) return;

    const response = await markArticlesAsRead(unreadArticles.map(article => article.id), 'none', unreadArticles);
    if (sessionId !== this.offlineReadingStore?.sessionId) return;
    const updatedArticles = response.data.articles || [];

    for (const article of updatedArticles) {
      const pendingArticleId = Number(article.id);
      const normalizedArticleId = Number.isFinite(pendingArticleId) ? pendingArticleId : article.id;
      this.updateArticleStatusLocal(article);
      this.manualUnreadArticleIds.delete(normalizedArticleId);
      this.pool.add(normalizedArticleId);
    }

    await reconcileBulkReadCounts(this.overviewStore, this.offlineReadingStore, response);
  },

  // Toggles the selected reader article between read and unread.
  async toggleReaderArticleReadStatus({ id, status }) {
    if (this.selectionStore.currentSelection.viewMode !== 'reader') return;
    await this.toggleArticleReadStatus({ id, status });
  },

  // Updates an article's local status and optional returned fields.
  updateArticleStatusLocal(updatedArticle) {
    const idx = this.articles.findIndex(a => a.id === updatedArticle.id);
    if (idx !== -1) {
      const current = this.articles[idx];
      const status = updatedArticle.status ?? current.status;
      const firstSeen = updatedArticle.firstSeen ?? current.firstSeen;
      const attentionBucket = updatedArticle.attentionBucket ?? current.attentionBucket;
      if (status === current.status && firstSeen === current.firstSeen && attentionBucket === current.attentionBucket) return;
      this.articles[idx] = { ...current, status, firstSeen, attentionBucket };
    }
  }
};
