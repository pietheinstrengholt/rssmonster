import { useAuthStore } from './auth.js';
import { useOfflineReadingStore } from './offlineReading.js';
import { useOverviewStore } from './overview.js';
import { setOfflineReadOnly } from '../api/client.js';
import { validateSession } from '../api/auth.js';
import { articleStateActions } from '../services/articleStateActions.js';
import { articleSynchronization } from '../services/articleSynchronization.js';
import { offlineReading, offlineAccount } from '../services/offlineReading.js';
import { offlineDatabase } from '../services/offlineDatabase.js';
import { OFFLINE_STATE_EVENT, publishOfflineChange, sameOfflineAccount } from '../services/offlineCoordination.js';
import { tokenizeSmartFolderQuery } from '../services/smartFolderPresentation.js';

// Replacing an account invalidates the previous generation inside setSession.
// Capture the new generation before waiting for the reading account.
export async function activateSession(auth, session) {
  auth.setSession(session);
  const requestId = auth.sessionRequestId;
  await initializeReading(auth, session.offline);
  return auth.isSessionRequestCurrent(requestId);
}

export async function initializeReading(auth, readOnly = false) {
  const offline = useOfflineReadingStore();
  const { token, userId } = auth;
  const sessionId = ++offline.sessionId;
  const account = offlineAccount(userId, auth.accountKey);
  offline.sessionEpoch = null;
  offline.account = account;
  offline.setReadOnly(readOnly);
  const isCurrent = () => offline.sessionId === sessionId && auth.token === token && auth.userId === userId;
  try {
    if (typeof indexedDB === 'undefined') {
      articleStateActions.setSession(account, 0, () => offline.readOnly);
      const profile = await offlineReading.getProfile(account);
      if (offline.sessionId === sessionId) offline.profile = profile;
      return;
    }
    const state = await offline.refreshSynchronizationState();
    if (!isCurrent()) return;
    offline.sessionEpoch = state.epoch;
    articleStateActions.setSession(account, state.epoch, () => offline.readOnly);
    const overview = useOverviewStore();
    articleSynchronization.start({
      account, token, isCurrent,
      onStatus(status, error = '') {
        if (!isCurrent()) return;
        offline.syncStatus = status;
        offline.syncError = error;
      },
      async reconcile() {
        // Replay validated the account. Allow authoritative reads while retaining the offline collection.
        if (!isCurrent()) return;
        setOfflineReadOnly(false);
        try {
          const results = await Promise.all([
            overview.fetchOverviewCounts({ forceUpdate: true, checkArrivals: false, reconciling: true }),
            overview.fetchSmartFolderCounts({ reconciling: true })
          ]);
          if (results.includes(false)) throw new Error('Changes were accepted, but counts could not be refreshed.');
        } finally {
          if (isCurrent()) setOfflineReadOnly(offline.readOnly);
        }
      }
    });
    if (token && navigator.onLine !== false && (offline.pendingCount || state.needsReconciliation)) {
      void offline.synchronize();
    }
  } catch (error) {
    if (offline.sessionId === sessionId) offline.error = error.message;
  }
}

// Reconnect only the same authenticated account. A recovery cannot replace a login.
export async function validateRecovery(auth, isCurrent, retryNetwork = true) {
  try {
    const { user } = await validateSession(auth.token, { identityOnly: true });
    if (!isCurrent()) return false;
    if (user.id !== auth.userId || user.accountKey !== auth.accountKey) {
      window.dispatchEvent(new Event('auth:expired'));
      return false;
    }
    auth.setSession({ token: auth.token, role: user.role, userId: user.id, accountKey: user.accountKey });
    return true;
  } catch (error) {
    if (!isCurrent()) return false;
    // The browser can report online just before the first request can reach the API.
    // Replay has its own backoff, but it cannot start until this identity check succeeds.
    if (retryNetwork && error.code === 'ERR_NETWORK' && navigator.onLine) {
      await new Promise(resolve => setTimeout(resolve, 500));
      if (!isCurrent() || !navigator.onLine) return false;
      return validateRecovery(auth, isCurrent, false);
    }
    if ([401, 403].includes(error.response?.status)) window.dispatchEvent(new Event('auth:expired'));
    throw error;
  }
}

export async function discardPendingChanges() {
  const offline = useOfflineReadingStore();
  const auth = useAuthStore();
  const { sessionId, account, readOnly } = offline;
  articleSynchronization.stop();
  articleStateActions.clearSession();
  let discardedActions;
  try {
    discardedActions = await offlineDatabase.discardActions(account);
  } finally {
    // Restore controls even if the discard transaction rolled back.
    if (offline.sessionId === sessionId) await initializeReading(auth, readOnly);
  }
  if (offline.sessionId !== sessionId + 1 || !sameOfflineAccount(account, offline.account)) return;
  publishOfflineChange(account, OFFLINE_STATE_EVENT, { discarded: true, discardedActions });
}

export function handleReadingChange(offline, event) {
  if (!sameOfflineAccount(event.detail?.account, offline.account)) return false;
  const overview = useOverviewStore();
  if (event.detail.foldersChanged) {
    if (event.detail.remote) return overview.fetchSmartFolders().catch(() => false);
    return;
  }
  if (event.detail.firstSeenChanged) {
    const dependsOnSeen = overview.smartFolders.some(folder =>
      tokenizeSmartFolderQuery(folder.query).some(token => /^(seen:(true|false)|firstSeen:\d+[hd])[.;]*$/i.test(token))
    );
    if (dependsOnSeen) overview.scheduleSmartFolderCountsRefresh();
  }
  // Observations carry no queue or profile changes.
  if (event.detail.firstSeenChanged !== undefined) return;
  if (event.detail.countsChanged) {
    overview.scheduleMembershipRefresh();
    if (!event.detail.articles) return;
  }
  if (event.detail.discarded && event.detail.remote) return initializeReading(useAuthStore(), offline.readOnly);
  const sessionId = offline.sessionId;
  void offline.refreshSynchronizationState().catch(error => {
    if (offline.sessionId === sessionId) offline.syncError = error.message;
  });
  // Peers can miss the server event while the writer waits for its own counts.
  if (event.detail.sent?.some(action => event.detail.remote || action.automatic)) overview.scheduleCountProgress();
  if (event.detail.synchronized) overview.cancelCountProgress();
  if (event.detail.remote && event.detail.synchronized) {
    // The writer already batched these reads. Coalesce only same-turn notices.
    overview.scheduleMembershipRefresh({ checkArrivals: false, delay: 0 });
  }
  if (event.detail.local) {
    // The originating tab leads replay. Peers can take over if it closes.
    if (event.detail.automatic || event.detail.remote) articleSynchronization.schedule(event.detail.remote);
    else void offline.synchronize();
  }
}
