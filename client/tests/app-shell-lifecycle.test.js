import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppShell from '../src/AppShell.vue';
import { CONNECTIVITY_ERROR_EVENT } from '../src/api/client.js';
import { ACTION_ERROR_EVENT, ACTION_SUCCESS_EVENT, notifyActionSuccess } from '../src/services/actionNotifications.js';
import { SHELL_MODE } from '../src/config/responsiveLayout.js';

// This function creates the minimal context needed by AppShell lifecycle methods.
const createLifecycleContext = () => {
  const context = {
    actionErrorTimer: null,
    handleActionError: vi.fn(),
    handleActionSuccess: vi.fn(),
    handleAppError: vi.fn(),
    handleBrowserOffline: vi.fn(),
    handleBrowserOnline: vi.fn(),
    handleConnectivityError: vi.fn(),
    isUnmounting: false,
    connectivityStatus: null,
    overviewIntervalId: null,
    unsubscribeFromSystemTheme: vi.fn()
  };

  context.getOverview = vi.fn();
  context.removeGlobalListeners = () => AppShell.methods.removeGlobalListeners.call(context);
  context.startOverviewPolling = () => AppShell.methods.startOverviewPolling.call(context);
  context.handleOverviewVisibilityChange = () => AppShell.methods.handleOverviewVisibilityChange.call(context);
  context.handleOverviewReturn = event => AppShell.methods.handleOverviewReturn.call(context, event);
  context.closeOverviewEvents = () => AppShell.methods.closeOverviewEvents.call(context);
  context.openOverviewEvents = () => AppShell.methods.openOverviewEvents.call(context);
  context.stopOverviewPolling = () => AppShell.methods.stopOverviewPolling.call(context);

  return context;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('AppShell lifecycle', () => {
  it.each([
    [SHELL_MODE.MOBILE, true, false, false],
    [SHELL_MODE.HYBRID, false, true, false],
    [SHELL_MODE.DESKTOP, false, true, true]
  ])('derives %s shell presentation from one canonical state', (
    shellMode,
    isMobileShell,
    showPersistentSidebar,
    isDesktopShell
  ) => {
    const context = { shellMode };

    expect(AppShell.computed.isMobileShell.call(context)).toBe(isMobileShell);
    expect(AppShell.computed.isHybridShell.call(context)).toBe(shellMode === SHELL_MODE.HYBRID);
    expect(AppShell.computed.isDesktopShell.call(context)).toBe(isDesktopShell);
    expect(AppShell.computed.showPersistentSidebar.call(context)).toBe(showPersistentSidebar);
  });

  it('switches shell state when the responsive breakpoint changes', () => {
    const context = {
      mobile: true
    };

    AppShell.methods.handleResponsiveShellChange.call(context);

    expect(context.mobile).toBeNull();
  });

  it.each([
    ['iPad portrait at 820 x 1180', false, true, true, true],
    ['iPad landscape at 1180 x 820', true, true, true, true],
    ['smaller tablet at 768 x 1024', false, true, true, true],
    ['mobile at 390 x 844', false, true, true, true],
    ['desktop at 1440 x 900', true, false, false, false],
    ['non-touch desktop below 1200px', true, true, false, false]
  ])('resolves pull-to-refresh eligibility for %s', (
    _viewport,
    isDesktopShell,
    isPullToRefreshViewport,
    supportsTouch,
    expected
  ) => {
    const eligible = AppShell.computed.showMobileArticleRefresh.call({
      isDesktopShell,
      isPullToRefreshViewport,
      showArticleFeed: true,
      supportsTouch
    });

    expect(eligible).toBe(expected);
  });

  it('keeps pull-to-refresh eligible while a touch tablet rotates across the shell breakpoint', () => {
    const context = {
      isPullToRefreshViewport: true,
      mobile: null,
      showArticleFeed: true,
      supportsTouch: true
    };

    context.isDesktopShell = true;
    AppShell.methods.handleResponsiveShellChange.call(context);
    expect(AppShell.computed.showMobileArticleRefresh.call(context)).toBe(true);

    context.isDesktopShell = false;
    AppShell.methods.handleResponsiveShellChange.call(context);
    expect(AppShell.computed.showMobileArticleRefresh.call(context)).toBe(true);
  });

  it('starts feed refresh through the application-owned store without mounting Sidebar', () => {
    const startRefresh = vi.fn();
    const context = {
      feedRefreshStore: { startRefresh }
    };

    AppShell.methods.refreshFeeds.call(context);

    expect(startRefresh).toHaveBeenCalledOnce();
  });

  it('reveals the mobile toolbar through reactive shell state', () => {
    const context = { mobileToolbarHidden: true };

    AppShell.methods.showMobileToolbar.call(context);

    expect(context.mobileToolbarHidden).toBe(false);
    AppShell.methods.setMobileToolbarVisibility.call(context, false);
    expect(context.mobileToolbarHidden).toBe(true);
    AppShell.methods.setMobileToolbarVisibility.call(context, true);
    expect(context.mobileToolbarHidden).toBe(false);
  });

  it('refreshes database data once without reloading settings after crawl completion', () => {
    const context = {
      forceReload: vi.fn(),
      overviewStore: { scheduleSmartFolderCountsRefresh: vi.fn() },
      getOverview: vi.fn()
    };
    const watcher = AppShell.watch['feedRefreshStore.successfulCompletionId'];

    watcher.call(context, 1, 0);
    watcher.call(context, 1, 1);

    expect(context.getOverview).toHaveBeenCalledWith(false);
    expect(context.overviewStore.scheduleSmartFolderCountsRefresh).toHaveBeenCalledOnce();
    expect(context.forceReload).not.toHaveBeenCalled();
  });

  it.each([[false, 60], [true, 300]])('polls every %s hidden / %i seconds without notification or service-worker support', (hidden, seconds) => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
    const context = createLifecycleContext();

    AppShell.methods.startOverviewPolling.call(context);
    vi.advanceTimersByTime(seconds * 1000 - 1);
    expect(context.getOverview).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(context.getOverview).toHaveBeenCalledOnce();
    expect(context.getOverview).toHaveBeenCalledWith(false);
  });

  it('refreshes peer counts on foreground even without badge support', async () => {
    const context = createLifecycleContext();
    context.overviewStore = { hasOverviewCounts: true, fetchOverviewCounts: vi.fn() };
    await context.handleOverviewVisibilityChange();
    expect(context.overviewStore.fetchOverviewCounts).toHaveBeenCalledWith({
      background: true, checkArrivals: false, checkFolders: true
    });
  });

  it('coalesces focus and page restoration without postponing the regular poll', async () => {
    const context = createLifecycleContext();
    context.overviewStore = { hasOverviewCounts: true, fetchOverviewCounts: vi.fn(), pollSmartFolderCounts: vi.fn() };
    AppShell.methods.registerGlobalListeners.call(context);
    context.startOverviewPolling();
    vi.advanceTimersByTime(59000);
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(context.overviewStore.fetchOverviewCounts).toHaveBeenCalledOnce();
    expect(context.getOverview).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(context.overviewStore.fetchOverviewCounts).toHaveBeenCalledTimes(2);
    context.removeGlobalListeners();
    context.stopOverviewPolling();
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(context.overviewStore.fetchOverviewCounts).toHaveBeenCalledTimes(2);
  });

  it('catches up after an initial stream outage and reopens after page restoration', async () => {
    const context = createLifecycleContext();
    context.authStore = { token: 'test-session' };
    const refresh = vi.fn();
    context.overviewStore = { hasOverviewCounts: true, fetchOverviewCounts: refresh };
    const connect = vi.fn(async () => ({ ok: true, body: new ReadableStream() }))
      .mockResolvedValueOnce({ ok: false, status: 503 });
    vi.stubGlobal('fetch', connect);
    AppShell.methods.registerGlobalListeners.call(context);
    try {
      context.startOverviewPolling();
      await vi.advanceTimersByTimeAsync(4000);
      expect(refresh).toHaveBeenCalledOnce();
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      expect(connect.mock.calls.at(-1)[1].signal.aborted).toBe(true);
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      await vi.advanceTimersByTimeAsync(500);
      expect(connect).toHaveBeenCalledTimes(3);
      expect(refresh).toHaveBeenCalledTimes(2);
      context.authStore.token = 'different-session';
      window.dispatchEvent(new Event('focus'));
      context.authStore.token = null;
      await vi.advanceTimersByTimeAsync(500);
      expect(refresh).toHaveBeenCalledTimes(2);
    } finally {
      context.removeGlobalListeners();
      context.stopOverviewPolling();
      vi.unstubAllGlobals();
    }
  });

  it('refreshes on streamed changes and reconnect, falls back to polling and stops on teardown', async () => {
    const context = createLifecycleContext();
    context.authStore = { token: 'test-session' };
    const refresh = vi.fn();
    context.overviewStore = { hasOverviewCounts: true, fetchOverviewCounts: refresh, pollSmartFolderCounts: vi.fn() };
    let stream;
    const connect = vi.fn(async () => ({
      ok: true, body: new ReadableStream({ start(controller) { stream = controller; } })
    }));
    vi.stubGlobal('fetch', connect);
    try {
      context.startOverviewPolling();
      await vi.advanceTimersByTimeAsync(0);
      expect(connect).toHaveBeenCalledWith(expect.stringMatching(/\/manager\/overview-events$/), expect.objectContaining({
        headers: { Accept: 'text/event-stream', Authorization: 'Bearer test-session' }
      }));
      stream.enqueue(new TextEncoder().encode('event: counts-changed\ndata: {}\n\n'.repeat(2)));
      await vi.advanceTimersByTimeAsync(300);
      expect(refresh).toHaveBeenCalledOnce();
      stream.close();
      await vi.advanceTimersByTimeAsync(4000);
      expect(connect).toHaveBeenCalledTimes(2);
      expect(refresh).toHaveBeenCalledTimes(2);
      connect.mockResolvedValue({ ok: false, status: 401 });
      stream.close();
      await vi.advanceTimersByTimeAsync(60000);
      expect(connect).toHaveBeenCalledTimes(3);
      expect(context.getOverview).toHaveBeenCalledOnce();
      context.stopOverviewPolling();
      expect(connect.mock.calls.at(-1)[1].signal.aborted).toBe(true);
    } finally {
      context.stopOverviewPolling();
      vi.unstubAllGlobals();
    }
  });

  it('checks for stale Smart Folder counts on online overview polls only', () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const context = createLifecycleContext();
    context.overviewStore = { pollSmartFolderCounts: vi.fn() };
    context.offlineReadingStore = { synchronize: vi.fn(), readOnly: true };
    context.startOverviewPolling();
    vi.advanceTimersByTime(60000);
    expect(context.overviewStore.pollSmartFolderCounts).not.toHaveBeenCalled();
    context.offlineReadingStore.readOnly = false;
    vi.advanceTimersByTime(60000);
    expect(context.overviewStore.pollSmartFolderCounts).toHaveBeenCalledOnce();
  });

  it('switches between foreground and background intervals without duplicate polls', () => {
    const context = createLifecycleContext();
    AppShell.methods.registerGlobalListeners.call(context);
    context.startOverviewPolling();
    vi.advanceTimersByTime(30 * 1000);

    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(300 * 1000 - 1);
    expect(context.getOverview).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(context.getOverview).toHaveBeenCalledTimes(1);

    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(60 * 1000 - 1);
    expect(context.getOverview).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(context.getOverview).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(300 * 1000);
    expect(context.getOverview).toHaveBeenCalledTimes(7);
    context.removeGlobalListeners();
  });

  it('revalidates a disconnected session on return without waiting for an online event', () => {
    const context = createLifecycleContext();
    context.authStore = { token: 'saved' };
    context.offlineReadingStore = { synchronize: vi.fn() };
    context.connectivityStatus = 'backend-unreachable';
    context.recoverConnectivity = vi.fn();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    context.handleOverviewVisibilityChange();
    expect(context.recoverConnectivity).not.toHaveBeenCalled();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    context.handleOverviewVisibilityChange();
    expect(context.recoverConnectivity).toHaveBeenCalledOnce();
    expect(context.offlineReadingStore.synchronize).not.toHaveBeenCalled();
    expect(context.overviewIntervalId).toBeNull();
  });

  it('does not resume stopped polling when visibility changes', () => {
    const context = createLifecycleContext();
    AppShell.methods.registerGlobalListeners.call(context);
    context.startOverviewPolling();
    context.stopOverviewPolling();
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(300 * 1000);
    expect(context.getOverview).not.toHaveBeenCalled();
    context.removeGlobalListeners();
  });

  it('creates overview polling only once', () => {
    const context = createLifecycleContext();
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

    AppShell.methods.startOverviewPolling.call(context);
    AppShell.methods.startOverviewPolling.call(context);

    expect(setIntervalSpy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(1);
  });

  it('keeps one effective copy of each global listener across registration', () => {
    const context = createLifecycleContext();

    AppShell.methods.registerGlobalListeners.call(context);
    AppShell.methods.registerGlobalListeners.call(context);
    window.dispatchEvent(new CustomEvent(ACTION_ERROR_EVENT, {
      detail: { message: 'Retry later' }
    }));
    window.dispatchEvent(new CustomEvent('app:error', {
      detail: { type: 'overview' }
    }));
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new CustomEvent(CONNECTIVITY_ERROR_EVENT));

    expect(context.handleActionError).toHaveBeenCalledOnce();
    notifyActionSuccess('Preference saved');
    expect(context.handleActionSuccess).toHaveBeenCalledOnce();
    expect(context.handleAppError).toHaveBeenCalledOnce();
    expect(context.handleBrowserOffline).toHaveBeenCalledOnce();
    expect(context.handleBrowserOnline).toHaveBeenCalledOnce();
    expect(context.handleConnectivityError).toHaveBeenCalledOnce();

    AppShell.methods.removeGlobalListeners.call(context);
  });

  it('removes global listeners and clears timers during unmount', () => {
    const context = createLifecycleContext();
    context.uiStore = { stopThemeSync: vi.fn() };
    const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener');
    AppShell.methods.registerGlobalListeners.call(context);
    const removeDocumentListenerSpy = vi.spyOn(document, 'removeEventListener');
    context.overviewIntervalId = setInterval(() => {}, 300 * 1000);
    context.actionErrorTimer = setTimeout(() => {}, 6000);

    AppShell.beforeUnmount.call(context);

    expect(removeEventListenerSpy).toHaveBeenCalledWith(
      ACTION_ERROR_EVENT,
      context.handleActionError
    );
    expect(removeEventListenerSpy).toHaveBeenCalledWith(ACTION_SUCCESS_EVENT, context.handleActionSuccess);
    expect(removeEventListenerSpy).toHaveBeenCalledWith('app:error', context.handleAppError);
    expect(removeEventListenerSpy).toHaveBeenCalledWith(
      CONNECTIVITY_ERROR_EVENT,
      context.handleConnectivityError
    );
    expect(removeEventListenerSpy).toHaveBeenCalledWith('offline', context.handleBrowserOffline);
    expect(removeEventListenerSpy).toHaveBeenCalledWith('online', context.handleBrowserOnline);
    expect(removeEventListenerSpy.mock.calls.some(([type]) => type === 'auth:expired')).toBe(false);
    expect(removeDocumentListenerSpy).toHaveBeenCalledWith('visibilitychange', context.handleOverviewVisibilityChange);
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(300 * 1000);
    expect(context.getOverview).not.toHaveBeenCalled();
    expect(context.unsubscribeFromSystemTheme).toHaveBeenCalledOnce();
    expect(context.uiStore.stopThemeSync).toHaveBeenCalledOnce();
    expect(context.overviewIntervalId).toBeNull();
    expect(context.actionErrorTimer).toBeNull();
    expect(context.isUnmounting).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the success presentation only until the next error', () => {
    const context = { actionErrorId: 0, actionErrorTimer: null };
    context.showActionError = message => AppShell.methods.showActionError.call(context, message);
    context.dismissActionError = () => AppShell.methods.dismissActionError.call(context);
    AppShell.methods.handleActionSuccess.call(context, { detail: { message: 'Preference saved' } });
    expect(context.actionErrorMessage).toBe('Preference saved');
    expect(context.actionNoticeSuccess).toBe(true);
    context.showActionError('Could not save');
    expect(context.actionNoticeSuccess).toBe(false);
    vi.advanceTimersByTime(60000);
    expect(context.actionErrorMessage).toBe('Could not save');
    context.dismissActionError();
    expect(context.actionErrorMessage).toBe('');
  });

  it('keeps failures during retry, blocks duplicate retries, and clears successful retries', async () => {
    const context = { actionErrorId: 0, actionErrorTimer: null };
    context.showActionError = message => AppShell.methods.showActionError.call(context, message);
    context.dismissActionError = () => AppShell.methods.dismissActionError.call(context);
    let finish;
    const retry = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    AppShell.methods.handleActionError.call(context, { detail: { message: 'Save failed', retry } });
    const pending = AppShell.methods.retryActionError.call(context);
    await AppShell.methods.retryActionError.call(context);
    expect(retry).toHaveBeenCalledOnce();
    expect(context.actionErrorMessage).toBe('Save failed');
    expect(context.actionErrorRetrying).toBe(true);
    finish();
    await pending;
    expect(context.actionErrorMessage).toBe('');
    expect(context.actionErrorRetrying).toBe(false);
  });

  it('acknowledges unrelated successes without erasing an unresolved failure', () => {
    const context = { actionErrorMessage: 'Save failed', actionNoticeSuccess: false, showActionError: vi.fn() };
    AppShell.methods.handleActionSuccess.call(context, { detail: { message: 'Something else saved' } });
    expect(context.showActionError).not.toHaveBeenCalled();
    expect(context.actionErrorMessage).toBe('Save failed');
    expect(context.actionAcknowledgment).toBe('Something else saved');
    vi.advanceTimersByTime(6000);
    expect(context.actionAcknowledgment).toBe('');
    expect(context.actionErrorMessage).toBe('Save failed');
  });

  it('keeps recoverable failures visible until dismissal', () => {
    const context = {
      actionErrorId: 0,
      actionErrorMessage: '',
      actionErrorTimer: null
    };
    // This function connects the timeout callback to the component method.
    context.dismissActionError = () => AppShell.methods.dismissActionError.call(context);

    AppShell.methods.showActionError.call(context, 'First failure');
    AppShell.methods.showActionError.call(context, 'Latest failure');

    expect(context.actionErrorMessage).toBe('Latest failure');
    expect(context.actionErrorId).toBe(2);
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(60000);
    expect(context.actionErrorMessage).toBe('Latest failure');
    context.dismissActionError();
    expect(context.actionErrorMessage).toBe('');
    expect(context.actionErrorTimer).toBeNull();
  });

  it('routes legacy offline errors into degraded mode without using the fatal channel', () => {
    const context = {
      handleConnectivityError: vi.fn(),
      uiStore: {
        setFatalError: vi.fn()
      }
    };
    const fatalError = {
      message: 'Backend unavailable',
      type: 'offline'
    };

    AppShell.methods.handleAppError.call(context, { detail: fatalError });

    expect(context.handleConnectivityError).toHaveBeenCalledOnce();
    expect(context.uiStore.setFatalError).not.toHaveBeenCalled();
  });

  it('routes recoverable and fatal application errors to their owned surfaces', () => {
    const context = {
      showActionError: vi.fn(),
      handleConnectivityError: vi.fn(),
      uiStore: { setFatalError: vi.fn() }
    };

    AppShell.methods.handleActionError.call(context, {
      detail: { message: 'Try the action again' }
    });
    AppShell.methods.handleAppError.call(context, {
      detail: { type: 'overview', message: 'Overview unavailable' }
    });

    expect(context.showActionError).toHaveBeenCalledWith('Try the action again');
    expect(context.uiStore.setFatalError).toHaveBeenCalledWith({
      type: 'overview', message: 'Overview unavailable'
    });
  });

  it('handles unsupported and clear-less application badge platforms', async () => {
    const originalServiceWorker = navigator.serviceWorker;
    const originalSetAppBadge = navigator.setAppBadge;
    const originalClearAppBadge = navigator.clearAppBadge;

    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: undefined });
    await AppShell.methods.setBadge(4);

    const setAppBadge = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {} });
    Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: setAppBadge });
    Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: undefined });
    await AppShell.methods.setBadge(0);
    expect(setAppBadge).toHaveBeenCalledWith(0);

    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: originalServiceWorker });
    Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: originalSetAppBadge });
    Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: originalClearAppBadge });
  });

  it('applies theme and badge watcher updates only through shell services', () => {
    const context = {
      setBadge: vi.fn()
    };

    AppShell.watch['uiStore.themeMode'].call(context, 'dark');
    AppShell.watch['uiStore.themeMode'].call(context, '');
    AppShell.watch['overviewStore.unreadCount'].handler.call(context, 12);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(context.setBadge).toHaveBeenCalledWith(12);
  });

  it('shows browser-offline status immediately and stops polling', () => {
    const context = {
      connectivityStatus: null,
      stopOverviewPolling: vi.fn()
    };

    AppShell.methods.handleBrowserOffline.call(context);

    expect(context.connectivityStatus).toBe('browser-offline');
    expect(context.stopOverviewPolling).toHaveBeenCalledOnce();
  });

  it('starts one recovery check when the browser reports online', () => {
    const context = {
      connectivityStatus: 'browser-offline',
      recoverConnectivity: vi.fn().mockResolvedValue(true)
    };

    AppShell.methods.handleBrowserOnline.call(context);

    expect(context.connectivityStatus).toBe('backend-unreachable');
    expect(context.recoverConnectivity).toHaveBeenCalledOnce();
  });
});

it('refreshes the badge on return even when the unread total stays zero', async () => {
  vi.stubGlobal('navigator', { setAppBadge: vi.fn() });
  const overviewStore = { hasOverviewCounts: true, unreadCount: 0, fetchOverviewCounts: vi.fn().mockResolvedValue(true) };
  const setBadge = vi.fn();
  await AppShell.methods.handleOverviewVisibilityChange.call({ overviewStore, setBadge, overviewIntervalId: null });
  vi.unstubAllGlobals();
  expect(overviewStore.fetchOverviewCounts).toHaveBeenCalledOnce();
  expect(setBadge).toHaveBeenCalledWith(0);
});
