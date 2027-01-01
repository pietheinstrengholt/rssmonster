<template>
  <div class="official-sources-settings settings-page">
    <section class="settings-insight-card official-sources-header" aria-labelledby="official-sources-title">
      <span class="settings-insight-icon" aria-hidden="true">
        <BootstrapIcon icon="patch-check-fill" />
      </span>
      <div>
        <p class="settings-page-eyebrow">Settings — Official Sources</p>
        <h3 id="official-sources-title">Official source domains</h3>
        <p>
          Articles whose URLs match enabled domains receive an Official source label with the configured organization name. This does not add searchable tags.
        </p>
      </div>
    </section>

    <section class="official-sources-list settings-panel" aria-labelledby="official-sources-list-title">
      <header class="official-sources-list-heading">
        <div>
          <h3 id="official-sources-list-title">Sources</h3>
          <p>{{ sources.length }} configured domains</p>
        </div>
        <button type="button" class="app-button settings-add-button" :disabled="!canEdit" @click="addSource">
          <BootstrapIcon icon="plus-circle-fill" aria-hidden="true" />
          Add Source
        </button>
      </header>

      <div v-if="loading" class="official-sources-state settings-state">Loading official sources…</div>
      <InlineActionError v-else-if="loadError" :message="loadError" @retry="loadOfficialSources" />
      <div v-else-if="sources.length" class="official-sources-table-wrap">
        <table class="official-sources-table settings-card-table">
          <thead>
            <tr>
              <th>Organization</th>
              <th>Domain</th>
              <th>Enabled</th>
              <th class="official-sources-action-column">Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(source, index) in sources" :key="source.localId">
              <td data-label="Organization">
                <input
                  :id="`official-source-entity-${index}`"
                  v-model="source.entity"
                  type="text"
                  class="app-form-control settings-control settings-control--compact"
                  placeholder="Nintendo"
                  :aria-label="`Organization ${index + 1}`"
                />
              </td>
              <td data-label="Domain">
                <input
                  v-model="source.domain"
                  type="text"
                  class="app-form-control settings-control settings-control--compact"
                  placeholder="nintendo.com"
                  :aria-label="`Domain ${index + 1}`"
                />
              </td>
              <td>
                <label class="official-sources-toggle">
                  <input v-model="source.enabled" :aria-label="`Enable source ${index + 1}`" class="app-form-check-input" type="checkbox" />
                  <span>{{ source.enabled ? 'On' : 'Off' }}</span>
                </label>
              </td>
              <td class="official-sources-action-column">
                <button
                  type="button"
                  class="official-sources-delete-button settings-control settings-control--compact settings-control--icon-only"
                  :aria-label="`Remove ${source.entity || source.domain || 'source'}`"
                  @click="removeSource(index)"
                >
                  <BootstrapIcon icon="trash-fill" aria-hidden="true" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="official-sources-state settings-state settings-state--empty">
        No official sources yet. Add an organization and domain to start marking crawled articles.
      </p>
    </section>

    <InlineActionError v-if="saveError" :message="saveError" :busy="saving" @retry="save" />
    <div v-if="message" class="official-sources-message official-sources-message--success">{{ message }}</div>

    <div class="settings-action-footer">
      <button type="button" class="official-sources-save-button app-button app-button--primary" :disabled="!canEdit" @click="save">
        {{ saving ? 'Saving…' : 'Save Changes' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.official-sources-header {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 24px;
  background: var(--settings-info-bg);
  border-color: var(--settings-info-border);
}

.official-sources-header h3,
.official-sources-list-heading h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: 20px;
  font-weight: 700;
}

.official-sources-header p:not(.settings-page-eyebrow),
.official-sources-list-heading p,
.official-sources-state {
  color: var(--text-muted);
}

.official-sources-header p:not(.settings-page-eyebrow) {
  max-width: 720px;
  margin: 6px 0 0;
  font-size: 14px;
  line-height: 1.5;
}

.official-sources-list {
  margin-top: 20px;
  overflow: hidden;
}

.official-sources-list-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 20px 22px;
  border-bottom: 1px solid var(--border-subtle);
}

.official-sources-list-heading p {
  margin: 5px 0 0;
  font-size: 13px;
}

.official-sources-delete-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--radius-control);
  cursor: pointer;
  font-weight: 700;
}

.official-sources-table-wrap {
  overflow-x: auto;
}

.official-sources-table {
  width: 100%;
  border-collapse: collapse;
}

.official-sources-table th,
.official-sources-table td {
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-subtle);
  text-align: left;
  vertical-align: middle;
}

.official-sources-table th {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 700;
}

.official-sources-table .app-form-control {
  min-width: 180px;
}

.official-sources-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--text-secondary);
  font-size: 13px;
  font-weight: 700;
}

.official-sources-delete-button {
  background: var(--settings-danger-bg);
  color: var(--settings-danger-text);
}

.official-sources-action-column {
  width: 84px;
  text-align: right;
}

.official-sources-state {
  margin: 0;
}

.official-sources-message {
  margin-top: 14px;
  padding: 12px 14px;
  border-radius: var(--radius-control);
  font-size: 13px;
  font-weight: 700;
}

.official-sources-message--success {
  background: var(--settings-success-bg);
  color: var(--settings-success-text);
}

:global(:root[data-theme='dark'] .official-sources-header),
:global(:root[data-theme='dark'] .official-sources-list) {
  background: var(--bg-modal);
  border-color: var(--border-default);
}

:global(:root[data-theme='dark']) .official-sources-list-heading,
:global(:root[data-theme='dark']) .official-sources-table th,
:global(:root[data-theme='dark']) .official-sources-table td {
  border-color: var(--border-default);
}

@media (max-width: 879px) {
  .official-sources-header,
  .official-sources-list-heading {
    flex-direction: column;
    align-items: stretch;
  }

  .official-sources-list-heading .settings-add-button {
    width: 100%;
  }
}

.settings-portrait .official-sources-table td[data-label] { grid-column: 1 / -1; }
.settings-portrait .official-sources-table .app-form-control { min-width: 0; width: 100%; min-height: 44px; }
.settings-portrait .official-sources-toggle { min-height: 44px; }
.settings-portrait .official-sources-action-column { width: auto; }
.settings-portrait .official-sources-delete-button { min-width: 44px; min-height: 44px; }
.settings-portrait .official-sources-list-heading .settings-add-button { width: auto; flex-shrink: 0; }
.settings-portrait .official-sources-list-heading { flex-direction: row; align-items: center; padding: 14px; }
</style>

<script>
import { fetchOfficialSources, saveOfficialSources } from '../../api/settings';
import InlineActionError from '../shared/InlineActionError.vue';

export default {
  name: 'SettingsOfficialSources',
  components: { InlineActionError },
  emits: ['saved'],
  data() {
    return {
      sources: [],
      loading: false,
      saving: false,
      loadError: '',
      saveError: '',
      message: '',
      nextLocalId: 1
    };
  },
  async created() {
    await this.loadOfficialSources();
  },
  computed: {
    canEdit() {
      return !this.loading && !this.loadError && !this.saving;
    }
  },
  methods: {
    // This function creates a stable local row object for editing.
    toEditableSource(source = {}) {
      const localId = this.nextLocalId;
      this.nextLocalId += 1;

      return {
        localId,
        entity: source.entity || '',
        domain: source.domain || '',
        enabled: source.enabled !== false
      };
    },

    // This function retrieves the current official source rows.
    async loadOfficialSources() {
      this.loading = true;
      this.loadError = '';

      try {
        const response = await fetchOfficialSources();
        const officialSources = Array.isArray(response.data?.officialSources)
          ? response.data.officialSources
          : [];

        this.sources = officialSources.map(source => this.toEditableSource(source));
      } catch (err) {
        console.error('Failed to fetch official sources:', err);
        this.loadError = 'Failed to load official sources.';
      } finally {
        this.loading = false;
      }
    },

    addSource() {
      this.sources.push(this.toEditableSource({ enabled: true }));
      this.$nextTick(() => {
        const index = this.sources.length - 1;
        this.$el.querySelector(`#official-source-entity-${index}`)?.focus();
      });
    },

    removeSource(index) {
      this.sources.splice(index, 1);
    },

    // Ignore blank rows and let the server validate partially filled rows.
    buildPayload() {
      return this.sources
        .map(source => ({
          entity: String(source.entity || '').trim(),
          domain: String(source.domain || '').trim(),
          enabled: source.enabled !== false
        }))
        .filter(source => source.entity || source.domain);
    },

    async save() {
      this.saving = true;
      this.message = '';

      try {
        const response = await saveOfficialSources(this.buildPayload());
        const officialSources = Array.isArray(response.data?.officialSources)
          ? response.data.officialSources
          : [];

        this.sources = officialSources.map(source => this.toEditableSource(source));
        this.saveError = '';
        this.message = 'Official sources saved.';
        this.$emit('saved');
      } catch (err) {
        console.error('Error saving official sources:', err);
        this.saveError = err.response?.status === 400
          ? 'Enter an organization and domain for each official source.'
          : 'Could not save official sources. Please try again.';
      } finally {
        this.saving = false;
      }
    }
  }
};
</script>
