<template>
    <form class="smart-folder-config" @submit.prevent="save">
        <div class="smart-folder-config__top">
            <label class="smart-folder-field smart-folder-field--name">
                <span>Name</span>
                <input
                    v-model.trim="draftConfig.name"
                    type="text"
                    class="app-form-control"
                    placeholder="e.g. Hot AI Articles"
                    required
                />
                <span v-if="!draftConfig.name.trim()" role="alert">Enter a folder name before saving.</span>
            </label>

            <label class="smart-folder-field smart-folder-field--limit">
                <span>Maximum articles</span>
                <select v-model.number="draftConfig.limitCount" class="app-form-select">
                    <option :value="50">50</option>
                    <option :value="100">100</option>
                    <option :value="250">250</option>
                    <option :value="500">500</option>
                </select>
            </label>
        </div>

        <div class="smart-folder-config-grid">
            <!-- Status -->
            <component :is="portrait ? 'details' : 'fieldset'" class="smart-folder-panel">
                <component :is="portrait ? 'summary' : 'legend'">
                    Status
                    <BootstrapIcon icon="info-circle-fill" title="Filter by read state and engagement markers. Read and unread cannot be combined." />
                </component>

                <label class="smart-folder-field">
                    <span>Category</span>
                    <select v-model="draftConfig.categoryId" class="app-form-select">
                        <option :value="null">All categories</option>
                        <option v-if="draftConfig.categoryId && !categories.some(item => item.id === draftConfig.categoryId)"
                            :value="draftConfig.categoryId">Unavailable Category</option>
                        <option v-for="item in categories" :key="item.id" :value="item.id">{{ item.name }}</option>
                    </select>
                </label>

                <label class="smart-folder-check">
                    <input
                        v-model="draftConfig.status.unread"
                        type="checkbox"
                        class="app-form-check-input"
                        :disabled="draftConfig.status.read"
                        @change="onStatusFilterChange('unread')"
                    />
                    <BootstrapIcon icon="record-circle-fill" />
                    Unread
                </label>

                <label class="smart-folder-check smart-folder-check--nested">
                    <input
                        v-model="draftConfig.markAsReadOnScroll"
                        name="markAsReadOnScroll"
                        type="checkbox"
                        class="app-form-check-input"
                        :disabled="!draftConfig.status.unread"
                    />
                    Mark as read while scrolling
                </label>

                <label class="smart-folder-check">
                    <input
                        v-model="draftConfig.status.read"
                        type="checkbox"
                        class="app-form-check-input"
                        :disabled="draftConfig.status.unread"
                        @change="onStatusFilterChange('read')"
                    />
                    <BootstrapIcon icon="circle-fill" />
                    Read
                </label>

                <label class="smart-folder-check">
                    <input v-model="draftConfig.status.saved" class="app-form-check-input" type="checkbox" />
                    <BootstrapIcon icon="bookmark-fill" />
                    Saved
                </label>

                <label class="smart-folder-check">
                    <input v-model="draftConfig.status.openedOriginal" class="app-form-check-input" type="checkbox" />
                    <BootstrapIcon icon="arrow-up-right-square-fill" />
                    Opened originals
                </label>

                <label class="smart-folder-check">
                    <input v-model="draftConfig.status.hot" class="app-form-check-input" type="checkbox" />
                    <BootstrapIcon icon="fire" />
                    Hot
                </label>
            </component>

            <!-- Date -->
            <component :is="portrait ? 'details' : 'fieldset'" class="smart-folder-panel">
                <component :is="portrait ? 'summary' : 'legend'">
                    Article timing
                    <BootstrapIcon icon="info-circle-fill" title="Publication time and first-seen time are separate filters. First-seen windows also include never-seen articles." />
                </component>

                <label class="smart-folder-field">
                    <span>Time filter</span>
                    <select v-model="draftConfig.date.preset" class="app-form-select" :disabled="draftConfig.date.useRelative">
                        <option value="">Any time</option>
                        <optgroup label="Publication time">
                            <option value="@today">Published: last 24 hours</option>
                            <option value="@yesterday">Published: yesterday</option>
                            <option value="@lastweek">Published: last 7 days</option>
                        </optgroup>
                        <optgroup label="First seen (includes never seen)">
                            <option value="@last7days">First seen: last 7 days</option>
                            <option value="@last30days">First seen: last 30 days</option>
                        </optgroup>
                    </select>
                </label>

                <label class="smart-folder-check smart-folder-check--switch">
                    <input v-model="draftConfig.date.useRelative" class="app-form-check-input" type="checkbox" />
                    Custom first-seen window
                </label>

                <p class="app-form-help">
                    Publication filters use the article's publication date. First-seen windows
                    include never-seen articles and articles first shown on screen within the
                    chosen window, regardless of publication date.
                </p>

                <p v-if="draftConfig.date.useRelative" class="app-form-help">Never seen or first seen within the last:</p>
                <div v-if="draftConfig.date.useRelative" class="smart-folder-inline-fields">
                    <input
                        v-model.number="draftConfig.date.relativeAmount"
                        type="number"
                        aria-label="First-seen window length"
                        min="1"
                        max="365"
                        class="app-form-control"
                    />

                    <select v-model="draftConfig.date.relativeUnit" class="app-form-select" aria-label="First-seen window unit">
                        <option value="h">hours</option>
                        <option value="d">days</option>
                    </select>
                </div>
            </component>

            <!-- Content -->
            <component :is="portrait ? 'details' : 'fieldset'" class="smart-folder-panel">
                <component :is="portrait ? 'summary' : 'legend'">
                    Content
                    <BootstrapIcon icon="info-circle-fill" title="Match articles by one tag, title text, author, language, or free-text search." />
                </component>

                <label class="smart-folder-field">
                    <span>Tag</span>
                    <input
                        v-model.trim="draftConfig.content.tags"
                        :aria-describedby="`smart-folder-tag-help-${smartFolder.id}`"
                        type="text"
                        class="app-form-control"
                        placeholder="ai"
                        @blur="normalizeDraftTag"
                    />
                </label>
                <p :id="`smart-folder-tag-help-${smartFolder.id}`" class="app-form-help">
                    Match articles with one tag. Tag names may contain spaces.
                </p>

                <label class="smart-folder-field">
                    <span>Title contains</span>
                    <input
                        v-model.trim="draftConfig.content.title"
                        type="text"
                        class="app-form-control"
                        placeholder="e.g. javascript"
                    />
                </label>

                <label class="smart-folder-field">
                    <span>Author</span>
                    <input
                        v-model.trim="draftConfig.content.author"
                        type="text"
                        class="app-form-control"
                        placeholder="e.g. John Doe"
                    />
                </label>

                <label class="smart-folder-field">
                    <span>Free text</span>
                    <input
                        v-model.trim="draftConfig.content.text"
                        type="text"
                        class="app-form-control"
                        placeholder="Search in article text"
                    />
                </label>
            </component>

            <!-- Quality -->
            <component :is="portrait ? 'details' : 'fieldset'" v-if="aiEnabled" class="smart-folder-panel">
                <component :is="portrait ? 'summary' : 'legend'">
                    Overall quality & freshness
                    <BootstrapIcon icon="info-circle-fill" title="Filter by article-only overall quality and freshness. Source trust contributes separately to Quality & source trust sorting." />
                </component>

                <p v-if="initialQuery && /(?:quality|freshness):/i.test(initialQuery)" class="app-form-help">
                    The expression below keeps the original score comparisons and precision.
                    Moving a slider replaces that rule with a minimum or clears it at zero.
                </p>

                <label class="smart-folder-range">
                    <span>Minimum overall quality</span>
                    <strong>{{ Math.round(draftConfig.scores.quality * 100) }}/100</strong>
                    <input
                        :value="draftConfig.scores.quality * 100"
                        @input="draftConfig.scores.quality = Number($event.target.value) / 100"
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                    />
                </label>

                <p class="app-form-help">Overall quality uses 0–100 here and 0–1 in expressions: 75/100 becomes <code>quality:>=0.75</code>. Source trust affects sorting, not this score.</p>

                <label class="smart-folder-range">
                    <span>Minimum freshness</span>
                    <strong>{{ Number(draftConfig.scores.freshness).toFixed(2) }}</strong>
                    <input
                        v-model.number="draftConfig.scores.freshness"
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                    />
                </label>
            </component>

            <!-- Events -->
            <component :is="portrait ? 'details' : 'fieldset'" v-if="aiEnabled" class="smart-folder-panel">
                <component :is="portrait ? 'summary' : 'legend'">
                    Events & Clusters
                    <BootstrapIcon icon="info-circle-fill" title="Filter by event membership, developing-story state, or minimum event size." />
                </component>

                <label class="smart-folder-check">
                    <input
                        v-model="draftConfig.events.isEvent"
                        type="checkbox"
                        class="app-form-check-input"
                        :disabled="draftConfig.events.useMinimumCount || draftConfig.events.isDeveloping || draftConfig.events.isNotDeveloping"
                        @change="onEventFilterChange('isEvent')"
                    />
                    Is event
                </label>

                <label class="smart-folder-check">
                    <input
                        v-model="draftConfig.events.isNotEvent"
                        type="checkbox"
                        class="app-form-check-input"
                        :disabled="draftConfig.events.useMinimumCount || draftConfig.events.isDeveloping || draftConfig.events.isNotDeveloping"
                        @change="onEventFilterChange('isNotEvent')"
                    />
                    Is not event
                </label>

                <label class="smart-folder-check">
                    <input
                        v-model="draftConfig.events.isDeveloping"
                        type="checkbox"
                        class="app-form-check-input"
                        :disabled="draftConfig.events.isNotEvent || draftConfig.events.isNotDeveloping"
                        @change="onEventFilterChange('isDeveloping')"
                    />
                    Is developing story
                </label>

                <label class="smart-folder-check">
                    <input
                        v-model="draftConfig.events.isNotDeveloping"
                        type="checkbox"
                        class="app-form-check-input"
                        :disabled="draftConfig.events.isDeveloping"
                        @change="onEventFilterChange('isNotDeveloping')"
                    />
                    Is not developing story
                </label>

                <label class="smart-folder-check">
                    <input v-model="draftConfig.events.useMinimumCount" class="app-form-check-input" type="checkbox" :disabled="draftConfig.events.isDeveloping || draftConfig.events.isNotDeveloping" @change="onEventFilterChange('useMinimumCount')" />
                    Minimum articles in event / cluster
                </label>

                <div v-if="draftConfig.events.useMinimumCount" class="smart-folder-inline-fields">
                    <select v-model.number="draftConfig.events.minimumCount" class="app-form-select">
                        <option :value="2">2</option>
                        <option :value="3">3</option>
                        <option :value="5">5</option>
                        <option :value="10">10</option>
                    </select>

                    <span>articles or more</span>
                </div>
            </component>

            <!-- Sorting -->
            <component :is="portrait ? 'details' : 'fieldset'" class="smart-folder-panel">
                <component :is="portrait ? 'summary' : 'legend'">
                    Sorting
                    <BootstrapIcon icon="info-circle-fill" title="This Smart Folder controls how its matching articles are sorted and grouped." />
                </component>

                <label class="smart-folder-field">
                    <span>Sort by</span>
                    <select v-model="draftConfig.sort.field" class="app-form-select">
                        <option value="published-desc">Published date (newest)</option>
                        <option value="published-asc">Published date (oldest)</option>
                        <option v-if="aiEnabled" value="topStories">Top Stories</option>
                        <option v-if="aiEnabled" value="recommended">Recommended</option>
                        <option v-if="aiEnabled" value="quality">Quality &amp; source trust</option>
                    </select>
                </label>

                <label v-if="aiEnabled" class="smart-folder-field">
                    <span>Group by</span>
                    <select v-model="draftConfig.grouping" class="app-form-select" :disabled="draftConfig.events.isDeveloping">
                        <option value="none">All articles</option>
                        <option value="event">Events</option>
                    </select>
                </label>

                <label class="smart-folder-field">
                    <span>Language</span>
                    <select v-model="draftConfig.content.language" class="app-form-select">
                        <option value="">Any language</option>
                        <option v-if="draftConfig.content.language.includes('-')" :value="draftConfig.content.language">
                            {{ draftConfig.content.language }}
                        </option>
                        <option value="en">English</option>
                        <option value="nl">Dutch</option>
                        <option value="de">German</option>
                        <option value="fr">French</option>
                        <option value="es">Spanish</option>
                    </select>
                </label>
            </component>
        </div>

        <ExpressionEditor
            ref="expressionEditor"
            :model-value="generatedSmartFolderQuery"
            class="smart-folder-generated-query"
            label="Generated query"
            copy-label="Copy generated query"
            readonly
            copyable
        />

        <div class="smart-folder-config-actions">
            <button type="button" class="app-button app-button--outline-danger smart-folder-config-delete" @click="$emit('delete')">
                <BootstrapIcon icon="trash3-fill" />
                Delete
            </button>

            <button type="button" class="app-button app-button--outline-secondary" @click="$emit('cancel')">
                Cancel
            </button>

            <button type="button" class="app-button app-button--outline-secondary" :disabled="generatedQueryInvalid" @click="saveAsCopy">
                Save as copy
            </button>

            <button v-if="!portrait" type="submit" class="app-button app-button--primary" :disabled="generatedQueryInvalid">
                Save and close
            </button>
        </div>
    </form>
</template>

<script>
import { validateSmartFolderQuery } from '../../../services/queryValidation';
import ExpressionEditor from '../shared/ExpressionEditor.vue';
import {
    editSmartFolderQuery,
    createEmptySmartFolderConfig,
    normalizeSmartFolderTag,
    parseSmartFolderQuery
} from '../../../services/smartFolderQuery.js';

// Builds an isolated editor draft from one stored Smart Folder.
function createEditorDraft(smartFolder) {
    const config = createEmptySmartFolderConfig();
    config.name = smartFolder?.name || '';
    config.limitCount = Number(smartFolder?.limitCount) || 50;
    const draft = parseSmartFolderQuery(smartFolder?.query || '', config);
    draft.markAsReadOnScroll = draft.status.unread
        && Boolean(smartFolder?.markAsReadOnScroll);
    return draft;
}

export default {
    components: { ExpressionEditor },
    emits: ['cancel', 'delete', 'save', 'save-copy', 'validation-change'],
    props: {
        portrait: Boolean,
        categories: { type: Array, default: () => [] },
        smartFolder: { type: Object, required: true },
        aiEnabled: { type: Boolean, default: false }
    },
    // This function creates an editor-owned draft so parent collection data is never mutated.
    data() {
        return {
            draftConfig: createEditorDraft(this.smartFolder),
            initialQuery: this.smartFolder.query,
            initialDraft: JSON.stringify(createEditorDraft(this.smartFolder))
        };
    },
    computed: {
        hasUnsavedChanges() {
            return JSON.stringify(this.draftConfig) !== this.initialDraft;
        },
        // This function returns the stored query represented by the current draft.
        generatedSmartFolderQuery() {
            return editSmartFolderQuery(this.initialQuery, JSON.parse(this.initialDraft), this.draftConfig);
        },
        // This function validates the generated query through the shared query contract.
        generatedQueryValidation() {
            return validateSmartFolderQuery(this.generatedSmartFolderQuery);
        },
        // This function reports whether the current draft prevents saving.
        generatedQueryInvalid() {
            return !this.draftConfig.name.trim() || !this.generatedQueryValidation.valid;
        }
    },
    watch: {
        generatedQueryInvalid: {
            immediate: true,
            // This function keeps the coordinator's global save guard synchronized.
            handler(invalid) {
                this.$emit('validation-change', invalid);
            }
        }
    },
    methods: {
        // This function returns the current draft in the parent collection's persisted shape.
        getFolderUpdate() {
            return {
                name: this.draftConfig.name,
                query: this.generatedSmartFolderQuery,
                limitCount: this.draftConfig.limitCount,
                markAsReadOnScroll: this.draftConfig.markAsReadOnScroll
            };
        },
        // This function prevents read and unread filters from remaining selected together.
        onStatusFilterChange(changedKey) {
            if (changedKey === 'unread' && this.draftConfig.status.unread) {
                this.draftConfig.status.read = false;
            }

            if (changedKey === 'read' && this.draftConfig.status.read) {
                this.draftConfig.status.unread = false;
            }

            if (!this.draftConfig.status.unread) {
                this.draftConfig.markAsReadOnScroll = false;
            }
        },
        // This function preserves the existing mutually exclusive event filter choices.
        onEventFilterChange(changedKey) {
            if (changedKey === 'isEvent' && this.draftConfig.events.isEvent) {
                this.draftConfig.events.isNotEvent = false;
                this.draftConfig.events.isDeveloping = false;
                this.draftConfig.events.isNotDeveloping = false;
                this.draftConfig.events.useMinimumCount = false;
            }

            if (changedKey === 'isNotEvent' && this.draftConfig.events.isNotEvent) {
                this.draftConfig.events.isEvent = false;
                this.draftConfig.events.isDeveloping = false;
                this.draftConfig.events.isNotDeveloping = false;
                this.draftConfig.events.useMinimumCount = false;
            }

            if (changedKey === 'isDeveloping' && this.draftConfig.events.isDeveloping) {
                this.draftConfig.grouping = 'event';
                this.draftConfig.events.isEvent = false;
                this.draftConfig.events.isNotEvent = false;
                this.draftConfig.events.isNotDeveloping = false;
                this.draftConfig.events.useMinimumCount = false;
            }

            if (changedKey === 'isNotDeveloping' && this.draftConfig.events.isNotDeveloping) {
                this.draftConfig.events.isEvent = false;
                this.draftConfig.events.isNotEvent = false;
                this.draftConfig.events.isDeveloping = false;
                this.draftConfig.events.useMinimumCount = false;
            }

            if (changedKey === 'useMinimumCount' && this.draftConfig.events.useMinimumCount) {
                this.draftConfig.events.isEvent = false;
                this.draftConfig.events.isNotEvent = false;
                this.draftConfig.events.isDeveloping = false;
                this.draftConfig.events.isNotDeveloping = false;
            }
        },
        // This function reduces tag input to the single supported tag.
        normalizeDraftTag() {
            this.draftConfig.content.tags = normalizeSmartFolderTag(this.draftConfig.content.tags);
        },
        // This function copies the current generated query when Clipboard support is available.
        async copyGeneratedQuery() {
            await this.$refs.expressionEditor?.copyExpression();
        },
        // This function submits the current editor draft to replace the selected folder.
        save() {
            if (this.generatedQueryInvalid) return;
            this.$emit('save', this.getFolderUpdate());
        },
        // This function submits the current editor draft as a new folder.
        saveAsCopy() {
            if (this.generatedQueryInvalid) return;
            this.$emit('save-copy', this.getFolderUpdate());
        }
    }
};
</script>

<style scoped>
.smart-folder-config {
  padding: 16px;
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-chrome);
}

.smart-folder-config__top {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 160px;
  gap: 16px;
  margin-bottom: 16px;
}

.smart-folder-config-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

.smart-folder-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-panel);
  background: var(--surface-card);
}

.smart-folder-panel legend {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: auto;
  margin: 0;
  padding: 0;
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 700;
}

.smart-folder-field,
.smart-folder-range {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.smart-folder-field span,
.smart-folder-range span {
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 700;
}

.smart-folder-check {
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--text-secondary);
  font-size: 13px;
}

.smart-folder-check--nested {
  padding-left: 26px;
}

.smart-folder-range input {
  accent-color: var(--color-primary);
}

.smart-folder-inline-fields {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--text-secondary);
}

.smart-folder-inline-fields .app-form-control,
.smart-folder-inline-fields .app-form-select {
  max-width: 112px;
}

.smart-folder-range {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
}

.smart-folder-range input {
  grid-column: 1 / -1;
}

.smart-folder-generated-query {
  margin-top: 16px;
}

.smart-folder-config-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 16px;
}

.smart-folder-config-actions .app-button {
  white-space: nowrap;
}

:global(:root[data-theme='dark']) .smart-folder-panel {
  background: var(--bg-modal);
  border-color: var(--border-default);
}

:global(:root[data-theme='dark']) .smart-folder-config {
  background: var(--surface-control);
  border-color: var(--border-default);
}

@media (max-width: 1100px) {
  .smart-folder-config-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 760px) {
  .smart-folder-config__top,
  .smart-folder-config-grid {
    grid-template-columns: 1fr;
  }

  .smart-folder-config-actions {
    flex-direction: column-reverse;
  }

  .smart-folder-config-actions .app-button {
    width: 100%;
  }
}

details.smart-folder-panel {
  display: block;
  padding: 0 14px;
}

.smart-folder-panel summary {
  padding: 14px 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
  cursor: pointer;
}

details.smart-folder-panel > :not(summary) {
  margin-bottom: 12px;
}

.settings-portrait .smart-folder-config-grid { gap: 8px; }
.settings-portrait .smart-folder-config { border: 0; padding: 12px; }
</style>
