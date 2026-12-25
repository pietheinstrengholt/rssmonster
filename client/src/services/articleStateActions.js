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
    setSession(account, epoch, offline = () => false) { session = { account, epoch, offline }; },
    clearSession() { session = null; },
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
      publish(current.account, undefined, { local: true, automatic, articles: updated });
      return { queued: true, data: updated.length === 1 ? updated[0] : { articles: updated } };
    },
    // Attention does not change read or saved state. It can overlap replay as long
    // as the full Article returned by the server never replaces those fields.
    async observe(work, previousFirstSeen) {
      const current = session;
      const cached = current && typeof indexedDB !== 'undefined';
      if (cached) {
        const state = await database.getSyncState(current.account);
        if (session !== current || state.epoch !== current.epoch) throw new Error('The article account changed.');
      }
      const result = await work();
      if (session !== current) throw new Error('The article account changed.');
      const { id, firstSeen, attentionBucket } = result.data;
      const data = { id, firstSeen, attentionBucket };
      if (cached) {
        const applied = await database.reconcileArticles(current.account, current.epoch, [data]);
        if (!applied || session !== current) throw new Error('The article account changed.');
      }
      const firstSeenChanged = !previousFirstSeen && Boolean(firstSeen);
      if (current && (cached || firstSeenChanged)) {
        publish(current.account, undefined, { articles: [data], firstSeenChanged });
      }
      return { ...result, data };
    },
    // These server-only changes affect counts without assigning a read or saved state.
    async changeMembership(work) {
      const current = session;
      const response = await work();
      if (current !== session) throw new Error('The article account changed.');
      if (current) publish(current.account, undefined, { countsChanged: true });
      return response;
    },
    async online(work, fallback) {
      if (!session || typeof indexedDB === 'undefined') return this.changeMembership(work);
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
        publish(current.account, undefined, { articles, countsChanged: true });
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
