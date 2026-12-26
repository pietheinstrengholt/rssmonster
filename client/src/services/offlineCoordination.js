import { offlineDatabase } from './offlineDatabase.js';
import { randomUUID } from '../utils/uuid.js';

export const OFFLINE_STATE_EVENT = 'offline:state-changed';
export const OFFLINE_SESSION_EVENT = 'offline:session-ended';
const channel = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('rssmonster-v3-offline') : null;
const dispatch = message => window.dispatchEvent(new CustomEvent(message.type, { detail: message }));
if (channel) channel.onmessage = event => dispatch({ ...event.data, remote: true });
export const publishOfflineChange = (account, type = OFFLINE_STATE_EVENT, details = {}, { remoteOnly = false } = {}) => {
  // Pinia accounts and component DTOs can be Vue proxies; broadcast plain data only.
  const message = JSON.parse(JSON.stringify({ type, account, ...details }));
  if (!remoteOnly) dispatch(message);
  channel?.postMessage(message);
};
export const sameOfflineAccount = (left, right) => Boolean(left && right && left.apiOrigin === right.apiOrigin && left.userId === right.userId && left.accountKey === right.accountKey);

// Both snapshot downloads and replay use the same renewable, fenced account lease.
export const withOfflineAccountLease = async (account, work, database = offlineDatabase, waitMilliseconds = 0) => {
  const owner = randomUUID();
  const deadline = Date.now() + waitMilliseconds;
  const busy = Symbol();
  const attempt = async lock => {
    if (lock === null) return busy;
    const lease = await database.acquireLease(account, owner, undefined, Boolean(lock));
    if (!lease) return busy;
    let renewing = false;
    const timer = window.setInterval(async () => {
      if (renewing) return;
      renewing = true;
      try { await database.renewLease(account, lease); } catch { /* Writes also verify the lease before committing. */ } finally { renewing = false; }
    }, 15000);
    try { return await work(lease); } finally {
      window.clearInterval(timer);
      await database.releaseLease(account, lease);
    }
  };
  // Web Locks disappear when a tab closes, even if its IndexedDB cleanup never ran.
  const name = JSON.stringify(['rssmonster', account.apiOrigin, account.userId, account.accountKey]);
  for (;;) {
    const result = navigator.locks
      ? await navigator.locks.request(name, { ifAvailable: true }, attempt)
      : await attempt();
    if (result !== busy) return result;
    if (Date.now() >= deadline) return false;
    await new Promise(resolve => window.setTimeout(resolve, 100));
  }
};
