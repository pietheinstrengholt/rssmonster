import { retryAfterMs } from './retryAfter.js';
import { ACTION_BATCH_LIMIT, offlineDatabase } from './offlineDatabase.js';
import { withOfflineAccountLease, publishOfflineChange } from './offlineCoordination.js';
import { syncArticleActions } from '../api/articles.js';
import { validateSession } from '../api/auth.js';

const BATCH_WINDOW_MS = 600;
const SCROLL_PAUSE_MS = 150;
const MAX_BATCH_WINDOW_MS = 1500;
const batchDelay = ({ createdAt }) => {
  const elapsed = createdAt == null ? 0 : Math.max(0, Date.now() - createdAt);
  return Math.max(0, BATCH_WINDOW_MS - elapsed);
};

export const createArticleSynchronization = ({ database = offlineDatabase, send = (...args) => syncArticleActions(...args),
  validate = token => validateSession(token, { identityOnly: true }), coordinate = (account, work) => withOfflineAccountLease(account, work, database),
  publish = publishOfflineChange, random = Math.random } = {}) => {
  let session = null;
  let running = null;
  let timer = null;
  let batchTimer = null;
  let batchStartedAt = null;
  const cancelBatch = () => {
    window.clearTimeout(batchTimer);
    batchTimer = null;
    batchStartedAt = null;
  };
  let failures = 0;
  let requestedDuringRun = false;
  const current = captured => session === captured && captured.isCurrent();
  const later = delay => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { timer = null; void request().catch(() => {}); }, delay);
  };
  const backoff = attempts => Math.round(Math.min(300000, 1000 * (2 ** Math.min(attempts, 8)) * (0.5 + random())));
  const request = (force = false) => {
    cancelBatch();
    if (running) { requestedDuringRun = true; return running; }
    if (!session || navigator.onLine === false) return Promise.resolve(false);
    const captured = session;
    // New assignments and forced replay must not cancel the server's cooldown.
    if (captured.retryAt > Date.now()) {
      later(captured.retryAt - Date.now());
      return Promise.resolve(false);
    }
    window.clearTimeout(timer);
    timer = null;
    const run = async () => {
      try {
        const pending = (await database.getActions(captured.account)).filter(action => action.state !== 'failed');
        const syncState = await database.getSyncState(captured.account);
        captured.needsReconciliation ||= Boolean(syncState.needsReconciliation);
        if (!current(captured)) return false;
        if (!pending.length && !captured.needsReconciliation) return false;
        // A different tab may have persisted the cooldown while holding the lease.
        const first = pending[0];
        if (first?.errorCode === 'SYNC_THROTTLED' && first.nextAttemptAt > Date.now()) {
          captured.retryAt = first.nextAttemptAt;
          later(first.nextAttemptAt - Date.now());
          return false;
        }
        captured.onStatus('synchronizing');
        const identity = await validate(captured.token);
        if (!current(captured)) return false;
        if (!captured.account.accountKey || identity.user.id !== captured.account.userId || identity.user.accountKey !== captured.account.accountKey) {
          captured.onStatus('paused', 'Sign in to the account that owns these changes.');
          window.dispatchEvent(new Event('auth:expired'));
          return false;
        }
        const result = await coordinate(captured.account, async lease => {
          let retry = false;
          let changed = false;
          let remaining;
          while (current(captured)) {
            remaining = undefined;
            const actions = await database.dispatchActions(captured.account, lease, force);
            if (!actions.length) break;
            if (!current(captured)) return false;
            try {
              const response = await send(actions.map(({ actionId, articleId, kind, value }) => ({ actionId, articleId, kind, value })), captured.token, captured.account.accountKey);
              if (!current(captured)) return false;
              const data = response.data;
              if (!Array.isArray(data?.results) || !Array.isArray(data.articles)) throw new Error('Invalid synchronization acknowledgement.');
              if (!await database.acknowledgeActions(captured.account, lease, actions, data)) return false;
              changed = true;
              publish(captured.account, undefined, { articles: data.articles, results: data.results, sent: actions });
              const incomplete = actions.filter(action => !data.results.some(result => result.actionId === action.actionId && ['applied', 'noop', 'duplicate', 'rejected'].includes(result.outcome)));
              if (incomplete.length) {
                const delay = backoff(Math.max(...incomplete.map(action => action.attempts)));
                await database.retryActions(captured.account, lease, incomplete, Date.now() + delay, 'SYNC_RETRY');
                later(Math.max(1000, delay));
                retry = true;
                break;
              }
            } catch (error) {
              if (!current(captured)) return false;
              const delay = Math.max(backoff(Math.max(...actions.map(action => action.attempts))), retryAfterMs(error));
              const retryAt = Date.now() + delay;
              const throttled = error.response?.status === 429;
              if (throttled) captured.retryAt = retryAt;
              await database.retryActions(captured.account, lease, actions, retryAt,
                throttled ? 'SYNC_THROTTLED' : error.code || 'SYNC_NETWORK_ERROR');
              if (error.response?.status === 401 || error.response?.status === 403) throw error;
              captured.onStatus('pending', error.message);
              later(Math.max(1000, delay));
              return false;
            }
            // Reads queued during the write have already spent part (or all) of their batching window waiting.
            if (!force && actions.length < ACTION_BATCH_LIMIT && actions.every(action => action.automatic)) {
              remaining = await database.getActions(captured.account);
              const next = remaining.find(action => action.state !== 'failed');
              if (next?.automatic && !next.nextAttemptAt && batchDelay(next) === 0) continue;
              if (!requestedDuringRun || !remaining.some(action => !action.automatic && action.state !== 'failed')) break;
            }
          }
          if (!current(captured)) return false;
          remaining ??= await database.getActions(captured.account);
          // A retryable assignment still overrides the server snapshot.
          const next = remaining.find(action => action.state !== 'failed');
          if (next) {
            // A local scroll timer already follows the pause and maximum
            // deadline. A second fixed timer would split that same batch.
            const automatic = changed && next.automatic && !next.nextAttemptAt;
            if (!retry && !(automatic && batchStartedAt !== null)) {
              later(automatic ? batchDelay(next) : Math.max(1000, next.nextAttemptAt - Date.now()));
            }
            return false;
          }
          // Validation can overlap another tab draining the queue. Only the lease owner
          // can decide whether the durable count refresh is still outstanding.
          if (!changed && !(await database.getSyncState(captured.account)).needsReconciliation) {
            captured.needsReconciliation = false;
            return false;
          }
          if (!current(captured)) return false;
          captured.needsReconciliation = true;
          await captured.reconcile();
          if (!current(captured)) return false;
          captured.needsReconciliation = false;
          return database.completeSynchronization(captured.account, lease);
        });
        if (!current(captured)) return false;
        failures = 0;
        const remaining = await database.getActions(captured.account);
        // A competing snapshot download can hold the lease after the final acknowledgement.
        // Recheck the durable flag in case another tab already reconciled the counts.
        const needsCounts = !result && (await database.getSyncState(captured.account)).needsReconciliation;
        if (!current(captured)) return false;
        const needsRetry = needsCounts || remaining.some(action => action.state !== 'failed');
        if (!result && needsRetry && timer === null && batchStartedAt === null) later(2000);
        captured.onStatus(remaining.some(action => action.state === 'failed') ? 'failed' : needsRetry ? 'pending' : 'idle');
        publish(captured.account, undefined, { synchronized: result === true });
        return result;
      } catch (error) {
        if (!current(captured)) return false;
        if ([401, 403].includes(error.response?.status)) {
          captured.onStatus('paused', 'Sign in to synchronize changes.');
          window.dispatchEvent(new Event('auth:expired'));
        } else {
          captured.onStatus('pending', error.message);
          const delay = Math.max(backoff(++failures), retryAfterMs(error));
          if (error.response?.status === 429) captured.retryAt = Date.now() + delay;
          later(delay);
        }
        return false;
      }
    };
    running = run().finally(() => {
      running = null;
      if (session && (session !== captured || (requestedDuringRun && timer === null))) later(1000);
      requestedDuringRun = false;
    });
    return running;
  };
  return {
    // Give an active scroll a chance to pause before reconciling counts across tabs.
    // The deadline stays anchored to the first durable assignment, even during continuous scrolling.
    schedule(remote = false) {
      if (!session || navigator.onLine === false) return;
      if (remote) {
        // A live writer keeps broadcasting assignments. Recover after silence
        // without postponing a local batch when both tabs are reading.
        if (batchStartedAt !== null) return;
        window.clearTimeout(batchTimer);
        batchTimer = window.setTimeout(() => { void request(); }, 2000);
        return;
      }
      const now = Date.now();
      batchStartedAt ??= now;
      const elapsed = now - batchStartedAt;
      if (elapsed >= MAX_BATCH_WINDOW_MS) return;
      const delay = Math.min(MAX_BATCH_WINDOW_MS - elapsed, Math.max(BATCH_WINDOW_MS - elapsed, SCROLL_PAUSE_MS));
      window.clearTimeout(batchTimer);
      batchTimer = window.setTimeout(() => { void request(); }, delay);
    },
    start(options) { cancelBatch(); window.clearTimeout(timer); timer = null; session = { needsReconciliation: false, ...options }; failures = 0; },
    stop() { cancelBatch(); session = null; window.clearTimeout(timer); timer = null; },
    request
  };
};
export const articleSynchronization = createArticleSynchronization();
