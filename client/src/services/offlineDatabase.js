import { diagnosticError, recordOfflineDiagnostic, rememberStorageFailure } from './actionErrorDiagnostics.js';

export const OFFLINE_DATABASE_NAME = 'rssmonster-v3-offline';
export const OFFLINE_DATABASE_VERSION = 1;
export const ACTION_BATCH_LIMIT = 50;

// Version 1 keeps identity, configuration and generations separate from credentials.
export const upgradeOfflineDatabase = (database, oldVersion) => {
  if (oldVersion < 1) {
    database.createObjectStore('profiles', { keyPath: ['apiOrigin', 'userId', 'accountKey'] });
    const articles = database.createObjectStore('articles', {
      keyPath: ['apiOrigin', 'userId', 'accountKey', 'generation', 'articleId']
    });
    articles.createIndex('account', ['apiOrigin', 'userId', 'accountKey']);
    articles.createIndex('publication', ['apiOrigin', 'userId', 'accountKey', 'generation', 'publicationDate', 'articleId']);
    const actions = database.createObjectStore('pendingActions', { keyPath: 'localSequence', autoIncrement: true });
    actions.createIndex('account', ['apiOrigin', 'userId', 'accountKey']);
    actions.createIndex('accountOrder', ['apiOrigin', 'userId', 'accountKey', 'localSequence']);
    actions.createIndex('accountAction', ['apiOrigin', 'userId', 'accountKey', 'actionId'], { unique: true });
    actions.createIndex('accountField', ['apiOrigin', 'userId', 'accountKey', 'articleId', 'kind']);
    database.createObjectStore('syncAccounts', { keyPath: ['apiOrigin', 'userId', 'accountKey'] });
  }
};

export const openOfflineDatabase = () => new Promise((resolve, reject) => {
  let blocked = false;
  const request = indexedDB.open(OFFLINE_DATABASE_NAME, OFFLINE_DATABASE_VERSION);
  request.onupgradeneeded = event => upgradeOfflineDatabase(request.result, event.oldVersion);
  request.onerror = () => reject(request.error);
  request.onblocked = () => { blocked = true; reject(new Error('Offline storage is open in another tab. Close it and retry.')); };
  request.onsuccess = () => {
    if (blocked) { request.result.close(); return; }
    request.result.onversionchange = () => request.result.close();
    resolve(request.result);
  };
});

const accountKey = account => [account.apiOrigin, account.userId, account.accountKey];

// Consecutive scroll writes, overlays and replay use separate transactions.
// Keep one idle connection briefly so each step need not reopen IndexedDB.
let idleConnection;
const releaseConnection = database => {
  if (idleConnection) {
    database.close();
    return;
  }
  const close = () => {
    if (idleConnection?.database !== database) return;
    clearTimeout(idleConnection.timer);
    idleConnection = null;
    database.close();
  };
  database.onversionchange = database.onclose = close;
  idleConnection = { database, close, factory: indexedDB, timer: setTimeout(close, 1000) };
};

const takeConnection = () => {
  if (idleConnection && idleConnection.factory !== indexedDB) idleConnection.close();
  if (!idleConnection) return openOfflineDatabase();
  const { database, timer } = idleConnection;
  clearTimeout(timer);
  idleConnection = null;
  return database;
};

// Queue requests inside the transaction; resolve only once persistence has completed.
const runTransaction = async (mode, queue, diagnostic) => {
  const opening = performance.now();
  const database = await takeConnection();
  let closed = false;
  database.onversionchange = database.onclose = () => {
    closed = true;
    database.close();
  };
  try {
    diagnostic.openElapsedMs = Math.round(performance.now() - opening);
    diagnostic.databaseVersion = database.version;
    diagnostic.phase = 'create-transaction';
    diagnostic.visibilityAtTransactionStart = document.visibilityState;
    return await new Promise((resolve, reject) => {
      const tx = database.transaction(['profiles', 'articles', 'pendingActions', 'syncAccounts'], mode);
      diagnostic.phase = 'requests';
      let result;
      tx.oncomplete = () => { diagnostic.phase = 'complete'; resolve(result); };
      tx.onabort = () => {
        diagnostic.phase = 'abort';
        diagnostic.transactionError = diagnosticError(tx.error);
        reject(tx.error || new Error('Offline storage transaction aborted.'));
      };
      tx.onerror = event => {
        // Request errors bubble before abort; Safari may subsequently leave tx.error empty.
        // Preserve the first failure before cancelled sibling requests report AbortError.
        if (diagnostic.requestError) return;
        diagnostic.requestError = diagnosticError(event.target?.error);
        const source = event.target?.source;
        diagnostic.requestStore = source?.objectStore?.name || source?.name;
        diagnostic.requestIndex = source?.objectStore ? source.name : undefined;
      };
      try {
        queue(tx, value => { result = value; });
      } catch (error) {
        diagnostic.explicitAbort = true;
        tx.abort();
        reject(error);
      }
    });
  } finally {
    if (!closed) {
      if (diagnostic.phase === 'complete') releaseConnection(database);
      else database.close();
    }
  }
};

const transaction = async (mode, queue, operation) => {
  const attempts = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const started = performance.now();
    const diagnostic = { operation, mode, attempt, phase: 'open', startedAt: new Date().toISOString(),
      visibilityAtStart: document.visibilityState, requestError: null };
    attempts.push(diagnostic);
    try {
      const result = await runTransaction(mode, queue, diagnostic);
      if (attempt > 1) recordOfflineDiagnostic('storage-recovered', { operation, mode, attempt });
      return result;
    } catch (error) {
      Object.assign(diagnostic, { elapsedMs: Math.round(performance.now() - started),
        failedAt: new Date().toISOString(), visibilityAtFailure: document.visibilityState, error: diagnosticError(error) });
      recordOfflineDiagnostic('storage-failed', { ...diagnostic });
      // WebKit can lose its backing transaction when an iOS page is suspended.
      // Retry reads once on a fresh connection; never replay writes or hide a persistent failure.
      if (attempt === 1 && mode === 'readonly' && error?.name === 'UnknownError' &&
        /without an in-progress transaction|connection to indexed database server lost/i.test(error.message)) {
        recordOfflineDiagnostic('storage-retry', { operation, mode, attempt: attempt + 1 });
        continue;
      }
      rememberStorageFailure(error, attempts);
      throw error;
    }
  }
};

const deleteArticles = (tx, account, keepGeneration = null) => {
  const request = tx.objectStore('articles').index('account').openCursor(IDBKeyRange.only(accountKey(account)));
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    if (cursor.value.generation !== keepGeneration) cursor.delete();
    cursor.continue();
  };
};

// Seen responses contain partial Event metadata; retain omitted fields only for the same Event.
export const mergeArticlePatch = (article, patch) => {
  if (!patch) return article;
  const updated = { ...article, ...patch, feed: { ...article.feed, ...patch?.feed } };
  if (patch?.event && patch.event.id === article.event?.id) {
    updated.event = { ...article.event, ...patch.event };
  }
  return updated;
};

export const actionField = kind => kind === 'set-status' ? 'status' : 'savedInd';
export const actionValue = action => action.kind === 'set-saved' ? Number(action.value) : action.value;
const pendingChanges = actions => {
  const changes = new Map();
  for (const action of actions) {
    if (action.state === 'failed') continue;
    const id = String(action.articleId);
    changes.set(id, { ...changes.get(id), [actionField(action.kind)]: actionValue(action) });
  }
  return changes;
};
export const overlayPendingActions = (articles, actions) => {
  const changes = pendingChanges(actions);
  return articles.map(article => {
    const patch = changes.get(String(article.id));
    if (!patch || Object.keys(patch).every(key => article[key] === patch[key])) return article;
    return { ...article, ...patch };
  });
};
const accountActions = (tx, account) => tx.objectStore('pendingActions').index('account').getAll(IDBKeyRange.only(accountKey(account)));
const accountState = (tx, account) => tx.objectStore('syncAccounts').get(accountKey(account));
const articleChanges = (articles, pending) => {
  const overlay = pendingChanges(pending);
  return new Map(articles.map(({ id, ...patch }) => [String(id), { ...patch, ...overlay.get(String(id)) }]));
};

const sameValue = (left, right) => Object.is(left, right) || (
  left && right && typeof left === 'object' && typeof right === 'object' &&
  JSON.stringify(left) === JSON.stringify(right)
);

// IndexedDB distinguishes numeric keys from IDs stored as strings.
const readCachedArticle = (store, prefix, id, apply) => {
  const read = key => {
    const lookup = store.get([...prefix, key]);
    lookup.onsuccess = () => {
      if (lookup.result) apply(lookup.result);
      else if (key !== id) read(id);
    };
  };
  const numericId = Number(id);
  read(Number.isSafeInteger(numericId) && String(numericId) === id ? numericId : id);
};

const updateCachedArticle = (store, row, patch) => {
  const article = mergeArticlePatch(row.article, patch);
  if (Object.keys(patch).some(field => !sameValue(row.article[field], article[field]))) {
    store.put({ ...row, article });
  }
};

// Patch both the visible and staging snapshots inside the caller's transaction.
const patchArticles = (tx, account, changes, unavailable = new Set()) => {
  if (!changes.size && !unavailable.size) return;
  const profiles = tx.objectStore('profiles');
  const store = tx.objectStore('articles');
  const request = profiles.get(accountKey(account));
  request.onsuccess = () => {
    const profile = request.result;
    if (!profile) return;
    const ids = new Set([...changes.keys(), ...unavailable]);
    for (const generation of [profile.activeGeneration, profile.pendingGeneration]) {
      if (!generation) continue;
      const prefix = [...accountKey(account), generation];
      for (const id of ids) {
        readCachedArticle(store, prefix, id, row => {
          if (!unavailable.has(id)) return updateCachedArticle(store, row, changes.get(id));
          store.delete([...prefix, row.articleId]);
          if (generation === profile.activeGeneration) {
            profile.preparedArticleCount = Math.max(0, profile.preparedArticleCount - 1);
            profiles.put(profile);
          }
        });
      }
    }
  };
};
const ownsLease = (state, lease) => state?.epoch === lease.epoch && state.leaseOwner === lease.owner && state.leaseUntil > Date.now();

export const offlineDatabase = {
  getProfile: account => transaction('readonly', (tx, done) => {
    const request = tx.objectStore('profiles').get(accountKey(account));
    request.onsuccess = () => done(request.result || null);
  }, 'getProfile'),
  updateProfile: (account, changes) => transaction('readwrite', (tx, done) => {
    const profiles = tx.objectStore('profiles');
    const request = profiles.get(accountKey(account));
    request.onsuccess = () => {
      const profile = { enabled: false, articleLimit: 100, status: 'disabled', activeGeneration: null,
        lastRefresh: null, preparedArticleCount: 0, ...request.result, ...account, ...changes, updatedAt: Date.now() };
      profiles.put(profile);
      done(profile);
    };
  }, 'updateProfile'),
  beginGeneration: (account, expected, generation) => transaction('readwrite', (tx, done) => {
    const profiles = tx.objectStore('profiles');
    const request = profiles.get(accountKey(account));
    request.onsuccess = () => {
      const profile = request.result;
      if (!profile?.enabled || profile.updatedAt !== expected.updatedAt || profile.pendingGeneration !== expected.pendingGeneration || profile.articleLimit !== expected.articleLimit) { done(false); return; }
      profiles.put({ ...profile, pendingGeneration: generation, status: 'preparing', error: null });
      done(true);
    };
  }, 'beginGeneration'),
  // A deleted/disabled/reconfigured profile cannot be resurrected by an old job or another tab.
  writeGeneration: (account, generation, articles, activate = false, lease = null) => transaction('readwrite', (tx, done) => {
    const profiles = tx.objectStore('profiles');
    const request = profiles.get(accountKey(account));
    request.onsuccess = () => {
      const profile = request.result;
      if (!profile?.enabled || profile.pendingGeneration !== generation) { done(false); return; }
      const state = accountState(tx, account);
      state.onsuccess = () => {
        if (lease && !ownsLease(state.result, lease)) { done(false); return; }
        const store = tx.objectStore('articles');
        if (!activate) {
          for (const article of articles) store.put({ ...account, generation, articleId: article.id,
            article, publicationDate: new Date(article.publishedAt).getTime(), cachedAt: Date.now() });
          done(true);
          return;
        }
        // Pages are already durable. Rewriting them here would undo observations made during download.
        const prefix = [...accountKey(account), generation];
        const count = store.count(IDBKeyRange.bound(prefix, [...prefix, []]));
        count.onsuccess = () => {
          if (count.result !== articles.length) { tx.abort(); return; }
          const next = { ...profile, activeGeneration: generation, pendingGeneration: null, status: 'ready',
            preparedArticleCount: articles.length, lastRefresh: Date.now(), updatedAt: Date.now(), error: null };
          profiles.put(next);
          deleteArticles(tx, account, generation);
          done(next);
        };
      };
    };
  }, 'writeGeneration'),
  failGeneration: (account, generation, error) => transaction('readwrite', (tx, done) => {
    const profiles = tx.objectStore('profiles');
    const request = profiles.get(accountKey(account));
    request.onsuccess = () => {
      const profile = request.result;
      if (profile?.pendingGeneration !== generation) return;
      const next = { ...profile, pendingGeneration: null, status: 'error', error, updatedAt: Date.now() };
      profiles.put(next);
      deleteArticles(tx, account, profile.activeGeneration);
      done(next);
    };
  }, 'failGeneration'),
  loadSnapshot: account => transaction('readonly', (tx, done) => {
    const request = tx.objectStore('profiles').get(accountKey(account));
    request.onsuccess = () => {
      const profile = request.result;
      if (!profile?.activeGeneration) { done([]); return; }
      const prefix = [...accountKey(account), profile.activeGeneration];
      const range = IDBKeyRange.bound(prefix, [...prefix, []]);
      const articles = [];
      const cursorRequest = tx.objectStore('articles').index('publication').openCursor(range, 'prev');
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) {
          const actions = accountActions(tx, account);
          actions.onsuccess = () => done(overlayPendingActions(articles, actions.result));
          return;
        }
        articles.push(cursor.value.article);
        cursor.continue();
      };
    };
  }, 'loadSnapshot'),
  clearSnapshot: account => transaction('readwrite', tx => {
    tx.objectStore('profiles').delete(accountKey(account));
    deleteArticles(tx, account);
  }, 'clearSnapshot'),
  // Read the queue and its reconciliation state in the same transaction in every tab.
  getSynchronizationStatus: account => transaction('readonly', (tx, done) => {
    const actions = accountActions(tx, account);
    const state = accountState(tx, account);
    const profile = tx.objectStore('profiles').get(accountKey(account));
    profile.onsuccess = () => done({
      actions: actions.result, state: state.result || { epoch: 0, lastSync: null }, profile: profile.result || null
    });
  }, 'getSynchronizationStatus'),
  getSyncState: account => transaction('readonly', (tx, done) => {
    const request = accountState(tx, account);
    request.onsuccess = () => done(request.result || { ...account, epoch: 0, lastSync: null });
  }, 'getSyncState'),
  getActions: account => transaction('readonly', (tx, done) => {
    const request = accountActions(tx, account);
    request.onsuccess = () => done(request.result);
  }, 'getActions'),
  // The queue is the durable overlay. Generations contain disposable server snapshots.
  enqueueActions: (account, actions, epoch) => transaction('readwrite', (tx, done) => {
    const state = accountState(tx, account);
    state.onsuccess = () => {
      if ((state.result?.epoch || 0) !== epoch) { tx.abort(); return; }
      const request = accountActions(tx, account);
      request.onsuccess = () => {
        const pending = request.result;
        const store = tx.objectStore('pendingActions');
        const queued = [];
        for (const action of actions) {
          const previous = pending.findLast(item => item.articleId === action.articleId && item.kind === action.kind && item.state === 'pending');
          if (previous) {
            store.delete(previous.localSequence);
            pending.splice(pending.indexOf(previous), 1);
          }
          const next = { ...account, ...action, createdAt: Date.now(), state: 'pending', attempts: 0,
            nextAttemptAt: 0, errorCode: null, baseValue: previous?.baseValue ?? action.baseValue };
          if (pending.length >= 10000) { tx.abort(); return; }
          const added = store.add(next);
          added.onsuccess = () => { next.localSequence = added.result; };
          pending.push(next);
          queued.push(next);
        }
        patchArticles(tx, account, pendingChanges(queued));
        done(queued);
      };
    };
  }, 'enqueueActions'),
  acquireLease: (account, owner, duration = 60000, hasWebLock = false) => transaction('readwrite', (tx, done) => {
    const request = accountState(tx, account);
    request.onsuccess = () => {
      const state = request.result || { ...account, epoch: 0, lastSync: null };
      // Only a new exclusive holder may reclaim a lease created under the same Web Lock.
      // An older client can replace leaseOwner without clearing unknown fields.
      const abandoned = hasWebLock && state.webLockOwner === state.leaseOwner;
      if (state.leaseOwner && !abandoned && state.leaseUntil > Date.now()) { done(null); return; }
      const lease = { owner, epoch: state.epoch };
      tx.objectStore('syncAccounts').put({ ...state, leaseOwner: owner, webLockOwner: hasWebLock ? owner : null, leaseUntil: Date.now() + duration });
      done(lease);
    };
  }, 'acquireLease'),
  renewLease: (account, lease, duration = 60000) => transaction('readwrite', (tx, done) => {
    const request = accountState(tx, account);
    request.onsuccess = () => {
      if (!ownsLease(request.result, lease)) { done(false); return; }
      tx.objectStore('syncAccounts').put({ ...request.result, leaseUntil: Date.now() + duration });
      done(true);
    };
  }, 'renewLease'),
  releaseLease: (account, lease) => transaction('readwrite', tx => {
    const request = accountState(tx, account);
    request.onsuccess = () => {
      if (request.result?.leaseOwner === lease.owner && request.result.epoch === lease.epoch) {
        tx.objectStore('syncAccounts').put({ ...request.result, leaseOwner: null, leaseUntil: 0 });
      }
    };
  }, 'releaseLease'),
  invalidateSession: (account, expectedEpoch) => transaction('readwrite', (tx, done) => {
    const request = accountState(tx, account);
    request.onsuccess = () => {
      if (expectedEpoch != null && (request.result?.epoch || 0) !== expectedEpoch) { done(null); return; }
      const state = { ...account, ...request.result, epoch: (request.result?.epoch || 0) + 1, leaseOwner: null, leaseUntil: 0 };
      tx.objectStore('syncAccounts').put(state);
      done(state);
    };
  }, 'invalidateSession'),
  dispatchActions: (account, lease, force = false) => transaction('readwrite', (tx, done) => {
    const state = accountState(tx, account);
    state.onsuccess = () => {
      if (!ownsLease(state.result, lease)) { done([]); return; }
      const request = accountActions(tx, account);
      request.onsuccess = () => {
        const actions = request.result.filter(action => action.state !== 'failed');
        const ready = [];
        for (const action of actions) {
          if ((!force && action.nextAttemptAt > Date.now()) || ready.length === ACTION_BATCH_LIMIT) break;
          const next = { ...action, state: 'dispatched', attempts: action.attempts + 1 };
          tx.objectStore('pendingActions').put(next);
          ready.push(next);
        }
        done(ready);
      };
    };
  }, 'dispatchActions'),
  retryActions: (account, lease, actions, nextAttemptAt, errorCode) => transaction('readwrite', tx => {
    const state = accountState(tx, account);
    state.onsuccess = () => {
      if (!ownsLease(state.result, lease)) return;
      for (const action of actions) tx.objectStore('pendingActions').put({ ...action, state: 'dispatched', nextAttemptAt, errorCode: String(errorCode).slice(0, 128) });
    };
  }, 'retryActions'),
  acknowledgeActions: (account, lease, sent, response) => transaction('readwrite', (tx, done) => {
    const state = accountState(tx, account);
    state.onsuccess = () => {
      if (!ownsLease(state.result, lease)) { done(false); return; }
      const request = accountActions(tx, account);
      request.onsuccess = () => {
        const pending = request.result;
        const store = tx.objectStore('pendingActions');
        const results = new Map(response.results.map(result => [result.actionId, result]));
        for (const action of sent) {
          const result = results.get(action.actionId);
          if (['applied', 'noop', 'duplicate'].includes(result?.outcome)) store.delete(action.localSequence);
          else if (result?.outcome === 'rejected') store.put({ ...action, state: 'failed', errorCode: String(result.errorCode).slice(0, 128) });
        }
        const remaining = pending.filter(action => !sent.some(item => item.actionId === action.actionId && ['applied', 'noop', 'duplicate', 'rejected'].includes(results.get(item.actionId)?.outcome)));
        const unavailable = new Set(sent.filter(action => results.get(action.actionId)?.errorCode === 'ARTICLE_UNAVAILABLE').map(action => String(action.articleId)));
        patchArticles(tx, account, articleChanges(response.articles, remaining), unavailable);
        tx.objectStore('syncAccounts').put({ ...state.result, needsReconciliation: true });
        done(true);
      };
    };
  }, 'acknowledgeActions'),
  reconcileArticles: (account, epoch, articles) => transaction('readwrite', (tx, done) => {
    const state = accountState(tx, account);
    state.onsuccess = () => {
      if ((state.result?.epoch || 0) !== epoch) { done(false); return; }
      const pending = accountActions(tx, account);
      pending.onsuccess = () => {
        patchArticles(tx, account, articleChanges(articles, pending.result));
        done(true);
      };
    };
  }, 'reconcileArticles'),
  completeSynchronization: (account, lease) => transaction('readwrite', (tx, done) => {
    const state = accountState(tx, account);
    state.onsuccess = () => {
      if (!ownsLease(state.result, lease)) { done(false); return; }
      const actions = accountActions(tx, account);
      actions.onsuccess = () => {
        if (actions.result.some(action => action.state !== 'failed')) { done(false); return; }
        tx.objectStore('syncAccounts').put({ ...state.result, lastSync: Date.now(), needsReconciliation: false });
        done(true);
      };
    };
  }, 'completeSynchronization'),
  discardActions: account => transaction('readwrite', (tx, done) => {
    const request = accountActions(tx, account);
    request.onsuccess = () => {
      const first = new Map();
      for (const action of request.result) {
        const key = `${action.articleId}:${action.kind}`;
        if (!first.has(key)) first.set(key, action);
        tx.objectStore('pendingActions').delete(action.localSequence);
      }
      const restored = new Map();
      for (const action of first.values()) {
        if (action.baseValue === undefined) continue;
        const id = String(action.articleId);
        restored.set(id, { ...restored.get(id), [actionField(action.kind)]: action.baseValue });
      }
      patchArticles(tx, account, restored);
      const state = accountState(tx, account);
      state.onsuccess = () => {
        // Discard can empty the queue before any acknowledgement schedules count reconciliation.
        tx.objectStore('syncAccounts').put({ ...account, ...state.result, epoch: (state.result?.epoch || 0) + 1,
          leaseOwner: null, leaseUntil: 0, needsReconciliation: first.size > 0 || Boolean(state.result?.needsReconciliation) });
        done([...first.values()]);
      };
    };
  }, 'discardActions')
};
