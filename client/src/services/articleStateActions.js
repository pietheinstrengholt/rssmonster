import { offlineDatabase, actionField, actionValue, overlayPendingActions } from './offlineDatabase.js';
import { withOfflineAccountLease, publishOfflineChange } from './offlineCoordination.js';
import { randomUUID } from '../utils/uuid.js';

export const createArticleStateActions = (database = offlineDatabase, publish = publishOfflineChange) => {
  let session = null;
  return {
    setSession(account, epoch, offline = () => false) { session = { account, epoch, offline }; },
    clearSession() { session = null; },
    offline() { return session?.offline() === true; },
    available() { return Boolean(session && typeof indexedDB !== 'undefined'); },
    async hasPendingStatus() {
      const current = session;
      const actions = await database.getActions(current.account);
      return session !== current || actions.some(action => action.kind === 'set-status' && action.state !== 'failed');
    },
    async assign(articles, kind, value) {
      if (!session) throw new Error('Sign in to save article changes.');
      const current = session;
      const unique = [...new Map(articles.map(article => [Number(article.id), article])).values()];
      const actions = unique.map(article => ({ actionId: randomUUID(), articleId: Number(article.id), kind, value,
        baseValue: article[actionField(kind)] }));
      await database.enqueueActions(current.account, actions, current.epoch);
      if (session !== current) throw new Error('Your account changed before the action completed.');
      const updated = unique.map(article => ({ ...article, [actionField(kind)]: actionValue({ kind, value }) }));
      publish(current.account, undefined, { local: true, articles: updated });
      return { queued: true, data: updated.length === 1 ? updated[0] : { articles: updated } };
    },
    // Attention does not change read or saved state. It can overlap replay as long
    // as the full Article returned by the server never replaces those fields.
    async observe(work) {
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
        publish(current.account, undefined, { articles: [data] });
      }
      return { ...result, data };
    },
    async online(work, fallback) {
      if (!session || typeof indexedDB === 'undefined') return work();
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
        publish(current.account, undefined, { articles });
        return result;
      }, database, 10000);
      if (response === false) throw new Error('Article synchronization is busy. Please try again.');
      return response;
    },
    async overlay(articles) {
      if (!session || typeof indexedDB === 'undefined') return articles;
      const current = session;
      const actions = await database.getActions(current.account);
      if (session !== current) throw new Error('The article account changed.');
      return overlayPendingActions(articles, actions);
    }
  };
};
export const articleStateActions = createArticleStateActions();
