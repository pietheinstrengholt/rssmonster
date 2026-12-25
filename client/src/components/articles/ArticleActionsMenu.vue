<template>
  <AppDropdown ref="dropdown" class="article-actions" :align="isReaderMode ? 'end' : 'start'">
    <template #trigger="{ triggerProps }">
      <button v-bind="triggerProps" class="article-actions__trigger" type="button" aria-label="Article actions" title="Article actions">
        <BootstrapIcon icon="three-dots" />
      </button>
    </template>
    <template #menu="{ menuProps, open }">
      <ul v-bind="menuProps">
        <template v-if="open">
          <li role="none"><button class="app-dropdown__item recommendation-action-item" type="button" role="menuitem" :disabled="savedPending" @click="$emit('toggle-saved')"><BootstrapIcon :icon="savedInd ? 'bookmark-fill' : 'bookmark'" context="control" class="recommendation-action-icon recommendation-saved-icon" />{{ savedInd ? 'Remove from saved' : 'Save article' }}</button></li>
          <li role="none"><button class="app-dropdown__item recommendation-action-item" type="button" role="menuitem" :disabled="openedOriginalPending || offlineReadingStore.readOnly" @click="$emit('toggle-opened-original')"><BootstrapIcon icon="arrow-up-right-square-fill" class="recommendation-action-icon recommendation-opened-original-icon" />{{ openedOriginalCount > 0 ? 'Remove from opened originals' : 'Mark original as opened' }}</button></li>
          <li role="none"><button class="app-dropdown__item recommendation-action-item" type="button" role="menuitem" @click="$emit('toggle-read-status')"><BootstrapIcon :icon="status === 'read' ? 'circle-fill' : 'record-circle-fill'" context="control" class="recommendation-action-icon recommendation-status-icon" />{{ status === 'read' ? 'Mark as unread' : 'Mark as read' }}</button></li>
          <li role="none"><hr class="app-dropdown__divider" /></li>
          <li role="none"><button class="app-dropdown__item recommendation-action-item" type="button" role="menuitem" :disabled="tagEditingDisabled || offlineReadingStore.readOnly" :title="tagEditingDisabled ? 'Tag the original article instead.' : undefined" @click="openTagDialog('add-tags')"><BootstrapIcon icon="tag" context="control" class="recommendation-action-icon" />Add tags</button></li>
          <li role="none"><button class="app-dropdown__item recommendation-action-item" type="button" role="menuitem" :disabled="tagEditingDisabled || offlineReadingStore.readOnly" :title="tagEditingDisabled ? 'Tag the original article instead.' : undefined" @click="openTagDialog('manage-tags')"><BootstrapIcon icon="tags-fill" context="control" class="recommendation-action-icon" />Manage tags</button></li>
          <li role="none"><hr class="app-dropdown__divider" /></li>
          <li role="none"><button class="app-dropdown__item recommendation-action-item" type="button" role="menuitem" :disabled="offlineReadingStore.readOnly" :title="offlineReadingStore.readOnly ? 'Requires a connection to RSSMonster' : undefined" @click="$emit('more-like-this')"><BootstrapIcon icon="hand-thumbs-up-fill" class="recommendation-action-icon recommendation-positive-icon" />More like this</button></li>
          <li role="none"><button class="app-dropdown__item recommendation-action-item" type="button" role="menuitem" :disabled="offlineReadingStore.readOnly" :title="offlineReadingStore.readOnly ? 'Requires a connection to RSSMonster' : undefined" @click="$emit('not-interested')"><BootstrapIcon icon="hand-thumbs-down-fill" class="recommendation-action-icon recommendation-negative-icon" />Not Interested</button></li>
          <li role="none"><button class="app-dropdown__item recommendation-action-item" type="button" role="menuitem" :disabled="offlineReadingStore.readOnly" :title="offlineReadingStore.readOnly ? 'Requires a connection to RSSMonster' : undefined" @click="$emit('mute-feed')"><BootstrapIcon icon="slash-circle" context="control" class="recommendation-action-icon recommendation-mute-icon" />Mute Feed for 7 Days</button></li>
          <li role="none"><button class="app-dropdown__item recommendation-action-item" type="button" role="menuitem" @click="$emit('delete-article')"><BootstrapIcon icon="trash" context="control" class="recommendation-action-icon recommendation-delete-icon" />Delete article</button></li>
        </template>
      </ul>
    </template>
  </AppDropdown>
</template>

<script>
import { mapStores } from 'pinia';
import { useOfflineReadingStore } from '../../store/offlineReading.js';
import AppDropdown from '../shared/AppDropdown.vue';

export default {
  components: { AppDropdown },
  emits: ['toggle-opened-original', 'toggle-saved', 'toggle-read-status', 'not-interested', 'more-like-this', 'mute-feed', 'delete-article', 'add-tags', 'manage-tags'],
  computed: { ...mapStores(useOfflineReadingStore) },
  methods: {
    openTagDialog(event) {
      if (this.tagEditingDisabled || this.offlineReadingStore.readOnly) return;
      this.$refs.dropdown.close();
      // Let the shared modal restore focus to the menu trigger, rather than a hidden item.
      this.$refs.dropdown.getTrigger()?.focus();
      this.$emit(event);
    }
  },
  props: {
    openedOriginalCount: { type: Number, default: 0 },
    openedOriginalPending: { type: Boolean, default: false },
    tagEditingDisabled: { type: Boolean, default: false },
    savedInd: { type: Number, default: 0 },
    savedPending: { type: Boolean, default: false },
    isReaderMode: { type: Boolean, default: false },
    status: { type: String, default: '' }
  }
};
</script>

<style scoped>
.article-actions__trigger {
  width: 30px;
  height: 30px;
  padding: 0;
  border: none;
  background: var(--color-transparent);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--article-heading-text);
  opacity: 0.7;
  transition: opacity 0.2s;
}

.article-actions__trigger:hover {
  opacity: 1;
  background-color: var(--color-transparent);
}

.article-actions__trigger:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: 2px;
}

.app-dropdown__menu {
  min-width: 120px !important;
  z-index: calc(var(--layer-dropdown) + 1);
}

.app-dropdown__item {
  color: var(--toolbar-text) !important;
  font-size: 14px !important;
  font-weight: 500;
  padding: 6px 8px !important;
}

.app-dropdown__item:hover,
.app-dropdown__item:focus-visible {
  color: var(--text-inverted) !important;
}

.recommendation-action-item {
  display: flex;
  align-items: center;
  gap: 8px;
}

.recommendation-action-icon {
  width: 14px;
  flex: 0 0 auto;
}

.recommendation-positive-icon {
  color: var(--recommendation-positive-icon);
}

.recommendation-saved-icon {
  color: var(--article-saved-icon);
}

.recommendation-opened-original-icon {
  color: var(--article-opened-original-icon);
}

.recommendation-status-icon {
  color: var(--article-heading-text);
}

.recommendation-negative-icon {
  color: var(--color-danger);
}

.recommendation-mute-icon {
  color: var(--text-secondary);
}

.recommendation-delete-icon {
  color: var(--color-danger);
}

:global(:root[data-theme='dark'] .article-actions__trigger) {
  color: var(--text-inverted);
  opacity: 0.9;
}

:global(:root[data-theme='dark'] .article-actions .app-dropdown__item) {
  color: var(--toolbar-text) !important;
}

:global(:root[data-theme='dark'] .article-actions .app-dropdown__item:hover),
:global(:root[data-theme='dark'] .article-actions .app-dropdown__item:focus-visible) {
  background-color: var(--bg-modal);
  color: var(--toolbar-text) !important;
}
</style>
