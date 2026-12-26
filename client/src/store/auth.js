import { setBadge } from '../services/appBadge.js';
import { useOfflineReadingStore } from './offlineReading.js';
import { bindPushAccount } from '../services/pushAccount.js';
import Cookies from 'js-cookie';
import { offlineAccount } from '../services/offlineReading.js';
import { SESSION_COOKIE, rememberOfflineIdentity, forgetOfflineIdentity, clearRememberedOfflineSnapshot } from '../services/offlineIdentity.js';
import { defineStore } from 'pinia';
import { setAuthToken } from '../api/client.js';
import { useOverviewStore } from './overview.js';
import { useSelectionStore } from './selection.js';
import { useUiStore } from './ui.js';
import { useFeedRefreshStore } from './feedRefresh.js';

export const useAuthStore = defineStore('auth', {
  // This function creates a logged-out authentication state.
  state: () => ({
    token: null,
    role: null,
    userId: null,
    accountKey: null,
    sessionRequestId: 0
  }),
  actions: {
    // This function starts an authentication request and invalidates older session completions.
    beginSessionRequest() {
      return ++this.sessionRequestId;
    },
    // This function reports whether an authentication response still belongs to the active session transition.
    isSessionRequestCurrent(requestId) {
      return requestId === this.sessionRequestId;
    },
    // This function applies every authenticated-session field from login or validation.
    setSession({ token, role, userId = null, accountKey, offline = false }) {
      if (this.token && (this.token !== token || this.userId !== userId || this.accountKey !== accountKey)) {
        this.clearSession();
      }
      setAuthToken(token);
      this.token = token;
      this.role = role;
      this.userId = userId;
      this.accountKey = accountKey;
      if (!offline && accountKey) bindPushAccount(accountKey);
      if (!offline && userId != null) void rememberOfflineIdentity({ token, role, userId, accountKey }).catch(() => {});
    },
    // Stop replay for the departing account before clearing identity and resetting each domain.
    clearSession({ localOnly = false } = {}) {
      this.sessionRequestId++;
      const offlineStore = useOfflineReadingStore();
      if (!localOnly && this.userId == null && !offlineStore.account) {
        void clearRememberedOfflineSnapshot(Cookies.get(SESSION_COOKIE)).catch(error => console.warn('Could not clear offline data:', error));
      }
      offlineStore.resetSession(this.userId == null ? offlineStore.account : offlineAccount(this.userId, this.accountKey), localOnly);
      if (!localOnly) {
        forgetOfflineIdentity();
        bindPushAccount(null);
        void setBadge(0);
      }
      setAuthToken(null);

      this.token = null;
      this.role = null;
      this.userId = null;
      this.accountKey = null;
      useSelectionStore().resetSessionState();
      useOverviewStore().resetSessionState();
      useUiStore().resetSessionState();
      useFeedRefreshStore().resetSessionState();
    }
  },
});
