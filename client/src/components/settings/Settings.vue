<template>
  <div class="settings-surface">
    <section
      ref="settingsDialog"
      class="settings-dialog"
      :class="{ 'settings-portrait': portrait }"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      tabindex="-1"
      @keydown="handleDialogKeydown"
    >
      <header class="settings-header">
        <button v-if="portraitDetail && !confirmDiscard" ref="back" class="settings-back" type="button" :aria-label="portraitPage ? `Back to ${portraitPage.backLabel || activeLabel}` : 'Back to Settings'" :disabled="portraitPage?.busy" @click="goBack">
          <BootstrapIcon icon="arrow-left" decorative />
        </button>
        <div>
          <h2 id="settings-title" class="settings-title">{{ portraitDetail ? portraitPage?.title || activeLabel : 'Settings' }}</h2>
          <p v-if="!portrait" class="settings-subtitle">Manage your RSSMonster preferences and tools.</p>
        </div>

        <button
          ref="settingsCloseButton"
          class="settings-close-button"
          type="button"
          aria-label="Close settings"
          :disabled="draftSectionsSaving"
          @click="requestClose()"
        >
          <BootstrapIcon icon="x-lg" aria-hidden="true" />
        </button>
      </header>

      <div class="settings-layout">
        <aside v-show="!portraitDetail && !(portrait && confirmDiscard)" class="settings-sidebar" aria-label="Settings navigation">
          <component
            :is="portrait ? 'MobileMenuOverlay' : 'div'"
            v-bind="portrait ? { embedded: true } : {}"
            @refresh="$emit('refresh')"
            @leave="requestClose"
          >
            <div v-for="group in settingsNavigationGroups" :key="group.label" class="settings-nav-group">
              <h3 v-if="group.label" class="settings-nav-group-title">{{ group.label }}</h3>
              <button
                v-for="item in group.items"
                :key="item.key"
                :data-section="item.key"
                type="button"
                class="settings-sidebar-item"
                :class="{ active: active === item.key }"
                :aria-current="active === item.key ? 'page' : undefined"
                @click="selectSection(item.key, $event)"
              >
                <BootstrapIcon
                  class="settings-sidebar-icon"
                  :icon="item.icon"
                  context="control"
                  decorative
                />
                <span>{{ item.label }}</span>
                <template v-if="portrait">
                  <span class="settings-value">
                    <template v-if="item.key === 'offlineReading'">{{ offlineReadingStore.profile?.enabled ? 'On' : 'Off' }}</template>
                    <template v-if="item.key === 'feeds'">{{ feedCount }}</template>
                  </span>
                  <BootstrapIcon icon="chevron-right" decorative />
                </template>
              </button>
            </div>
          </component>
        </aside>

        <div v-if="!portrait" class="settings-section-picker">
          <label for="settings-section-select">Settings sections</label>
          <select id="settings-section-select" class="app-form-select" :value="active" @change="selectSection($event.target.value, $event)">
            <template v-for="group in settingsNavigationGroups" :key="group.label">
              <optgroup v-if="group.label" :label="group.label">
                <option v-for="item in group.items" :key="item.key" :value="item.key">{{ item.label }}</option>
              </optgroup>
              <template v-else>
                <option v-for="item in group.items" :key="item.key" :value="item.key">{{ item.label }}</option>
              </template>
            </template>
          </select>
        </div>

        <main v-show="!portrait || portraitDetail || confirmDiscard" ref="content" class="settings-content">
          <div v-if="confirmDiscard" class="app-notice app-notice--warning" role="alert">
            <p v-if="discardBack">Discard your changes and return to {{ activeLabel }}?</p>
            <p v-else-if="portrait">You have unsaved changes. Discard all changes and close Settings?</p>
            <p v-else>You have unsaved changes in Actions or Smart Folders. Keep editing to save them, or discard them and close Settings.</p>
            <button ref="keepEditingButton" type="button" class="app-button app-button--primary" @click="keepEditing">Keep editing</button>
            <button type="button" class="app-button app-button--outline-danger" :disabled="draftSectionsSaving" @click="finishClose">Discard changes</button>
          </div>
          <div class="settings-section-host" :inert="portrait && confirmDiscard">
            <KeepAlive :include="['SettingsActions', 'SettingsSmartFolders']">
              <component
                v-if="!portrait || portraitDetail"
                :is="activeComponent"
                :key="active"
                :ref="rememberDraftSection"
                v-bind="sectionProps"
                @close="selectSection('welcome')"
                @saved="handleSaved"
                @select-section="selectSection"
                @forceReload="$emit('forceReload')"
                @open-article="$emit('open-article', $event)"
              />
            </KeepAlive>
          </div>
        </main>
      </div>
    </section>
  </div>
</template>

<style src="../../assets/css/settings.css"></style>

<script>
import { mapStores } from 'pinia';
import { useSelectionStore } from '../../store/selection.js';
import { useOfflineReadingStore } from '../../store/offlineReading.js';
import { useOverviewStore } from '../../store/overview.js';
import { useAuthStore } from '../../store/auth.js';
import { defineAsyncComponent } from 'vue';
import SettingsWelcome from './SettingsWelcome.vue';
import SettingsSectionError from './SettingsSectionError.vue';
import SettingsSectionLoading from './SettingsSectionLoading.vue';

import { dialogControls, trapDialogTab } from '../../services/dialogFocus.js';

// This function creates a lazy settings section with shared loading and error behavior.
const createAsyncSettingsSection = loader => defineAsyncComponent({
  loader,
  loadingComponent: SettingsSectionLoading,
  errorComponent: SettingsSectionError,
  delay: 120,
  timeout: 20000,
  suspensible: false,
  // This function retries transient chunk failures before showing the shared error state.
  onError(error, retry, fail, attempts) {
    if (attempts <= 2) {
      retry();
      return;
    }

    fail(error);
  }
});

// This component lazily loads device-specific offline reading settings.
const SettingsOfflineReading = createAsyncSettingsSection(() => import('./SettingsOfflineReading.vue'));
// This component lazily loads Smart Folder settings.
const SettingsSmartFolders = createAsyncSettingsSection(() => import('./SettingsSmartFolders.vue'));
// This component lazily loads Generated Feed settings.
const SettingsGeneratedFeeds = createAsyncSettingsSection(() => import('./SettingsGeneratedFeeds.vue'));
// This component lazily loads outbound webhook configuration.
const SettingsWebhooks = createAsyncSettingsSection(() => import('./SettingsWebhooks.vue'));
// This component lazily loads article action settings.
const SettingsActions = createAsyncSettingsSection(() => import('./SettingsActions.vue'));
// This component lazily loads AI score settings.
const SettingsScores = createAsyncSettingsSection(() => import('./SettingsScores.vue'));
// This component lazily loads interest island settings.
const SettingsIslands = createAsyncSettingsSection(() => import('./SettingsIslands.vue'));
// This component lazily loads event settings.
const SettingsEvents = createAsyncSettingsSection(() => import('./SettingsEvents.vue'));
// This component lazily loads crawl statistics.
const SettingsCrawlStatistics = createAsyncSettingsSection(() => import('./SettingsCrawlStatistics.vue'));
// This component lazily loads optional AI processing health.
const SettingsProcessingJobs = createAsyncSettingsSection(() => import('./SettingsProcessingJobs.vue'));
// This component lazily loads processing failure observability.
const SettingsObservability = createAsyncSettingsSection(() => import('./SettingsObservability.vue'));
// This component lazily loads feed management settings.
const SettingsFeedsOverview = createAsyncSettingsSection(() => import('./SettingsFeedsOverview.vue'));
// This component lazily loads official source settings.
const SettingsOfficialSources = createAsyncSettingsSection(() => import('./SettingsOfficialSources.vue'));
// This component lazily loads administrator user management.
const SettingsManageUsers = createAsyncSettingsSection(() => import('./SettingsManageUsers.vue'));
const SettingsInference = createAsyncSettingsSection(() => import('./SettingsInference.vue'));
const SettingsServer = createAsyncSettingsSection(() => import('./SettingsServer.vue'));
const SettingsAccount = createAsyncSettingsSection(() => import('./SettingsAccount.vue'));

export default {
  name: 'SettingsModal',
  emits: ['refresh', 'close', 'forceReload', 'open-article'],
  props: {
    portrait: Boolean,
    initialSection: { type: String, default: 'welcome' },
    interestId: { type: [Number, String], default: null },
    returnFocusTo: {
      type: Object,
      default: null
    }
  },
  components: {
    MobileMenuOverlay: defineAsyncComponent(() => import('../shell/mobileShell.js').then(shell => shell.MobileMenuOverlay)),
    SettingsWelcome,
    SettingsSmartFolders,
    SettingsOfflineReading,
    SettingsGeneratedFeeds,
    SettingsWebhooks,
    SettingsActions,
    SettingsScores,
    SettingsIslands,
    SettingsEvents,
    SettingsCrawlStatistics,
    SettingsProcessingJobs,
    SettingsObservability,
    SettingsFeedsOverview,
    SettingsOfficialSources,
    SettingsManageUsers,
    SettingsAccount,
    SettingsInference,
    SettingsServer
  },
  // This function creates modal navigation and focus restoration state.
  data() {
    return {
      active: this.initialSection,
      targetInterestId: this.interestId,
      previouslyFocusedElement: null,
      currentSection: null,
      listScrollTop: 0,
      discardBack: false,
      draftSections: {},
      pendingAction: null,
      confirmDiscard: false
    };
  },
  // This function remembers the focused opener before the dialog enters the document.
  beforeMount() {
    this.previouslyFocusedElement = document.activeElement;
  },
  // This function locks page scrolling and moves initial focus into Settings.
  mounted() {
    document.body.classList.add('settings-overlay-open');
    this.$nextTick(() => this.$refs.settingsCloseButton?.focus());
  },
  // This function releases page scrolling before Settings is removed.
  beforeUnmount() {
    document.body.classList.remove('settings-overlay-open');
  },
  // This function restores focus to the connected opener after Settings closes.
  unmounted() {
    const focusTarget = this.returnFocusTo || this.previouslyFocusedElement;
    if (focusTarget?.isConnected && typeof focusTarget.focus === 'function') {
      focusTarget.focus();
    }
  },
  computed: {
    ...mapStores(useSelectionStore, useAuthStore, useOverviewStore, useOfflineReadingStore),
    sectionProps() {
      if (this.active === 'islands') return { interestId: this.targetInterestId };
      if (['feeds', 'smartfolders', 'processingJobs', 'actions', 'webhooks', 'generatedFeeds'].includes(this.active)) return { portrait: this.portrait };
      return {};
    },
    portraitPage() {
      return this.portraitDetail ? this.currentSection?.portraitPage : null;
    },
    portraitDetail() {
      return this.portrait && this.active !== 'welcome';
    },
    activeLabel() {
      return this.visibleSettingsNavigation.find(item => item.key === this.active)?.label;
    },
    feedCount() {
      return this.overviewStore.categories.reduce((total, category) => total + category.feeds.length, 0);
    },
    draftSectionsSaving() {
      return Object.values(this.draftSections).some(section => section.saving);
    },
    // This function returns navigation items allowed by the current role and AI configuration.
    settingsNavigation() {
      const aiEnabled = this.selectionStore.currentSelection.AIEnabled;

      return [
        { key: 'welcome', group: '', label: 'Welcome', icon: 'info-circle-fill', visible: true },
        { key: 'account', group: '', label: 'Account', icon: 'person-circle', visible: true },
        { key: 'smartfolders', group: 'Reading', label: 'Smart Folders', icon: 'folder-fill', visible: true },
        { key: 'offlineReading', group: 'Reading', label: 'Offline reading', icon: 'download', visible: true },
        { key: 'generatedFeeds', group: 'Automation', label: 'Generated Feeds', icon: 'rss-fill', visible: true },
        { key: 'actions', group: 'Automation', label: 'Actions', icon: 'lightning-charge-fill', visible: true },
        { key: 'webhooks', group: 'Automation', label: 'Webhooks', icon: 'diagram-3', visible: true },
        { key: 'scores', group: 'Reading', label: 'Scores', icon: 'bar-chart-fill', visible: aiEnabled },
        { key: 'events', group: 'Reading', label: 'Events', icon: 'diagram-3-fill', visible: aiEnabled },
        { key: 'islands', group: 'Reading', label: 'Your interests', icon: 'compass-fill', visible: aiEnabled },
        { key: 'crawlStatistics', group: 'Troubleshooting', label: 'Refresh history', icon: 'clipboard-data-fill', visible: true },
        { key: 'processingJobs', group: 'Troubleshooting', label: 'AI Processing', icon: 'cpu-fill', visible: true },
        { key: 'observability', group: 'Troubleshooting', label: 'Health & errors', icon: 'activity', visible: true },
        { key: 'feeds', group: 'Subscriptions', label: 'Feeds', icon: 'rss-fill', visible: true },
        { key: 'officialSources', group: 'Subscriptions', label: 'Official Sources', icon: 'patch-check-fill', visible: true },
        { key: 'inference', group: 'Administration', label: 'AI / Inference', icon: 'cpu-fill', visible: this.authStore.role === 'admin' },
        { key: 'users', group: 'Administration', label: 'Manage Users', icon: 'people-fill', visible: this.authStore.role === 'admin' },
        { key: 'server', group: 'Administration', label: 'Server settings', icon: 'gear-fill', visible: this.authStore.role === 'admin' }
      ];
    },
    // This function removes settings sections hidden from the current user.
    visibleSettingsNavigation() {
      return this.settingsNavigation.filter((item) => item.visible);
    },
    settingsNavigationGroups() {
      return ['', 'Reading', 'Subscriptions', 'Automation', 'Troubleshooting', 'Administration']
        .map(label => ({ label, items: this.visibleSettingsNavigation.filter(item => item.group === label && (!this.portrait || item.key !== 'welcome')) }))
        .filter(group => group.items.length);
    },
    // This function resolves the component displayed for the active section.
    activeComponent() {
      return {
        welcome: 'SettingsWelcome',
        account: 'SettingsAccount',
        inference: 'SettingsInference',
        server: 'SettingsServer',
        smartfolders: 'SettingsSmartFolders',
        offlineReading: 'SettingsOfflineReading',
        generatedFeeds: 'SettingsGeneratedFeeds',
        webhooks: 'SettingsWebhooks',
        actions: 'SettingsActions',
        scores: 'SettingsScores',
        events: 'SettingsEvents',
        islands: 'SettingsIslands',
        crawlStatistics: 'SettingsCrawlStatistics',
        processingJobs: 'SettingsProcessingJobs',
        observability: 'SettingsObservability',
        feeds: 'SettingsFeedsOverview',
        officialSources: 'SettingsOfficialSources',
        users: 'SettingsManageUsers'
      }[this.active] || 'SettingsWelcome';
    }
  },
  watch: {
    portrait(portrait) {
      if (!portrait && this.discardBack) this.keepEditing();
    },
    'portraitPage.title'(title, previous) {
      if (!this.portraitDetail) return;
      if (title && !previous) this.listScrollTop = this.$refs.content.scrollTop;
      this.$nextTick(() => {
        if (this.$refs.content) this.$refs.content.scrollTop = title ? 0 : this.listScrollTop;
        this.$refs.back?.focus();
      });
    }
  },
  methods: {
    goBack() {
      if (!this.portraitPage) return this.selectSection('welcome');
      if (!this.portraitPage.dirty?.()) return this.portraitPage.back();
      this.discardBack = true;
      this.showDiscardPrompt();
    },
    showDiscardPrompt() {
      this.confirmDiscard = true;
      if (this.portrait) this.$refs.content.scrollTop = 0;
      this.$nextTick(() => this.$refs.keepEditingButton?.focus());
    },
    rememberDraftSection(section) {
      this.currentSection = section;
      if (['SettingsActions', 'SettingsSmartFolders'].includes(section?.$options.name)) {
        this.draftSections[section.$options.name] = section;
      }
    },
    requestClose(action = null) {
      if (this.draftSectionsSaving || this.portraitPage?.busy) return;
      this.discardBack = false;
      this.pendingAction = action;
      if (this.portraitPage?.dirty?.() || Object.values(this.draftSections).some(section => section.hasUnsavedChanges)) {
        this.showDiscardPrompt();
        return;
      }
      this.finishClose();
    },
    finishClose() {
      if (this.discardBack) {
        this.keepEditing();
        this.portraitPage.back();
        return;
      }
      this.$emit('close');
      this.pendingAction?.();
    },
    keepEditing() {
      this.discardBack = false;
      this.pendingAction = null;
      this.confirmDiscard = false;
      this.$refs.settingsCloseButton?.focus();
    },
    // This function returns currently usable focus targets inside the dialog.
    getFocusableElements() {
      return dialogControls(this.$refs.settingsDialog);
    },
    // This function keeps Tab navigation inside Settings and preserves Escape closing.
    handleDialogKeydown(event) {
      if (event.defaultPrevented || event.isComposing) return;
      const owner = event.target?.closest?.('[aria-modal="true"]');
      if (owner && owner !== this.$refs.settingsDialog) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (this.confirmDiscard) this.keepEditing();
        else this.requestClose();
        return;
      }
      if (event.key === 'Tab') trapDialogTab(event, this.$refs.settingsDialog, this.getFocusableElements());
    },
    // This function changes sections while retaining focus on the persistent navigation control.
    selectSection(sectionKey, event) {
      const navigationButton = event?.currentTarget;
      if (sectionKey !== this.active) this.targetInterestId = null;
      const previous = this.active;
      this.active = sectionKey;

      this.$nextTick(() => {
        const dialog = this.$refs.settingsDialog;
        if (this.portrait && dialog) {
          this.$refs.content.scrollTop = 0;
          const target = this.$refs.back || dialog.querySelector(`[data-section="${previous}"]`);
          (target || this.$refs.settingsCloseButton).focus();
          return;
        }
        const focusTarget = navigationButton || this.getFocusableElements().find(element =>
          element.matches('.settings-sidebar-item[aria-current="page"], #settings-section-select')
        );
        if (focusTarget?.isConnected && !dialog?.contains(document.activeElement)) {
          focusTarget.focus();
        }
      });
    },
    // This function requests a content refresh after settings are saved.
    handleSaved() {
      this.$emit('forceReload');
    }
  }
};
</script>

<style scoped>
.settings-section-host { display: contents; }
</style>
