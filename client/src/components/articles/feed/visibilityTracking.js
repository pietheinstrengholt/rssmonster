import { queuePassedArticle, queueReadingTime, MAX_SEEN_PERSISTENCE_ATTEMPTS, allowsScrollObservation } from './observations.js';
import { isArticleKeyboardEventEligible } from '../../../services/articleKeyboardCommands.js';
import { markRaw } from 'vue';
import { articleStateActions } from '../../../services/articleStateActions.js';

const ARTICLE_PREFETCH_DISTANCE = 800;
const readingEvents = ['keydown', 'touchmove', 'wheel', 'selectionchange'];
const readingWindowActive = () => document.visibilityState === 'visible' && document.hasFocus();

// Reader observes its detail panel and related Articles, independently of the middle pane.
function observationArticles(feed) {
  return feed.isReaderLayoutActive ? feed.articles : feed.$refs?.articleLayout?.renderedArticles ?? feed.articles;
}

export function resolveVisibleArticles(articles, elementsFor, { excludeClusterMembers = false } = {}) {
  return articles.filter(article => {
    if (article.readerRecommendationInd || (excludeClusterMembers && article.clusterParentId)) return false;
    return elementsFor(article.id).some(element => element && readingContentArea(element, 1));
  });
}

export function resolveReadingIdleGraceMs(value = import.meta.env.VITE_READING_IDLE_GRACE_SECONDS) {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 30_000;
}

// Clip the content against the browser and every enclosing scroll/clip surface,
// including Reader's detail panel and Expanded's inset scrolling container.
export function readingContentArea(content, minimumVisibleHeight = 48) {
  const rect = content.getBoundingClientRect();
  const viewport = window.visualViewport;
  let top = viewport?.offsetTop || 0;
  let bottom = top + (viewport?.height || window.innerHeight);
  // Most rows in the render buffer are outside the browser altogether.
  if (rect.bottom <= top || rect.top >= bottom) return null;
  let readingTop = top;
  let readingBottom = bottom;
  let left = viewport?.offsetLeft || 0;
  let right = left + (viewport?.width || window.innerWidth);
  for (let node = content; node && node !== document.documentElement; node = node.parentElement) {
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return null;
    const bounds = node.getBoundingClientRect();
    // Card clipping limits visibility, but only scroll surfaces define the reading line.
    if (/(auto|scroll|overlay)/.test(style.overflowY)) {
      readingTop = Math.max(readingTop, bounds.top);
      readingBottom = Math.min(readingBottom, bounds.bottom);
    }
    if (/(auto|scroll|hidden|clip|overlay)/.test(style.overflowY)) {
      top = Math.max(top, bounds.top);
      bottom = Math.min(bottom, bounds.bottom);
    }
    if (/(auto|scroll|hidden|clip|overlay)/.test(style.overflowX)) {
      left = Math.max(left, bounds.left);
      right = Math.min(right, bounds.right);
    }
  }
  const visibleTop = Math.max(top, rect.top);
  const visibleBottom = Math.min(bottom, rect.bottom);
  if (visibleBottom - visibleTop < Math.min(minimumVisibleHeight, rect.height) || rect.height <= 0
    || Math.min(right, rect.right) <= Math.max(left, rect.left)) return null;
  const line = readingTop + (readingBottom - readingTop) * 0.4;
  return { top: visibleTop, bottom: visibleBottom, line,
    distance: Math.max(visibleTop - line, line - visibleBottom, 0) };
}

// Creates observer and timing state for rendered feed articles.
// Capture contract: keep first/last observation timestamps and accumulated duration
// local to the current reading session. Persist firstSeen for actual exposure and
// attention from eligible readable-content time; never use readAt, lastOpenedOriginalAt,
// savedAt or lastMeaningfulReadAt as a generic "last observed" timestamp.
// Exposure remains separate from eligible time attributed to one active content area.
export function createArticleFeedVisibilityState() {
  return {
    readingIdleGraceMs: resolveReadingIdleGraceMs(),
    lastReadingActivityAt: 0,
    activeReadingArticleId: null,
    readingTimer: null,
    readingFrame: null,
    readingTrackingStarted: false,
    persistedVisibleDuration: markRaw(new Map()),
    exposureQueues: markRaw([null, null]),
    readingWordCounts: new Map(),
    readingEngagement: markRaw(new Map()),
    scrollPass: null,
    visibilityObserver: null,
    loadMoreObserver: null,
    observedLoadMoreSentinel: null,
    loadMoreRoot: null,
    loadMoreObservationReady: false,
    observedArticleElements: new Map(),

    // tracks previous visibility state per article
    visibleMap: new Map(),

    // Monotonic start of the active eligible interval (at most one article).
    visibleSince: new Map(),

    // Accumulated eligible content time in this collection (ms).
    visibleDuration: markRaw(new Map())
  };
}

export function cancelScrollReset(feed) {
  if (feed.scrollResetFrameId !== null) {
    window.cancelAnimationFrame?.(feed.scrollResetFrameId);
    feed.scrollResetFrameId = null;
  }
  if (feed.scrollResetTimeoutId !== null) {
    window.clearTimeout(feed.scrollResetTimeoutId);
    feed.scrollResetTimeoutId = null;
  }
}

function isScrollInput(event) {
  if (event.type === 'wheel') return event.deltaY > 0 && !event.ctrlKey;
  if (event.type === 'touchmove') return event.touches?.length === 1;
  return event.type === 'keydown' && ['PageDown', 'End', ' '].includes(event.key)
    && isArticleKeyboardEventEligible(event);
}

function isReadingGesture(feed, event) {
  const { type, target } = event;
  const root = feed.observedArticleElements.get(String(feed.activeReadingArticleId));
  if (type === 'selectionchange') {
    const selection = document.getSelection();
    const anchor = selection?.anchorNode;
    const element = anchor?.nodeType === Node.TEXT_NODE ? anchor.parentElement : anchor;
    const content = element?.closest?.('[data-reading-content]');
    return content && !selection.isCollapsed && root?.contains(content) && content.contains(selection.focusNode);
  }

  if (type === 'keydown') {
    if (!['PageDown', 'PageUp', 'Home', 'End', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)
      || !isArticleKeyboardEventEligible(event)) return false;
    if (target === document.body && !feed.isReaderLayoutActive) return true;
  } else if (type === 'wheel') {
    if (!event.deltaY || event.ctrlKey) return false;
  } else if (type !== 'touchmove' || event.touches?.length !== 1) return false;

  // A gesture on readable content can restart timing after inactivity.
  if (!root) return Boolean(target?.closest?.('[data-reading-content]'));
  return root.contains(target) || (target !== document && target !== document.body && target?.contains?.(root));
}

// Use live row edges instead of estimated virtual heights.
// A focused row can remain mounted outside the contiguous window.
function firstUnpassedIndex(feed, beforeScroll = false) {
  const top = feed.getReadingViewportTop();
  let first = Infinity;
  let last = -1;
  for (const [id, element] of feed.observedArticleElements) {
    const index = Number(element.dataset.index);
    if (index >= first || String(feed.articles[index]?.id) !== id) continue;
    last = Math.max(last, index);
    // Passive wheel events can arrive after the compositor moved the list.
    if (beforeScroll ? feed.visibleMap.get(Number(id)) : element.getBoundingClientRect().bottom > top) first = index;
  }
  if (first < Infinity) return first;
  return beforeScroll ? null : last + 1;
}

function finishScrollPass(feed, pass) {
  if (feed.scrollPass !== pass) return;
  pass.frame = null;
  if (pass.ended) feed.scrollPass = null;
  if (feed.isReaderLayoutActive || !feed.selectionStore.effectiveMarkAsReadOnScroll ||
    feed.articles[pass.index]?.id !== pass.id) {
    feed.scrollPass = null;
    return;
  }
  const end = firstUnpassedIndex(feed);
  for (let i = pass.index; i < end; i++) {
    const article = feed.articles[i];
    if (article.status === 'unread' && !feed.manualUnreadArticleIds.has(Number(article.id))) {
      feed.addToPool(article.id);
    }
  }
  if (end < pass.index || end === feed.articles.length) {
    feed.scrollPass = null;
    return;
  }
  pass.index = end;
  pass.id = feed.articles[end].id;
}

function cancelReadingChecks(feed) {
  if (feed.readingFrame != null) cancelAnimationFrame(feed.readingFrame);
  feed.readingFrame = null;
  window.clearTimeout(feed.readingTimer);
  feed.readingTimer = null;
}

// Groups observer setup, visibility timing, and passed-article detection.
export const articleFeedVisibilityMethods = {
  // Own one active interval. Timer callbacks are capped at the inactivity deadline,
  // including callbacks delayed by background throttling or a suspended computer.
  pauseReadingTime() {
    cancelReadingChecks(this);
    for (const id of this.visibleSince.keys()) this.finalizeVisibleDuration(id);
    this.activeReadingArticleId = null;
  },

  // Snapshot before the DOM/collection changes. Attention saves never change read state.
  finishReadingSession() {
    this.pauseReadingTime();
    const pending = this.flushReadingTime();
    if (!this.offlineReadingStore?.account) return pending;
    return pending.then(() => articleStateActions.flushObservations());
  },

  // Exposure shares the reading observation batch, with zero seconds and no read transition.
  // A zero local duration also deduplicates repeated observer callbacks in this collection.
  recordArticleExposure(articleId) {
    if (this.offlineReadingStore?.readOnly || navigator.onLine === false) return false;
    if (this.visibleDuration.has(articleId)) return false;
    this.visibleDuration.set(articleId, 0);
    if (observationArticles(this).find(article => Number(article.id) === articleId)?.firstSeen) {
      this.persistedVisibleDuration.set(articleId, 0);
      return false;
    }
    return true;
  },

  async flushReadingTime(newExposures) {
    // Logout clears the token before the feed unmounts and finalizes reading time.
    if (this.authStore?.token === null) return;
    if (this.offlineReadingStore?.readOnly || navigator.onLine === false) return;
    const durations = this.persistedVisibleDuration;
    const selection = { ...this.selectionStore.currentSelection };
    const sessionId = this.offlineReadingStore?.sessionId;
    this.seenPersistenceQueue = queueReadingTime({
      selection, durations, newExposures,
      visibleDuration: this.visibleDuration,
      readingWordCounts: this.readingWordCounts,
      readingEngagement: this.readingEngagement,
      pendingSeenArticleIds: this.pendingSeenArticleIds,
      previousQueue: this.seenPersistenceQueue,
      exposureQueues: this.exposureQueues,
      isCurrentSession: () => sessionId === this.offlineReadingStore?.sessionId,
      markArticleSeen: (...args) => this.markArticleSeen(...args)
    });
    return this.seenPersistenceQueue;
  },

  handleReadingVisibility() {
    if (!readingWindowActive()) {
      this.scrollPass = null;
      this.finishReadingSession();
      return;
    }
    this.handleReadingActivity();
  },

  // IntersectionObserver can miss an entire row between frames. Only bridge
  // gaps during a user gesture on the same stream, never during restoration.
  trackScrollPass(event) {
    const { type, target } = event;
    const pass = this.scrollPass;
    if (type === 'scroll' || type === 'scrollend') {
      if (!pass || target !== pass.root) return;
      if (type === 'scrollend') {
        pass.ended = true;
        if (!pass.frame) this.scrollPass = null;
        return;
      }
      if (pass.frame) return;
      // The virtualizer can correct its estimates after paint, restoring a
      // partially visible row that appeared to be above the reading edge.
      pass.frame = requestAnimationFrame(() => {
        if (this.scrollPass === pass) pass.frame = requestAnimationFrame(() => finishScrollPass(this, pass));
      });
      return;
    }

    const selection = this.selectionStore.currentSelection;
    const input = isScrollInput(event);
    const pageKey = type === 'keydown' && target === document.body;
    // Once the user scrolls, Safari's pending anchor corrections must yield,
    // even in Reader or when automatic read marking is disabled.
    if (input && (pageKey || this.scrollContainer?.contains(target))) cancelScrollReset(this);

    if (!input || this.isReaderLayoutActive || !this.selectionStore.effectiveMarkAsReadOnScroll ||
      !['unread', 'briefing'].includes(selection.status) ||
      !(this.$refs.articleLayout?.$el.contains(target) || pageKey)) {
      this.scrollPass = null;
      return;
    }
    if (pass) {
      pass.ended = false;
      return;
    }
    const root = this.getPaginationScrollRoot() || document;
    const index = firstUnpassedIndex(this, true);
    this.scrollPass = index == null ? null : markRaw({ root, index, id: this.articles[index].id });
  },

  // Confirm only the interval ending at the gesture. A later idle tail or
  // a previous passive visit must never contribute to a deep read.
  confirmReadingTime(articleId, now) {
    const start = this.visibleSince.get(articleId);
    if (start == null || !readingWindowActive() || now >= this.lastReadingActivityAt + this.readingIdleGraceMs) return;
    const elapsed = now - start;
    const ms = (this.visibleDuration.get(articleId) || 0) + elapsed;
    const engaged = (this.readingEngagement.get(articleId)?.total || 0) + elapsed;
    this.readingEngagement.set(articleId, { total: engaged, confirmedAt: ms });
    this.visibleDuration.set(articleId, ms);
    this.visibleSince.set(articleId, now);
  },

  handleReadingActivity(event) {
    if (!readingWindowActive()) return;
    if (event && event.type !== 'selectionchange') this.trackScrollPass(event);
    const now = performance.now();
    const id = this.activeReadingArticleId;
    if (event && event.type !== 'scroll') {
      if (!isReadingGesture(this, event)) return;
      this.confirmReadingTime(id, now);
    }
    // A scroll can be a layout correction. Measure it without renewing the deadline.
    if (event?.type === 'scroll' || (event?.type === 'touchmove' && now < this.lastReadingActivityAt + this.readingIdleGraceMs)) {
      if (event.type === 'touchmove') this.lastReadingActivityAt = now;
      this.readingFrame ??= requestAnimationFrame(() => {
        this.readingFrame = null;
        this.refreshReadingTime();
      });
      return;
    }
    // Close using the OLD deadline before renewing it; idle gaps cannot be recovered.
    for (const id of this.visibleSince.keys()) this.finalizeVisibleDuration(id);
    this.lastReadingActivityAt = now;
    this.refreshReadingTime();
  },

  refreshReadingTime() {
    cancelReadingChecks(this);
    if (this.offlineReadingStore?.readOnly || navigator.onLine === false) {
      // Offline reading records state only; never carry an offline interval into later evidence.
      this.visibleSince.clear();
      this.visibleDuration.clear();
      this.readingEngagement.clear();
      this.activeReadingArticleId = null;
      return;
    }
    if (!readingWindowActive()) {
      this.pauseReadingTime();
      return;
    }
    const now = performance.now();
    if (now >= this.lastReadingActivityAt + this.readingIdleGraceMs) {
      this.finishReadingSession();
      return;
    }

    const selectedId = this.getSelectedReadingArticleId();
    const candidates = [];
    const newExposures = new Set();
    const requiresSelection = this.isReaderLayoutActive
      || this.selectionStore.currentSelection.viewMode === 'headlines';
    for (const [key, root] of this.observedArticleElements) {
      const id = Number(key);
      if (this.visibleMap.get(id) === false) continue;
      if (readingContentArea(root) && this.recordArticleExposure(id)) newExposures.add(id);
      if ((requiresSelection && selectedId == null)
        || (selectedId != null && String(selectedId) !== key)) continue;
      for (const content of root.querySelectorAll('[data-reading-content]')) {
        if (!content.textContent.trim()) continue;
        const area = readingContentArea(content);
        if (area) candidates.push({ id, ...area });
      }
    }
    // Keep the current article unless a challenger is at least 24px closer to the
    // reading line. Comparing distances also prevents jitter in gaps between cards.
    const current = candidates.find(candidate => candidate.id === this.activeReadingArticleId);
    const best = candidates.sort((a, b) => a.distance - b.distance || a.id - b.id)[0];
    const next = current && current.distance <= best.distance + 24 ? current : best;
    const nextId = next?.id ?? null;
    const previousId = this.activeReadingArticleId;
    if (nextId !== previousId) {
      this.pauseReadingTime();
      this.activeReadingArticleId = nextId;
    }
    // Reading evidence is independent of the one-time mark-read pool and its setting.
    if (newExposures.size || (previousId != null && nextId !== previousId)) this.flushReadingTime(newExposures);
    if (nextId != null && !this.visibleSince.has(nextId)) {
      if (!this.readingWordCounts.has(nextId)) {
        const root = this.observedArticleElements.get(String(nextId));
        // innerText follows rendered block boundaries and excludes hidden descendants.
        const text = [...root.querySelectorAll('[data-reading-content]')]
          .map(content => content.innerText ?? content.textContent).join(' ').replace(/\s+/gu, ' ').trim();
        this.readingWordCounts.set(nextId, Math.min(1000000, text ? text.split(' ').length : 0));
      }
      this.visibleSince.set(nextId, now);
    }
    this.readingTimer = window.setTimeout(this.refreshReadingTime,
      Math.min(250, this.lastReadingActivityAt + this.readingIdleGraceMs - now));
  },

  // Creates observers for article visibility and incremental loading.
  setupObservers() {
    this.readingTrackingStarted = true;
    document.addEventListener('visibilitychange', this.handleReadingVisibility);
    document.addEventListener('scrollend', this.trackScrollPass, true);
    window.addEventListener('resize', this.trackScrollPass);
    document.addEventListener('scroll', this.handleReadingActivity, { capture: true, passive: true });
    for (const type of readingEvents) {
      document.addEventListener(type, this.handleReadingActivity, { passive: true });
    }
    window.addEventListener('blur', this.finishReadingSession);
    window.addEventListener('focus', this.handleReadingVisibility);
    window.addEventListener('pagehide', this.finishReadingSession);
    window.addEventListener('pageshow', this.handleReadingVisibility);
    window.addEventListener('resize', this.observeLoadMoreSentinel);
    this.lastReadingActivityAt = performance.now();
    if (!('IntersectionObserver' in window)) return;

    this.visibilityObserver = new IntersectionObserver(
      this.handleArticleIntersections,
      { threshold: 0 }
    );

    this.$nextTick(() => {
      this.observeArticles();
      this.observeLoadMoreSentinel();
    });
  },

  // Disconnects observers and clears their tracked article elements.
  teardownObservers() {
    this.scrollPass = null;
    this.finishReadingSession();
    this.readingTrackingStarted = false;
    document.removeEventListener('visibilitychange', this.handleReadingVisibility);
    document.removeEventListener('scrollend', this.trackScrollPass, true);
    window.removeEventListener('resize', this.trackScrollPass);
    document.removeEventListener('scroll', this.handleReadingActivity, true);
    for (const type of readingEvents) {
      document.removeEventListener(type, this.handleReadingActivity);
    }
    window.removeEventListener('blur', this.finishReadingSession);
    window.removeEventListener('focus', this.handleReadingVisibility);
    window.removeEventListener('pagehide', this.finishReadingSession);
    window.removeEventListener('pageshow', this.handleReadingVisibility);
    window.removeEventListener('resize', this.observeLoadMoreSentinel);
    this.visibilityObserver?.disconnect();
    this.loadMoreObserver?.disconnect();
    this.loadMoreObserver = null;
    this.observedLoadMoreSentinel = null;
    this.loadMoreRoot = null;
    this.observedArticleElements.clear();
  },

  // Clears visibility observations and timing state before a collection is replaced.
  resetVisibilityTracking() {
    this.scrollPass = null;
    if (this.readingTrackingStarted) this.finishReadingSession();
    this.persistedVisibleDuration = markRaw(new Map());
    this.exposureQueues.fill(this.seenPersistenceQueue);
    this.readingWordCounts.clear();
    this.readingEngagement.clear();
    this.lastReadingActivityAt = performance.now();
    this.visibilityObserver?.takeRecords?.();
    for (const element of this.observedArticleElements.values()) {
      this.visibilityObserver?.unobserve(element);
    }

    this.observedArticleElements.clear();
    this.visibleMap.clear();
    this.visibleSince.clear();
    this.visibleDuration.clear();
  },

  // Vue can remove a row before IntersectionObserver delivers its exit.
  // Read its last live geometry only if it was visible and remains in this
  // collection at the same position. An unmount alone never marks it read.
  beforeArticleWindowChange(next) {
    // A rapid scroll can queue the entry and recycle its row before the callback runs.
    const queued = this.visibilityObserver?.takeRecords?.();
    if (queued?.length) this.handleArticleIntersections(queued.filter(({ target }) =>
      target.id === `article-${this.articles[target.dataset.index]?.id}`));
    // A user scroll already has a post-measurement check for this range.
    if (this.scrollPass?.frame) return;
    const retained = new Set(next.map(article => String(article.id)));
    const passed = [];
    for (const [id, target] of this.observedArticleElements) {
      if (retained.has(id) || !this.visibleMap.get(Number(id))) continue;
      if (String(this.articles[target.dataset.index]?.id) !== id) continue;
      const boundingClientRect = target.getBoundingClientRect();
      if (boundingClientRect.bottom <= this.getReadingViewportTop()) {
        passed.push({ target, boundingClientRect, isIntersecting: false });
      }
    }
    if (passed.length) this.handleArticleIntersections(passed);
  },

  // Observes rendered articles and removes observers for stale elements.
  observeArticles() {
    if (!this.visibilityObserver) return;

    const mounted = observationArticles(this);
    const activeIds = new Set(mounted.map(article => String(article.id)));

    for (const [articleId, element] of this.observedArticleElements.entries()) {
      if (!activeIds.has(articleId) || this.getArticleElement(Number(articleId)) !== element) {
        this.finalizeVisibleDuration(Number(articleId));
        this.visibilityObserver.unobserve(element);
        this.observedArticleElements.delete(articleId);
        this.visibleMap.delete(Number(articleId));
        this.visibleSince.delete(Number(articleId));
      }
    }

    let added = false;
    for (const article of mounted) {
      const articleId = String(article.id);
      if (this.observedArticleElements.has(articleId)) continue;

      const element = this.getArticleElement(article.id);
      if (!element) continue;

      added = true;
      this.visibilityObserver.observe(element);
      this.observedArticleElements.set(articleId, element);
    }
    // Newly observed elements already deliver their initial geometry this frame.
    if (!added && this.readingTrackingStarted) this.refreshReadingTime();
  },

  // Observes the sentinel that triggers loading the next article page.
  observeLoadMoreSentinel() {
    if (!('IntersectionObserver' in window)) return;

    const sentinel = this.getLoadMoreSentinel();
    const root = sentinel ? this.getPaginationScrollRoot() : null;
    if (sentinel === this.observedLoadMoreSentinel && root === this.loadMoreRoot) {
      // A fast jump can cross an entire newly appended page between observer
      // frames. Only rearm on a measured exit from the existing prefetch zone.
      if (!sentinel || !this.hasMore || this.loadMoreArmed || !this.loadMoreIntersecting || this.isLoading) return;
      const bottom = root ? root.getBoundingClientRect().bottom : window.innerHeight;
      if (sentinel.getBoundingClientRect().top <= bottom + ARTICLE_PREFETCH_DISTANCE) return;
      this.loadMoreArmed = true;
      this.loadMoreIntersecting = false;
    }

    this.loadMoreObserver?.disconnect();
    this.loadMoreObserver = null;
    this.observedLoadMoreSentinel = sentinel;
    this.loadMoreRoot = root;
    this.loadMoreObservationReady = false;
    if (!sentinel) return;

    const observer = new IntersectionObserver(entries => {
      // Ignore notifications queued by a layout that has already been replaced.
      if (this.loadMoreObserver !== observer) return;
      this.handleLoadMoreIntersections(entries);
    }, { root, rootMargin: `0px 0px ${ARTICLE_PREFETCH_DISTANCE}px 0px`, threshold: 0 });
    this.loadMoreObserver = observer;
    observer.observe(sentinel);
  },

  // Tracks article visibility and conditionally marks unread articles passed above the viewport.
  handleArticleIntersections(entries) {
    for (const entry of entries) {
      const articleId = Number(entry.target.id.replace('article-', ''));
      if (!Number.isFinite(articleId)) continue;

      // Intersection callbacks can outlive a row or arrive for overscan above the viewport.
      if (this.observedArticleElements && this.observedArticleElements.get(String(articleId)) !== entry.target) continue;
      if (entry.isIntersecting) {
        this.visibleMap.set(articleId, true);
        continue;
      }

      const wasVisible = this.visibleMap.get(articleId);
      this.visibleMap.set(articleId, false);
      if (this.observedArticleElements && !wasVisible) continue;
      if (wasVisible) this.finalizeVisibleDuration(articleId);

      const selection = this.selectionStore.currentSelection;
      const effectiveMarkAsReadOnScroll = this.selectionStore.effectiveMarkAsReadOnScroll
        ?? selection.markAsReadOnScroll;
      const articlePassedViewport = entry.boundingClientRect.bottom <= this.getReadingViewportTop();
      if (articlePassedViewport && allowsScrollObservation(selection.status, effectiveMarkAsReadOnScroll)) {
        this.addToPool(articleId);
      }
    }
    if (this.readingTrackingStarted) this.refreshReadingTime();
  },

  // Adds an article's current visible interval to its accumulated duration.
  finalizeVisibleDuration(articleId) {
    if (this.offlineReadingStore?.readOnly || navigator.onLine === false) { this.visibleSince.delete(articleId); return; }
    const start = this.visibleSince.get(articleId);
    if (typeof start !== 'number') return;

    const end = Math.min(performance.now(), this.lastReadingActivityAt + this.readingIdleGraceMs);
    const elapsed = Math.max(0, end - start);
    const total = (this.visibleDuration.get(articleId) || 0) + elapsed;
    this.visibleDuration.set(articleId, total);
    this.visibleSince.delete(articleId);
  },

  // Persists a passed article with bounded retries before committing it to the pool.
  async addToPool(articleId, { readerExit = false } = {}) {
    if (this.pool.has(articleId) || this.pendingSeenArticleIds.has(articleId)) return;

    // Include any visible interval still open when the Article passes.
    if (this.visibleSince.has(articleId)) {
      this.finalizeVisibleDuration(articleId);
    }

    const durations = this.persistedVisibleDuration;
    const readingWordCount = this.readingWordCounts?.get(articleId);
    const hasObservation = this.visibleDuration.has(articleId);
    const ms = this.visibleDuration.get(articleId) || 0;
    const selection = { ...this.selectionStore.currentSelection };
    // Leaving the selected Reader Article completes it independently of scroll tracking.
    const markAsReadOnScroll = readerExit || this.selectionStore.effectiveMarkAsReadOnScroll === true;

    if (this.seenPersistenceAttempts.get(articleId) >= MAX_SEEN_PERSISTENCE_ATTEMPTS) return;

    // Navigation can replace the collection before this read or its retries run.
    const article = this.articles?.find(item => String(item.id) === String(articleId));
    // An older collection may finish after a replacement containing the same Article.
    const { pendingSeenArticleIds, seenPersistenceAttempts, pool } = this;
    pendingSeenArticleIds.add(articleId);

    // Automatic viewport callbacks can arrive in one observer batch. Persist them in order so
    // grouped event updates cannot contend with each other for the same article rows.
    const sessionId = this.offlineReadingStore?.sessionId;
    const queuedPersistence = queuePassedArticle({
      articleId, article, selection, markAsReadOnScroll, readingWordCount, ms, hasObservation,
      engagement: this.readingEngagement?.get(articleId),
      durations, pool, seenPersistenceAttempts,
      previousQueue: this.seenPersistenceQueue,
      isCurrentSession: () => sessionId === this.offlineReadingStore?.sessionId,
      markArticleSeen: (...args) => this.markArticleSeen(...args)
    });
    this.seenPersistenceQueue = queuedPersistence;

    try {
      await queuedPersistence;
    } finally {
      pendingSeenArticleIds.delete(articleId);
    }
  }
};
