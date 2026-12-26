import { defineStore } from 'pinia';
import { offlineReading } from '../services/offlineReading.js';
import { setOfflineReadOnly } from '../api/client.js';
import { offlineDatabase } from '../services/offlineDatabase.js';
import { articleSynchronization } from '../services/articleSynchronization.js';
import { OFFLINE_SESSION_EVENT, publishOfflineChange, sameOfflineAccount } from '../services/offlineCoordination.js';
import { articleStateActions } from '../services/articleStateActions.js';

export const useOfflineReadingStore = defineStore('offlineReading', {
  state: () => ({ account: null, sessionEpoch: null, profile: null, progress: null, readOnly: false, restoringCollection: false, error: '', sessionId: 0, syncStatus: 'idle', pendingCount: 0, failedCount: 0, lastSync: null, syncError: '' }),
  actions: {
    async refreshSynchronizationState() {
      if (!this.account || typeof indexedDB === 'undefined') return;
      const sessionId = this.sessionId;
      const { actions, state, profile } = await offlineDatabase.getSynchronizationStatus(this.account);
      if (this.sessionId !== sessionId) return;
      this.pendingCount = actions.filter(action => action.state !== 'failed').length;
      this.failedCount = actions.filter(action => action.state === 'failed').length;
      // A peer can finish replay without invoking this tab's onStatus callback.
      const synchronized = state.lastSync != null && state.lastSync !== this.lastSync;
      this.lastSync = state.lastSync;
      this.profile = profile;
      if (!['synchronizing', 'paused'].includes(this.syncStatus)) this.syncStatus = this.failedCount ? 'failed' : this.pendingCount || state.needsReconciliation ? 'pending' : 'idle';
      if (synchronized && this.syncStatus === 'idle') this.syncError = '';
      return state;
    },
    synchronize(force = false) { return articleSynchronization.request(force); },
    handleSessionChange(event) {
      if (!event.detail?.remote || !sameOfflineAccount(event.detail.account, this.account)) return;
      // A newer login has already observed this invalidation in IndexedDB.
      if (this.sessionEpoch == null || event.detail.epoch <= this.sessionEpoch) return;
      window.dispatchEvent(new CustomEvent('auth:expired', { detail: { remote: true } }));
    },
    setReadOnly(value) {
      this.readOnly = value;
      setOfflineReadOnly(value);
    },
    async updateConfiguration(changes) {
      const sessionId = this.sessionId;
      const account = this.account;
      const profile = await offlineReading.updateConfiguration(account, changes);
      if (sessionId !== this.sessionId) return;
      this.profile = profile;
      // Reconfiguration invalidates the old generation; let its job exit before starting another.
      await offlineReading.settleRefresh(account);
      if (sessionId === this.sessionId && profile.enabled && !this.readOnly && navigator.onLine !== false) await this.refreshSnapshot();
    },
    async refreshSnapshot() {
      if (!this.account) return;
      if (this.readOnly || navigator.onLine === false) {
        this.error = 'Connect to RSSMonster to update offline downloads.';
        return;
      }
      const sessionId = this.sessionId;
      const account = this.account;
      this.error = '';
      try {
        await offlineReading.refreshSnapshot(account, progress => {
          if (this.sessionId === sessionId) this.progress = progress;
        });
      } catch (error) {
        if (this.sessionId === sessionId) {
          this.error = error.name === 'QuotaExceededError'
            ? 'Not enough storage for offline downloads. Free up space on this device and try again.'
            : error.message;
        }
      } finally {
        const profile = await offlineReading.getProfile(account).catch(() => null);
        if (this.sessionId === sessionId) { this.profile = profile; this.progress = null; }
      }
    },
    async loadSnapshot() {
      return this.account ? offlineReading.loadSnapshot(this.account) : [];
    },
    async clearSnapshot() {
      const sessionId = this.sessionId;
      await offlineReading.clearSnapshot(this.account);
      if (this.sessionId !== sessionId) return;
      this.profile = null;
      this.progress = null;
      this.error = '';
    },
    resetSession(account = this.account, localOnly = false) {
      articleSynchronization.stop();
      articleStateActions.clearSession();
      if (!localOnly && account && typeof indexedDB !== 'undefined') {
        void offlineDatabase.invalidateSession(account, this.sessionEpoch).then(state => {
          if (state) publishOfflineChange(account, OFFLINE_SESSION_EVENT, { epoch: state.epoch });
        }).catch(error => console.error('Could not pause offline changes:', error));
      }
      const nextSessionId = this.sessionId + 1;
      this.$reset();
      this.sessionId = nextSessionId;
      setOfflineReadOnly(false);
      if (!localOnly && account) void offlineReading.clearSnapshot(account).catch(error => console.error('Could not clear offline data:', error));
    }
  }
});
