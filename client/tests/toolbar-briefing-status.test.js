import { describe, expect, it, vi } from 'vitest';
import { config, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

import DesktopToolbar from '../src/components/shell/DesktopToolbar.vue';
import MobileToolbar from '../src/components/shell/MobileToolbar.vue';
import { useOverviewStore } from '../src/store/overview.js';
import { useSelectionStore } from '../src/store/selection.js';
import { useUiStore } from '../src/store/ui.js';

// This function creates the toolbar store surface used by both components.
function createStore(AIEnabled) {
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
      status: 'unread',
      viewMode: 'expanded',
      sort: 'desc',
      grouping: 'none',
      smartFolderId: null,
      categoryId: '%'
    }
  });
  overviewStore.$patch({
    hasOverviewCounts: true,
    briefingCount: 8,
    unreadCount: 12,
    savedCount: 3,
    hotCount: 2,
    openedOriginalCount: 4,
    readCount: 20,
    smartFolders: [],
    categories: []
  });
  uiStore.$patch({
    searchQuery: '',
    chatAssistantOpen: false,
    themeMode: 'system'
  });
  vi.spyOn(selectionStore, 'setSelectedStatus').mockImplementation(() => {});
  vi.spyOn(selectionStore, 'setSelectedSort').mockImplementation(() => {});
  vi.spyOn(selectionStore, 'setViewMode').mockImplementation(() => {});
  vi.spyOn(selectionStore, 'setGrouping').mockImplementation(() => {});
  vi.spyOn(selectionStore, 'setSelectedSearch').mockImplementation(() => {});

  return { overviewStore, selectionStore, uiStore };
}

// This function finds the status dropdown rendered by the desktop toolbar.
function desktopStatusDropdown(wrapper) {
  return wrapper.findAll('.toolbar-filter').find(filter => filter.get('.toolbar-filter-label').text() === 'Show:');
}

// This function finds the sort dropdown rendered by the desktop toolbar.
function desktopSortDropdown(wrapper) {
  return wrapper.findAll('.toolbar-filter').find(filter => filter.get('.toolbar-filter-label').text() === 'Sort:');
}

// This function finds the grouping dropdown rendered by the desktop toolbar.
function desktopGroupingDropdown(wrapper) {
  return wrapper.findAll('.toolbar-filter')
    .find(filter => filter.get('.toolbar-filter-label').text() === 'Grouping:');
}

describe('toolbar Daily Briefing status', () => {
  it('requests Settings from the desktop toolbar', async () => {
    createStore(true);
    const wrapper = mount(DesktopToolbar);

    await wrapper.get('.toolbar-settings-button').trigger('click');
    expect(wrapper.emitted('open-settings')).toHaveLength(1);
  });

  it.each([DesktopToolbar, MobileToolbar])('hides Briefing in %s when AI mode is disabled', (component) => {
    createStore(false);
    const wrapper = mount(component);

    expect(wrapper.text()).not.toContain('Daily briefing');
  });

  it('shows and selects Daily Briefing in the desktop status dropdown', async () => {
    const store = createStore(true);
    const wrapper = mount(DesktopToolbar);
    const statusDropdown = desktopStatusDropdown(wrapper);
    const briefingOption = statusDropdown.findAll('[role="menuitem"]')
      .find(option => option.text() === 'Daily briefing');

    expect(briefingOption).toBeDefined();
    await briefingOption.trigger('click');

    expect(store.selectionStore.setSelectedStatus).toHaveBeenCalledWith('briefing');
  });

  it('shows the selected Daily Briefing count without a global label on mobile', () => {
    const { selectionStore } = createStore(true);
    selectionStore.$patch({ currentSelection: { status: 'briefing' } });
    const wrapper = mount(MobileToolbar);
    const trigger = wrapper.get('button[aria-controls="readModeDropdown-menu"]');

    expect(trigger.text()).toBe('Daily briefing 8');
  });

  it('shows the Daily Briefing count and selects it from the mobile status dropdown', async () => {
    const store = createStore(true);
    const wrapper = mount(MobileToolbar);
    const briefingOption = wrapper.findAll('#readModeDropdown-menu [role="menuitem"]')
      .find(option => option.text() === 'Daily briefing 8');

    expect(briefingOption).toBeDefined();
    await briefingOption.trigger('click');

    expect(store.selectionStore.setSelectedStatus).toHaveBeenCalledWith('briefing');
  });

  // This test preserves the toolbar reload behavior for an ordinary current status.
  it.each([DesktopToolbar, MobileToolbar])('reloads the current status in %s', async (component) => {
    const store = createStore(true);
    const wrapper = mount(component);

    wrapper.vm.statusOpenedOriginal('unread');

    expect(wrapper.emitted('forceReload')).toHaveLength(1);
    expect(store.selectionStore.setSelectedStatus).not.toHaveBeenCalled();
  });

  // This test preserves status navigation out of a smart-folder selection.
  it.each([DesktopToolbar, MobileToolbar])('leaves a smart folder through the current status in %s', async (component) => {
    const store = createStore(true);
    store.selectionStore.currentSelection.smartFolderId = 42;
    const wrapper = mount(component);

    wrapper.vm.statusOpenedOriginal('unread');

    expect(store.selectionStore.setSelectedStatus).toHaveBeenCalledWith('unread');
    expect(wrapper.emitted('forceReload')).toBeUndefined();
  });

  it.each(['briefing', 'folder'])('locks desktop presentation for %s', async owner => {
    const store = createStore(true);
    if (owner === 'briefing') store.selectionStore.currentSelection.status = 'briefing';
    else store.selectionStore.$patch({ currentSelection: { smartFolderId: 3, sort: 'recommended', grouping: 'event' } });
    const wrapper = mount(DesktopToolbar);
    const sortButton = desktopSortDropdown(wrapper).get('.toolbar-filter-button');
    const groupingButton = desktopGroupingDropdown(wrapper).get('.toolbar-filter-button');

    expect(sortButton.element.disabled).toBe(true);
    expect(groupingButton.element.disabled).toBe(true);
    expect(sortButton.attributes('title')).toContain(owner === 'briefing' ? 'Briefing settings' : 'Smart Folder');
    if (owner === 'folder') {
      expect(sortButton.text()).toContain('Recommended');
      expect(groupingButton.text()).toContain('Events');
    }

    wrapper.vm.sortOpenedOriginal('quality');
    wrapper.vm.setGrouping('event');

    expect(store.selectionStore.setSelectedSort).not.toHaveBeenCalled();
    expect(store.selectionStore.setGrouping).not.toHaveBeenCalled();
  });

  it.each(['briefing', 'folder'])('locks mobile presentation for %s', async owner => {
    const store = createStore(true);
    if (owner === 'briefing') store.selectionStore.currentSelection.status = 'briefing';
    else store.selectionStore.$patch({ currentSelection: { smartFolderId: 3, sort: 'quality', grouping: 'event' } });
    const wrapper = mount(MobileToolbar);
    const sortOption = wrapper.findAll('#readModeDropdown-menu [role="menuitem"]')
      .find(option => option.text() === 'Quality & source trust');
    const groupingOption = wrapper.findAll('#readModeDropdown-menu [role="menuitem"]')
      .find(option => option.text() === 'Events');

    expect(sortOption).toBeDefined();
    expect(groupingOption).toBeDefined();
    expect(sortOption.element.disabled).toBe(true);
    expect(groupingOption.element.disabled).toBe(true);

    wrapper.vm.sortOpenedOriginal('quality');
    wrapper.vm.setGrouping('event');

    expect(store.selectionStore.setSelectedSort).not.toHaveBeenCalled();
    expect(store.selectionStore.setGrouping).not.toHaveBeenCalled();
  });
});

describe('toolbar intelligent sort options', () => {
  it.each([DesktopToolbar, MobileToolbar])('shows Top Stories and Quality without retired options in %s', async (component) => {
    const store = createStore(true);
    const wrapper = mount(component);
    const options = component === DesktopToolbar
      ? desktopSortDropdown(wrapper).findAll('[role="menuitem"]')
      : wrapper.findAll('#readModeDropdown-menu [role="menuitem"]');
    const qualityOption = options.find(option => option.text() === 'Quality & source trust');
    const topStoriesOption = options.find(option => option.text() === 'Top Stories');

    expect(options.some(option => option.text() === 'Trust')).toBe(false);
    expect(options.some(option => option.text() === 'Most Engaged')).toBe(false);
    expect(qualityOption).toBeDefined();
    expect(topStoriesOption).toBeDefined();
    await topStoriesOption.trigger('click');

    expect(store.selectionStore.setSelectedSort).toHaveBeenCalledWith('topStories');
  });
});

it.each([
  ['desktop', DesktopToolbar, 'statusDropdown-menu'],
  ['mobile', MobileToolbar, 'readModeDropdown-menu']
])('closes the %s status menu when switching Feeds in the same Category', async (_, component, menu) => {
  const { selectionStore } = createStore(true);
  selectionStore.selectFeed(1, 7);
  const wrapper = mount(component);
  try {
    const trigger = wrapper.get('button[aria-controls="' + menu + '"]');
    await trigger.trigger('click');
    expect(trigger.attributes('aria-expanded')).toBe('true');
    selectionStore.selectFeed(2, 7);
    await wrapper.vm.$nextTick();
    expect(trigger.attributes('aria-expanded')).toBe('false');
  } finally {
    wrapper.unmount();
  }
});
