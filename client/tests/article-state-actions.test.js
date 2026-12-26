import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../src/store/auth.js';
import { discardPendingChanges } from '../src/store/readingSession.js';
import { createArticleStateActions } from '../src/services/articleStateActions.js';
import { overlayPendingActions } from '../src/services/offlineDatabase.js';

const account = { apiOrigin: 'https://reader.example', userId: 1 };
const article = { id: 41, status: 'unread', savedInd: 0 };
afterEach(() => vi.unstubAllGlobals());
describe('durable article assignments', () => {
  it('publishes effective read and saved state only after persistence completes', async () => {
    let complete;
    const database = { enqueueActions: vi.fn(() => new Promise(resolve => { complete = resolve; })) };
    const publish = vi.fn();
    const service = createArticleStateActions(database, publish);
    service.setSession(account, 3);
    const pending = service.assign([article], 'set-status', 'read');
    expect(publish).not.toHaveBeenCalled();
    complete();
    expect((await pending).data.status).toBe('read');
    expect(database.enqueueActions.mock.calls[0][0]).toEqual(account);
    expect(database.enqueueActions.mock.calls[0][1][0]).toMatchObject({ articleId: 41, kind: 'set-status', value: 'read', baseValue: 'unread' });
    expect(publish).toHaveBeenCalledOnce();
  });
  it('only broadcasts status for automatic reads while returning the complete Article locally', async () => {
    const publish = vi.fn();
    const service = createArticleStateActions({ enqueueActions: vi.fn() }, publish);
    service.setSession(account, 3);
    const row = { ...article, contentHtml: '<p>Body</p>', feedId: 7 };
    const response = await service.assign([row], 'set-status', 'read', true);
    expect(response.data).toEqual({ ...row, status: 'read' });
    expect(publish).toHaveBeenCalledExactlyOnceWith(account, undefined, {
      local: true, automatic: true, articles: [{ id: row.id, status: 'read' }]
    });
  });
  it('does not publish changes when quota or an aborted transaction rejects persistence', async () => {
    const publish = vi.fn();
    const service = createArticleStateActions({ enqueueActions: vi.fn().mockRejectedValue(new DOMException('Quota', 'QuotaExceededError')) }, publish);
    service.setSession(account, 0);
    await expect(service.assign([article], 'set-saved', true)).rejects.toThrow('Quota');
    expect(publish).not.toHaveBeenCalled();
  });
  it('does not publish a completion under a switched account', async () => {
    let complete;
    const publish = vi.fn();
    const service = createArticleStateActions({ enqueueActions: () => new Promise(resolve => { complete = resolve; }) }, publish);
    service.setSession(account, 0);
    const pending = service.assign([article], 'set-status', 'unread');
    service.setSession({ ...account, userId: 2 }, 0);
    complete();
    await expect(pending).rejects.toThrow('account changed');
    expect(publish).not.toHaveBeenCalled();
  });
  it('overlays fields independently in local order and excludes terminal failures', () => {
    const actions = [
      { articleId: 41, kind: 'set-status', value: 'read', state: 'dispatched' },
      { articleId: 41, kind: 'set-saved', value: true, state: 'pending' },
      { articleId: 41, kind: 'set-status', value: 'unread', state: 'pending' },
      { articleId: 41, kind: 'set-saved', value: false, state: 'failed' }
    ];
    expect(overlayPendingActions([article], actions)).toEqual([{ ...article, status: 'unread', savedInd: 1 }]);
    expect(article.savedInd).toBe(0);
  });
});

it('keeps durable controls usable after an explicit discard transaction fails', async () => {
  const { createPinia, setActivePinia } = await import('pinia');
  const { useOfflineReadingStore } = await import('../src/store/offlineReading.js');
  const { offlineDatabase } = await import('../src/services/offlineDatabase.js');
  const { articleStateActions } = await import('../src/services/articleStateActions.js');
  setActivePinia(createPinia());
  vi.stubGlobal('indexedDB', {});
  const store = useOfflineReadingStore();
  useAuthStore().userId = account.userId;
  store.account = account;
  store.readOnly = true;
  const enqueue = vi.spyOn(offlineDatabase, 'enqueueActions').mockResolvedValue([]);
  vi.spyOn(offlineDatabase, 'discardActions').mockRejectedValue(new Error('Storage transaction failed'));
  vi.spyOn(offlineDatabase, 'getSynchronizationStatus').mockResolvedValue({
    actions: [], state: { epoch: 0, lastSync: null }, profile: null
  });
  try {
    await expect(discardPendingChanges()).rejects.toThrow('Storage transaction failed');
    expect((await articleStateActions.assign([article], 'set-status', 'read')).data.status).toBe('read');
    expect(enqueue).toHaveBeenCalledOnce();
  } finally {
    articleStateActions.clearSession();
    const { articleSynchronization } = await import('../src/services/articleSynchronization.js');
    articleSynchronization.stop();
    vi.restoreAllMocks();
  }
});

it('isolates pending original clicks and queued updates across sessions', async () => {
  const publish = vi.fn();
  const service = createArticleStateActions({}, publish);
  service.setSession(account, 1);
  const old = Promise.withResolvers();
  const send = vi.fn();
  const click = service.openOriginal([41], () => old.promise);
  const queued = service.openOriginal([41], send);
  const results = Promise.allSettled([click, queued]);
  const pending = service.isOpeningOriginal(41);
  service.clearSession();
  service.setSession({ ...account, userId: 2 }, 2);
  expect(service.isOpeningOriginal(41)).toBe(false);
  old.resolve({ data: { articleId: '41', openedOriginalCount: 2 } });
  expect((await results).map(result => result.status)).toEqual(['rejected', 'rejected']);
  expect(pending).toBe(true);
  expect(send).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});
