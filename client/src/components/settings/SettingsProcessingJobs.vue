<template>
  <div class="processing-jobs-settings settings-page">
    <SettingsPageIntro
      eyebrow="Settings — AI Processing"
      icon="cpu-fill"
      title="Background AI processing"
      title-id="processing-jobs-title"
    >
      See which AI features are enabled on this server and check background processing health.
    </SettingsPageIntro>

    <div v-if="loading" class="settings-state" role="status" aria-live="polite">
      <span class="app-loading-indicator app-loading-indicator--small" aria-hidden="true"></span>
      <span>Loading processing status...</span>
    </div>

    <template v-else-if="processingStatus">
      <component
        :is="portrait ? 'details' : 'section'"
        class="processing-features settings-panel"
        aria-labelledby="processing-features-title"
        :open="portrait && processingStatus.features?.inference === false ? true : undefined"
      >
        <component :is="portrait ? 'summary' : 'h4'" id="processing-features-title">AI features</component>
        <p v-if="processingStatus.features?.inference === false">
          No AI features are currently available. Check the inference connection and server feature settings.
        </p>
        <p v-else>Configured on the server. Individual feed settings may limit article processing.</p>
        <dl class="processing-features__list">
          <div v-for="feature in aiFeatures" :key="feature.key" class="processing-features__item">
            <dt>{{ feature.label }}</dt>
            <dd>
              <span class="app-status-badge" :class="feature.enabled === true ? 'app-status-badge--success' : 'app-status-badge--neutral'">
                {{ feature.enabled === true ? 'Enabled' : feature.enabled === false ? 'Disabled' : 'Unavailable' }}
              </span>
              <p>{{ feature.description }}</p>
              <template v-if="feature.enabled === true">
                <p v-for="model in feature.models" :key="model.capability" class="processing-features__model">
                  <strong>{{ model.capability === 'classification' ? 'Classification model' : model.capability === 'generation' ? 'Generation model' : 'Model' }}:</strong> {{ model.model }}<br>
                  <strong>Provider:</strong> {{ model.provider }}
                </p>
              </template>
            </dd>
          </div>
        </dl>
      </component>
      <section
        class="processing-health settings-panel"
        :class="`processing-health--${processingStatus.features?.inference === false ? 'disabled' : health.status}`"
        aria-labelledby="processing-health-title"
        aria-live="polite"
      >
        <div class="processing-health__main">
          <span class="processing-health__icon" aria-hidden="true">
            <BootstrapIcon :icon="healthIcon" />
          </span>
          <div>
            <div class="processing-health__heading">
              <h4 id="processing-health-title">AI processing</h4>
              <span class="app-status-badge" :class="healthBadgeClass">
                {{ healthLabel }}
              </span>
            </div>
            <p>{{ healthDescription }}</p>
          </div>
        </div>
        <span class="processing-health__worker">
          Worker {{ health.workerRunning ? 'active' : 'not reporting' }}
        </span>
      </section>

      <div class="processing-primary-metrics" aria-label="Primary processing metrics">
        <SettingsMetric label="Pending" :value="formatNumber(summary.pending)" />
        <SettingsMetric label="Processing" :value="formatNumber(summary.running)" />
        <SettingsMetric label="Failed" :value="formatNumber(summary.dead)" />
      </div>

      <section class="processing-secondary settings-panel" aria-labelledby="processing-details-title">
        <h4 id="processing-details-title">Current activity</h4>
        <dl>
          <div v-if="summary.stranded">
            <dt>Awaiting recovery</dt>
            <dd>{{ formatNumber(summary.stranded) }}</dd>
          </div>
          <div>
            <dt>Retrying</dt>
            <dd>{{ formatNumber(summary.retrying) }}</dd>
          </div>
          <div>
            <dt>Oldest waiting</dt>
            <dd>{{ formatAge(summary.oldestPendingAgeSeconds) }}</dd>
          </div>
          <div>
            <dt>Average duration</dt>
            <dd>{{ formatDuration(summary.averageProcessingLatencyMs) }}</dd>
          </div>
          <div>
            <dt>Completed today</dt>
            <dd>{{ formatNumber(summary.completedToday) }}</dd>
          </div>
        </dl>
      </section>

      <div v-if="!activeTypes.length" class="app-notice app-notice--info" role="status">
        {{ summary.stranded ? 'Some article analyses need recovery. Select Retry failed jobs to queue them.' : 'No background work waiting' }}
      </div>

      <section v-else class="settings-data-panel processing-types" aria-labelledby="processing-types-title">
        <div class="processing-section-heading">
          <div>
            <h4 id="processing-types-title">Work by type</h4>
            <p>Queued and failed work grouped by its background task.</p>
          </div>
        </div>

        <div class="processing-types__table-wrap">
          <table class="processing-types__table">
            <thead>
              <tr>
                <th scope="col">Type</th>
                <th scope="col">Waiting</th>
                <th scope="col">Processing</th>
                <th scope="col">Failed</th>
                <th scope="col">Oldest</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="type in activeTypes" :key="type.type">
                <th scope="row" data-label="Type">{{ jobTypeLabel(type.type) }}</th>
                <td data-label="Waiting">{{ formatNumber(type.pending) }}</td>
                <td data-label="Processing">{{ formatNumber(type.running) }}</td>
                <td data-label="Failed">{{ formatNumber(type.dead) }}</td>
                <td data-label="Oldest">{{ formatAge(type.oldestPendingAgeSeconds) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <div v-if="error" class="app-notice app-notice--warning" role="alert">
        {{ error }} Showing the last available status.
      </div>

      <div v-if="retrySuccess" class="app-notice processing-retry-success" role="status">{{ retrySuccess }}</div>
      <div v-if="retryError" class="app-notice app-notice--warning" role="alert">{{ retryError }}</div>

      <div v-if="clearSuccess" class="app-notice processing-clear-success" role="status">
        {{ clearSuccess }}
      </div>

      <section
        v-if="showClearConfirmation"
        class="settings-data-panel processing-clear-confirmation"
        aria-labelledby="clear-processing-jobs-title"
      >
        <span class="processing-clear-icon" aria-hidden="true">
          <BootstrapIcon icon="exclamation-triangle-fill" />
        </span>
        <div class="processing-clear-content">
          <h4 id="clear-processing-jobs-title">Clear completed and failed jobs?</h4>
          <p>
            This permanently removes all completed and failed background job records for your
            account. Waiting and currently processing jobs will not be changed. This action cannot
            be undone.
          </p>
          <div v-if="clearError" class="app-notice app-notice--danger" role="alert">
            {{ clearError }}
          </div>
          <div class="processing-clear-actions">
            <button
              type="button"
              class="app-button app-button--secondary"
              :disabled="clearing"
              @click="cancelClear"
            >
              Cancel
            </button>
            <button
              type="button"
              class="app-button app-button--danger"
              :disabled="clearing"
              :aria-busy="clearing ? 'true' : 'false'"
              @click="confirmClear"
            >
              <span v-if="clearing" class="app-loading-indicator app-loading-indicator--small" aria-hidden="true"></span>
              {{ clearing ? 'Clearing...' : 'Clear job records' }}
            </button>
          </div>
        </div>
      </section>
    </template>

    <div v-else-if="error" class="app-notice app-notice--warning" role="alert">
      {{ error }}
    </div>

    <div class="settings-refresh-actions processing-refresh-actions">
      <button
        v-if="processingStatus"
        type="button"
        class="app-button app-button--outline-danger processing-clear-button"
        :disabled="loading || refreshing || clearing || retrying"
        @click="requestClear"
      >
        <BootstrapIcon icon="trash-fill" aria-hidden="true" />
        Clear records
      </button>
      <button
        v-if="processingStatus"
        type="button"
        class="app-button app-button--primary processing-retry-button"
        :disabled="loading || refreshing || clearing || retrying || showClearConfirmation || !(summary.dead || summary.stranded)"
        :aria-busy="retrying ? 'true' : 'false'"
        title="Queue up to 100 failed jobs or articles awaiting recovery"
        @click="retryFailed"
      >
        <BootstrapIcon icon="arrow-repeat" aria-hidden="true" />
        {{ retrying ? 'Queueing...' : 'Retry failed jobs' }}
      </button>
      <span v-if="lastUpdatedAt" class="processing-last-updated">
        Updated {{ formatTime(lastUpdatedAt) }}
      </span>
      <button
        type="button"
        class="settings-refresh-button app-button app-button--primary"
        :disabled="loading || refreshing || clearing || retrying"
        :aria-busy="refreshing ? 'true' : 'false'"
        aria-label="Refresh AI processing status"
        @click="reload"
      >
        <span v-if="refreshing" class="app-loading-indicator app-loading-indicator--small" aria-hidden="true"></span>
        <BootstrapIcon v-else icon="arrow-clockwise" aria-hidden="true" />
        {{ refreshing ? 'Refreshing...' : 'Refresh' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.processing-features {
  margin-bottom: 16px;
  padding: 18px;
}

.processing-features h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: 15px;
}

.processing-features p {
  margin: 6px 0 0;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.45;
}

.processing-features__list {
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
  margin: 18px 0 0;
}

.processing-features__item {
  flex: 1 1 180px;
  min-width: 0;
}

.processing-features dt {
  margin-bottom: 8px;
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 700;
}

.processing-features dd {
  margin: 0;
}

.processing-features__model {
  overflow-wrap: anywhere;
}

.processing-health {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 16px;
  padding: 18px;
  border-left: 3px solid var(--settings-success-text);
}

.processing-health--disabled {
  border-left-color: var(--text-muted);
}

.processing-health--busy {
  border-left-color: var(--settings-info-text);
}

.processing-health--degraded {
  border-left-color: var(--settings-orange-text);
}

.processing-health--stalled {
  border-left-color: var(--settings-danger-text);
}

.processing-health__main {
  display: flex;
  min-width: 0;
  align-items: flex-start;
  gap: 12px;
}

.processing-health__icon {
  display: inline-flex;
  width: var(--control-height-compact);
  height: var(--control-height-compact);
  flex: 0 0 var(--control-height-compact);
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-control);
  background: var(--settings-info-bg);
  color: var(--settings-info-text);
}

.processing-health__heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.processing-health h4,
.processing-secondary h4,
.processing-section-heading h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: 15px;
  font-weight: 700;
}

.processing-health p,
.processing-section-heading p {
  margin: 4px 0 0;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.45;
}

.processing-health__worker {
  flex: 0 0 auto;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.processing-health .app-status-badge--warning {
  background: var(--settings-orange-bg);
  color: var(--settings-orange-text);
}

.processing-health .app-status-badge--danger {
  background: var(--settings-danger-bg);
  color: var(--settings-danger-text);
}

.processing-primary-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}

.processing-secondary {
  margin-bottom: 16px;
  padding: 18px;
}

.processing-secondary dl {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin: 14px 0 0;
}

.processing-secondary dl div {
  min-width: 0;
}

.processing-secondary dt {
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.processing-secondary dd {
  margin: 5px 0 0;
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.processing-types {
  margin-bottom: 16px;
  padding: 18px;
}

.processing-types__table-wrap {
  margin-top: 14px;
  overflow-x: auto;
}

.processing-types__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.processing-types__table th,
.processing-types__table td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-subtle);
  text-align: right;
  white-space: nowrap;
}

.processing-types__table th:first-child,
.processing-types__table td:first-child {
  padding-left: 0;
  text-align: left;
}

.processing-types__table th:last-child,
.processing-types__table td:last-child {
  padding-right: 0;
}

.processing-types__table thead th {
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.processing-types__table tbody th {
  color: var(--text-primary);
  font-weight: 600;
}

.processing-types__table tbody td {
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.processing-types__table tbody tr:last-child th,
.processing-types__table tbody tr:last-child td {
  border-bottom: 0;
}

.processing-refresh-actions {
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.processing-last-updated {
  color: var(--text-muted);
  font-size: 12px;
}

.processing-retry-button {
  margin-right: auto;
}

.processing-clear-confirmation {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  margin-bottom: 16px;
  padding: 18px;
  border-color: var(--settings-danger-border);
}

.processing-clear-success,
.processing-retry-success {
  margin-bottom: 16px;
  color: var(--settings-success-text);
  background: var(--settings-success-bg);
  border-color: var(--border-success);
}

.processing-retry-success {
  padding: 10px 12px;
  border-radius: var(--radius-control);
  font-size: 14px;
}

.processing-clear-icon {
  display: inline-flex;
  width: var(--control-height-default);
  height: var(--control-height-default);
  flex: 0 0 var(--control-height-default);
  align-items: center;
  justify-content: center;
  color: var(--settings-danger-text);
  background: var(--settings-danger-bg);
  border-radius: var(--radius-control);
}

.processing-clear-content {
  min-width: 0;
}

.processing-clear-content h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: 16px;
  font-weight: 700;
}

.processing-clear-content > p {
  margin: 6px 0 14px;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.5;
}

.processing-clear-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

@media (max-width: 879px) {
  .processing-secondary dl {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .processing-types__table-wrap {
    overflow: visible;
  }

  .processing-types__table,
  .processing-types__table tbody,
  .processing-types__table tr,
  .processing-types__table th,
  .processing-types__table td {
    display: block;
    width: 100%;
  }

  .processing-types__table thead {
    display: none;
  }

  .processing-types__table tbody tr {
    padding: 8px 0;
    border-bottom: 1px solid var(--border-subtle);
  }

  .processing-types__table tbody tr:last-child {
    border-bottom: 0;
  }

  .processing-types__table tbody th,
  .processing-types__table tbody td {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 7px 0;
    border: 0;
    text-align: right;
  }

  .processing-types__table tbody th::before,
  .processing-types__table tbody td::before {
    color: var(--text-muted);
    content: attr(data-label);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
}

@media (max-width: 600px) {
  .processing-health {
    align-items: flex-start;
    flex-direction: column;
  }

  .processing-primary-metrics,
  .processing-secondary dl {
    grid-template-columns: 1fr;
  }

  .processing-refresh-actions {
    align-items: stretch;
    flex-direction: column;
  }

  .processing-refresh-actions .app-button {
    justify-content: center;
    width: 100%;
  }

  .processing-clear-confirmation {
    flex-direction: column;
  }

  .processing-clear-actions {
    align-items: stretch;
    flex-direction: column-reverse;
  }

  .processing-clear-actions .app-button {
    justify-content: center;
    width: 100%;
  }
}

.settings-portrait .processing-features { padding: 0 14px; }
.settings-portrait .processing-features[open] { padding-bottom: 14px; }
.settings-portrait .processing-features summary { padding: 13px 0; color: var(--settings-info-text); font-weight: 600; cursor: pointer; }
.settings-portrait .processing-primary-metrics { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.settings-portrait .processing-primary-metrics .settings-metric-card { padding: 10px 6px; overflow-wrap: anywhere; }
.settings-portrait .processing-primary-metrics :deep(.settings-metric-label) { letter-spacing: 0; font-size: 10px; }
.settings-portrait .processing-secondary dl { grid-template-columns: repeat(2, minmax(0, 1fr)); }
</style>

<script>
import {
  clearCompletedProcessingJobs,
  retryFailedProcessingJobs,
  fetchProcessingJobStatus
} from '../../api/settings.js';
import SettingsMetric from './SettingsMetric.vue';
import SettingsPageIntro from './SettingsPageIntro.vue';

const PROCESSING_STATUS_POLL_INTERVAL_MS = 30_000;
const EMPTY_SUMMARY = Object.freeze({
  pending: 0,
  running: 0,
  retrying: 0,
  dead: 0,
  stranded: 0,
  completedToday: 0,
  oldestPendingAgeSeconds: null,
  averageProcessingLatencyMs: null
});
const JOB_TYPE_LABELS = Object.freeze({
  article_enrichment: 'Article analysis',
  semantic_label: 'Semantic labels'
});
const AI_FEATURES = Object.freeze([
  { key: 'assistant', capabilities: ['assistant'], label: 'Conversation + MCP', description: 'Agentic chat and MCP tools.' },
  { key: 'classification', capabilities: ['classification', 'generation'], label: 'Article analysis', description: 'Generated tags, summaries, and quality scores.' },
  { key: 'embeddings', capabilities: ['embeddings'], label: 'Embeddings', description: 'Article recommendations and event and island generation.' },
  { key: 'semanticLabeling', capabilities: ['generation'], label: 'Semantic labeling', description: 'Generated labels for events and islands.' }
]);
const HEALTH_PRESENTATION = Object.freeze({
  disabled: {
    label: 'Disabled',
    badgeClass: 'app-status-badge--neutral',
    icon: 'pause-circle',
    description: 'No AI features are currently available for processing.'
  },
  healthy: {
    label: 'Healthy',
    badgeClass: 'app-status-badge--success',
    icon: 'check-circle-fill',
    description: 'Background AI processing is operating normally.'
  },
  busy: {
    label: 'Busy',
    badgeClass: 'app-status-badge--info',
    icon: 'arrow-repeat',
    description: 'Background AI processing is working through queued items.'
  },
  degraded: {
    label: 'Degraded',
    badgeClass: 'app-status-badge--warning',
    icon: 'exclamation-triangle-fill',
    description: 'Some background work is retrying or has failed.'
  },
  stalled: {
    label: 'Stalled',
    badgeClass: 'app-status-badge--danger',
    icon: 'exclamation-circle-fill',
    description: 'Background work is not making expected progress.'
  }
});

export default {
  props: { portrait: Boolean },
  name: 'SettingsProcessingJobs',
  components: {
    SettingsMetric,
    SettingsPageIntro
  },
  data() {
    return {
      retrying: false,
      retryError: null,
      retrySuccess: null,
      clearError: null,
      clearing: false,
      clearSuccess: null,
      error: null,
      lastUpdatedAt: null,
      loading: false,
      pollIntervalId: null,
      processingStatus: null,
      refreshing: false,
      showClearConfirmation: false
    };
  },
  computed: {
    aiFeatures() {
      const features = this.processingStatus?.features;
      return AI_FEATURES.map(feature => ({
        ...feature,
        models: feature.capabilities.flatMap(capability => {
          const model = this.processingStatus?.capabilityModels?.[capability];
          return model?.model ? [{ ...model, capability }] : [];
        }),
        enabled: features?.inference === false ? false : features?.[feature.key]
      }));
    },
    health() {
      return {
        status: 'degraded',
        workerRunning: false,
        ...this.processingStatus?.health
      };
    },
    healthPresentation() {
      if (this.processingStatus?.features?.inference === false) return HEALTH_PRESENTATION.disabled;
      return HEALTH_PRESENTATION[this.health.status] || HEALTH_PRESENTATION.degraded;
    },
    healthBadgeClass() {
      return this.healthPresentation.badgeClass;
    },
    healthDescription() {
      if (this.processingStatus?.features?.inference !== false && !this.health.workerRunning && this.health.status !== 'stalled') {
        return `${this.healthPresentation.description} The worker is not currently reporting as active.`;
      }
      return this.healthPresentation.description;
    },
    healthIcon() {
      return this.healthPresentation.icon;
    },
    healthLabel() {
      return this.healthPresentation.label;
    },
    summary() {
      return { ...EMPTY_SUMMARY, ...this.processingStatus?.summary };
    },
    activeTypes() {
      return (this.processingStatus?.types || []).filter(type =>
        Number(type.pending || 0) > 0 ||
        Number(type.running || 0) > 0 ||
        Number(type.retrying || 0) > 0 ||
        Number(type.dead || 0) > 0
      );
    }
  },
  created() {
    this.reload();
  },
  mounted() {
    this.pollIntervalId = window.setInterval(
      () => this.reload(),
      PROCESSING_STATUS_POLL_INTERVAL_MS
    );
  },
  beforeUnmount() {
    if (this.pollIntervalId !== null) window.clearInterval(this.pollIntervalId);
  },
  methods: {
    async retryFailed() {
      if (this.retrying || this.clearing || this.loading || this.refreshing ||
          this.showClearConfirmation || !(this.summary.dead || this.summary.stranded)) return;
      this.retrying = true;
      this.retryError = null;
      this.retrySuccess = null;
      this.clearSuccess = null;
      try {
        const response = await retryFailedProcessingJobs();
        const count = Number(response.data?.requeuedCount) || 0;
        const remaining = Number(response.data?.remainingCount) || 0;
        this.retrySuccess = count === 1
          ? 'Queued 1 job for processing.'
          : `Queued ${this.formatNumber(count)} jobs for processing.`;
        if (remaining) {
          this.retrySuccess += remaining === 1
            ? ' 1 job remains.'
            : ` ${this.formatNumber(remaining)} jobs remain.`;
          this.retrySuccess += ' Select Retry failed jobs again to queue more.';
        }
        await this.reload({ allowDuringRetry: true });
      } catch (error) {
        console.error('Error retrying failed processing jobs:', error);
        this.retryError = 'Unable to retry failed jobs. Please try again.';
      } finally {
        this.retrying = false;
      }
    },
    requestClear() {
      this.clearError = null;
      this.clearSuccess = null;
      this.showClearConfirmation = true;
    },
    cancelClear() {
      if (this.clearing) return;
      this.clearError = null;
      this.showClearConfirmation = false;
    },
    async confirmClear() {
      if (this.clearing) return;

      this.clearing = true;
      this.clearError = null;
      try {
        const response = await clearCompletedProcessingJobs();
        const deletedCount = Number(response.data?.deletedCount) || 0;
        this.showClearConfirmation = false;
        await this.reload({ allowDuringClear: true });
        this.clearSuccess = deletedCount === 1
          ? 'Cleared 1 completed or failed job.'
          : `Cleared ${this.formatNumber(deletedCount)} completed or failed jobs.`;
      } catch (error) {
        console.error('Error clearing completed processing jobs:', error);
        this.clearError = 'Unable to clear completed and failed jobs. Please try again.';
      } finally {
        this.clearing = false;
      }
    },
    async reload({ allowDuringClear = false, allowDuringRetry = false } = {}) {
      if (this.loading || this.refreshing || (this.clearing && !allowDuringClear) ||
          (this.retrying && !allowDuringRetry)) return;

      const initialLoad = !this.processingStatus;
      this.loading = initialLoad;
      this.refreshing = !initialLoad;
      this.error = null;

      try {
        const response = await fetchProcessingJobStatus();
        this.processingStatus = response.data || {};
        this.lastUpdatedAt = new Date();
      } catch (error) {
        console.error('Error loading processing-job status:', error);
        this.error = 'Processing status unavailable.';
      } finally {
        this.loading = false;
        this.refreshing = false;
      }
    },
    formatAge(value) {
      if (value === null || value === undefined) return '—';
      return this.formatDuration(Number(value) * 1000);
    },
    formatDuration(value) {
      const milliseconds = Number(value);
      if (!Number.isFinite(milliseconds) || milliseconds < 0) return '—';
      if (milliseconds < 1000) return `${Math.round(milliseconds).toLocaleString()} ms`;

      const seconds = milliseconds / 1000;
      if (seconds < 60) return `${this.formatDurationValue(seconds)} sec`;

      const minutes = seconds / 60;
      if (minutes < 60) return `${this.formatDurationValue(minutes)} min`;

      return `${this.formatDurationValue(minutes / 60)} hr`;
    },
    formatDurationValue(value) {
      return value.toLocaleString(undefined, {
        maximumFractionDigits: value < 10 && !Number.isInteger(value) ? 1 : 0
      });
    },
    formatNumber(value) {
      return Number(value || 0).toLocaleString();
    },
    formatTime(value) {
      return value.toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit'
      });
    },
    jobTypeLabel(type) {
      return JOB_TYPE_LABELS[type] || 'Other background work';
    }
  }
};
</script>
