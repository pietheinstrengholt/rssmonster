<template>
  <div v-if="mobile || embedded" :id="embedded ? undefined : 'mobile-container'" :class="{ overlay: !embedded }">
    <div
      ref="dialog"
      v-bind="embedded ? {} : {
        class: 'options-sheet',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'options-title',
        'aria-describedby': 'options-description'
      }"
      @keydown="!embedded && handleDialogKeydown($event)"
    >
      <header v-if="!embedded" class="options-header">
        <div class="options-heading">
          <h2 id="options-title">
            <span class="options-title-icon" aria-hidden="true">
              <BootstrapIcon icon="sliders2" />
            </span>
            Options
          </h2>
          <p id="options-description">Choose how RSSMonster displays articles and fetches new coverage.</p>
        </div>
        <button
          type="button"
          ref="closeButton"
          class="mobile-close-button"
          aria-label="Close mobile menu"
          @click="emitClickEvent('mobile', null)"
        ></button>
      </header>

      <div :id="embedded ? undefined : 'mobile'" :class="embedded ? 'settings-options' : 'overlay-content'">
        <template v-if="embedded">
          <div class="quick-selects">
            <label>
              <BootstrapIcon icon="folder-fill" decorative />
              Category
              <select aria-label="Category" :value="categoryValue" @change="selectCategory($event.target.value)">
                <option v-if="!categoryValue" disabled value="">Choose category</option>
                <option value="%">All categories</option>
                <option v-for="category in overviewStore.categories" :key="category.id" :value="category.id">{{ category.name }}</option>
              </select>
              <BootstrapIcon icon="chevron-down" decorative />
            </label>
            <label>
              <BootstrapIcon icon="eye-fill" decorative />
              Content view
              <select aria-label="Content view" :value="mobileView" @change="selectViewMode($event.target.value)">
                <option v-for="option in visibleViewModeOptions" :key="option.value" :value="option.value">{{ option.mobileLabel || option.label }}</option>
              </select>
              <BootstrapIcon icon="chevron-down" decorative />
            </label>
          </div>
          <div class="quick-actions">
            <button type="button" @click="refreshFeeds"><BootstrapIcon icon="arrow-clockwise" decorative /> Fetch new articles</button>
            <button type="button" @click="$emit('leave', showNewFeed)"><BootstrapIcon icon="plus-lg" decorative /> Add feed</button>
          </div>
          <slot />
        </template>
        <template v-else>
          <section class="options-section" aria-labelledby="category-options-heading">
            <div class="options-section-header">
              <span class="options-section-number" aria-hidden="true"><BootstrapIcon icon="folder-fill" /></span>
              <h3 id="category-options-heading">Choose a category</h3>
            </div>
            <div class="options-list categories">
              <button type="button"
                class="options-row category"
                @click="selectCategory('%')"
                v-bind:class="{'selected': selectionStore.currentSelection.categoryId == '%'}"
              >
                <span class="options-row-icon" aria-hidden="true">
                  <BootstrapIcon icon="folder-fill" />
                </span>
                <span class="options-row-label">Show all categories</span>
              </button>
              <button type="button"
                v-for="category in overviewStore.categories"
                :key="category.id"
                v-bind:id="category.id"
                class="options-row category"
                @click="selectCategory(category.id)"
                v-bind:class="{'selected': String(selectionStore.currentSelection.categoryId) === String(category.id)}"
              >
                <span class="options-row-icon" aria-hidden="true">
                  <BootstrapIcon icon="folder-fill" />
                </span>
                <span class="options-row-label">{{ category.name }}</span>
              </button>
            </div>
          </section>

          <section class="options-section" aria-labelledby="view-options-heading">
            <div class="options-section-header">
              <span class="options-section-number" aria-hidden="true"><BootstrapIcon icon="eye-fill" /></span>
              <h3 id="view-options-heading">Choose content view</h3>
            </div>
            <div class="options-view-grid">
              <button v-for="option in visibleViewModeOptions" :key="option.value" @click="selectViewMode(option.value)" type="button" class="options-view-card" :class="{ selected: selectionStore.currentSelection.viewMode === option.value }">
                <span class="options-view-title">{{ option.mobileLabel || option.label }}</span>
                <span class="options-view-description">{{ option.mobileDescription }}</span>
              </button>
            </div>
          </section>

          <section class="options-section" aria-label="Offline">
            <button type="button" class="options-action-button options-action-button--neutral" @click="openOfflineReading">
              Offline reading
            </button>
          </section>

          <section class="options-section" aria-labelledby="refresh-options-heading">
            <div class="options-section-header">
              <span class="options-section-number" aria-hidden="true"><BootstrapIcon icon="arrow-clockwise" /></span>
              <h3 id="refresh-options-heading">Fetch new articles</h3>
            </div>
            <p>Contact subscribed feeds to fetch new articles, then reload stored results.</p>
            <button @click="refreshFeeds()" type="button" class="options-action-button options-action-button--refresh">Fetch new articles</button>
          </section>

          <section class="options-section" aria-labelledby="new-feed-options-heading">
            <div class="options-section-header">
              <span class="options-section-number" aria-hidden="true"><BootstrapIcon icon="plus-lg" /></span>
              <h3 id="new-feed-options-heading">Add new feed</h3>
            </div>
            <button @click="showNewFeed()" type="button" class="options-action-button options-action-button--add">Add new feed</button>
          </section>
        </template>
        <section class="options-section options-section--secondary" aria-labelledby="notification-options-heading">
          <div class="options-section-header">
            <h3 id="notification-options-heading">Notifications</h3>
          </div>
          <button
            type="button"
            class="options-action-button options-action-button--neutral"
            :disabled="notificationButtonDisabled"
            @click="handleNotificationAction"
          >
            {{ notificationButtonLabel }}
          </button>
          <p v-if="notificationMessage" class="options-status-message" aria-live="polite">
            {{ notificationMessage }}
          </p>
        </section>

        <section v-if="selectionStore.currentSelection.AssistantEnabled" class="options-section options-section--secondary" aria-labelledby="chat-options-heading">
          <div class="options-section-header">
            <h3 id="chat-options-heading">Chat assistant</h3>
          </div>
          <button @click="embedded ? $emit('leave', chatAssistant) : chatAssistant()" type="button" class="options-action-button options-action-button--neutral">{{ uiStore.chatAssistantOpen ? 'Close Chat' : 'Open Chat' }}</button>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.quick-selects {
  background: var(--settings-info-bg);
  border: 1px solid var(--settings-info-border);
  border-radius: var(--radius-panel);
  padding: 0 12px;
}

.quick-selects label {
  display: flex;
  align-items: center;
  gap: 8px;
  position: relative;
  min-height: 50px;
  white-space: nowrap;
  font-weight: 600;
  color: var(--text-primary);
}

.quick-selects label + label {
  border-top: 1px solid var(--settings-info-border);
}

.quick-selects select {
  appearance: none;
  background: var(--color-transparent);
  border: 0;
  color: var(--text-secondary);
  font: inherit;
  font-weight: 400;
  min-width: 0;
  flex: 1;
  text-align: right;
  text-overflow: ellipsis;
  padding-right: 22px;
  height: 48px;
}

.quick-selects option {
  background: var(--surface-card);
}

.quick-selects label > :first-child {
  color: var(--settings-info-text);
}

.quick-selects label > :last-child {
  position: absolute;
  right: 0;
  pointer-events: none;
  color: var(--text-muted);
}

.quick-actions {
  display: grid;
  grid-template-columns: minmax(max-content, 1.3fr) minmax(0, 1fr);
  gap: 10px;
  margin: 16px 0;
}

.quick-actions button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 6px;
  color: var(--settings-info-text);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-control);
  background: var(--surface-card);
  min-height: 44px;
  font-size: 14px;
  font-weight: 600;
}

.settings-options .options-section {
  margin-top: 16px;
}


.overlay {
  align-items: center;
  background: var(--overlay-backdrop);
  box-sizing: border-box;
  display: flex;
  height: 100%;
  height: 100dvh;
  left: 0;
  overflow: hidden;
  overscroll-behavior: contain;
  padding: 12px;
  position: fixed;
  top: 0;
  width: 100%;
  z-index: var(--layer-overlay);
}

.options-sheet {
  background: var(--options-sheet-background, var(--surface-card));
  border: 1px solid var(--border-default);
  border-radius: 8px;
  box-shadow: var(--shadow-modal);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - 24px);
  max-height: calc(100dvh - 24px);
  overflow: hidden;
  width: 100%;
}

.options-header {
  align-items: flex-start;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  gap: 16px;
  justify-content: space-between;
  padding: 16px 18px;
}

.options-heading {
  flex: 1;
  min-width: 0;
}

.options-header h2 {
  align-items: center;
  color: var(--options-text, var(--text-primary));
  display: flex;
  font-size: 17px;
  font-weight: 700;
  gap: 12px;
  line-height: 1.3;
  margin: 0;
}

.options-title-icon {
  align-items: center;
  background: var(--options-icon-background, var(--color-primary-soft));
  border-radius: 6px;
  color: var(--options-icon-color, var(--color-primary));
  display: inline-flex;
  flex: 0 0 32px;
  font-size: 18px;
  height: 32px;
  justify-content: center;
}

.options-heading p {
  color: var(--options-muted-text, var(--text-secondary));
  font-size: 13px;
  line-height: 1.4;
  margin: 3px 0 0 44px;
}

.mobile-close-button {
  align-items: center;
  background: var(--options-control-background, var(--surface-card));
  border: 0;
  border-radius: 6px;
  color: var(--options-text, var(--text-primary));
  display: inline-flex;
  flex: 0 0 32px;
  height: 32px;
  justify-content: center;
  padding: 0;
  position: relative;
  width: 32px;
}

.mobile-close-button::before,
.mobile-close-button::after {
  background-color: var(--color-current);
  content: "";
  height: 14px;
  position: absolute;
  width: 2px;
}

.mobile-close-button::before {
  transform: rotate(45deg);
}

.mobile-close-button::after {
  transform: rotate(-45deg);
}

.mobile-close-button:hover,
.mobile-close-button:focus-visible {
  background: var(--surface-chrome);
}

.overlay-content {
  -webkit-overflow-scrolling: touch;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 18px calc(18px + env(safe-area-inset-bottom));
  text-align: left;
}

.options-section {
  padding-bottom: 16px;
}

.options-section + .options-section {
  border-top: 1px solid var(--border-subtle);
}

.options-section-header {
  align-items: center;
  display: flex;
  gap: 8px;
  margin-bottom: 6px;
  padding-top: 16px;
}

.options-section-header h3 {
  color: var(--options-muted-text, var(--text-secondary));
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.055em;
  line-height: 1.2;
  margin: 0;
  text-transform: uppercase;
}

.options-section-number {
  align-items: center;
  background: var(--options-icon-background, var(--color-primary-soft));
  border-radius: 6px;
  color: var(--options-icon-color, var(--color-primary));
  display: inline-flex;
  flex: 0 0 20px;
  font-size: 11px;
  font-weight: 700;
  height: 20px;
  justify-content: center;
}

.options-list {
  list-style: none;
  margin: 0;
  max-height: min(32vh, 260px);
  overflow-y: auto;
  padding: 0;
  -webkit-overflow-scrolling: touch;
}

.options-row {
  background: none;
  border: 0;
  width: 100%;
  text-align: left;
  align-items: center;
  border-bottom: 1px solid var(--border-subtle);
  box-sizing: border-box;
  color: var(--options-text, var(--text-primary));
  cursor: pointer;
  display: flex;
  font-size: 14px;
  gap: 10px;
  min-height: 44px;
  padding: 0 10px;
  position: relative;
}

.options-row-icon {
  align-items: center;
  background: var(--options-icon-background, var(--color-primary-soft));
  border-radius: 6px;
  box-sizing: border-box;
  color: var(--options-icon-color, var(--color-primary));
  display: inline-flex;
  flex: 0 0 32px;
  height: 32px;
  justify-content: center;
  width: 32px;
}

.options-row::after {
  border: 2px solid var(--border-control);
  border-radius: 50%;
  content: "";
  height: 18px;
  margin-left: auto;
  width: 18px;
}

.options-row.selected {
  background: var(--options-selected-background, var(--color-primary-soft));
  border: 1px solid var(--border-selected);
  border-radius: 6px;
  color: var(--options-selected-text, var(--color-primary-strong));
  font-weight: 600;
  margin: 2px 0;
}

.options-row.selected::after {
  background: var(--options-selected-indicator, var(--color-primary));
  border-color: var(--border-selected);
  box-shadow: inset 0 0 0 4px var(--options-selected-background, var(--color-primary-soft));
}

.options-row.selected .options-row-icon {
  background: var(--options-control-background, var(--surface-card));
  border: 1px solid var(--border-selected);
  color: var(--options-selected-indicator, var(--color-primary));
}

.options-view-grid {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.options-view-card {
  background: var(--options-control-background, var(--surface-card));
  border: 1px solid var(--border-control);
  border-radius: 6px;
  color: var(--options-text, var(--text-primary));
  display: flex;
  flex-direction: column;
  min-height: 72px;
  padding: 12px;
  text-align: left;
}

.options-view-card.selected {
  background: var(--options-selected-background, var(--color-primary-soft));
  border-color: var(--border-selected);
  box-shadow: inset 0 0 0 1px var(--border-selected);
}

.options-view-title {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
}

.options-view-description {
  color: var(--options-muted-text, var(--text-muted));
  font-size: 11px;
  line-height: 1.4;
  margin-top: 5px;
}

.options-action-button {
  background: var(--options-control-background, var(--surface-card));
  border: 1px solid;
  border-radius: 6px;
  box-sizing: border-box;
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
  height: 40px;
  overflow: hidden;
  padding: 0 12px;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  width: 100%;
}

.options-action-button--refresh {
  background: var(--options-refresh-background, var(--mobile-options-refresh-background));
  border-color: var(--options-refresh-border, var(--mobile-options-refresh-border));
  color: var(--options-refresh-text, var(--mobile-options-refresh-text));
}

.options-action-button--refresh:hover,
.options-action-button--refresh:focus-visible {
  background: var(--options-refresh-hover-background, var(--mobile-options-refresh-hover-background));
  color: var(--options-refresh-text, var(--mobile-options-refresh-text));
}

.options-action-button--add {
  background: var(--options-add-background, var(--mobile-options-add-background));
  border-color: var(--options-add-border, var(--mobile-options-add-border));
  color: var(--options-add-text, var(--mobile-options-add-text));
}

.options-action-button--add:hover,
.options-action-button--add:focus-visible {
  background: var(--options-add-hover-background, var(--mobile-options-add-hover-background));
  color: var(--options-add-hover-text, var(--mobile-options-add-hover-text));
}

.options-action-button--neutral {
  border-color: var(--border-control);
  color: var(--options-text, var(--text-secondary));
}

.options-action-button:hover,
.options-action-button:focus-visible {
  filter: none;
}

.options-action-button:disabled {
  cursor: default;
  opacity: 0.7;
}

.options-status-message {
  color: var(--options-muted-text, var(--text-muted));
  font-size: 12px;
  line-height: 1.4;
  margin: 8px 4px 0;
}

.options-view-card:hover,
.options-view-card:focus-visible {
  filter: brightness(0.98);
}

@media (max-width: 359px) {
  .options-header,
  .overlay-content {
    padding-left: 14px;
    padding-right: 14px;
  }

  .options-view-grid {
    grid-template-columns: 1fr;
  }
}

:global(:root[data-theme='dark']) {
  .overlay {
    --options-sheet-background: var(--bg-modal);
    --options-control-background: var(--surface-control);
    --options-text: var(--text-primary);
    --options-muted-text: var(--text-muted);
    --options-icon-background: var(--color-primary-surface-dark);
    --options-icon-color: var(--color-primary-icon-dark);
    --options-selected-background: var(--color-primary-surface-dark);
    --options-selected-text: var(--color-primary-icon-dark);
  }
}

:global(:root[data-theme='dark'] #mobile-container) {
  --options-sheet-background: var(--bg-modal);
  --options-control-background: var(--surface-control);
  --options-text: var(--text-primary);
  --options-muted-text: var(--text-muted);
  --options-icon-background: var(--color-primary-surface-dark);
  --options-icon-color: var(--color-primary-icon-dark);
  --options-selected-background: var(--color-primary-surface-dark);
  --options-selected-text: var(--color-primary-icon-dark);
}

:global(:root[data-theme='dark'] #mobile-container .options-row.selected > .options-row-label) {
  color: var(--text-inverted);
}

:global(body.mobile-options-open) {
  overflow: hidden;
}
</style>

<script>
import { trapDialogTab } from '../../services/dialogFocus.js';
import { mapStores } from 'pinia';
import { useSelectionStore } from '../../store/selection.js';
import { useOverviewStore } from '../../store/overview.js';
import { useUiStore } from '../../store/ui.js';
import {
  ARTICLE_VIEW_MODE_OPTIONS,
  getAvailableArticleOptions
} from '../../config/articleSelectionOptions.js';
import {
  getPushNotificationState,
  subscribeToPushNotifications,
  unsubscribeFromPushNotifications
} from '../../services/pushNotifications.js';
export default {
  props: {
    mobile: [String, Boolean],
    embedded: Boolean
  },
  data() {
    return {
      notificationMessage: '',
      notificationPermission: 'unsupported',
      notificationAvailable: false,
      notificationReason: 'unsupported',
      notificationSubscribed: false,
      notificationPublicKey: null,
      notificationRequestPending: false,
      opener: null,
      mobileCloseTimer: null
    };
  },
  computed: {
    ...mapStores(useSelectionStore, useOverviewStore, useUiStore),
    // This function exposes view modes supported by the active mobile capabilities.
    visibleViewModeOptions() {
      return getAvailableArticleOptions(ARTICLE_VIEW_MODE_OPTIONS, {
        aiEnabled: this.selectionStore.currentSelection.AIEnabled,
        mobile: true
      });
    },
    categoryValue() {
      const { categoryId, feedId, smartFolderId, search, tag } = this.selectionStore.currentSelection;
      // Choosing the same category must still be able to clear a narrower selection.
      return feedId !== '%' || smartFolderId || search || tag ? '' : categoryId;
    },
    mobileView() {
      const mode = this.selectionStore.currentSelection.viewMode;
      return this.visibleViewModeOptions.some(option => option.value === mode) ? mode : 'expanded';
    },
    notificationButtonDisabled() {
      return this.notificationRequestPending ||
        this.notificationPermission === 'denied' ||
        (!this.notificationAvailable && this.notificationReason !== 'check-failed');
    },
    notificationButtonLabel() {
      if (this.notificationRequestPending) return 'Requesting permission…';
      if (this.notificationSubscribed) return 'Disable notifications';
      if (this.notificationPermission === 'denied') return 'Notifications blocked in browser';
      if (this.notificationReason === 'check-failed') return 'Retry notification check';
      if (this.notificationReason === 'ios-install-required') return 'Home Screen app required';
      if (!this.notificationAvailable) return 'Notifications unavailable';
      if (this.notificationPermission === 'granted') return 'Restore notifications';
      return 'Enable notifications';
    }
  },
  watch: {
    mobile: {
      immediate: true,
      handler(isOpen) {
        if (this.embedded) {
          void this.syncNotificationPermission();
          return;
        }
        document.body.classList.toggle('mobile-options-open', isOpen);
        if (isOpen) {
          this.opener = document.activeElement;
          this.$nextTick(() => this.$refs.closeButton?.focus());
          void this.syncNotificationPermission();
        } else {
          this.restoreFocus();
        }
      }
    }
  },
  unmounted() {
    if (this.embedded) return;
    this.restoreFocus();
    document.body.classList.remove('mobile-options-open');
  },
  methods: {
    restoreFocus() {
      clearTimeout(this.mobileCloseTimer);
      this.mobileCloseTimer = null;
      if (this.opener?.isConnected) this.opener.focus();
      this.opener = null;
    },
    handleDialogKeydown(event) {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Tab') trapDialogTab(event, this.$refs.dialog);
      if (event.key === 'Escape') {
        event.preventDefault();
        this.emitClickEvent('mobile', null);
      }
    },
    emitClickEvent(eventType, value) {
      this.$emit(eventType, value);
    },
    openOfflineReading() {
      this.emitClickEvent('mobile', null);
      // Let the sheet restore focus to the toolbar before Settings records its opener.
      this.$nextTick(() => this.$emit('open-settings', 'offlineReading'));
    },
    showNewFeed() {
      if (!this.embedded) this.emitClickEvent("mobile", null);
      this.uiStore.setShowModal('NewFeed');
    },
    refreshFeeds() {
      this.$emit('refresh');
    },
    // This function syncs local UI state with the browser's notification permission.
    async syncNotificationPermission() {
      this.notificationMessage = '';
      try {
        const state = await getPushNotificationState();
        this.notificationPermission = state.permission;
        this.notificationAvailable = state.available;
        this.notificationReason = state.reason || null;
        this.notificationSubscribed = state.subscribed;
        this.notificationPublicKey = state.publicKey || null;
        if (state.reason === 'ios-install-required') {
          this.notificationMessage = 'Add RSSMonster to your Home Screen, then open it there to enable notifications.';
        } else if (state.reason === 'server-not-configured') {
          this.notificationMessage = 'Web Push is not configured on this RSSMonster server.';
        } else if (state.reason === 'unsupported') {
          this.notificationMessage = 'This browser or operating system does not support Web Push.';
        }
      } catch (error) {
        console.error('Error checking push notification state:', error);
        this.notificationAvailable = false;
        this.notificationReason = 'check-failed';
        this.notificationSubscribed = false;
        this.notificationMessage = 'Could not check notification availability. Retry when the server is reachable.';
      }
    },
    async handleNotificationAction() {
      if (this.notificationReason === 'check-failed') {
        await this.syncNotificationPermission();
        return;
      }
      await this.subscribeNotifications();
    },
    // This function requests notification permission after the user presses the button.
    async subscribeNotifications() {
      this.notificationRequestPending = true;
      this.notificationMessage = '';

      try {
        if (this.notificationSubscribed) {
          await unsubscribeFromPushNotifications();
        } else {
          await subscribeToPushNotifications(this.notificationPublicKey);
        }
        await this.syncNotificationPermission();

        if (this.notificationPermission === 'denied') {
          this.notificationMessage = 'Enable notifications in your browser settings to receive alerts.';
        }
      } catch (error) {
        console.error('Error requesting browser notification permission:', error);
        await this.syncNotificationPermission();
        this.notificationMessage = 'Could not request notification permission. Please try again.';
      } finally {
        this.notificationRequestPending = false;
      }
    },
    chatAssistant() {
      this.uiStore.setChatAssistantOpen(!this.uiStore.chatAssistantOpen);
      if (!this.embedded) this.emitClickEvent('mobile', null);
    },
    // This function replaces any pending delayed menu close with the latest selection action.
    scheduleMobileClose() {
      if (this.embedded) return;
      if (this.mobileCloseTimer) clearTimeout(this.mobileCloseTimer);
      this.mobileCloseTimer = setTimeout(() => {
        this.mobileCloseTimer = null;
        this.emitClickEvent('mobile', null);
      }, 150);
    },
    selectCategory(categoryId) {
      this.selectionStore.selectCategory(categoryId);
      this.scheduleMobileClose();
    },
    selectViewMode(mode) {
      this.selectionStore.setViewMode(mode);
      this.scheduleMobileClose();
    }
  }
};
</script>
