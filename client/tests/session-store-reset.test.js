import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchSettings } from '../src/api/settings';
import { fetchTopTags } from '../src/api/tags';
import { useAuthStore } from '../src/store/auth.js';
import { useOverviewStore } from '../src/store/overview.js';
import { useSelectionStore } from '../src/store/selection.js';
import { useUiStore } from '../src/store/ui.js';
import { useFeedRefreshStore } from '../src/store/feedRefresh.js';

vi.mock('../src/api/settings', () => ({
  fetchSettings: vi.fn()
}));

vi.mock('../src/api/manager', () => ({
  fetchOverview: vi.fn(),
  fetchOverviewCounts: vi.fn(),
  fetchOverviewLite: vi.fn()
}));

vi.mock('../src/api/smartfolders', () => ({
  fetchSmartFolderCounts: vi.fn(),
  fetchSmartFolders: vi.fn()
}));

vi.mock('../src/api/tags', () => ({
  fetchTopTags: vi.fn()
}));

// This function creates a request whose completion is controlled by the session-transition test.
const deferred = () => {
  let resolve;
  const promise = new Promise(resolvePromise => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
});

describe('coordinated Pinia session reset', () => {
  it('loads the saved article link preference and clears it on logout', async () => {
    fetchSettings.mockResolvedValueOnce({ data: { openArticleLinksInNewTab: true } });
    const selectionStore = useSelectionStore();
    const uiStore = useUiStore();
    await selectionStore.fetchSettings();
    expect(uiStore.openArticleLinksInNewTab).toBe(true);
    useAuthStore().clearSession();
    expect(uiStore.openArticleLinksInNewTab).toBe(false);
  });

  // This test verifies logout clears every user-owned store before an obsolete resource can complete.
  it('resets all focused state and ignores a resource response that resolves after logout', async () => {
    const oldTags = deferred();
    fetchTopTags.mockReturnValueOnce(oldTags.promise);
    const authStore = useAuthStore();
    const selectionStore = useSelectionStore();
    const overviewStore = useOverviewStore();
    const uiStore = useUiStore();
    const feedRefreshStore = useFeedRefreshStore();

    authStore.setSession({ token: 'old-token', role: 'admin' });
    selectionStore.$patch({
      activeSmartFolderMarkAsReadOnScroll: true,
      briefingIncludeOnlyUnreadArticles: true,
      briefingMarkAsReadOnScroll: true,
      briefingPrioritizeHighTrust: true,
      briefingShowOnlyDevelopingEventArticles: true,
      briefingSelectionPeriod: '24h',
      currentSelection: {
        ...selectionStore.currentSelection,
        categoryId: '4',
        feedId: '8',
        search: 'private query',
        tag: 'private'
      },
      settingsError: { message: 'old settings error' },
      settingsStatus: 'error'
    });
    overviewStore.$patch({
      briefingCount: 1,
      categories: [{ id: 4, feeds: [{ id: 8 }] }],
      openedOriginalCount: 2,
      savedCount: 3,
      hotCount: 4,
      overviewCountsError: { message: 'old counts error' },
      overviewCountsStatus: 'error',
      overviewStructureError: { message: 'old overview error' },
      overviewStructureStatus: 'error',
      readCount: 5,
      smartFolderCountsError: { message: 'old folder counts error' },
      smartFolderCountsStatus: 'error',
      smartFolders: [{ id: 6, name: 'Private folder' }],
      smartFoldersError: { message: 'old folders error' },
      smartFoldersStatus: 'error',
      topTags: [{ name: 'private', count: 7 }],
      unreadCount: 8,
      unreadsSinceLastUpdate: 9
    });
    uiStore.$patch({
      chatAssistantOpen: true,
      fatalError: { type: 'offline' },
      htmlXpathDraft: { url: 'https://private.example/' },
      mobileSearchOpen: true,
      searchQuery: 'private draft',
      showModal: 'Settings',
      themeMode: 'dark'
    });
    feedRefreshStore.$patch({
      currentJobId: 'private-job',
      running: true,
      completionStatus: 'running',
      progress: {
        ...feedRefreshStore.progress,
        visible: true,
        logs: ['Private feed name']
      }
    });
    const oldRefreshGeneration = feedRefreshStore.refreshGeneration;

    const oldRequest = overviewStore.fetchTopTags();
    const oldRequestIds = {
      overviewCountsRequestId: overviewStore.overviewCountsRequestId,
      overviewStructureRequestId: overviewStore.overviewStructureRequestId,
      settingsRequestId: selectionStore.settingsRequestId,
      smartFolderCountsRequestId: overviewStore.smartFolderCountsRequestId,
      smartFoldersRequestId: overviewStore.smartFoldersRequestId,
      topTagsRequestId: overviewStore.topTagsRequestId
    };
    authStore.clearSession();

    expect(authStore).toMatchObject({ token: null, role: null });
    expect(selectionStore.currentSelection).toMatchObject({
      categoryId: '%',
      feedId: '%',
      search: null,
      status: 'unread',
      tag: null
    });
    expect(selectionStore).toMatchObject({
      activeSmartFolderMarkAsReadOnScroll: false,
      briefingIncludeOnlyUnreadArticles: false,
      briefingMarkAsReadOnScroll: false,
      briefingPrioritizeHighTrust: false,
      briefingShowOnlyDevelopingEventArticles: false,
      briefingSelectionPeriod: '7d',
      settingsError: null,
      settingsStatus: 'idle'
    });
    expect(selectionStore.settingsRequestId).toBeGreaterThan(oldRequestIds.settingsRequestId);
    expect(overviewStore.overviewCountsRequestId)
      .toBeGreaterThan(oldRequestIds.overviewCountsRequestId);
    expect(overviewStore.overviewStructureRequestId)
      .toBeGreaterThan(oldRequestIds.overviewStructureRequestId);
    expect(overviewStore.smartFolderCountsRequestId)
      .toBeGreaterThan(oldRequestIds.smartFolderCountsRequestId);
    expect(overviewStore.smartFoldersRequestId)
      .toBeGreaterThan(oldRequestIds.smartFoldersRequestId);
    expect(overviewStore.topTagsRequestId).toBeGreaterThan(oldRequestIds.topTagsRequestId);
    expect(overviewStore).toMatchObject({
      briefingCount: 0,
      categories: [],
      openedOriginalCount: 0,
      savedCount: 0,
      hotCount: 0,
      overviewCountsError: null,
      overviewCountsStatus: 'idle',
      overviewStructureError: null,
      overviewStructureStatus: 'idle',
      readCount: 0,
      smartFolderCountsError: null,
      smartFolderCountsStatus: 'idle',
      smartFolders: [],
      smartFoldersError: null,
      smartFoldersStatus: 'idle',
      topTags: [],
      topTagsError: null,
      topTagsStatus: 'idle',
      unreadCount: 0,
      unreadsSinceLastUpdate: 0
    });
    expect(uiStore).toMatchObject({
      chatAssistantOpen: false,
      fatalError: null,
      htmlXpathDraft: null,
      mobileSearchOpen: false,
      searchQuery: '',
      showModal: '',
      themeMode: null
    });
    expect(feedRefreshStore).toMatchObject({
      completionStatus: 'idle',
      currentJobId: null,
      error: null,
      running: false
    });
    expect(feedRefreshStore.progress).toMatchObject({
      logs: [],
      visible: false
    });
    expect(feedRefreshStore.refreshGeneration).toBeGreaterThan(oldRefreshGeneration);

    oldTags.resolve({ data: { tags: [{ name: 'leaked', count: 99 }] } });
    await expect(oldRequest).resolves.toBe(false);
    expect(overviewStore.topTags).toEqual([]);
    expect(overviewStore.topTagsStatus).toBe('idle');
  });

  // This test verifies a previous user's settings cannot overwrite the next user's successful state.
  it('keeps the new session state when an old request resolves after the next login', async () => {
    const oldSettings = deferred();
    const newSettings = deferred();
    fetchSettings
      .mockReturnValueOnce(oldSettings.promise)
      .mockReturnValueOnce(newSettings.promise);
    const authStore = useAuthStore();
    const selectionStore = useSelectionStore();
    const uiStore = useUiStore();

    authStore.setSession({ token: 'old-token', role: 'user' });
    const oldRequest = selectionStore.fetchSettings();
    authStore.clearSession();
    authStore.setSession({ token: 'new-token', role: 'admin' });
    const newRequest = selectionStore.fetchSettings();

    newSettings.resolve({
      data: {
        categoryId: '12',
        themeMode: 'dark',
        viewMode: 'headlines'
      }
    });
    await expect(newRequest).resolves.toBe(true);
    oldSettings.resolve({
      data: {
        categoryId: '3',
        themeMode: 'light',
        viewMode: 'reader'
      }
    });
    await expect(oldRequest).resolves.toBe(false);

    expect(authStore).toMatchObject({ token: 'new-token', role: 'admin' });
    expect(selectionStore.currentSelection).toMatchObject({
      categoryId: '12',
      viewMode: 'headlines'
    });
    expect(selectionStore.settingsStatus).toBe('success');
    expect(uiStore.themeMode).toBe('dark');
  });
});

it('invalidates in-flight resources when their owning stores reset independently', async () => {
  const selection = useSelectionStore();
  const overview = useOverviewStore();
  const settings = deferred();
  const tags = deferred();
  fetchSettings.mockReturnValueOnce(settings.promise);
  fetchTopTags.mockReturnValueOnce(tags.promise);
  const loading = selection.fetchSettings();
  const tagging = overview.fetchTopTags();
  selection.resetSessionState();
  overview.resetSessionState();
  settings.resolve({ data: { viewMode: 'reader', onboardingCompleted: true } });
  tags.resolve({ data: { tags: [{ name: 'previous account', count: 2 }] } });
  await Promise.all([loading, tagging]);
  expect(selection.currentSelection.viewMode).toBe('expanded');
  expect(selection.onboardingCompleted).toBe(false);
  expect(overview.topTags).toEqual([]);
  expect(overview.topTagsStatus).toBe('idle');
});

it('clears private selection and counts on a change of account identity', () => {
  const auth = useAuthStore();
  auth.setSession({ token: 'active', userId: 1 });
  useSelectionStore().currentSelection.search = 'private query';
  useOverviewStore().unreadCount = 93;
  auth.setSession({ token: 'active', userId: 2 });
  expect(useSelectionStore().currentSelection.search).toBeNull();
  expect(useOverviewStore().unreadCount).toBe(0);
});
