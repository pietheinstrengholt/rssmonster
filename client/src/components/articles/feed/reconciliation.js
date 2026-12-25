import { articleStateActions } from '../../../services/articleStateActions.js';
import { actionField, mergeArticlePatch, overlayPendingActions } from '../../../services/offlineDatabase.js';
import { sameOfflineAccount } from '../../../services/offlineCoordination.js';
import { notifyActionError } from '../../../services/actionNotifications.js';
import { diagnosticError, recordOfflineDiagnostic } from '../../../services/actionErrorDiagnostics.js';

// A downloaded snapshot takes precedence over the original action values.
export function restoreDiscardedChanges(articles, cached, discarded = []) {
  const stored = new Map(cached.map(article => [String(article.id), article]));
  const bases = new Map();
  for (const action of discarded) {
    if (action.baseValue === undefined) continue;
    const id = String(action.articleId);
    bases.set(id, { ...bases.get(id), [actionField(action.kind)]: action.baseValue });
  }
  return articles.map(article => {
    const id = String(article.id);
    const snapshot = stored.get(id);
    if (snapshot) return { ...article, status: snapshot.status, savedInd: snapshot.savedInd };
    return bases.has(id) ? { ...article, ...bases.get(id) } : article;
  });
}

// Return only changed collection fields. Pending local actions win over server patches.
export function reconcileArticleChanges({ articles, container }, records, { sent = [], results = [] }, pending) {
  const failed = new Set(results.filter(result => result.errorCode === 'ARTICLE_UNAVAILABLE').map(result => result.actionId));
  const unavailable = new Set(sent.filter(action => failed.has(action.actionId)).map(action => String(action.articleId)));
  const retained = unavailable.size ? articles.filter(article => !unavailable.has(String(article.id))) : articles;
  const merged = retained.map(article => mergeArticlePatch(article, records.get(String(article.id))));
  const updated = pending.length ? overlayPendingActions(merged, pending) : merged;
  const changes = {};
  if (updated.length !== articles.length || updated.some((article, i) => article !== articles[i])) changes.articles = updated;
  if (unavailable.size) changes.container = container.filter(id => !unavailable.has(String(id)));
  return changes;
}

export const articleFeedReconciliationMethods = {
  async reconcileOfflineState(event) {
    if (!sameOfflineAccount(event.detail?.account, this.offlineReadingStore.account)) return;
    // Authoritative click counts are independent of read/save overlays and row lifetime.
    if (event.detail.openedOriginal) {
      this.updateOpenedOriginalInd(event.detail.openedOriginal);
      return;
    }
    if (event.detail.foldersChanged || (event.detail.countsChanged && !event.detail.articles)) return;
    if (!event.detail.articles && !event.detail.sent && !event.detail.discarded) return;
    // The initiating control owns its optimistic count delta. Broadcast/replay patches never repeat it.
    if (event.detail.local && !event.detail.remote) return;
    const deferred = document.visibilityState !== 'visible';
    this.pendingOfflineChanges.push({ event, requestId: this.activeRequestId, sessionId: this.offlineReadingStore.sessionId,
      queuedAt: performance.now(), attempts: 0, deferred });
    if (deferred) recordOfflineDiagnostic('reconciliation-queued-hidden', { queueLength: this.pendingOfflineChanges.length });
    await this.flushOfflineChanges();
  },
  async flushOfflineChanges() {
    if (this.reconcilingOfflineChanges || document.visibilityState !== 'visible') return;
    this.reconcilingOfflineChanges = true;
    try {
      // Reconcile in notification order so an older overlay cannot overwrite a newer patch.
      while (this.pendingOfflineChanges.length && document.visibilityState === 'visible') {
        const change = this.pendingOfflineChanges.shift();
        if (change.requestId !== this.activeRequestId || change.sessionId !== this.offlineReadingStore.sessionId) {
          recordOfflineDiagnostic('reconciliation-stale', { requestChanged: change.requestId !== this.activeRequestId,
            sessionChanged: change.sessionId !== this.offlineReadingStore.sessionId });
          continue;
        }
        await this.applyOfflineChange(change);
      }
    } finally {
      this.reconcilingOfflineChanges = false;
    }
  },
  async applyOfflineChange(change) {
    const { event, requestId, sessionId } = change;
    const started = performance.now();
    const visibilityAtStart = document.visibilityState;
    change.attempts++;
    const timing = { attempt: change.attempts, deferred: change.deferred, queueWaitMs: Math.round(started - change.queuedAt) };
    recordOfflineDiagnostic('reconciliation-started', { ...timing, queueLength: this.pendingOfflineChanges.length });
    const records = new Map((event.detail.articles || []).map(article => [String(article.id), article]));
    try {
      // Observations carry only firstSeen and attentionBucket. Pending read/save
      // actions cannot override them, so no IndexedDB overlay is needed.
      if (event.detail.firstSeenChanged !== undefined) {
        for (const article of records.values()) this.updateArticleStatusLocal(article);
        return;
      }
      const current = () => requestId === this.activeRequestId && sessionId === this.offlineReadingStore.sessionId;
      if (event.detail.discarded) {
        const cached = await this.offlineReadingStore.loadSnapshot();
        if (!cached || !current()) return;
        this.articles = restoreDiscardedChanges(this.articles, cached, event.detail.discardedActions);
      } else {
        const pending = await articleStateActions.pendingActions();
        if (!current()) return;
        // A page may have arrived during the IndexedDB read. Patch the live list synchronously.
        const { articles, container } = this;
        Object.assign(this, reconcileArticleChanges({ articles, container }, records, event.detail, pending));
      }
      recordOfflineDiagnostic('reconciliation-complete', { ...timing, elapsedMs: Math.round(performance.now() - started) });
    } catch (error) {
      recordOfflineDiagnostic('reconciliation-failed', { ...timing, elapsedMs: Math.round(performance.now() - started),
        visibilityAtStart, error: diagnosticError(error) });
      if (requestId !== this.activeRequestId || sessionId !== this.offlineReadingStore.sessionId) return;
      // A read already in progress can be aborted when iOS suspends the page.
      // Retain its server patch and retry only when the page becomes visible again.
      if (document.visibilityState !== 'visible') {
        change.deferred = true;
        this.pendingOfflineChanges.unshift(change);
        return;
      }
      if (event.detail.discarded) return;
      notifyActionError('Could not reconcile local article changes.', error, undefined, {
        operation: 'reconcile-local-article-changes',
        articleCount: this.articles.length,
        receivedArticleCount: records.size,
        remote: Boolean(event.detail.remote),
        local: Boolean(event.detail.local),
        readOnly: this.offlineReadingStore.readOnly,
        viewMode: this.selectionStore.currentSelection.viewMode,
        requestChanged: requestId !== this.activeRequestId,
        ...timing,
        elapsedMs: Math.round(performance.now() - started),
        visibilityAtStart,
        pendingChanges: this.pendingOfflineChanges.length
      });
    }
  }
};
