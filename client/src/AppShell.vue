<template>
  <div class="app-shell">
    <div class="app-shell-row">
      <div
        v-if="showPersistentSidebar"
        class="app-shell__sidebar"
      >
        <!-- Sidebar events -->
        <app-sidebar :mark-visible-articles-read="markVisibleArticlesRead" @forceReload="forceReload" @logout="$emit('logout')"></app-sidebar>
      </div>
      <div class="app-shell__main-frame">
        <div
          class="app-shell__main"
          :class="{ 'app-shell__main--chat': assistantOpen }"
          ref="articleScrollRootRef"
        >
        <!-- MobileToolbar events -->
        <app-mobile-toolbar
          v-if="isDesktopShell === false"
          :hidden="mobileToolbarHidden"
          :refreshing="articleListReloadActive"
          @mobile="mobileClick"
          @forceReload="forceReload"
          @refresh="reloadArticleListFromDatabase"
        ></app-mobile-toolbar>
        <!-- Toolbar events -->
        <app-desktop-toolbar v-if="isDesktopShell === true" id="desktop-toolbar" :settings-open="showSettingsModal" @forceReload="forceReload" @open-settings="openSettings"></app-desktop-toolbar>


        <!-- Error handling -->
        <app-error v-if="uiStore.fatalError" :type="uiStore.fatalError.type" @retry="forceReload"/>

        <!-- Add reference to home for calling child loadContent component function -->
        <app-initial-feeds v-if="showOnboarding" :completing="onboardingCompleting" @completed="completeOnboarding"></app-initial-feeds>
        <app-mobile-pull-to-refresh
          v-if="showMobileArticleRefresh"
          :class="{ 'mobile-pull-to-refresh--tablet': isDesktopShell === true }"
          :busy="databaseRefreshActive || articleListReloadActive"
          :scroll-root="articleScrollRoot"
          @refresh="refreshArticlesFromDatabase"
          @show-mobile-toolbar="showMobileToolbar"
        />
        <app-article-feed
          v-if="showArticleFeed"
          ref="articleFeed"
          :scroll-root="articleScrollRoot"
          :show-feed-refresh-progress="showPersistentSidebar === false"
          @forceReload="forceReload"
          @mobile-toolbar-visibility="setMobileToolbarVisibility"
          @refresh-feeds="refreshFeeds"
          @inspect-interest="openInterestSettings"
        ></app-article-feed>
        <!-- Show chat assistant -->
        <KeepAlive v-if="selectionStore.currentSelection.AssistantEnabled">
          <app-chat-assistant v-if="assistantOpen" />
        </KeepAlive>
        </div>
        <div v-if="connectivityStatus" class="app-shell__overlay-host">
          <connectivity-status
            :recovering="connectivityRecovering"
            :status="connectivityStatus"
            @retry="recoverConnectivity"
          />
        </div>
      </div>
    </div>
    <!-- Mobile events -->
    <app-mobile-menu-overlay v-if="isDesktopShell === false && !isMobilePortrait" :mobile="mobile" @mobile="mobileClick" @refresh="refreshFeeds" @open-settings="openSettings"></app-mobile-menu-overlay>
    <app-settings
      v-if="showSettingsModal"
      :initial-section="settingsSection"
      :portrait="isMobilePortrait"
      @refresh="refreshFeeds"
      :interest-id="settingsInterestId"
      :return-focus-to="settingsReturnFocusTo"
      @close="closeSettings"
      @forceReload="forceReload"
      @open-article="openInterestArticle"
    />
    <action-error-notice
      v-if="actionErrorMessage"
      :message="actionErrorMessage"
      :diagnostics="actionErrorDiagnostics"
      :success="actionNoticeSuccess"
      :acknowledgment="actionAcknowledgment"
      :retry-available="Boolean(actionErrorRetry)"
      :retrying="actionErrorRetrying"
      @retry="retryActionError"
      @dismiss="dismissActionError"
    />

    <Teleport to="body">
      <component :is="activeDialogComponent" v-if="activeDialogComponent" @saved="handleSubscriptionSaved" />
    </Teleport>

  </div>
</template>

<style scoped>
/*
 * Shell responsive contract (kept in sync with config/responsiveLayout.js):
 * 0–767px mobile, 768–879px hybrid, and 880px+ desktop.
 */
.app-shell,
.app-shell__main,
.app-shell__sidebar {
  overscroll-behavior-y: contain;
}

.app-shell__main {
  --shell-filter-control-height: 34px;
  --shell-toolbar-height: 56px;
  --main-scrollbar-thumb: var(--scrollbar-thumb-strong);
}

.app-shell__main.app-shell__main--chat {
  height: 100dvh;
  overflow: hidden;
}

.app-shell__main-frame {
  min-width: 0;
}

.app-shell__overlay-host {
  position: fixed;
  inset: 0;
  z-index: var(--layer-overlay);
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 16px;
  pointer-events: none;
}

.app-shell__overlay-host :deep(.connectivity-status) {
  pointer-events: auto;
}

/* Landscape phones and portrait tablets */
@media (max-width: 879px) {
  #desktop-toolbar {
    display: none;
  }

  .app-shell__main {
    display: flex;
    flex-direction: column;
    min-height: 100vh;
    min-height: 100dvh;
  }

  :deep(.article-list-view) {
    translate: 0 var(--mobile-pull-article-offset, 0px);
    transition: translate var(--mobile-pull-article-duration, 160ms) ease;
  }

  .app-shell__overlay-host {
    padding: 12px;
  }

}

@media (max-width: 879px) and (prefers-reduced-motion: reduce) {
  :deep(.article-list-view) {
    transition: none;
  }
}

@media (max-width: 767px) {
  .app-shell__sidebar {
    display: none;
  }
}

@media (min-width: 880px) {
  :deep(.mobile-toolbar) {
    display: none;
  }

  .app-shell__main {
    display: flex;
    flex-direction: column;
  }
}

/* Persistent sidebar and independently scrolling article pane. */
@media (min-width: 768px) {
  .app-shell-row {
    display: grid;
    grid-template-columns: var(--sidebar-width) minmax(0, 1fr);
    height: 100vh;
    height: 100dvh;
  }

  .app-shell__sidebar {
    position: sticky;
    top: 0;
    align-self: start;
    height: 100vh;
    height: 100dvh;
    font-weight: 500;
    background-color: var(--sidebar-background);
    border-right: 1px solid var(--border-subtle);
    overflow-y: auto;
    overflow-x: hidden;
    scrollbar-width: thin;
    scrollbar-color: var(--color-transparent) var(--color-transparent);
    transition: scrollbar-color var(--motion-duration-normal) var(--motion-easing-standard);
  }

  .app-shell__main-frame {
    display: grid;
    grid-template-areas: 'main-pane';
    height: 100%;
    min-height: 0;
  }

  .app-shell__main,
  .app-shell__overlay-host {
    grid-area: main-pane;
  }

  .app-shell__overlay-host {
    position: relative;
    inset: auto;
    min-height: 0;
  }

  .app-shell__sidebar::-webkit-scrollbar {
    width: 6px;
    height: 6px;
  }

  .app-shell__sidebar::-webkit-scrollbar-track {
    background: var(--color-transparent);
  }

  .app-shell__sidebar::-webkit-scrollbar-thumb {
    background-color: var(--color-transparent);
    border-radius: 999px;
    transition: background-color var(--motion-duration-normal) var(--motion-easing-standard);
  }

  .app-shell__sidebar:hover,
  .app-shell__sidebar:focus-within {
    scrollbar-color: var(--sidebar-scrollbar-thumb) var(--color-transparent);
  }

  .app-shell__sidebar:hover::-webkit-scrollbar-thumb,
  .app-shell__sidebar:focus-within::-webkit-scrollbar-thumb {
    background-color: var(--sidebar-scrollbar-thumb);
  }

  .app-shell__main {
    min-width: 0;
    height: 100%;
    overflow-y: auto;
    overflow-x: hidden;
    scrollbar-width: none;
  }

  .app-shell__main::-webkit-scrollbar {
    display: none;
  }

  :global(:root[data-theme='dark'] .app-shell__sidebar) {
    background-color: var(--sidebar-background);
    --sidebar-scrollbar-thumb: var(--scrollbar-thumb-strong-dark);
  }
}

/* Matches the article panes when the desktop shell itself owns scrolling. */
@media (min-width: 880px) {
  /* Article layouts own scrolling below the toolbar; other shell screens still scroll here. */
  .app-shell__main:has(> .article-list-view, > .article-reader) {
    min-height: 0;
    overflow: clip;
  }

  .app-shell__main {
    scrollbar-color: var(--color-transparent) var(--color-transparent);
    scrollbar-width: thin;
    transition: scrollbar-color var(--motion-duration-normal) var(--motion-easing-standard);
  }

  .app-shell__main::-webkit-scrollbar {
    display: block;
    width: 6px;
  }

  .app-shell__main::-webkit-scrollbar-track {
    background: var(--color-transparent);
  }

  .app-shell__main::-webkit-scrollbar-thumb {
    background-color: var(--color-transparent);
    border-radius: 999px;
    transition: background-color var(--motion-duration-normal) var(--motion-easing-standard);
  }

  .app-shell__main:hover,
  .app-shell__main:focus-within {
    scrollbar-color: var(--main-scrollbar-thumb) var(--color-transparent);
  }

  .app-shell__main:hover::-webkit-scrollbar-thumb,
  .app-shell__main:focus-within::-webkit-scrollbar-thumb {
    background-color: var(--main-scrollbar-thumb);
  }
}

.app-shell__sidebar {
  --sidebar-scrollbar-thumb: var(--scrollbar-thumb-strong);
}

.app-shell {
  background-color: var(--surface-card);
  height: 100%;
}

:global(:root[data-theme='dark'] .app-shell) {
  background-color: var(--surface-card);
}

:global(:root[data-theme='dark'] .app-shell .app-shell__main) {
  --main-scrollbar-thumb: var(--scrollbar-thumb-strong-dark);
  background: var(--bg-bounce);
}

:global(:root[data-theme='dark'] .app-shell img) {
  filter: brightness(.8) contrast(1.2);
}

:global(:root[data-theme='dark'] .app-shell svg.icon path) {
  fill: var(--text-icon);
}

:global(:root[data-theme='dark'] .app-shell a:visited),
:global(:root[data-theme='dark'] .app-shell a:active),
:global(:root[data-theme='dark'] .app-shell a:link) {
  color: var(--color-link);
}
</style>

<script>
import { setBadge } from './services/appBadge.js';
import { OFFLINE_STATE_EVENT, OFFLINE_SESSION_EVENT, publishOfflineChange } from './services/offlineCoordination.js';
import { useOfflineReadingStore } from './store/offlineReading.js';
import { useAuthStore } from './store/auth.js';
import { handleReadingChange, validateRecovery } from './store/readingSession.js';
import { notifyActionError } from './services/actionNotifications.js';
import { mapStores } from 'pinia';
import { useSelectionStore } from './store/selection.js';
import { useOverviewStore } from './store/overview.js';
import { useUiStore } from './store/ui.js';
import { useFeedRefreshStore } from './store/feedRefresh.js';
// client/src/AppShell.vue

import { applyTheme, getPreferredTheme, setThemeMode, subscribeToSystemTheme } from './services/theme.js';
import { ACTION_ERROR_EVENT, ACTION_SUCCESS_EVENT } from './services/actionNotifications.js';
import { CONNECTIVITY_ERROR_EVENT } from './api/client.js';
import { subscribeToOverview } from './api/manager.js';
import { useMediaQuery } from './composables/useMediaQuery.js';
import { useShellMode } from './composables/useShellMode.js';
import { SHELL_MODE } from './config/responsiveLayout.js';

import ArticleFeed from "./components/articles/ArticleFeed.vue";
import ActionErrorNotice from './components/shared/ActionErrorNotice.vue';
import ConnectivityStatus from './components/shared/ConnectivityStatus.vue';

// Observe every started request, including Article failures during an overview failure.
const refreshApplied = async requests => {
  const results = await Promise.allSettled(requests);
  const failure = results.find(result => result.status === 'rejected' && result.reason?.code !== 'ERR_CANCELED');
  if (failure) throw failure.reason;
  return results.every(result => result.status === 'fulfilled' && result.value !== false);
};

const refreshableFeeds = feed => (Array.isArray(feed) ? feed : [feed])
  .filter(ref => typeof ref?.refreshArticleIds === 'function');

const sessionGuard = shell => {
  const token = shell.authStore?.token;
  const sessionId = shell.authStore?.sessionRequestId;
  return () => !shell.isUnmounting && shell.authStore?.token === token && shell.authStore?.sessionRequestId === sessionId;
};

const refreshOverviewCounts = async shell => {
  clearTimeout(shell.overviewRefreshTimer);
  shell.overviewRefreshTimer = null;
  if (shell.isUnmounting || shell.connectivityStatus || !shell.overviewStore?.hasOverviewCounts ||
      shell.offlineReadingStore?.readOnly || navigator.onLine === false) return;
  const isCurrent = sessionGuard(shell);
  const previous = shell.overviewStore.unreadCount;
  const refreshed = await shell.overviewStore.fetchOverviewCounts({ background: true, checkArrivals: false, checkFolders: true });
  // A push may have changed the icon even when the page count stays the same.
  if (refreshed && isCurrent() && typeof navigator.setAppBadge === 'function' && previous === shell.overviewStore.unreadCount) await shell.setBadge(previous);
};

// A restored page can fire several return signals. Don't postpone the periodic poll.
const scheduleOverviewRefresh = shell => {
  if (shell.overviewRefreshTimer != null) return;
  const isCurrent = sessionGuard(shell);
  shell.overviewRefreshTimer = setTimeout(() => {
    shell.overviewRefreshTimer = null;
    if (isCurrent()) void refreshOverviewCounts(shell);
  }, 150);
};

// This function identifies request timeouts that should preserve the current online state.
const isOverviewTimeout = error =>
  error?.code === 'ECONNABORTED' || /timeout/i.test(error?.message || '');

//import components
import { defineAsyncComponent } from 'vue'
const Sidebar = defineAsyncComponent(() => import("./components/sidebar/Sidebar.vue"));
const DesktopToolbar = defineAsyncComponent(() =>  import("./components/shell/DesktopToolbar.vue"));
const loadMobileShell = () => import("./components/shell/mobileShell.js");
const MobileToolbar = defineAsyncComponent(() => loadMobileShell().then(shell => shell.MobileToolbar));
const MobilePullToRefresh = defineAsyncComponent(() => loadMobileShell().then(shell => shell.MobilePullToRefresh));
const MobileMenuOverlay = defineAsyncComponent(() => loadMobileShell().then(shell => shell.MobileMenuOverlay));
const Settings = defineAsyncComponent(() => import("./components/settings/Settings.vue"));
const ChatAssistant = defineAsyncComponent(() =>  import("./components/assistant/ChatAssistant.vue"));

// Each supported store identifier retains an explicit lazy import boundary.
export const DIALOG_COMPONENTS = Object.freeze({
  NewCategory: defineAsyncComponent(() => import("./components/dialogs/categories/NewCategory.vue")),
  ImportSubscriptions: defineAsyncComponent(() => import("./components/dialogs/feeds/ImportSubscriptions.vue")),
  NewFeed: defineAsyncComponent(() => import("./components/dialogs/feeds/NewFeed.vue")),
  HtmlXpathFeed: defineAsyncComponent(() => import("./components/dialogs/feeds/HtmlXpathFeed.vue")),
  HtmlXpathPreview: defineAsyncComponent(() => import("./components/dialogs/feeds/HtmlXpathPreview.vue")),
  DeleteCategory: defineAsyncComponent(() => import("./components/dialogs/categories/DeleteCategory.vue")),
  DeleteFeed: defineAsyncComponent(() => import("./components/dialogs/feeds/DeleteFeed.vue")),
  UpdateCategory: defineAsyncComponent(() => import("./components/dialogs/categories/UpdateCategory.vue")),
  UpdateFeed: defineAsyncComponent(() => import("./components/dialogs/feeds/UpdateFeed.vue")),
  Cleanup: defineAsyncComponent(() => import("./components/dialogs/Cleanup.vue")),
  ManageUsers: defineAsyncComponent(() => import("./components/settings/SettingsManageUsers.vue")),
  BriefingPreferences: defineAsyncComponent(() => import("./components/briefing/BriefingPreferencesModal.vue")),
  UnreadConfiguration: defineAsyncComponent(() => import("./components/dialogs/UnreadConfigurationModal.vue")),
  SidebarConfiguration: defineAsyncComponent(() => import("./components/dialogs/SidebarConfigurationModal.vue"))
});

//import onboarding component
const InitialFeeds = defineAsyncComponent(() =>  import("./components/onboarding/InitialFeeds.vue"));

//import error component
const Error = defineAsyncComponent(() =>  import("./components/shared/AppError.vue"));

export default {
  emits: ['logout'],
  components: {
    ActionErrorNotice,
    ConnectivityStatus,
    appSidebar: Sidebar,
    appArticleFeed: ArticleFeed,
    appDesktopToolbar: DesktopToolbar,
    appMobileToolbar: MobileToolbar,
    appMobilePullToRefresh: MobilePullToRefresh,
    appMobileMenuOverlay: MobileMenuOverlay,
    appSettings: Settings,
    appChatAssistant: ChatAssistant,
    appError: Error,
    appInitialFeeds: InitialFeeds
  },
  // Exposes canonical shell state separately from interaction-capability queries.
  setup() {
    return {
      shellMode: useShellMode(),
      isMobilePortrait: useMediaQuery('(max-width: 879px) and (orientation: portrait)'),
      isPullToRefreshViewport: useMediaQuery(
        '(max-width: 1199px)',
        () => typeof window !== 'undefined' && window.innerWidth < 1200
      )
    };
  },
  data() {
    return {
      actionErrorId: 0,
      actionErrorMessage: '',
      actionErrorDiagnostics: '',
      actionNoticeSuccess: false,
      actionAcknowledgment: '',
      actionErrorRetry: null,
      actionErrorRetrying: false,
      actionErrorTimer: null,
      articleListReloadActive: false,
      articleScrollRoot: null,
      connectivityRecovering: false,
      connectivityRecoveryPromise: null,
      connectivityStatus: null,
      databaseRefreshActive: false,
      mobile: null,
      mobileToolbarHidden: false,
      isUnmounting: false,
      overviewIntervalId: null,
      overviewRefreshTimer: null,
      overviewEvents: null,
      overviewLoaded: false,
      onboardingRequired: null,
      onboardingCompleting: false,
      overviewReloading: false,
      showSettingsModal: false,
      settingsSection: 'welcome',
      settingsInterestId: null,
      settingsReturnFocusTo: null,
      supportsTouch: false,
      unsubscribeFromSystemTheme: null
    };
  },
  // Initializes non-media responsive capability state before async components render.
  beforeMount() {
    this.supportsTouch = typeof navigator !== 'undefined'
      && Number(navigator.maxTouchPoints) > 0;
  },
  async created() {
    this.registerGlobalListeners();

    if (this.offlineReadingStore.readOnly) {
      this.overviewLoaded = true;
      this.connectivityStatus = navigator.onLine === false ? 'browser-offline' : 'backend-unreachable';
    } else if (navigator.onLine === false) {
      this.handleBrowserOffline();
    } else {
      // Fetch all category and feed information for a complete overview including counts.
      this.getOverview(true);
      this.startOverviewPolling();
    }

    applyTheme(getPreferredTheme());
    this.unsubscribeFromSystemTheme = subscribeToSystemTheme(applyTheme);
    //add metadata properties to document
    document.title = "RSSMonster";
    document.head.querySelector("meta[name=viewport]").content = "width=device-width, initial-scale=1";
    document.head.querySelector("meta[http-equiv=X-UA-Compatible]").content = "IE=edge";
  },
  // Exposes the shell-owned article scroll surface to mounted feature components.
  mounted() {
    this.articleScrollRoot = this.$refs.articleScrollRootRef || null;
    void this.uiStore.syncThemeMode();
  },
  beforeUnmount() {
    this.isUnmounting = true;
    this.feedRefreshStore?.teardown?.();
    this.unsubscribeFromSystemTheme?.();
    this.uiStore.stopThemeSync();
    this.removeGlobalListeners();

    if (this.actionErrorTimer !== null) {
      clearTimeout(this.actionErrorTimer);
      this.actionErrorTimer = null;
    }

    this.stopOverviewPolling();

  },
  methods: {
    handleOfflineStateChange(event) {
      if (handleReadingChange(this.offlineReadingStore, event) === false) return;
      // Matching and snapshot reads return totals without per-Article patches.
      // Refresh this tab's selection without importing the writer's preferences.
      if (event.detail.remote && event.detail.bulkRead && !this.offlineReadingStore.readOnly) {
        const isCurrent = sessionGuard(this);
        const selection = this.selectionStore.currentSelection;
        return refreshApplied([
          this.overviewStore.fetchTopTags(),
          ...refreshableFeeds(this.$refs.articleFeed).map(ref => ref.showingNewOnly && ref.loadedSelection
            ? ref.refreshArticleIds(ref.loadedSelection, { newOnly: true })
            : ref.refreshArticleIds(selection))
        ]).catch(() => {
          if (isCurrent()) this.showActionError('Could not refresh articles. Please try again.');
        });
      }
      // Backend outages can recover while the browser still reports online; successful replay is another recovery opportunity.
      if (!event.detail?.local && this.offlineReadingStore?.readOnly && ['idle', 'failed'].includes(this.offlineReadingStore.syncStatus) && navigator.onLine !== false) void this.recoverConnectivity();
    },
    handleOfflineSessionChange(event) { this.offlineReadingStore?.handleSessionChange(event); },
    openInterestArticle(articleId) {
      this.closeSettings();
      void this.$nextTick(() => this.$refs.articleFeed?.openExampleArticle(articleId));
    },
    openSettings(section = 'welcome') {
      this.settingsSection = section;
      this.settingsInterestId = null;
      this.settingsReturnFocusTo = document.activeElement;
      this.showSettingsModal = true;
    },
    openInterestSettings(islandId) {
      this.settingsSection = 'islands';
      this.settingsInterestId = islandId;
      this.settingsReturnFocusTo = document.activeElement;
      this.showSettingsModal = true;
    },
    closeSettings() {
      this.showSettingsModal = false;
    },
    // This function swaps the mounted shell components when the application breakpoint changes.
    handleResponsiveShellChange() {
      this.mobile = null;
    },
    // This function handles recoverable action error events.
    handleActionError(event) {
      this.showActionError(event.detail?.message);
      this.actionErrorDiagnostics = event.detail?.diagnostics || '';
      this.actionErrorRetry = typeof event.detail?.retry === 'function' ? event.detail.retry : null;
    },
    // Success messages share the existing dismissal and timeout lifecycle.
    handleActionSuccess(event) {
      if (this.actionErrorMessage && !this.actionNoticeSuccess && !this.actionErrorRetrying) {
        this.actionAcknowledgment = event.detail?.message || '';
        clearTimeout(this.actionErrorTimer);
        this.actionErrorTimer = setTimeout(() => {
          this.actionAcknowledgment = '';
          this.actionErrorTimer = null;
        }, 6000);
        return;
      }
      this.showActionError(event.detail?.message);
      this.actionNoticeSuccess = true;
      this.actionErrorTimer = setTimeout(() => this.dismissActionError(), 6000);
    },
    // This function handles fatal application error events.
    handleAppError(event) {
      if (event.detail?.type === 'offline') {
        this.handleConnectivityError(event);
        return;
      }

      this.uiStore.setFatalError(event.detail);
    },
    // This function enters degraded mode when Axios cannot reach the backend.
    handleConnectivityError() {
      this.connectivityStatus = navigator.onLine === false
        ? 'browser-offline'
        : 'backend-unreachable';
      this.stopOverviewPolling();
      void this.enterOfflineReading?.();
    },
    // This function reacts immediately when the browser reports that its network is unavailable.
    handleBrowserOffline() {
      this.connectivityStatus = 'browser-offline';
      this.stopOverviewPolling();
      void this.enterOfflineReading?.();
    },
    async enterOfflineReading() {
      const store = this.offlineReadingStore;
      if (!store?.account || store.readOnly) return;
      const sessionId = store.sessionId;
      if (!store.profile?.enabled || !store.profile.activeGeneration) return;
      const articles = await store.loadSnapshot().catch(() => null);
      if (this.isUnmounting || store.sessionId !== sessionId || articles === null || !this.connectivityStatus) return;
      store.setReadOnly(true);
      this.overviewLoaded = true;
    },
    // This function verifies backend access before leaving degraded mode after a browser reconnect.
    handleBrowserOnline() {
      this.connectivityStatus = 'backend-unreachable';
      void this.recoverConnectivity();
    },
    // This function restores the article surface after responsive layout settles on rotation.
    async handleOrientationChange() {
      await this.$nextTick();
      const articleFeedRefs = Array.isArray(this.$refs.articleFeed)
        ? this.$refs.articleFeed
        : [this.$refs.articleFeed];
      articleFeedRefs
        .filter(ref => ref && typeof ref.scrollArticleListToTop === 'function')
        .forEach(ref => ref.scrollArticleListToTop());
    },
    // This function registers the browser listeners owned by the app shell.
    registerGlobalListeners() {
      this.removeGlobalListeners();
      window.addEventListener(ACTION_ERROR_EVENT, this.handleActionError);
      window.addEventListener(ACTION_SUCCESS_EVENT, this.handleActionSuccess);
      window.addEventListener(CONNECTIVITY_ERROR_EVENT, this.handleConnectivityError);
      window.addEventListener('app:error', this.handleAppError);
      window.addEventListener('offline', this.handleBrowserOffline);
      window.addEventListener('online', this.handleBrowserOnline);
      window.addEventListener(OFFLINE_STATE_EVENT, this.handleOfflineStateChange);
      window.addEventListener(OFFLINE_SESSION_EVENT, this.handleOfflineSessionChange);
      window.addEventListener('orientationchange', this.handleOrientationChange);
      window.addEventListener('focus', this.handleOverviewReturn);
      window.addEventListener('pagehide', this.closeOverviewEvents);
      window.addEventListener('pageshow', this.handleOverviewReturn);
      document.addEventListener('visibilitychange', this.handleOverviewVisibilityChange);
    },
    // This function removes the browser listeners owned by the app shell.
    removeGlobalListeners() {
      window.removeEventListener(ACTION_ERROR_EVENT, this.handleActionError);
      window.removeEventListener(ACTION_SUCCESS_EVENT, this.handleActionSuccess);
      window.removeEventListener(CONNECTIVITY_ERROR_EVENT, this.handleConnectivityError);
      window.removeEventListener('app:error', this.handleAppError);
      window.removeEventListener('offline', this.handleBrowserOffline);
      window.removeEventListener('online', this.handleBrowserOnline);
      window.removeEventListener(OFFLINE_STATE_EVENT, this.handleOfflineStateChange);
      window.removeEventListener(OFFLINE_SESSION_EVENT, this.handleOfflineSessionChange);
      window.removeEventListener('orientationchange', this.handleOrientationChange);
      window.removeEventListener('focus', this.handleOverviewReturn);
      window.removeEventListener('pagehide', this.closeOverviewEvents);
      window.removeEventListener('pageshow', this.handleOverviewReturn);
      document.removeEventListener('visibilitychange', this.handleOverviewVisibilityChange);
    },
    openOverviewEvents() {
      if (this.overviewEvents || !this.authStore?.token || this.offlineReadingStore?.readOnly ||
          this.isUnmounting || this.connectivityStatus || navigator.onLine === false) return;
      const isCurrent = sessionGuard(this);
      const events = subscribeToOverview(this.authStore.token);
      this.overviewEvents = events;
      const refresh = () => {
        if (isCurrent()) scheduleOverviewRefresh(this);
      };
      events.addEventListener('counts-changed', refresh);
      // The initial overview loads separately. Reconcile changes missed while disconnected.
      events.onerror = () => { events.onopen = refresh; };
    },
    closeOverviewEvents() {
      this.overviewEvents?.close();
      this.overviewEvents = null;
    },
    // This function starts overview polling once per app shell instance.
    startOverviewPolling() {
      if (
        this.overviewIntervalId !== null ||
        this.connectivityStatus ||
        this.isUnmounting
      ) return;

      this.openOverviewEvents();
      this.overviewIntervalId = setInterval(() => {
        void this.offlineReadingStore?.synchronize();
        this.getOverview(false);
        if (!this.offlineReadingStore?.readOnly && navigator.onLine !== false) {
          void this.overviewStore?.pollSmartFolderCounts();
        }
      }, (document.hidden ? 300 : 60) * 1000);
    },
    // A suspended tab can miss the online event, or only the server may have gone away.
    async handleOverviewVisibilityChange() {
      if (!document.hidden && this.connectivityStatus) {
        if (this.authStore?.token && !this.isUnmounting && navigator.onLine !== false) void this.recoverConnectivity();
        return;
      }
      if (!document.hidden) void this.offlineReadingStore?.synchronize();
      if (this.overviewIntervalId !== null) {
        clearInterval(this.overviewIntervalId);
        this.overviewIntervalId = null;
        this.startOverviewPolling();
      }
      if (!document.hidden) return refreshOverviewCounts(this);
    },
    handleOverviewReturn(event) {
      if (event.type === 'pageshow' && !event.persisted) return;
      if (this.overviewIntervalId !== null) this.openOverviewEvents();
      if (document.hidden) return;
      if (this.connectivityStatus) return this.handleOverviewVisibilityChange();
      scheduleOverviewRefresh(this);
    },
    // This function stops overview polling for the app shell instance.
    stopOverviewPolling() {
      this.closeOverviewEvents();
      clearTimeout(this.overviewRefreshTimer);
      this.overviewRefreshTimer = null;
      if (this.overviewIntervalId === null) return;

      clearInterval(this.overviewIntervalId);
      this.overviewIntervalId = null;
    },
    // Recoverable failures remain visible until explicitly dismissed or successfully retried.
    showActionError(message) {
      this.actionErrorDiagnostics = '';
      this.actionNoticeSuccess = false;
      this.actionAcknowledgment = '';
      this.actionErrorRetry = null;
      this.actionErrorRetrying = false;
      this.actionErrorMessage = message || 'Could not complete that action. Please try again.';
      this.actionErrorId += 1;

      if (this.actionErrorTimer) {
        clearTimeout(this.actionErrorTimer);
      }

      this.actionErrorTimer = null;
    },
    async retryActionError() {
      if (!this.actionErrorRetry || this.actionErrorRetrying) return;
      const noticeId = this.actionErrorId;
      this.actionErrorRetrying = true;
      try {
        const completed = await this.actionErrorRetry();
        if (completed !== false && this.actionErrorId === noticeId) this.dismissActionError();
      } catch (error) {
        console.error('Error retrying action:', error);
      } finally {
        if (this.actionErrorId === noticeId) this.actionErrorRetrying = false;
      }
    },
    // This function dismisses the current recoverable action error.
    dismissActionError() {
      this.actionErrorDiagnostics = '';
      this.actionErrorMessage = '';
      this.actionErrorRetry = null;

      if (this.actionErrorTimer) {
        clearTimeout(this.actionErrorTimer);
        this.actionErrorTimer = null;
      }
    },
    mobileClick(value) {
      if (value && this.isMobilePortrait) return this.openSettings();
      this.mobile = value;
    },
    // Let the active layout determine visibility at the moment the sidebar action runs.
    async markVisibleArticlesRead() {
      await this.$refs.articleFeed?.markVisibleArticlesRead();
    },
    async completeOnboarding() {
      if (this.onboardingCompleting) return;
      this.onboardingCompleting = true;
      // Mark onboarding as complete and refresh overview.
      try {
        if (await this.selectionStore.completeOnboarding() === false) return;
        await this.getOverview(true);
      } catch (error) {
        notifyActionError('Could not save setup completion. Please try again.', error, () => this.completeOnboarding());
      } finally {
        this.onboardingCompleting = false;
      }
    },
    handleSubscriptionSaved() {
      if (this.showOnboarding) void this.completeOnboarding();
    },
    // This function refreshes overview data without conflating auth, timeout, and connectivity failures.
    async getOverview(initial) {
      const isCurrent = sessionGuard(this);
      if (initial) {
        void this.overviewStore.fetchSmartFolders({ initial: true }).catch(error => {
          console.error('Error loading Smart Folders:', error);
        });
      }

      try {
        if (!await refreshApplied([this.overviewStore.fetchOverviewSplit({ initial })]) || !isCurrent()) return false;

        if (this.uiStore.fatalError?.type === 'overview') {
          this.uiStore.clearFatalError();
        }
        if (this.onboardingRequired === null) this.onboardingRequired = this.overviewStore.categories.length === 0;
        this.overviewLoaded = true;
        if (!initial) await this.refreshNewArticles();
        else void this.offlineReadingStore?.refreshSnapshot();

      } catch (error) {
        if (!isCurrent()) return false;
        if (!isOverviewTimeout(error)) {
          console.error('Error loading the application overview:', error);
        }
        this.handleOverviewFailure(error);
      }
    },
    // This function preserves authentication while classifying overview failures for retry.
    handleOverviewFailure(error) {
      if (isOverviewTimeout(error)) {
        console.warn('Overview request timed out, keeping current online state.', error?.message || error);
        this.overviewLoaded = true;
        return;
      }

      if (error?.response?.status === 401) {
        return;
      }

      this.overviewLoaded = true;

      if (error?.code === 'ERR_NETWORK') {
        this.handleConnectivityError();
        return;
      }

      this.stopOverviewPolling();
      this.uiStore.setFatalError({
        type: 'overview',
        message: 'Could not load the application overview'
      });
    },
    // This function refreshes application data for ordinary retry and toolbar reload actions.
    async forceReload() {
      if (this.connectivityStatus) {
        return this.recoverConnectivity();
      }

      if (this.overviewReloading || this.databaseRefreshActive) return false;
      this.overviewReloading = true;
      const isCurrent = sessionGuard(this);
      try {
        await this.offlineReadingStore?.synchronize(true);
        if (!isCurrent()) return false;
        const selection = this.selectionStore.currentSelection;
        const applied = await refreshApplied([
          this.overviewStore.fetchOverviewSplit({ initial: true }),
          ...refreshableFeeds(this.$refs.articleFeed).map(ref => ref.refreshArticleIds(selection))
        ]);
        if (!applied || !isCurrent()) return false;
        this.overviewStore.scheduleSmartFolderCountsRefresh();
        if (this.uiStore.fatalError?.type === 'overview') {
          this.uiStore.clearFatalError();
        }
        this.overviewLoaded = true;
        this.startOverviewPolling();
      } catch (error) {
        if (!isCurrent()) return false;
        console.error('Error reloading application data:', error);
        // Keep the retry surface aligned with the actual failure type.
        this.handleOverviewFailure(error);
      } finally {
        this.overviewReloading = false;
      }
    },
    // This function coalesces recovery triggers and restores polling only after all refreshes succeed.
    recoverConnectivity() {
      if (this.connectivityRecoveryPromise) {
        return this.connectivityRecoveryPromise;
      }

      if (navigator.onLine === false) {
        this.handleBrowserOffline();
        return Promise.resolve(false);
      }

      this.connectivityStatus = 'backend-unreachable';
      this.connectivityRecovering = true;
      const isCurrent = sessionGuard(this);
      const wasOfflineReading = this.offlineReadingStore?.readOnly;
      // This operation owns the single overview-and-article recovery sequence.
      const recoveryPromise = (async () => {
        try {
          if (this.authStore?.token && !await validateRecovery(this.authStore, isCurrent)) return false;
          await this.offlineReadingStore?.synchronize(true);
          if (!isCurrent()) return false;
          const acceptRefresh = applied => {
            if (!isCurrent()) return false;
            if (!applied && wasOfflineReading) this.offlineReadingStore.setReadOnly(true);
            return applied;
          };
          // Coalesce the read-only, settings and active folder watchers into one refresh.
          const offline = this.offlineReadingStore;
          if (offline) offline.restoringCollection = true;
          try {
            offline?.setReadOnly(false);
            const applied = await refreshApplied([
              this.overviewStore.fetchOverviewSplit({ initial: true }),
              this.overviewStore.fetchSmartFolders()
            ]);
            if (!acceptRefresh(applied)) return false;
            await this.$nextTick();
          } finally {
            if (offline && isCurrent()) offline.restoringCollection = false;
          }
          if (!isCurrent()) return false;
          const feeds = refreshableFeeds(this.$refs.articleFeed);
          const refreshed = await refreshApplied(feeds.map(ref => ref.refreshArticleIds(this.selectionStore.currentSelection)));
          if (!acceptRefresh(refreshed)) return false;
          if (navigator.onLine === false) {
            this.handleBrowserOffline();
            return false;
          }

          this.connectivityStatus = null;
          this.overviewLoaded = true;
          this.startOverviewPolling();
          void this.offlineReadingStore?.refreshSnapshot();
          return true;
        } catch (error) {
          if (!isCurrent()) return false;
          if (!isOverviewTimeout(error)) console.error('Error recovering application connectivity:', error);
          if (![401, 403].includes(error.response?.status)) {
            if (wasOfflineReading) this.offlineReadingStore.setReadOnly(true);
            else await this.enterOfflineReading?.();
            if (this.offlineReadingStore?.readOnly) {
              this.connectivityStatus = navigator.onLine === false ? 'browser-offline' : 'backend-unreachable';
              return false;
            }
          }

          if (error?.response?.status === 401) {
            this.connectivityStatus = null;
          } else if (error?.response) {
            this.connectivityStatus = null;
            this.handleOverviewFailure(error);
          } else if (error?.code === 'ERR_NETWORK') {
            this.handleConnectivityError();
          }
          return false;
        } finally {
          if (this.connectivityRecoveryPromise === recoveryPromise) {
            this.connectivityRecoveryPromise = null;
            this.connectivityRecovering = false;
          }
        }
      })();
      this.connectivityRecoveryPromise = recoveryPromise;
      return recoveryPromise;
    },
    // Rechecks arrivals without replacing the list or advancing its unread baseline.
    async refreshNewArticles() {
      if (this.databaseRefreshActive || this.articleListReloadActive) return;
      const articleFeedRefs = Array.isArray(this.$refs.articleFeed)
        ? this.$refs.articleFeed
        : [this.$refs.articleFeed];
      this.databaseRefreshActive = true;
      try {
        await Promise.all(articleFeedRefs.filter(Boolean).map(async ref => {
          await ref.checkForNewerArticles();
        }));
      } catch (error) {
        this.showActionError('Could not refresh articles. Please try again.', error);
      } finally {
        this.databaseRefreshActive = false;
      }
    },
    // This function refreshes database-backed article results without clearing usable mobile content.
    async refreshArticlesFromDatabase(complete) {
      if (this.databaseRefreshActive || this.articleListReloadActive || this.overviewReloading) return complete?.('cancelled');

      const feeds = refreshableFeeds(this.$refs.articleFeed);
      if (!feeds.length) return complete?.('cancelled');
      const isCurrent = sessionGuard(this);

      let outcome = 'cancelled';

      this.databaseRefreshActive = true;
      this.showMobileToolbar();

      try {
        const selection = { ...this.selectionStore.currentSelection };
        this.overviewStore.scheduleSmartFolderCountsRefresh();
        const applied = await refreshApplied([
          this.overviewStore.fetchOverview({ forceUpdate: true }),
          ...feeds.map(ref => ref.refreshArticleIds(selection))
        ]);
        if (applied && isCurrent()) outcome = 'success';
      } catch (error) {
        if (!isCurrent()) return;
        outcome = 'failed';
        console.error('Error refreshing articles from the database:', error);
        this.showActionError('Could not refresh articles. Please try again.');
      } finally {
        this.databaseRefreshActive = false;
        complete?.(outcome);
      }
    },
    // This function rebuilds the mobile article list from the current selection without changing read state.
    async reloadArticleListFromDatabase() {
      if (this.articleListReloadActive || this.databaseRefreshActive) return;

      const articleFeedRefs = Array.isArray(this.$refs.articleFeed)
        ? this.$refs.articleFeed
        : [this.$refs.articleFeed];
      const reloadableFeeds = articleFeedRefs.filter(
        ref => ref && typeof ref.fetchArticleIds === 'function'
      );
      if (!reloadableFeeds.length) return;

      this.articleListReloadActive = true;
      this.showMobileToolbar();

      try {
        const selection = { ...this.selectionStore.currentSelection };
        const articleReloads = reloadableFeeds.map(ref => ref.fetchArticleIds(selection));
        this.overviewStore.scheduleSmartFolderCountsRefresh();
        const reloadResults = await Promise.allSettled([
          this.overviewStore.fetchOverview({ forceUpdate: true }),
          ...articleReloads
        ]);
        const failedReload = reloadResults.find(
          result => result.status === 'rejected' || result.value === false
        );
        if (failedReload) throw failedReload.reason || new Error('Article list reload failed');
      } catch (error) {
        console.error('Error reloading the article list from the database:', error);
        this.showActionError('Could not reload articles. Please try again.');
      } finally {
        this.articleListReloadActive = false;
      }
    },
    // This function starts application-owned feed refresh from any shell surface.
    refreshFeeds() {
      return this.feedRefreshStore.startRefresh();
    },
    // This function reveals the shell-owned mobile toolbar before a manual article refresh.
    showMobileToolbar() {
      this.mobileToolbarHidden = false;
    },
    // Resets both possible shell scroll owners after the article list is replaced by chat.
    async revealChatAssistant() {
      this.showMobileToolbar();
      await this.$nextTick();

      if (this.articleScrollRoot) this.articleScrollRoot.scrollTop = 0;
      if (this.isMobileShell) window.scrollTo(0, 0);
    },
    // This function applies article-scroll visibility requests to shell-owned toolbar state.
    setMobileToolbarVisibility(isVisible) {
      this.mobileToolbarHidden = isVisible === false;
    },
    setBadge
  },
  watch: {
    // Reveals the newly mounted assistant instead of retaining the article list's scroll position.
    "uiStore.chatAssistantOpen": function(isOpen) {
      if (isOpen && this.selectionStore.currentSelection.AssistantEnabled) {
        void this.revealChatAssistant();
      }
    },
    isMobilePortrait(portrait) {
      if (portrait && this.mobile) {
        this.mobile = null;
        this.openSettings();
      }
    },
    // Mobile and hybrid share the same menu during rotation.
    isDesktopShell() {
      this.handleResponsiveShellChange();
    },
    // This function refreshes database-backed data once after a successful feed-refresh job.
    'feedRefreshStore.successfulCompletionId'(completionId, previousCompletionId) {
      if (completionId > previousCompletionId) {
        // This tab refreshes the full overview. Peers only need a count invalidation.
        const account = this.offlineReadingStore?.account;
        if (account) publishOfflineChange(account, undefined, { countsChanged: true }, { remoteOnly: true });
        this.overviewStore.scheduleSmartFolderCountsRefresh();
        void this.getOverview(false);
      }
    },
    // This function applies a theme mode loaded from the user's settings.
    "uiStore.themeMode": function(themeMode) {
      if (themeMode) {
        setThemeMode(themeMode);
      }
    },
    "overviewStore.hasOverviewCounts"(ready) {
      if (ready && !this.overviewStore.unreadCount) void this.setBadge(0);
    },
    "overviewStore.unreadCount": {
      handler: function(count) {
        void this.setBadge(count);
      },
      deep: true
    }
  },
  computed: {
    ...mapStores(useSelectionStore, useOverviewStore, useUiStore, useFeedRefreshStore, useAuthStore, useOfflineReadingStore),
    isMobileShell() {
      return this.shellMode === SHELL_MODE.MOBILE;
    },
    isHybridShell() {
      return this.shellMode === SHELL_MODE.HYBRID;
    },
    isDesktopShell() {
      return this.shellMode === SHELL_MODE.DESKTOP;
    },
    showPersistentSidebar() {
      return this.shellMode !== SHELL_MODE.MOBILE;
    },
    // Resolves only explicitly supported modal identifiers to their lazy components.
    activeDialogComponent() {
      return DIALOG_COMPONENTS[this.uiStore.showModal] || null;
    },
    // This function prevents stale UI state from replacing articles without an assistant provider.
    assistantOpen() {
      return Boolean(
        this.uiStore.chatAssistantOpen &&
        this.selectionStore.currentSelection.AssistantEnabled
      );
    },
    // Shows the article feed only when application data is available for reading.
    showArticleFeed() {
      // Briefing needs the overview filters. Unconfirmed onboarding needs the category list.
      const ready = this.overviewLoaded || (
        this.selectionStore.settingsStatus === 'success' &&
        this.selectionStore.onboardingCompleted &&
        this.selectionStore.currentSelection.status !== 'briefing'
      );
      return ready
        && !this.assistantOpen
        && !this.uiStore.fatalError
        && !this.showOnboarding;
    },
    // Shows pull-to-refresh for active mobile collections and compact touch-tablet layouts.
    showMobileArticleRefresh() {
      const isTouchTabletLayout = this.supportsTouch && this.isPullToRefreshViewport;
      return this.showArticleFeed && (this.isDesktopShell === false || isTouchTabletLayout);
    },
    // Shows onboarding only after a successful empty overview load.
    showOnboarding() {
      return this.overviewLoaded
        && !this.connectivityStatus
        && !this.uiStore.fatalError
        && !this.selectionStore.onboardingCompleted
        && (this.onboardingRequired ?? this.overviewStore.categories.length === 0);
    }
  }
};
</script>
