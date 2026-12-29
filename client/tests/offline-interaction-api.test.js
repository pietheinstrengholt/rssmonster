import { articleFeedReadStateMethods, createArticleFeedReadState } from '../src/components/articles/feed/readState.js';
import { articleFeedVisibilityMethods, createArticleFeedVisibilityState } from '../src/components/articles/feed/visibilityTracking.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { articleStateActions } from '../src/services/articleStateActions.js';
import { offlineDatabase } from '../src/services/offlineDatabase.js';
import { markOpenedOriginal, markManyOpenedOriginal, updateOpenedOriginalStatus, deleteArticle, markAllAsRead, markArticleSeen, markArticleUnread, markAsSaved, markArticlesAsRead } from '../src/api/articles.js';
import { deleteFeed } from '../src/api/feeds.js';
import { deleteCategory } from '../src/api/categories.js';
import api from '../src/api/client.js';
vi.mock('../src/api/client.js', () => ({ default: { post: vi.fn(), delete: vi.fn() }, API_BASE_URL: 'https://reader.example/api' }));
const article = { id: 42, status: 'unread', savedInd: 0, feedId: 2, feed: { categoryId: 1 } };
afterEach(() => { articleStateActions.clearSession(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const offline = () => {
  vi.stubGlobal('indexedDB', {});
  articleStateActions.setSession({ apiOrigin: 'https://reader.example/api', userId: 1 }, 0, () => true);
  return vi.spyOn(offlineDatabase, 'enqueueActions').mockResolvedValue([]);
};
describe('offline interaction API integration', () => {
  it('persists read/unread and saved/unsaved with metadata before returning visible state', async () => {
    const enqueue = offline();
    expect((await markArticleSeen(42, { markRead: true, recordObservation: true, visibleSeconds: 200, grouping: 'event' }, article)).data.status).toBe('read');
    expect((await markArticleUnread(42, article)).data.status).toBe('unread');
    expect((await markAsSaved(42, 'mark', article)).data.savedInd).toBe(1);
    expect((await markAsSaved(42, 'unmark', article)).data.savedInd).toBe(0);
    expect(api.post).not.toHaveBeenCalled();
    expect(enqueue.mock.calls.map(call => call[1][0])).toEqual([
      expect.objectContaining({ kind: 'set-status', value: 'read' }), expect.objectContaining({ kind: 'set-status', value: 'unread' }),
      expect.objectContaining({ kind: 'set-saved', value: true }), expect.objectContaining({ kind: 'set-saved', value: false })
    ]);
    expect(enqueue.mock.calls[0][1][0]).not.toHaveProperty('visibleSeconds');
  });
  it('marks only queued scroll reads as automatic for replay and count refreshes', async () => {
    vi.stubGlobal('indexedDB', {});
    articleStateActions.setSession({ apiOrigin: 'https://reader.example/api', userId: 1 }, 0);
    const enqueue = vi.spyOn(offlineDatabase, 'enqueueActions').mockResolvedValue([]);
    await markArticleSeen(42, { markRead: true, recordObservation: false }, article, true);
    await markArticleUnread(42, article);
    expect(enqueue.mock.calls[0][1][0]).toMatchObject({ automatic: true, value: 'read' });
    expect(enqueue.mock.calls[1][1][0]).not.toHaveProperty('automatic');
  });

  it('persists 210 Reader exits in order while the first observation batch is still in flight', async () => {
    vi.stubGlobal('indexedDB', {});
    const account = { apiOrigin: 'https://reader.example/api', userId: 1 };
    articleStateActions.setSession(account, 0);
    const enqueue = vi.spyOn(offlineDatabase, 'enqueueActions').mockResolvedValue([]);
    vi.spyOn(offlineDatabase, 'getSyncState').mockResolvedValue({ epoch: 0 });
    const batch = Promise.withResolvers();
    api.post.mockReturnValueOnce(batch.promise);
    const articles = Array.from({ length: 210 }, (_, index) => ({ ...article, id: index + 1 }));
    const context = {
      ...createArticleFeedReadState(), ...createArticleFeedVisibilityState(),
      ...articleFeedReadStateMethods, ...articleFeedVisibilityMethods, articles,
      offlineReadingStore: { account },
      selectionStore: {
        effectiveMarkAsReadOnScroll: true,
        currentSelection: { status: 'unread', viewMode: 'reader', grouping: 'none' }
      },
      overviewStore: { increaseReadCount: vi.fn(), decreaseBriefingCount: vi.fn(), decreaseActiveSmartFolderCount: vi.fn() }
    };
    try {
      for (const { id } of articles) {
        context.visibleDuration.set(id, 1500);
        context.markReaderPreviousArticleRead(id);
      }
      await context.seenPersistenceQueue;
      expect(api.post).toHaveBeenCalledOnce();
      expect(api.post.mock.calls[0][0]).toBe('/articles/observations');
      expect(api.post.mock.calls[0][1].observations).toHaveLength(25);
      expect(enqueue.mock.calls.map(([, [action]]) => action.articleId)).toEqual(articles.map(row => row.id));
      expect(context.overviewStore.increaseReadCount).toHaveBeenCalledTimes(210);
      expect(articles.every(row => row.status === 'read')).toBe(true);
    } finally {
      articleStateActions.clearSession();
      batch.resolve({ data: { articles: [] } });
    }
  });

  it('identifies queued status changes even when the browser is online', async () => {
    vi.stubGlobal('indexedDB', {});
    articleStateActions.setSession({ apiOrigin: 'https://reader.example/api', userId: 1 }, 0);
    vi.spyOn(offlineDatabase, 'enqueueActions').mockResolvedValue([]);
    expect((await markArticleSeen(42, { markRead: true, recordObservation: false }, article)).queued).toBe(true);
    expect((await markArticleUnread(42, article)).queued).toBe(true);
    expect((await markArticlesAsRead([42], 'none', [article])).queued).toBe(true);
  });

  it('queues only explicit bulk IDs even for Event grouping', async () => {
    const enqueue = offline();
    const response = await markArticlesAsRead([42], 'event', [article]);
    expect(response.data.articles).toEqual([{ ...article, status: 'read' }]);
    expect(enqueue.mock.calls[0][1]).toHaveLength(1); expect(api.post).not.toHaveBeenCalled();
  });
});


it('keeps the original matching scope while waiting for synchronization', async () => {
  vi.stubGlobal('indexedDB', {});
  articleStateActions.setSession({ apiOrigin: 'https://reader.example/api', userId: 1 }, 0);
  const lease = Promise.withResolvers();
  vi.spyOn(offlineDatabase, 'acquireLease').mockReturnValue(lease.promise);
  vi.spyOn(offlineDatabase, 'releaseLease').mockResolvedValue();
  vi.spyOn(offlineDatabase, 'reconcileArticles').mockResolvedValue(true);
  api.post.mockResolvedValueOnce({ data: { updatedCount: 1 } });
  const selection = { feedId: '10', categoryId: '5' };
  const changed = vi.fn();
  window.addEventListener('offline:state-changed', changed, { once: true });
  const saving = markAllAsRead(selection);
  Object.assign(selection, { feedId: '%', categoryId: '%' });
  lease.resolve({ epoch: 0 });
  await saving;
  expect(changed.mock.calls[0][0].detail).toMatchObject({ bulkRead: true, countsChanged: true });
  expect(api.post).toHaveBeenCalledWith('/articles/markasread', {
    scope: 'matching', feedId: '10', categoryId: '5'
  });
});

it('preserves the existing online endpoint for a duplicate row while reconciling cached state', async () => {
  vi.stubGlobal('indexedDB', {});
  articleStateActions.setSession({ apiOrigin: 'https://reader.example/api', userId: 1 }, 0);
  const enqueue = vi.spyOn(offlineDatabase, 'enqueueActions');
  vi.spyOn(offlineDatabase, 'acquireLease').mockResolvedValue({ owner: 'test', epoch: 0 });
  vi.spyOn(offlineDatabase, 'releaseLease').mockResolvedValue();
  const patch = vi.spyOn(offlineDatabase, 'reconcileArticles').mockResolvedValue(true);
  api.post.mockResolvedValue({ data: { ...article, duplicateOfArticleId: 10, savedInd: 1 } });
  await markAsSaved(42, 'mark', { ...article, duplicateOfArticleId: 10 });
  expect(api.post).toHaveBeenCalledWith('/articles/mark-saved/42', { update: 'mark' });
  expect(enqueue).not.toHaveBeenCalled(); expect(patch).toHaveBeenCalledOnce();
});

it('retains explicit read intent when connectivity fails before offline mode activates', async () => {
  vi.stubGlobal('indexedDB', {});
  articleStateActions.setSession({ apiOrigin: 'https://reader.example/api', userId: 1 }, 0);
  vi.spyOn(offlineDatabase, 'acquireLease').mockResolvedValue({ owner: 'test', epoch: 0 });
  vi.spyOn(offlineDatabase, 'releaseLease').mockResolvedValue();
  const enqueue = vi.spyOn(offlineDatabase, 'enqueueActions').mockResolvedValue([]);
  api.post.mockRejectedValue(Object.assign(new Error('Timeout after possible commit'), { code: 'ECONNABORTED' }));
  expect(await markArticleSeen(42, { markRead: true, recordObservation: true, visibleSeconds: 40, grouping: 'event' }, article))
    .toMatchObject({ queued: true, data: { status: 'read' } });
  expect((await markArticlesAsRead([42], 'event', [article])).data.articles[0].status).toBe('read');
  expect(enqueue.mock.calls.map(call => call[1])).toEqual([
    [expect.objectContaining({ articleId: 42, kind: 'set-status', value: 'read' })],
    [expect.objectContaining({ articleId: 42, kind: 'set-status', value: 'read' })]
  ]);
  expect(enqueue.mock.calls[0][1][0]).not.toHaveProperty('visibleSeconds');
});

it('never transfers a failed online read to a newly authenticated account', async () => {
  vi.stubGlobal('indexedDB', {});
  articleStateActions.setSession({ apiOrigin: 'https://reader.example/api', userId: 1 }, 0);
  vi.spyOn(offlineDatabase, 'acquireLease').mockResolvedValue({ owner: 'test', epoch: 0 });
  vi.spyOn(offlineDatabase, 'releaseLease').mockResolvedValue();
  const enqueue = vi.spyOn(offlineDatabase, 'enqueueActions');
  api.post.mockImplementation(async () => {
    articleStateActions.setSession({ apiOrigin: 'https://reader.example/api', userId: 2 }, 0);
    throw Object.assign(new Error('Network failure'), { code: 'ERR_NETWORK' });
  });
  await expect(markArticleSeen(42, { markRead: true, recordObservation: true }, article)).rejects.toThrow('account changed');
  expect(enqueue).not.toHaveBeenCalled();
});

it('invalidates counts after opened-original and deletion succeed, never after rejection', async () => {
  const account = { apiOrigin: 'https://reader.example/api', userId: 1 };
  articleStateActions.setSession(account, 0);
  const changes = [];
  const capture = event => changes.push(event.detail);
  window.addEventListener('offline:state-changed', capture);
  try {
    api.post.mockResolvedValueOnce({ data: { openedOriginalCount: 1 } });
    api.delete.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({});
    await markOpenedOriginal(42);
    await expect(deleteArticle(42)).rejects.toThrow('offline');
    expect(changes).toHaveLength(1);
    await deleteArticle(42);
    for (const remove of [deleteFeed, deleteCategory]) {
      api.delete.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({});
      await expect(remove(42)).rejects.toThrow('offline');
      await remove(42);
    }
    expect(changes).toEqual(Array(4).fill(expect.objectContaining({ account, countsChanged: true })));
  } finally {
    window.removeEventListener('offline:state-changed', capture);
  }
});

it('records attention during replay without restoring stale read or saved state', async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal('indexedDB', {});
    const account = { apiOrigin: 'https://reader.example/api', userId: 1 };
    articleStateActions.setSession(account, 0);
    vi.spyOn(offlineDatabase, 'getSyncState').mockResolvedValue({ epoch: 0 });
    vi.spyOn(offlineDatabase, 'acquireLease').mockResolvedValue(false);
    const reconcile = vi.spyOn(offlineDatabase, 'reconcileArticles').mockResolvedValue(true);
    const observation = { id: 42, firstSeen: '2026-07-01T10:00:00Z', attentionBucket: 2 };
    api.post.mockResolvedValueOnce({ data: { ...article, ...observation } });

    const request = markArticleSeen(42, { markRead: false, recordObservation: true }, article);
    const [result] = await Promise.all([request, vi.advanceTimersByTimeAsync(10100)]);
    expect(result.data).toEqual(observation);
    expect(reconcile).toHaveBeenCalledWith(account, 0, [observation]);
  } finally {
    vi.useRealTimers();
  }
});

it('announces only the first seen transition without requiring IndexedDB', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const account = { apiOrigin: 'https://reader.example/api', userId: 1 };
  articleStateActions.setSession(account, 0);
  const changes = [];
  const capture = event => changes.push(event.detail);
  window.addEventListener('offline:state-changed', capture);
  try {
    const seen = { ...article, firstSeen: '2026-07-01T10:00:00Z' };
    api.post.mockResolvedValueOnce({ data: seen }).mockResolvedValueOnce({ data: seen });
    await markArticleSeen(42, { markRead: false }, article);
    await markArticleSeen(42, { markRead: false }, seen);
    expect(changes.filter(change => change.firstSeenChanged)).toEqual([expect.objectContaining({ account })]);
  } finally {
    window.removeEventListener('offline:state-changed', capture);
  }
});

it('rejects observations from a stale session before sending or applying them', async () => {
  vi.stubGlobal('indexedDB', {});
  const account = { apiOrigin: 'https://reader.example/api', userId: 1 };
  articleStateActions.setSession(account, 0);
  vi.spyOn(offlineDatabase, 'getSyncState').mockResolvedValueOnce({ epoch: 1 }).mockResolvedValue({ epoch: 0 });
  const reconcile = vi.spyOn(offlineDatabase, 'reconcileArticles');
  const observe = () => markArticleSeen(42, { markRead: false, recordObservation: true }, article);
  api.post.mockClear();
  await expect(observe()).rejects.toThrow('account changed');
  expect(api.post).not.toHaveBeenCalled();

  api.post.mockImplementationOnce(async () => {
    articleStateActions.setSession({ ...account, userId: 2 }, 0);
    return { data: article };
  });
  await expect(observe()).rejects.toThrow('account changed');
  expect(reconcile).not.toHaveBeenCalled();
});

it('does not queue an attention-only failure or an authorization rejection', async () => {
  vi.stubGlobal('indexedDB', {});
  articleStateActions.setSession({ apiOrigin: 'https://reader.example/api', userId: 1 }, 0);
  vi.spyOn(offlineDatabase, 'acquireLease').mockResolvedValue({ owner: 'test', epoch: 0 });
  vi.spyOn(offlineDatabase, 'releaseLease').mockResolvedValue();
  vi.spyOn(offlineDatabase, 'getSyncState').mockResolvedValue({ epoch: 0 });
  const enqueue = vi.spyOn(offlineDatabase, 'enqueueActions');
  api.post.mockRejectedValue(Object.assign(new Error('Disconnected'), { code: 'ERR_NETWORK' }));
  await expect(markArticleSeen(42, { markRead: false, recordObservation: true }, article)).rejects.toThrow('Disconnected');
  api.post.mockRejectedValue(Object.assign(new Error('Unauthorized'), { response: { status: 401 } }));
  await expect(markArticleSeen(42, { markRead: true, recordObservation: true }, article)).rejects.toThrow('Unauthorized');
  expect(enqueue).not.toHaveBeenCalled();
});

it('flushes 25 observations or after two seconds, retries transient failures and isolates sessions', async () => {
  vi.useFakeTimers();
  try {
    articleStateActions.setSession({ userId: 1 }, 0);
    const send = vi.fn(async observations => ({ data: { articles: observations.map(({ articleId }) =>
      ({ id: articleId, firstSeen: '2026-07-01', attentionBucket: 0 })) } }));
    const queue = id => articleStateActions.queueObservation({ articleId: id, visibleSeconds: 0 }, send);
    for (let id = 1; id <= 24; id++) queue(id);
    expect(send).not.toHaveBeenCalled();
    queue(25);
    expect(send.mock.calls[0][0]).toHaveLength(25);
    send.mockRejectedValueOnce(new Error('network'));
    queue(26);
    await vi.advanceTimersByTimeAsync(1999);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(501);
    expect(send).toHaveBeenCalledTimes(3);
    queue(27);
    await articleStateActions.flushObservations();
    expect(send).toHaveBeenCalledTimes(4);
    queue(28);
    articleStateActions.setSession({ userId: 2 }, 0);
    await vi.advanceTimersByTimeAsync(2500);
    expect(send).toHaveBeenCalledTimes(4);
  } finally { vi.useRealTimers(); }
});

it('orders overlapping original clicks and bulk updates and publishes authoritative counts independently of the view', async () => {
  const account = { apiOrigin: 'https://reader.example/api', userId: 1 };
  articleStateActions.setSession(account, 0);
  const changes = [];
  const capture = event => changes.push(event.detail.openedOriginal);
  window.addEventListener('offline:state-changed', capture);
  try {
    const first = Promise.withResolvers();
    api.post.mockClear().mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ data: { articles: [{ id: 42, openedOriginalCount: 6 }] } })
      .mockResolvedValueOnce({ data: { articleId: '42', openedOriginalCount: 0 } });
    const click = markOpenedOriginal(42);
    const bulk = markManyOpenedOriginal([42]);
    const toggle = updateOpenedOriginalStatus(42, 'unmark');
    const started = api.post.mock.calls.length;
    first.resolve({ data: { articleId: '42', openedOriginalCount: 5 } });
    await Promise.all([click, bulk, toggle]);
    expect(started).toBe(1);
    expect(changes).toEqual([
      [{ id: 42, openedOriginalCount: 5 }],
      [{ id: 42, openedOriginalCount: 6 }],
      [{ id: 42, openedOriginalCount: 0 }]
    ]);
  } finally {
    window.removeEventListener('offline:state-changed', capture);
  }
});

it('preserves confirmed reading time when a passive revisit joins the same batch', async () => {
  articleStateActions.setSession({ userId: 1 }, 0);
  const send = vi.fn().mockResolvedValue({ data: { articles: [] } });
  const observation = { articleId: 1, readingWordCount: 40, visibleSeconds: 15, engagedSeconds: 15 };
  articleStateActions.queueObservation(observation, send);
  articleStateActions.queueObservation({ articleId: 1, readingWordCount: 40, visibleSeconds: 18 }, send);
  await articleStateActions.flushObservations();
  expect(send).toHaveBeenCalledWith([{ ...observation, visibleSeconds: 18 }]);
});

it('defers throttled observations, keeps the strongest exposure and cancels retries on account change', async () => {
  vi.useFakeTimers();
  try {
    articleStateActions.setSession({ userId: 1 }, 0);
    const throttled = { response: { status: 429, headers: { 'retry-after': new Date(Date.now() + 30000).toUTCString() } } };
    const send = vi.fn().mockRejectedValueOnce(throttled).mockResolvedValue({ data: { articles: [] } });
    articleStateActions.queueObservation({ articleId: 1, visibleSeconds: 7 }, send);
    await articleStateActions.flushObservations();
    articleStateActions.queueObservation({ articleId: 1, visibleSeconds: 2 }, send);
    articleStateActions.queueObservation({ articleId: 2, visibleSeconds: 5 }, send);
    await vi.advanceTimersByTimeAsync(29000);
    expect(send).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith([{ articleId: 1, visibleSeconds: 7 }, { articleId: 2, visibleSeconds: 5 }]);
    send.mockRejectedValueOnce(throttled);
    articleStateActions.queueObservation({ articleId: 3, visibleSeconds: 4 }, send);
    await articleStateActions.flushObservations();
    articleStateActions.setSession({ userId: 2 }, 0);
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});
