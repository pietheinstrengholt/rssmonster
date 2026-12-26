import { offlineDatabase as db } from '../../src/services/offlineDatabase.js';

// Run in the disposable browser context created by test:offline-browser.
export async function benchmarkOfflineWrites() {
  const results = [];
  let writes = 0;
  const put = IDBObjectStore.prototype.put;
  const update = IDBCursor.prototype.update;
  IDBObjectStore.prototype.put = function (...args) {
    if (this.name === 'articles') writes++;
    return put.apply(this, args);
  };
  IDBCursor.prototype.update = function (...args) {
    if (this.source.objectStore?.name === 'articles') writes++;
    return update.apply(this, args);
  };
  try {
    for (const size of [1000, 5000]) {
      const account = { apiOrigin: 'https://benchmark.example', userId: size, accountKey: 'benchmark' };
      const articles = Array.from({ length: size }, (_, i) => ({
        id: i + 1, title: 'Article ' + i, status: 'unread', savedInd: 0, feed: { id: 1 },
        publishedAt: '2026-01-01T00:00:00Z', contentText: 'An example article. '.repeat(100)
      }));
      const profile = await db.updateProfile(account, { enabled: true, articleLimit: size });
      await db.beginGeneration(account, profile, 'snapshot');
      await db.writeGeneration(account, 'snapshot', articles);
      await db.writeGeneration(account, 'snapshot', articles, true);
      const lease = await db.acquireLease(account, 'benchmark', 300000);
      const measure = async (operation, work) => {
        const times = [];
        writes = 0;
        for (let id = 1; id <= 3; id++) {
          const start = performance.now();
          await work(id);
          times.push(performance.now() - start);
        }
        results.push({ size, operation, medianMs: times.sort((a, b) => a - b)[1].toFixed(2), writes });
      };
      const observe = id => db.reconcileArticles(account, lease.epoch, [{ id, attentionBucket: 1 }]);
      await measure('observe', observe);
      await measure('repeat unchanged', observe);
      await measure('queue and acknowledge', async id => {
        await db.enqueueActions(account, [{ articleId: id, kind: 'set-status', value: 'read', actionId: String(id) }], lease.epoch);
        const sent = await db.dispatchActions(account, lease);
        await db.acknowledgeActions(account, lease, sent, {
          results: [{ actionId: String(id), outcome: 'applied' }], articles: [{ id, status: 'read' }]
        });
      });
      const snapshot = await db.loadSnapshot(account);
      if (snapshot.length !== size || snapshot.filter(a => a.status === 'read' && a.attentionBucket === 1).length !== 3) {
        throw new Error('Benchmark snapshot did not retain the expected changes');
      }
      await db.releaseLease(account, lease);
      await db.clearSnapshot(account);
    }
    return results;
  } finally {
    IDBObjectStore.prototype.put = put;
    IDBCursor.prototype.update = update;
  }
}
