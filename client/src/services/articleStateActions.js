import { retryAfterMs } from './retryAfter.js';
import { shallowReactive } from 'vue';
import { offlineDatabase, actionField, actionValue, overlayPendingActions } from './offlineDatabase.js';
import { withOfflineAccountLease, publishOfflineChange } from './offlineCoordination.js';
import { randomUUID } from '../utils/uuid.js';

const hasDuplicates = articles => articles.some(article => article.duplicateOfArticleId != null);
const articlesFor = (ids, articles = []) => {
  const byId = new Map();
  for (const article of articles) {
    const key = String(article.id);
    if (!byId.has(key)) byId.set(key, article);
  }
  return ids.map(id => byId.get(String(id)) || { id });
};

export const createArticleStateActions = (database = offlineDatabase, publish = publishOfflineChange) => {
  let session = null;
  const opening = shallowReactive(new Map());
  // Observations are best-effort, unlike durable read assignments. Limit the
  // backlog during a long rate window and never retain it across sessions.
  const maxObservations = 500;
  let batch = null;
  const clearBatch = () => {
    clearTimeout(batch?.timer);
    batch = null;
  };
  // Online duplicates, Event expansion and observations need server resolution.
  const canQueue = (articles, requiresServer = false) => actions.available() && (
    navigator.onLine === false || actions.offline() || (!requiresServer && !hasDuplicates(articles))
  );

  const assignMany = async (articles, kind, value) => {
    const response = await actions.assign(articles, kind, value);
    return { ...response, data: { articles: response.data.articles || [response.data] } };
  };

  // A transient failure can preserve explicit read intent, but cannot resolve a duplicate.
  const readFallback = (articles, bulk) => error => {
    const transient = ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(error.code) || error.response?.status >= 500;
    if (!transient || !actions.available() || hasDuplicates(articles)) throw error;
    return bulk ? assignMany(articles, 'set-status', 'read') : actions.assign(articles, 'set-status', 'read');
  };

  const actions = {
    markSeen(article, payload, send, automatic = false) {
      if (payload.markRead === false) return actions.observe(send, article.firstSeen);
      if (!payload.markRead) return actions.online(send);
      const requiresServer = payload.recordObservation !== false || payload.grouping === 'event';
      if (canQueue([article], requiresServer)) return actions.assign([article], 'set-status', 'read', automatic);
      return actions.online(send, readFallback([article], false));
    },
    markUnread(article, send) {
      return canQueue([article]) ? actions.assign([article], 'set-status', 'unread') : actions.online(send);
    },
    setSaved(article, saved, send) {
      return canQueue([article]) ? actions.assign([article], 'set-saved', saved) : actions.online(send);
    },
    setManySaved(ids, articles = [], saved, send) {
      if (!canQueue(articles)) return actions.online(send);
      return assignMany(articlesFor(ids, articles), 'set-saved', saved);
    },
    markManyRead(ids, articles = [], grouping, send) {
      const targets = articlesFor(ids, articles);
      if (canQueue(articles, grouping === 'event')) return assignMany(targets, 'set-status', 'read');
      return actions.online(send, readFallback(targets, true));
    },
    setSession(account, epoch, offline = () => false) { clearBatch(); opening.clear(); session = { account, epoch, offline }; },
    clearSession() { clearBatch(); opening.clear(); session = null; },
    offline() { return session?.offline() === true; },
    available() { return Boolean(session && typeof indexedDB !== 'undefined'); },
    async hasPendingStatus() {
      const current = session;
      const actions = await database.getActions(current.account);
      return session !== current || actions.some(action => action.kind === 'set-status' && action.state !== 'failed');
    },
    async assign(articles, kind, value, automatic = false) {
      if (!session) throw new Error('Sign in to save article changes.');
      const current = session;
      const unique = [...new Map(articles.map(article => [Number(article.id), article])).values()];
      const actions = unique.map(article => ({ actionId: randomUUID(), articleId: Number(article.id), kind, value, ...(automatic ? { automatic } : {}),
        baseValue: article[actionField(kind)] }));
      await database.enqueueActions(current.account, actions, current.epoch);
      if (session !== current) throw new Error('Your account changed before the action completed.');
      const updated = unique.map(article => ({ ...article, [actionField(kind)]: actionValue({ kind, value }) }));
      // Automatic reads change only status. Keep Article bodies and stale saved state out of peer patches.
      const patches = automatic && kind === 'set-status' ? updated.map(({ id, status }) => ({ id, status })) : updated;
      publish(current.account, undefined, { local: true, automatic, articles: patches });
      return { queued: true, data: updated.length === 1 ? updated[0] : { articles: updated } };
    },
    // Reading observations never block ordered read assignments. Keep a fixed
    // deadline from the first observation, even under continuous scrolling.
    queueObservation(observation, send) {
      if (!session) return false;
      batch ??= { rows: new Map(), send, attempts: 0, retryAt: 0, timer: setTimeout(() => void actions.flushObservations(), 2000) };
      const previous = batch.rows.get(observation.articleId);
      if (!previous || previous.visibleSeconds < observation.visibleSeconds) {
        // Preserve unsent engagement only for the same displayed text length.
        const retainEngagement = !batch.sending && previous?.engagedSeconds > 0 &&
          observation.engagedSeconds === undefined && previous.readingWordCount === observation.readingWordCount;
        batch.rows.set(observation.articleId, retainEngagement
          ? { ...observation, engagedSeconds: previous.engagedSeconds } : observation);
      }
      if (batch.rows.size > maxObservations) batch.rows.delete(batch.rows.keys().next().value);
      if (batch.rows.size >= 25) void actions.flushObservations();
      return true;
    },
    async flushObservations() {
      if (!batch || batch.sending || batch.retryAt > Date.now()) return;
      const pending = batch;
      clearTimeout(pending.timer);
      pending.sending = true;
      const rows = [...pending.rows.values()].slice(0, 25);
      let delay = 0;
      try {
        await actions.observe(() => pending.send(rows), null, true);
      } catch (error) {
        if (batch !== pending) return;
        const status = error.response?.status;
        const transient = status === 429 || !(status >= 400 && status < 500);
        if (transient && ++pending.attempts < 3) {
          delay = Math.max(status === 429 ? 2000 : 200 * pending.attempts, retryAfterMs(error));
        } else {
          console.error('Failed to save reading observations', error);
        }
      }
      if (batch !== pending) return;
      pending.sending = false;
      if (!delay) {
        pending.attempts = 0;
        for (const row of rows) {
          if (pending.rows.get(row.articleId) === row) pending.rows.delete(row.articleId);
        }
      }
      if (!pending.rows.size) return clearBatch();
      pending.retryAt = Date.now() + delay;
      pending.timer = setTimeout(() => void actions.flushObservations(), delay || (pending.rows.size >= 25 ? 0 : 2000));
    },
    // Attention can overlap replay. Only observation fields may reach the local cache.
    async observe(work, previousFirstSeen, multiple = false) {
      const current = session;
      const cached = current && typeof indexedDB !== 'undefined';
      if (cached) {
        const state = await database.getSyncState(current.account);
        if (session !== current || state.epoch !== current.epoch) throw new Error('The article account changed.');
      }
      const result = await work();
      if (session !== current) throw new Error('The article account changed.');
      const articles = (multiple ? result.data.articles : [result.data])
        .map(({ id, firstSeen, attentionBucket }) => ({ id, firstSeen, attentionBucket }));
      if (cached) {
        const applied = await database.reconcileArticles(current.account, current.epoch, articles);
        if (!applied || session !== current) throw new Error('The article account changed.');
      }
      const firstSeenChanged = !previousFirstSeen && articles.some(article => Boolean(article.firstSeen));
      if (current && (cached || firstSeenChanged)) {
        publish(current.account, undefined, { articles, firstSeenChanged });
      }
      return { ...result, data: multiple ? { articles } : articles[0] };
    },
    // Clicks increment, while explicit toggles assign. Preserve their order even
    // when a row unmounts or a bulk operation overlaps a single Article.
    isOpeningOriginal(id) { return opening.has(String(id)); },
    async openOriginal(ids, send) {
      const current = session;
      if (!current) return actions.changeMembership(send);
      const keys = ids.map(String);
      const pending = keys.map(key => opening.get(key)).filter(Boolean);
      const run = async () => {
        if (pending.length) await Promise.allSettled(pending);
        if (current !== session) throw new Error('The article account changed.');
        const response = await send();
        if (current !== session) throw new Error('The article account changed.');
        const data = response.data;
        const openedOriginal = data.articles ?? [{ id: ids[0], openedOriginalCount: data.openedOriginalCount }];
        publish(current.account, undefined, { countsChanged: true, openedOriginal });
        return response;
      };
      const request = run();
      for (const key of keys) opening.set(key, request);
      try {
        return await request;
      } finally {
        for (const key of keys) {
          if (opening.get(key) === request) opening.delete(key);
        }
      }
    },
    // These server-only changes affect counts without assigning a read or saved state.
    async changeMembership(work, changes = {}) {
      const current = session;
      const response = await work();
      if (current !== session) throw new Error('The article account changed.');
      if (current) publish(current.account, undefined, { countsChanged: true, ...changes });
      return response;
    },
    async online(work, fallback, changes = {}) {
      if (!session || typeof indexedDB === 'undefined') return this.changeMembership(work, changes);
      const current = session;
      const response = await withOfflineAccountLease(current.account, async lease => {
        if (session !== current || lease.epoch !== current.epoch) throw new Error('The article account changed.');
        let result;
        try { result = await work(); } catch (error) {
          if (session !== current) throw new Error('The article account changed.');
          if (fallback) return fallback(error);
          throw error;
        }
        if (session !== current) throw new Error('The article account changed.');
        const data = result.data;
        const articles = Array.isArray(data) ? data : [data, ...(data?.articles || []), ...(data?.readArticles || [])].filter(article => article?.id);
        const applied = await database.reconcileArticles(current.account, current.epoch, articles);
        if (!applied || session !== current) throw new Error('The article account changed.');
        publish(current.account, undefined, { articles, countsChanged: true, ...changes });
        return result;
      }, database, 10000);
      if (response === false) throw new Error('Article synchronization is busy. Please try again.');
      return response;
    },
    async pendingActions() {
      if (!actions.available()) return [];
      const current = session;
      const pending = await database.getActions(current.account);
      if (session !== current) throw new Error('The article account changed.');
      return pending;
    },
    async overlay(articles) {
      const pending = await actions.pendingActions();
      return pending.length ? overlayPendingActions(articles, pending) : articles;
    }
  };
  return actions;
};
export const articleStateActions = createArticleStateActions();
