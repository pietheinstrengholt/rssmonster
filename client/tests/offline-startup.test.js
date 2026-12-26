import { webcrypto } from 'node:crypto';
import Cookies from 'js-cookie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App.vue';
import AppShell from '../src/AppShell.vue';
import * as authApi from '../src/api/auth.js';
import api, { setOfflineReadOnly } from '../src/api/client.js';
import { initializeReading } from '../src/store/readingSession.js';
import { useAuthStore } from '../src/store/auth.js';
import { useOfflineReadingStore } from '../src/store/offlineReading.js';
import { offlineDatabase } from '../src/services/offlineDatabase.js';
import { articleSynchronization } from '../src/services/articleSynchronization.js';
import { offlineReading, offlineAccount } from '../src/services/offlineReading.js';
import { rememberOfflineIdentity, loadOfflineIdentity } from '../src/services/offlineIdentity.js';

vi.mock('../src/api/settings.js', () => ({ preloadSettings: vi.fn().mockResolvedValue(null) }));
vi.mock('../src/services/appShellLoader.js', () => ({ loadAppShell: vi.fn().mockResolvedValue({ template: '<div />' }) }));
const profile = { enabled: true, activeGeneration: 'ready', preparedArticleCount: 1, articleLimit: 100 };
const context = () => {
  const ctx = { authStore: useAuthStore(), isAuthenticated: false, message: '' };
  ctx.logout = vi.fn(options => App.methods.logout.call(ctx, options));
  return ctx;
};
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  localStorage.clear();
  Cookies.set('rssmonster-v3-token', 'validated-token');
  vi.spyOn(offlineReading, 'getProfile').mockResolvedValue(profile);
  vi.spyOn(offlineReading, 'clearSnapshot').mockResolvedValue();
  vi.spyOn(offlineReading, 'refreshSnapshot').mockResolvedValue(profile);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  setOfflineReadOnly(false);
  Cookies.remove('rssmonster-v3-token');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const remember = () => rememberOfflineIdentity({ token: 'validated-token', userId: 1, accountKey: 'first', role: 'user' });

describe('offline authentication', () => {
  it.each([new Error('Network unavailable'), { response: { status: 503 } }, { response: { status: 429 } }, { response: { status: 200 }, code: 'ERR_BAD_RESPONSE' }])('preserves a validated identity and ready snapshot when validation is unreachable', async error => {
    await remember();
    vi.spyOn(authApi, 'validateSession').mockRejectedValue(error);
    const ctx = context();
    await App.methods.checkSession.call(ctx);
    expect(ctx.logout).not.toHaveBeenCalled();
    expect(ctx.isAuthenticated).toBe(true);
    expect(ctx.authStore.userId).toBe(1);
    expect(Cookies.get('rssmonster-v3-token')).toBe('validated-token');
    expect(useOfflineReadingStore().readOnly).toBe(true);
    expect(useOfflineReadingStore().account).toEqual(offlineAccount(1, 'first'));
  });
  it.each([401, 403])('logs out on explicit invalid authentication (%s)', async status => {
    await remember();
    vi.spyOn(authApi, 'validateSession').mockRejectedValue({ response: { status } });
    const ctx = context();
    await App.methods.checkSession.call(ctx);
    expect(ctx.logout).toHaveBeenCalledOnce();
    expect(Cookies.get('rssmonster-v3-token')).toBeUndefined();
    await vi.waitFor(() => expect(offlineReading.clearSnapshot).toHaveBeenCalledWith(offlineAccount(1, 'first')));
    expect(await loadOfflineIdentity('validated-token')).toBeNull();
  });
  it('rejects a saved identity when the cookie belongs to a different session', async () => {
    await remember();
    Cookies.set('rssmonster-v3-token', 'other-account-token');
    vi.spyOn(authApi, 'validateSession').mockRejectedValue(new Error('Network unavailable'));
    const ctx = context();
    await App.methods.checkSession.call(ctx);
    expect(ctx.isAuthenticated).toBe(false);
    expect(ctx.authStore.userId).toBeNull();
    expect(offlineReading.getProfile).not.toHaveBeenCalled();
  });
  it('cannot use a different account snapshot', async () => {
    await remember();
    vi.spyOn(authApi, 'validateSession').mockRejectedValue(new Error('Network unavailable'));
    offlineReading.getProfile.mockImplementation(async account => account.userId === 2 ? profile : null);
    const ctx = context();
    await App.methods.checkSession.call(ctx);
    expect(ctx.isAuthenticated).toBe(false);
    expect(Cookies.get('rssmonster-v3-token')).toBe('validated-token');
    expect(ctx.logout).not.toHaveBeenCalled();
    expect(ctx.message).toContain('No offline articles');
  });
  it('reports an unreadable snapshot separately from missing downloads', async () => {
    await remember();
    vi.spyOn(authApi, 'validateSession').mockRejectedValue(new Error('Network unavailable'));
    offlineReading.getProfile.mockRejectedValue(new Error('Storage disabled'));
    const ctx = context();
    await App.methods.checkSession.call(ctx);
    expect(ctx.message).toContain('offline storage could not be opened');
    expect(ctx.logout).not.toHaveBeenCalled();
  });
  it('clears a resumed tab without removing a replacement cookie or its downloads', async () => {
    const ctx = context();
    ctx.authStore.setSession({ token: 'validated-token', userId: 1, accountKey: 'first', role: 'user', offline: true });
    Cookies.set('rssmonster-v3-token', 'replacement');
    App.methods.handleIdentityChange.call(ctx, new Event('pageshow'));
    expect(ctx.authStore.token).toBeNull();
    expect(Cookies.get('rssmonster-v3-token')).toBe('replacement');
    expect(offlineReading.clearSnapshot).not.toHaveBeenCalled();
  });
  it('logout clears the active account without clearing an older identity marker account', async () => {
    await remember();
    Cookies.set('rssmonster-v3-token', 'other-account-token');
    const ctx = context();
    ctx.authStore.setSession({ token: 'other-account-token', userId: 2, role: 'user', offline: true });
    await initializeReading(ctx.authStore, true);
    App.methods.logout.call(ctx);
    expect(offlineReading.clearSnapshot).toHaveBeenCalledWith(offlineAccount(2));
    expect(offlineReading.clearSnapshot).not.toHaveBeenCalledWith(offlineAccount(1, 'first'));
  });
  it('blocks offline mutations before they reach the network', async () => {
    const adapter = vi.fn();
    setOfflineReadOnly(true);
    await expect(api.post('/articles/mark-saved/1', { update: 'mark' }, { adapter })).rejects.toMatchObject({ code: 'ERR_OFFLINE' });
    expect(adapter).not.toHaveBeenCalled();
  });
});

describe('offline lifecycle', () => {
  it.each([
    [[], false, 0],
    [[{ state: 'failed' }], false, 0],
    [[{ state: 'pending' }], false, 1],
    [[], true, 1]
  ])('initializes the epoch and replay from one status read (%j, reconcile %s)', async (actions, needsReconciliation, requests) => {
    vi.stubGlobal('indexedDB', {});
    const auth = useAuthStore();
    auth.setSession({ token: 'validated-token', userId: 1, accountKey: 'first', role: 'user', offline: true });
    const offline = useOfflineReadingStore();
    const status = vi.spyOn(offlineDatabase, 'getSynchronizationStatus').mockResolvedValue({
      profile, actions, state: { epoch: 17, needsReconciliation, lastSync: null }
    });
    const epoch = vi.spyOn(offlineDatabase, 'getSyncState').mockResolvedValue({ epoch: 1 });
    vi.spyOn(articleSynchronization, 'start').mockImplementation(() => {});
    const replay = vi.spyOn(offline, 'synchronize').mockResolvedValue(true);
    await initializeReading(auth);
    expect(offline.sessionEpoch).toBe(17);
    expect(status).toHaveBeenCalledOnce();
    expect(epoch).not.toHaveBeenCalled();
    expect(replay).toHaveBeenCalledTimes(requests);
  });

  it('clears a stale replay error only after successful peer reconciliation', async () => {
    vi.stubGlobal('indexedDB', {});
    const offline = useOfflineReadingStore();
    offline.account = offlineAccount(1, 'first');
    offline.syncError = 'Network Error';
    const state = { epoch: 1, lastSync: 100 };
    const status = vi.spyOn(offlineDatabase, 'getSynchronizationStatus');
    for (const actions of [[{ state: 'pending' }], [{ state: 'failed' }], []]) {
      status.mockResolvedValueOnce({ profile, actions, state: { ...state, needsReconciliation: !actions.length } });
      await offline.refreshSynchronizationState();
      expect(offline.syncError).toBe('Network Error');
    }
    status.mockResolvedValueOnce({ profile, actions: [], state: { epoch: 1, lastSync: 200 } });
    await offline.refreshSynchronizationState();
    expect(offline.syncStatus).toBe('idle');
    expect(offline.syncError).toBe('');
  });

  it('validates recovery and coalesces it into one refresh', async () => {
    const authStore = useAuthStore();
    authStore.setSession({ token: 'validated-token', userId: 1, accountKey: 'first', role: 'user', offline: true });
    const offlineReadingStore = useOfflineReadingStore();
    await initializeReading(authStore, true);
    const validate = vi.spyOn(authApi, 'validateSession').mockResolvedValue({ user: { id: 1, accountKey: 'first', role: 'user' } });
    const refreshArticles = vi.fn().mockResolvedValue(true);
    const ctx = {
      selectionStore: { currentSelection: { status: 'unread' } },
      authStore, offlineReadingStore, connectivityRecoveryPromise: null, isUnmounting: false,
      overviewStore: { fetchOverviewSplit: vi.fn().mockResolvedValue(), fetchSmartFolders: vi.fn().mockResolvedValue(true) },
      $nextTick: vi.fn().mockResolvedValue(), $refs: { articleFeed: { refreshArticleIds: refreshArticles } },
      startOverviewPolling: vi.fn(), handleOverviewFailure: vi.fn(), handleConnectivityError: vi.fn()
    };
    const first = AppShell.methods.recoverConnectivity.call(ctx);
    const second = AppShell.methods.recoverConnectivity.call(ctx);
    expect(first).toBe(second);
    const result = await first;
    expect(result).toBe(true);
    expect(validate).toHaveBeenCalledExactlyOnceWith('validated-token', { identityOnly: true });
    expect(ctx.overviewStore.fetchSmartFolders).toHaveBeenCalledOnce();
    expect(refreshArticles).toHaveBeenCalledOnce();
    expect(offlineReading.refreshSnapshot).toHaveBeenCalledOnce();
    expect(offlineReadingStore.readOnly).toBe(false);
  });

  it('replays without a reload when the first online validation races network recovery', async () => {
    const authStore = useAuthStore();
    authStore.setSession({ token: 'validated-token', userId: 1, accountKey: 'first', role: 'user', offline: true });
    const offlineReadingStore = useOfflineReadingStore();
    await initializeReading(authStore, true);
    const validate = vi.spyOn(authApi, 'validateSession')
      .mockRejectedValueOnce({ code: 'ERR_NETWORK' })
      .mockResolvedValue({ user: { id: 1, accountKey: 'first', role: 'user' } });
    const replay = vi.spyOn(offlineReadingStore, 'synchronize').mockResolvedValue(true);
    const ctx = {
      authStore, offlineReadingStore, $refs: {}, $nextTick: vi.fn(), startOverviewPolling: vi.fn(),
      overviewStore: { fetchOverviewSplit: vi.fn(), fetchSmartFolders: vi.fn() }
    };
    vi.useFakeTimers();
    try {
      const recovery = AppShell.methods.recoverConnectivity.call(ctx);
      await vi.advanceTimersByTimeAsync(0);
      expect(replay).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1500);
      expect(await recovery).toBe(true);
      expect(validate).toHaveBeenCalledTimes(2);
      expect(replay).toHaveBeenCalledExactlyOnceWith(true);
      expect(offlineReadingStore.readOnly).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps downloaded articles accessible when recovery still cannot reach the backend', async () => {
    const authStore = useAuthStore();
    authStore.setSession({ token: 'validated-token', userId: 1, accountKey: 'first', role: 'user', offline: true });
    const offlineReadingStore = useOfflineReadingStore();
    await initializeReading(authStore, true);
    vi.spyOn(authApi, 'validateSession').mockRejectedValue({ response: { status: 503 } });
    const ctx = { authStore, offlineReadingStore, connectivityRecoveryPromise: null, isUnmounting: false,
      overviewLoaded: true, overviewStore: { fetchOverviewSplit: vi.fn() }, handleOverviewFailure: vi.fn() };
    expect(await AppShell.methods.recoverConnectivity.call(ctx)).toBe(false);
    expect(offlineReadingStore.readOnly).toBe(true);
    expect(ctx.overviewLoaded).toBe(true);
    expect(ctx.connectivityStatus).toBe('backend-unreachable');
    expect(ctx.handleOverviewFailure).not.toHaveBeenCalled();
  });
  it('invalid recovery expires the session without refreshing', async () => {
    const authStore = useAuthStore();
    authStore.setSession({ token: 'validated-token', userId: 1, accountKey: 'first', role: 'user', offline: true });
    const offlineReadingStore = useOfflineReadingStore();
    await initializeReading(authStore, true);
    vi.spyOn(authApi, 'validateSession').mockRejectedValue({ response: { status: 401 } });
    const expired = vi.fn();
    window.addEventListener('auth:expired', expired);
    const ctx = { authStore, offlineReadingStore, connectivityRecoveryPromise: null, isUnmounting: false,
      overviewStore: { fetchOverviewSplit: vi.fn() }, handleOverviewFailure: vi.fn() };
    expect(await AppShell.methods.recoverConnectivity.call(ctx)).toBe(false);
    expect(expired).toHaveBeenCalledOnce();
    expect(offlineReading.refreshSnapshot).not.toHaveBeenCalled();
    window.removeEventListener('auth:expired', expired);
  });
});

it('waits for the reading account before showing a fresh login and respects logout during setup', async () => {
  const pending = Promise.withResolvers();
  offlineReading.getProfile.mockReturnValueOnce(pending.promise);
  const ctx = context();
  const login = App.methods.establishSession.call(ctx, {
    token: 'new-session', user: { id: 8, role: 'user' }
  });
  const visibleDuringSetup = ctx.isAuthenticated;
  ctx.logout();
  pending.resolve(profile);
  await login;
  expect(visibleDuringSetup).toBe(false);
  expect(ctx.isAuthenticated).toBe(false);
  expect(useOfflineReadingStore().account).toBeNull();
  expect(useOfflineReadingStore().profile).toBeNull();
});

it('activates a validated replacement after clearing the previous account', async () => {
  const ctx = context();
  ctx.authStore.setSession({ token: 'old-token', userId: 7, role: 'admin' });
  vi.spyOn(authApi, 'validateSession').mockResolvedValue({ user: { id: 8, role: 'user' } });
  await App.methods.checkSession.call(ctx);
  expect(ctx.isAuthenticated).toBe(true);
  expect(ctx.authStore.userId).toBe(8);
  expect(useOfflineReadingStore().account).toEqual(offlineAccount(8));
});

it('ignores a delayed invalid recovery after another account signs in', async () => {
  const authStore = useAuthStore();
  authStore.setSession({ token: 'validated-token', userId: 1, accountKey: 'first', role: 'user', offline: true });
  const pending = Promise.withResolvers();
  vi.spyOn(authApi, 'validateSession').mockReturnValueOnce(pending.promise);
  const expired = vi.fn();
  window.addEventListener('auth:expired', expired);
  try {
    const recovery = AppShell.methods.recoverConnectivity.call({
      authStore, offlineReadingStore: useOfflineReadingStore(), isUnmounting: false
    });
    authStore.setSession({ token: 'replacement', userId: 2, role: 'user' });
    pending.reject({ response: { status: 401 } });
    expect(await recovery).toBe(false);
    expect(expired).not.toHaveBeenCalled();
    expect(authStore.userId).toBe(2);
  } finally {
    window.removeEventListener('auth:expired', expired);
  }
});
