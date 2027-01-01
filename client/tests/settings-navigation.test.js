import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Settings from '../src/components/settings/Settings.vue';
import SettingsWelcomeSource from '../src/components/settings/SettingsWelcome.vue?raw';
import SettingsSectionError from '../src/components/settings/SettingsSectionError.vue';
import SettingsSectionLoading from '../src/components/settings/SettingsSectionLoading.vue';
import { createFocusedStores } from './helpers/focusedStores.js';

// This function returns the settings navigation for the requested AI state.
const getSettingsNavigation = (AIEnabled, role = 'user') => {
  const stores = createFocusedStores({
    auth: { role },
    selection: { currentSelection: { AIEnabled } }
  });
  return Settings.computed.settingsNavigation.call(stores);
};

// This function mounts Settings with the requested feature and role visibility.
const mountSettings = ({ AIEnabled = false, role = 'user', stubs = {}, portrait = false } = {}) => {
  const stores = createFocusedStores({
    auth: { role },
    selection: {
      currentSelection: {
        AIEnabled,
        minAdvertisementScore: 0,
        minToneScore: 0,
        minQualityScore: 0
      }
    },
    overview: { fetchSmartFolders: vi.fn().mockResolvedValue() }
  });
  return mount(Settings, {
    props: { portrait },
    attachTo: document.body,
    global: {
      plugins: [stores.pinia],
      stubs
    }
  });
};

// This function selects a settings section by its visible navigation label.
const selectSettingsSection = async (wrapper, label) => {
  await flushPromises();
  const navigationButton = wrapper
    .findAll('.settings-sidebar-item')
    .find(button => button.text() === label);

  expect(navigationButton).toBeDefined();
  navigationButton.element.focus();
  await navigationButton.trigger('click');
  await flushPromises();
  return navigationButton;
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Settings navigation', () => {
  it('confirms discarding only the current editor on nested Back', async () => {
    const back = vi.fn();
    const wrapper = mountSettings({
      portrait: true,
      stubs: {
        SettingsGeneratedFeeds: {
          name: 'SettingsGeneratedFeeds',
          template: '<div />',
          computed: { portraitPage: () => ({ title: 'Edit Generated Feed', dirty: () => true, back }) }
        }
      }
    });
    await vi.waitFor(() => expect(wrapper.find('[data-section="generatedFeeds"]').exists()).toBe(true));
    await selectSettingsSection(wrapper, 'Generated Feeds');
    expect(wrapper.get('#settings-title').text()).toBe('Edit Generated Feed');
    await wrapper.get('.settings-back').trigger('click');
    await wrapper.get('[role="alert"] button').trigger('click');
    expect(back).not.toHaveBeenCalled();
    await wrapper.get('.settings-back').trigger('click');
    await wrapper.setProps({ portrait: false });
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(back).not.toHaveBeenCalled();
    await wrapper.setProps({ portrait: true });
    await wrapper.get('.settings-back').trigger('click');
    await wrapper.get('[role="alert"] button:last-child').trigger('click');
    expect(back).toHaveBeenCalledOnce();
    expect(wrapper.emitted('close')).toBeUndefined();
    wrapper.unmount();
  });

  it('uses the grouped directory as portrait home and restores the selected row on Back', async () => {
    const wrapper = mountSettings({ portrait: true });
    await vi.waitFor(() => expect(wrapper.find('.quick-selects').exists()).toBe(true));
    expect(wrapper.findAll('[role="dialog"]')).toHaveLength(1);
    expect(wrapper.find('#settings-section-select').exists()).toBe(false);
    expect(wrapper.find('[data-section="welcome"]').exists()).toBe(false);
    expect(wrapper.find('[data-section="scores"]').exists()).toBe(false);
    expect(wrapper.find('[data-section="users"]').exists()).toBe(false);
    expect(wrapper.find('[data-section="observability"]').exists()).toBe(true);
    const row = await selectSettingsSection(wrapper, 'Smart Folders');
    expect(wrapper.get('#settings-title').text()).toBe('Smart Folders');
    expect(wrapper.get('.settings-sidebar').isVisible()).toBe(false);
    expect(document.activeElement).toBe(wrapper.get('.settings-back').element);
    await wrapper.get('.settings-back').trigger('click');
    await flushPromises();
    expect(document.activeElement).toBe(row.element);
    expect(wrapper.emitted('close')).toBeUndefined();
    wrapper.unmount();
  });

  it('keeps portrait quick controls and administrator destinations available in one dialog', async () => {
    const wrapper = mountSettings({ portrait: true, role: 'admin', AIEnabled: true });
    await vi.waitFor(() => expect(wrapper.find('.quick-selects').exists()).toBe(true));
    expect(wrapper.get('[data-section="scores"]').text()).toBe('Scores');
    expect(wrapper.get('[data-section="users"]').text()).toBe('Manage Users');
    wrapper.vm.selectionStore.currentSelection.feedId = '7';
    await wrapper.vm.$nextTick();
    const category = wrapper.get('select[aria-label="Category"]');
    expect(category.element.value).toBe('');
    await category.setValue('%');
    expect(wrapper.vm.selectionStore.currentSelection.feedId).toBe('%');
    const view = wrapper.get('select[aria-label="Content view"]');
    expect(view.findAll('option').map(option => option.element.value)).toEqual([
      'expanded', 'summarized', 'summaryBullets', 'headlines'
    ]);
    const update = vi.spyOn(wrapper.vm.selectionStore, 'setViewMode').mockImplementation(() => {});
    await view.setValue('headlines');
    expect(update).toHaveBeenCalledWith('headlines');
    const [refresh, add] = wrapper.findAll('.quick-actions button');
    await refresh.trigger('click');
    expect(wrapper.emitted('refresh')).toHaveLength(1);
    wrapper.vm.draftSections = { SettingsActions: { hasUnsavedChanges: true } };
    await add.trigger('click');
    expect(wrapper.get('[role="alert"]').isVisible()).toBe(true);
    expect(wrapper.emitted('close')).toBeUndefined();
    await wrapper.get('[role="alert"] button').trigger('click');
    expect(wrapper.get('.settings-sidebar').isVisible()).toBe(true);
    await add.trigger('click');
    await wrapper.get('.app-button--outline-danger').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });

  it('groups administrator destinations by task with Account at the top', () => {
    const wrapper = mountSettings({ AIEnabled: true, role: 'admin' });
    const groups = wrapper.findAll('.settings-sidebar .settings-nav-group');
    expect(groups.map(group => group.find('h3').exists() ? group.get('h3').text() : '')).toEqual([
      '', 'Reading', 'Subscriptions', 'Automation', 'Troubleshooting', 'Administration'
    ]);
    expect(groups.map(group => group.findAll('button').map(button => button.text()))).toEqual([
      ['Welcome', 'Account'],
      ['Smart Folders', 'Offline reading', 'Scores', 'Events', 'Your interests'],
      ['Feeds', 'Official Sources'],
      ['Generated Feeds', 'Actions', 'Webhooks'],
      ['Refresh history', 'AI Processing', 'Health & errors'],
      ['AI / Inference', 'Manage Users', 'Server settings']
    ]);
    expect(wrapper.findAll('optgroup').map(group => group.attributes('label'))).toEqual([
      'Reading', 'Subscriptions', 'Automation', 'Troubleshooting', 'Administration'
    ]);
    wrapper.unmount();
  });

  it('applies feature and role visibility to the mobile selector too', () => {
    const wrapper = mountSettings();
    const options = wrapper.get('#settings-section-select').findAll('option').map(option => option.text());
    expect(options).toContain('Account');
    expect(options).toContain('Health & errors');
    expect(options).not.toContain('Your interests');
    expect(options).not.toContain('Scores');
    expect(options).not.toContain('Manage Users');
    expect(wrapper.find('optgroup[label="Administration"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens sections from the labelled selector and keeps desktop navigation in sync', async () => {
    const wrapper = mountSettings();
    expect(wrapper.get('label[for="settings-section-select"]').text()).toBe('Settings sections');
    await wrapper.get('#settings-section-select').setValue('smartfolders');
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.find('.smart-folders-hero h3').exists()).toBe(true));
    expect(wrapper.get('.settings-sidebar [aria-current="page"]').text()).toBe('Smart Folders');
    await selectSettingsSection(wrapper, 'Welcome');
    expect(wrapper.get('#settings-section-select').element.value).toBe('welcome');
    wrapper.unmount();
  });

  it('limits Server settings navigation to administrators', () => {
    expect(getSettingsNavigation(false, 'admin').find(item => item.key === 'server').visible).toBe(true);
    expect(getSettingsNavigation(false, 'user').find(item => item.key === 'server').visible).toBe(false);
  });

  // Verifies the modal exposes the stable feature boundary that contains shared Settings CSS.
  it('renders the Settings ownership boundary', () => {
    const wrapper = mountSettings();

    expect(wrapper.get('.settings-surface').classes()).toEqual(['settings-surface']);
    expect(wrapper.get('.settings-surface .settings-dialog').exists()).toBe(true);
    expect(wrapper.findAll('.settings-sidebar-icon').every(icon =>
      icon.classes().includes('app-icon--control') && icon.attributes('aria-hidden') === 'true'
    )).toBe(true);
    wrapper.unmount();
  });

  it.each([
    ['Smart Folders', 'smartfolders', 'SettingsSmartFolders'],
    ['Generated Feeds', 'generatedFeeds', 'SettingsGeneratedFeeds'],
    ['Actions', 'actions', 'SettingsActions'],
    ['Webhooks', 'webhooks', 'SettingsWebhooks'],
    ['Scores', 'scores', 'SettingsScores'],
    ['Events', 'events', 'SettingsEvents'],
    ['Your interests', 'islands', 'SettingsIslands'],
    ['Refresh history', 'crawlStatistics', 'SettingsCrawlStatistics'],
    ['AI Processing', 'processingJobs', 'SettingsProcessingJobs'],
    ['Health & errors', 'observability', 'SettingsObservability'],
    ['Feeds', 'feeds', 'SettingsFeedsOverview'],
    ['Official Sources', 'officialSources', 'SettingsOfficialSources'],
    ['Manage Users', 'users', 'SettingsManageUsers']
  ])('opens %s from its Welcome card and retains focus in navigation', async (label, key, component) => {
    const wrapper = mountSettings({ AIEnabled: true, role: 'admin', stubs: { [component]: true } });
    await flushPromises();
    const button = wrapper.get('.settings-welcome__directory').findAll('button').find(item => item.text() === label);
    expect(button.attributes('type')).toBe('button');
    expect(wrapper.get(`#${button.attributes('aria-describedby')}`).text()).not.toBe('');
    button.element.focus();
    await button.trigger('click');
    await flushPromises();
    expect(wrapper.get('#settings-section-select').element.value).toBe(key);
    const selected = wrapper.get('.settings-sidebar [aria-current="page"]');
    expect(selected.text()).toBe(label);
    expect(document.activeElement).toBe(selected.element);
    expect(wrapper.find('#settings-welcome-title').exists()).toBe(false);
    wrapper.unmount();
  });

  it('presents Welcome as a concise, semantically ordered section directory', () => {
    const wrapper = mountSettings({ AIEnabled: false, role: 'admin' });
    const directory = wrapper.get('.settings-welcome__directory');
    const headings = directory.findAll('h4').map(heading => heading.text());

    expect(directory.find('h6').exists()).toBe(false);
    expect(headings).toEqual([
      'Offline reading',
      'Smart Folders',
      'Generated Feeds',
      'Actions',
      'Webhooks',
      'Refresh history',
      'Health & errors',
      'Feeds',
      'Official Sources',
      'Manage Users'
    ]);
    expect(directory.text()).toContain('Review existing accounts and update roles or access.');
    expect(directory.text()).not.toContain('create');
    expect(directory.get('.settings-welcome__capability').text()).toBe('Admin only');
    wrapper.unmount();
  });

  it('includes AI directory entries only when AI features are available', () => {
    const disabledWrapper = mountSettings({ AIEnabled: false });
    expect(disabledWrapper.findAll('.settings-welcome__capability')).toHaveLength(0);
    expect(disabledWrapper.text()).not.toContain('AI feature');
    disabledWrapper.unmount();

    const enabledWrapper = mountSettings({ AIEnabled: true });
    expect(enabledWrapper.findAll('.settings-welcome__capability').map(label => label.text())).toEqual([
      'AI feature',
      'AI feature',
      'AI feature',
      'AI feature'
    ]);
    enabledWrapper.unmount();
  });

  it('lets directory content fill each card so capability labels align', () => {
    expect(SettingsWelcomeSource).toMatch(/\.settings-welcome__content\s*\{[^}]*flex: 1 1 auto;/s);
  });

  it('shows Smart Folders when AI features are disabled', () => {
    const navigation = getSettingsNavigation(false);
    const smartFolders = navigation.find(item => item.key === 'smartfolders');

    expect(smartFolders).toMatchObject({
      label: 'Smart Folders',
      visible: true
    });
  });

  it('shows Generated Feeds for every authenticated user', () => {
    expect(getSettingsNavigation(false).find(item => item.key === 'generatedFeeds')).toMatchObject({
      label: 'Generated Feeds',
      visible: true
    });
    expect(Settings.computed.activeComponent.call({ active: 'generatedFeeds' }))
      .toBe('SettingsGeneratedFeeds');
  });

  it('shows Webhooks under Automation for every authenticated user', () => {
    expect(getSettingsNavigation(false).find(item => item.key === 'webhooks')).toMatchObject({
      group: 'Automation', label: 'Webhooks', icon: 'diagram-3', visible: true
    });
    expect(Settings.computed.activeComponent.call({ active: 'webhooks' }))
      .toBe('SettingsWebhooks');
  });

  it('shows processing observability for every authenticated user', () => {
    expect(getSettingsNavigation(false).find(item => item.key === 'observability')).toMatchObject({
      label: 'Health & errors',
      visible: true
    });
  });

  it('continues to hide settings that require AI when AI features are disabled', () => {
    const navigation = getSettingsNavigation(false);

    expect(navigation.find(item => item.key === 'scores')?.visible).toBe(false);
    expect(navigation.find(item => item.key === 'events')?.visible).toBe(false);
    expect(navigation.find(item => item.key === 'islands')?.visible).toBe(false);
    expect(navigation.find(item => item.key === 'processingJobs')?.visible).toBe(true);
  });

  it('shows AI Processing when AI features are available', () => {
    expect(getSettingsNavigation(true).find(item => item.key === 'processingJobs')).toMatchObject({
      label: 'AI Processing',
      visible: true
    });
  });

  it('preserves admin-only visibility for Manage Users', () => {
    expect(getSettingsNavigation(true, 'admin').find(item => item.key === 'users')?.visible).toBe(true);
    expect(getSettingsNavigation(true, 'user').find(item => item.key === 'users')?.visible).toBe(false);
  });

  // Verifies unknown section state falls back to the welcome component.
  it('falls back safely when an unknown section is selected', () => {
    expect(Settings.computed.activeComponent.call({ active: 'missing' })).toBe('SettingsWelcome');
  });

  it('keeps a stable product-level subtitle across sections', async () => {
    const wrapper = mountSettings({ AIEnabled: true });

    expect(wrapper.get('.settings-subtitle').text()).toBe('Manage your RSSMonster preferences and tools.');
    await selectSettingsSection(wrapper, 'Scores');
    expect(wrapper.get('.settings-subtitle').text()).toBe('Manage your RSSMonster preferences and tools.');
    wrapper.unmount();
  });

  it('opens the always-available Smart Folders async section', async () => {
    const wrapper = mountSettings();

    expect(wrapper.get('#settings-welcome-title').text()).toBe('Welcome to Settings');

    const navigationButton = await selectSettingsSection(wrapper, 'Smart Folders');
    await vi.waitFor(() => {
      expect(wrapper.find('.smart-folders-hero h3').exists()).toBe(true);
    }, { timeout: 3000 });

    expect(wrapper.get('.smart-folders-hero h3').text()).toBe('Smart Folders');
    expect(document.activeElement).toBe(navigationButton.element);
    wrapper.unmount();
  });

  it('opens an AI-dependent async section when AI features are enabled', async () => {
    const wrapper = mountSettings({ AIEnabled: true });

    await selectSettingsSection(wrapper, 'Scores');
    await vi.waitFor(() => {
      expect(wrapper.find('#scores-intro-title').exists()).toBe(true);
    });

    expect(wrapper.get('#scores-intro-title').text()).toBe('About AI Content Scoring');
    expect(wrapper.get('.settings-subtitle').text()).toBe('Manage your RSSMonster preferences and tools.');
    wrapper.unmount();
  });

  it('keeps navigation focus while an async section is loading', async () => {
    const wrapper = mountSettings({
      stubs: {
        SettingsSmartFolders: SettingsSectionLoading
      }
    });

    const navigationButton = await selectSettingsSection(wrapper, 'Smart Folders');
    const loadingState = wrapper.get('[role="status"]');

    expect(loadingState.attributes('aria-live')).toBe('polite');
    expect(loadingState.attributes('aria-atomic')).toBe('true');
    expect(document.activeElement).toBe(navigationButton.element);
    wrapper.unmount();
  });

  it('keeps navigation focus when an async section shows its error state', async () => {
    const wrapper = mountSettings({
      stubs: {
        SettingsSmartFolders: SettingsSectionError
      }
    });

    const navigationButton = await selectSettingsSection(wrapper, 'Smart Folders');
    const errorState = wrapper.get('[role="alert"]');

    expect(errorState.text()).toContain('Could not load this section');
    expect(errorState.attributes('aria-live')).toBe('assertive');
    expect(errorState.attributes('aria-atomic')).toBe('true');
    expect(document.activeElement).toBe(navigationButton.element);
    wrapper.unmount();
  });

  // Verifies child save events are forwarded as a Settings refresh request.
  it('forwards saved section events as force reload requests', async () => {
    const wrapper = mountSettings({
      stubs: {
        SettingsWelcome: {
          name: 'SettingsWelcomeStub',
          template: '<div />',
          emits: ['close', 'saved', 'forceReload']
        }
      }
    });
    await flushPromises();

    const section = wrapper.findComponent({ name: 'SettingsWelcomeStub' });
    section.vm.$emit('saved');
    section.vm.$emit('forceReload');
    section.vm.$emit('close');
    await wrapper.get('.settings-close-button').trigger('click');
    await flushPromises();

    expect(wrapper.vm.active).toBe('welcome');
    expect(wrapper.emitted('forceReload')).toHaveLength(2);
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });

  // Verifies section changes restore a connected navigation button when focus leaves the dialog.
  it('restores navigation focus after a section change', () => {
    const navigationButton = {
      isConnected: true,
      focus: vi.fn()
    };
    const context = {
      active: 'welcome',
      $refs: {
        settingsDialog: {
          contains: vi.fn(() => false)
        }
      },
      $nextTick: callback => callback()
    };

    Settings.methods.selectSection.call(context, 'actions', {
      currentTarget: navigationButton
    });

    expect(context.active).toBe('actions');
    expect(navigationButton.focus).toHaveBeenCalledOnce();
  });
});
