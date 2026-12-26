import { config, flushPromises, mount, shallowMount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DesktopToolbar from '../src/components/shell/DesktopToolbar.vue';
import MobileMenuOverlay from '../src/components/shell/MobileMenuOverlay.vue';
import MobileToolbar from '../src/components/shell/MobileToolbar.vue';
import { saveThemeMode } from '../src/api/settings.js';
import { useOverviewStore } from '../src/store/overview.js';
import { useSelectionStore } from '../src/store/selection.js';
import { useUiStore } from '../src/store/ui.js';

const pushMocks = vi.hoisted(() => ({
  getState: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn()
}));

vi.mock('../src/services/pushNotifications.js', () => ({
  getPushNotificationState: pushMocks.getState,
  subscribeToPushNotifications: pushMocks.subscribe,
  unsubscribeFromPushNotifications: pushMocks.unsubscribe
}));

vi.mock('../src/api/settings.js', async importOriginal => {
  const actual = await importOriginal();
  return {
    ...actual,
    saveThemeMode: vi.fn(),
    saveViewMode: vi.fn().mockResolvedValue({})
  };
});

// This function creates isolated domain stores for toolbar and mobile-menu behavior.
const createStores = ({ AIEnabled = true, AssistantEnabled = true } = {}) => {
  const pinia = createPinia();
  setActivePinia(pinia);
  config.global.plugins = [pinia];
  const selectionStore = useSelectionStore(pinia);
  const overviewStore = useOverviewStore(pinia);
  const uiStore = useUiStore(pinia);

  selectionStore.$patch({
    currentSelection: {
      ...selectionStore.currentSelection,
      AIEnabled,
      AssistantEnabled,
      categoryId: '%',
      grouping: 'none',
      smartFolderId: null,
      sort: 'desc',
      status: 'unread',
      viewMode: 'expanded'
    }
  });
  overviewStore.$patch({
    hasOverviewCounts: true,
    briefingCount: 8,
    categories: [{
      id: 10,
      name: 'Technology',
      unreadCount: 4
    }],
    openedOriginalCount: 3,
    savedCount: 2,
    hotCount: 1,
    readCount: 9,
    smartFolders: [{
      id: 20,
      name: 'Research',
      ArticleCount: 6,
      query: 'tag:research'
    }],
    unreadCount: 12
  });
  uiStore.$patch({
    chatAssistantOpen: false,
    searchQuery: '',
    themeMode: 'system'
  });

  return { overviewStore, pinia, selectionStore, uiStore };
};

// This function mounts the desktop toolbar against the split Pinia store contract.
const mountDesktopToolbar = () => shallowMount(DesktopToolbar);

// This function mounts the mobile toolbar against the split Pinia store contract.
const mountMobileToolbar = () => mount(MobileToolbar, {
  global: {}
});

// This function mounts the mobile menu against the split Pinia store contract.
const mountMobileMenu = (mobile = true) => mount(MobileMenuOverlay, {
  props: { mobile },
  global: {}
});

beforeEach(() => {
  vi.clearAllMocks();
  pushMocks.getState.mockReset().mockResolvedValue({
    available: false,
    permission: 'unsupported',
    publicKey: null,
    reason: 'unsupported',
    subscribed: false
  });
  pushMocks.subscribe.mockReset().mockResolvedValue(null);
  pushMocks.unsubscribe.mockReset().mockResolvedValue(false);
  window.localStorage.clear();
});

afterEach(() => {
  document.body.classList.remove('mobile-options-open');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DesktopToolbar behavior coverage', () => {
  it('opens the active selection configuration from the navbar', async () => {
    const { selectionStore, uiStore } = createStores();
    const wrapper = mountDesktopToolbar();

    await wrapper.get('button[aria-label="Tune your unread selection"]').trigger('click');
    expect(uiStore.showModal).toBe('UnreadConfiguration');

    selectionStore.currentSelection.status = 'briefing';
    await wrapper.vm.$nextTick();
    expect(wrapper.find('button[aria-label="Tune your unread selection"]').exists()).toBe(false);
    await wrapper.get('button[aria-label="Tune your briefing"]').trigger('click');
    expect(uiStore.showModal).toBe('BriefingPreferences');

    for (const status of ['hot', 'saved', 'read', 'openedOriginal']) {
      selectionStore.currentSelection.status = status;
      await wrapper.vm.$nextTick();
      expect(wrapper.find('button[aria-label="Tune your briefing"]').exists()).toBe(false);
      uiStore.setShowModal('');
      await wrapper.get(`button[aria-label="Tune your ${status} selection"]`).trigger('click');
      expect(uiStore.showModal).toBe('UnreadConfiguration');
    }
    selectionStore.currentSelection.status = 'unknown';
    await wrapper.vm.$nextTick();
    expect(wrapper.find('button[aria-label^="Tune your"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('hides desktop and mobile chat controls when only non-assistant AI is enabled', () => {
    createStores({ AIEnabled: true, AssistantEnabled: false });

    const desktop = mountDesktopToolbar();
    const mobile = mountMobileMenu(true);

    expect(desktop.find('.toolbar-chat-button').exists()).toBe(false);
    expect(desktop.vm.toolbarDropdowns.some(item => item.type === 'grouping')).toBe(true);
    expect(mobile.text()).not.toContain('Chat assistant');
  });

  it('validates debounced searches and responds to compact-search lifecycle events', async () => {
    vi.useFakeTimers();
    const stores = createStores();
    const selectSearch = vi.spyOn(stores.selectionStore, 'setSelectedSearch')
      .mockImplementation(() => {});
    const setSearchQuery = vi.spyOn(stores.uiStore, 'setSearchQuery');
    const mediaQuery = {
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    };
    vi.stubGlobal('matchMedia', vi.fn(() => mediaQuery));
    const wrapper = mountDesktopToolbar();
    const input = wrapper.get('.toolbar-search-input');

    expect(input.attributes('placeholder')).toContain('Search for words');

    const mediaQueryChange = mediaQuery.addEventListener.mock.calls[0][1];
    mediaQueryChange({ matches: true });
    await wrapper.vm.$nextTick();
    expect(input.attributes('placeholder')).toBe('Search');

    await wrapper.get('.toolbar-search-button').trigger('click');
    expect(wrapper.get('.toolbar-search').classes()).toContain('toolbar-search-open');

    await input.setValue('titel:ai');
    await vi.advanceTimersByTimeAsync(300);
    expect(setSearchQuery).toHaveBeenCalledWith('titel:ai');
    expect(selectSearch).not.toHaveBeenCalled();
    expect(wrapper.get('.toolbar-search').classes()).toContain('toolbar-search-invalid');

    await input.setValue('tag:ai');
    await vi.advanceTimersByTimeAsync(300);
    expect(selectSearch).toHaveBeenCalledWith('tag:ai');

    await input.trigger('keydown', { key: 'Escape' });
    expect(wrapper.vm.isCompactSearchOpen).toBe(false);

    window.dispatchEvent(new Event('rssmonster:focus-search'));
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.isCompactSearchOpen).toBe(true);

    input.element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(wrapper.vm.isCompactSearchOpen).toBe(true);

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(wrapper.vm.isCompactSearchOpen).toBe(false);

    await wrapper.get('.toolbar-search-button').trigger('click');
    await wrapper.get('.toolbar-search-button').trigger('click');
    expect(wrapper.vm.isCompactSearchOpen).toBe(false);
    wrapper.unmount();
    expect(mediaQuery.removeEventListener).toHaveBeenCalledWith('change', mediaQueryChange);
  });

  it('routes every dropdown type and leaves an unchanged grouping alone', () => {
    const stores = createStores();
    const setStatus = vi.spyOn(stores.selectionStore, 'setSelectedStatus').mockImplementation(() => {});
    const setViewMode = vi.spyOn(stores.selectionStore, 'setViewMode').mockImplementation(() => {});
    const setSort = vi.spyOn(stores.selectionStore, 'setSelectedSort').mockImplementation(() => {});
    const setGrouping = vi.spyOn(stores.selectionStore, 'setGrouping').mockImplementation(() => {});
    const wrapper = mountDesktopToolbar();

    wrapper.vm.dropdownOptionOpenedOriginal('status', 'read');
    wrapper.vm.dropdownOptionOpenedOriginal('viewMode', 'headlines');
    wrapper.vm.dropdownOptionOpenedOriginal('sort', 'asc');
    wrapper.vm.dropdownOptionOpenedOriginal('grouping', 'none');
    wrapper.vm.dropdownOptionOpenedOriginal('grouping', 'event');
    wrapper.vm.dropdownOptionOpenedOriginal('unknown', 'ignored');

    expect(setStatus).toHaveBeenCalledWith('read');
    expect(setViewMode).toHaveBeenCalledWith('headlines');
    expect(setSort).toHaveBeenCalledWith('asc');
    expect(setGrouping).toHaveBeenCalledOnce();
    expect(setGrouping).toHaveBeenCalledWith('event');
  });

  it('exposes fallback dropdown labels and toggles chat and child reload events', async () => {
    const stores = createStores();
    stores.selectionStore.currentSelection.status = 'archived';
    stores.selectionStore.currentSelection.viewMode = 'compact';
    stores.selectionStore.currentSelection.sort = 'custom';
    stores.selectionStore.currentSelection.grouping = 'custom';
    const setSearchQuery = vi.spyOn(stores.uiStore, 'setSearchQuery');
    const setChatOpen = vi.spyOn(stores.uiStore, 'setChatAssistantOpen');
    const wrapper = mountDesktopToolbar();

    const dropdowns = wrapper.vm.toolbarDropdowns;
    expect(dropdowns.find(item => item.type === 'status').selectedLabel).toBe('Archived');
    expect(dropdowns.find(item => item.type === 'viewMode').selectedLabel).toBe('Compact');
    expect(dropdowns.find(item => item.type === 'sort').selectedLabel).toBe('');
    expect(dropdowns.find(item => item.type === 'grouping').selectedLabel).toBe('None');

    await wrapper.get('.toolbar-chat-button').trigger('click');
    expect(setSearchQuery).toHaveBeenCalledWith(null);
    expect(setChatOpen).toHaveBeenCalledWith(true);

    await wrapper.get('.toolbar-settings-button').trigger('click');
    expect(wrapper.emitted('open-settings')).toHaveLength(1);
  });

  it('persists a theme and keeps the new choice when saving fails', async () => {
    const stores = createStores();
    const wrapper = mount(DesktopToolbar);
    const choose = async label => {
      await wrapper.get('button[title="Choose theme"]').trigger('click');
      await wrapper.findAll('[role="menuitemradio"]').find(option => option.text() === label).trigger('click');
      await flushPromises();
    };

    saveThemeMode.mockResolvedValueOnce({});
    await choose('Dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    saveThemeMode.mockRejectedValueOnce(new Error('settings unavailable'));
    await choose('Light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('rssmonster-theme-override')).toBe('light');
    stores.uiStore.resetSessionState();
  });

  it('syncs a non-empty theme preference from the UI store watcher', async () => {
    const stores = createStores();
    const wrapper = mountDesktopToolbar();

    stores.uiStore.themeMode = 'light';
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.selectedThemeMode).toBe('light');

    stores.uiStore.themeMode = '';
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.selectedThemeMode).toBe('light');
  });
});

describe('MobileToolbar behavior coverage', () => {
  // Verifies shell-owned visibility state controls the toolbar without external DOM mutation.
  it('applies its hidden class from the shell prop', async () => {
    const wrapper = mountMobileToolbar();

    expect(wrapper.get('.mobile-toolbar-surface').classes()).not.toContain('hide');
    await wrapper.setProps({ hidden: true });
    expect(wrapper.get('.mobile-toolbar-surface').classes()).toContain('hide');
  });

  // Verifies search remains inside the sticky toolbar flow without a measured spacer.
  it('keeps search in the sticky toolbar flow', async () => {
    const wrapper = mountMobileToolbar();
    await wrapper.get('.mobile-search-toggle').trigger('click');
    expect(wrapper.get('.mobile-toolbar-container .mobile-search-panel').exists()).toBe(true);
    expect(wrapper.find('.mobile-toolbar-spacer').exists()).toBe(false);
  });

  it('opens, applies, closes, and delegates shell transitions', async () => {
    const stores = createStores();
    const selectSearch = vi.spyOn(stores.selectionStore, 'setSelectedSearch')
      .mockImplementation(() => {});
    const setMobileSearchOpen = vi.spyOn(stores.uiStore, 'setMobileSearchOpen');
    const wrapper = mountMobileToolbar();

    await wrapper.get('.mobile-search-toggle').trigger('click');
    expect(wrapper.find('.mobile-search-panel').exists()).toBe(true);
    expect(setMobileSearchOpen).toHaveBeenLastCalledWith(true);

    const input = wrapper.get('.mobile-search-input');
    await input.setValue('tag:vue');
    expect(selectSearch).toHaveBeenCalledWith('tag:vue');
    await input.trigger('keyup', { key: 'Enter' });
    expect(wrapper.find('.mobile-search-panel').exists()).toBe(false);
    expect(setMobileSearchOpen).toHaveBeenLastCalledWith(false);

    stores.uiStore.searchQuery = '   ';
    wrapper.vm.performSearch();
    expect(wrapper.vm.showSearch).toBe(false);

    window.dispatchEvent(new Event('rssmonster:focus-search'));
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.showSearch).toBe(true);

    wrapper.get('.mobile-search-input').element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(wrapper.vm.showSearch).toBe(true);

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.showSearch).toBe(false);

    window.dispatchEvent(new Event('rssmonster:focus-search'));
    await wrapper.vm.$nextTick();

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 700, writable: true });
    window.dispatchEvent(new Event('resize'));
    expect(wrapper.vm.showSearch).toBe(true);
    window.innerWidth = 880;
    window.dispatchEvent(new Event('resize'));
    expect(wrapper.vm.showSearch).toBe(true);

    window.dispatchEvent(new Event('rssmonster:focus-search'));
    await wrapper.vm.$nextTick();
    expect(stores.uiStore.mobileSearchOpen).toBe(true);
    wrapper.unmount();
    expect(stores.uiStore.mobileSearchOpen).toBe(false);
  });

  it('withholds mobile totals during reload until replay has reconciled the snapshot', async () => {
    const { overviewStore } = createStores();
    overviewStore.hasOverviewCounts = false;
    const wrapper = mountMobileToolbar();
    expect(wrapper.vm.getStatusCount()).toBe('—');
    expect(wrapper.vm.getCategoryCount({ unreadCount: 0 })).toBe('—');
    overviewStore.updateOverviewCounts({ unreadCount: 0, categories: [] });
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.getStatusCount()).toBe(0);
    wrapper.unmount();
  });

  it('routes grouping, sorting, menu events, and count fallbacks', async () => {
    const stores = createStores();
    const setGrouping = vi.spyOn(stores.selectionStore, 'setGrouping').mockImplementation(() => {});
    const setSort = vi.spyOn(stores.selectionStore, 'setSelectedSort').mockImplementation(() => {});
    const wrapper = mountMobileToolbar();

    wrapper.vm.setGrouping('none');
    wrapper.vm.setGrouping('event');
    wrapper.vm.sortOpenedOriginal('quality');
    wrapper.vm.emitClickEvent('mobile', 'mobile');

    expect(setGrouping).toHaveBeenCalledOnce();
    expect(setGrouping).toHaveBeenCalledWith('event');
    expect(setSort).toHaveBeenCalledWith('quality');
    expect(wrapper.emitted('mobile')).toEqual([['mobile']]);
    expect(wrapper.vm.getCategoryCount({})).toBe(0);
    expect(wrapper.vm.capitalize(42)).toBe('');

    stores.selectionStore.currentSelection.status = 'unknown';
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.getStatusCount()).toBe(0);
  });

  it('requests a database article refresh and reflects its active state', async () => {
    const wrapper = mountMobileToolbar();
    const refreshButton = wrapper.get('.mobile-refresh-button');

    await refreshButton.trigger('click');
    expect(wrapper.emitted('refresh')).toHaveLength(1);

    await wrapper.setProps({ refreshing: true });
    expect(refreshButton.attributes('disabled')).toBeDefined();
    expect(refreshButton.attributes('aria-busy')).toBe('true');
    expect(refreshButton.attributes('aria-label')).toBe('Reloading articles…');
    expect(refreshButton.get('svg').classes()).toContain('bi--animation-spin');
  });

  it('opens the active briefing or unread settings from the mobile toolbar', async () => {
    const stores = createStores();
    const setShowModal = vi.spyOn(stores.uiStore, 'setShowModal');
    const wrapper = mountMobileToolbar();
    const settingsButton = wrapper.get('.mobile-selection-settings-button');

    expect(settingsButton.element.nextElementSibling.classList.contains('mobile-refresh-button')).toBe(true);
    expect(settingsButton.attributes('aria-label')).toBe('Open unread settings');
    expect(settingsButton.get('svg').classes()).toEqual(
      expect.arrayContaining(['app-icon', 'app-icon--inline', 'bi'])
    );
    await settingsButton.trigger('click');
    expect(setShowModal).toHaveBeenLastCalledWith('UnreadConfiguration');

    stores.selectionStore.currentSelection.status = 'briefing';
    await wrapper.vm.$nextTick();
    expect(settingsButton.attributes('aria-label')).toBe('Open briefing settings');
    await settingsButton.trigger('click');
    expect(setShowModal).toHaveBeenLastCalledWith('BriefingPreferences');

    stores.selectionStore.currentSelection.status = 'saved';
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.mobile-selection-settings-button').exists()).toBe(false);
  });
});

describe('MobileMenuOverlay behavior coverage', () => {
  it('closes Options before opening offline settings', async () => {
    createStores();
    const wrapper = mountMobileMenu();
    await wrapper.findAll('button').find(button => button.text() === 'Offline reading').trigger('click');
    expect(wrapper.emitted('mobile')).toEqual([[null]]);
    expect(wrapper.emitted('open-settings')).toEqual([['offlineReading']]);
    wrapper.unmount();
  });

  it('syncs body state and routes menu actions before delayed close events', async () => {
    vi.useFakeTimers();
    const stores = createStores();
    const setShowModal = vi.spyOn(stores.uiStore, 'setShowModal');
    const selectCategory = vi.spyOn(stores.selectionStore, 'selectCategory').mockImplementation(() => {});
    const setViewMode = vi.spyOn(stores.selectionStore, 'setViewMode').mockImplementation(() => {});
    const setChatOpen = vi.spyOn(stores.uiStore, 'setChatAssistantOpen');
    const wrapper = mountMobileMenu(false);

    expect(document.body.classList.contains('mobile-options-open')).toBe(false);
    await wrapper.setProps({ mobile: true });
    expect(document.body.classList.contains('mobile-options-open')).toBe(true);
    expect(wrapper.vm.notificationPermission).toBe('unsupported');

    wrapper.vm.showNewFeed();
    wrapper.vm.refreshFeeds();
    wrapper.vm.chatAssistant();
    wrapper.vm.selectCategory(10);
    wrapper.vm.selectViewMode('headlines');

    expect(setShowModal).toHaveBeenCalledWith('NewFeed');
    expect(setChatOpen).toHaveBeenCalledWith(true);
    expect(selectCategory).toHaveBeenCalledWith(10);
    expect(setViewMode).toHaveBeenCalledWith('headlines');
    expect(wrapper.emitted('refresh')).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(150);
    expect(wrapper.emitted('mobile')).toHaveLength(3);
    wrapper.unmount();
    expect(document.body.classList.contains('mobile-options-open')).toBe(false);
  });

  it('replaces delayed closes and cancels the pending close on unmount', async () => {
    vi.useFakeTimers();
    createStores();
    const wrapper = mountMobileMenu();

    wrapper.vm.selectCategory(10);
    const firstTimer = wrapper.vm.mobileCloseTimer;
    wrapper.vm.selectViewMode('headlines');

    expect(wrapper.vm.mobileCloseTimer).not.toBe(firstTimer);
    expect(vi.getTimerCount()).toBe(1);

    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(150);

    expect(wrapper.emitted('mobile')).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports denied and failed notification requests without leaving a pending state', async () => {
    createStores();
    let permission = 'default';
    const requestPermission = vi.fn()
      .mockImplementationOnce(async () => {
        permission = 'denied';
        return permission;
      })
      .mockRejectedValueOnce(new Error('browser failure'));
    vi.stubGlobal('Notification', {
      get permission() {
        return permission;
      },
      requestPermission
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    pushMocks.getState.mockImplementation(async () => ({
      available: true,
      subscribed: false,
      permission,
      publicKey: 'key'
    }));
    pushMocks.subscribe
      .mockImplementationOnce(async () => {
        permission = 'denied';
        return null;
      })
      .mockRejectedValueOnce(new Error('browser failure'));
    const wrapper = mountMobileMenu();
    await flushPromises();

    await wrapper.vm.subscribeNotifications();
    expect(wrapper.vm.notificationMessage).toContain('browser settings');
    expect(wrapper.vm.notificationRequestPending).toBe(false);

    permission = 'default';
    await wrapper.vm.subscribeNotifications();
    expect(wrapper.vm.notificationMessage).toContain('Could not request');
    expect(wrapper.vm.notificationRequestPending).toBe(false);
    expect(console.error).toHaveBeenCalledOnce();

    permission = 'granted';
    pushMocks.getState.mockResolvedValueOnce({
      available: true,
      subscribed: true,
      permission: 'granted',
      publicKey: 'key'
    });
    pushMocks.subscribe.mockResolvedValueOnce({});
    await wrapper.vm.subscribeNotifications();
    expect(wrapper.vm.notificationButtonLabel).toBe('Disable notifications');
  });
});
