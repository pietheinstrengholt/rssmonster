<template>
  <div
    class="article-list-view" :data-loaded-count="articles.length"
    ref="expandedArticleScrollRef" @focusin="focusRow" @focusout="releaseRow"
    @play.capture="trackPlayback" @pause.capture="trackPlayback" @ended.capture="trackPlayback"
    :class="{
      'article-list-view--expanded': viewMode === 'expanded',
      'article-list-view--empty': isCollectionEmpty
    }"
  >
    <div class="article-list-view__items">
      <DailyBriefingIntro v-if="showDailyBriefingIntro">
        <template v-if="useRefinedTopbars" #actions>
          <ArticleBulkActionMenu
            :selected-article-id="bulkSelectedArticleId"
            :selected-article-index="bulkSelectedIndex"
            :article-count="articles.length"
            :close-key="bulkCloseKey"
            @open="bulkSelectedArticleId = articles[selectedArticleIndex()]?.id ?? closestArticleIdToViewport()"
            @bulk-action="$emit('bulk-action', $event)"
          />
        </template>
      </DailyBriefingIntro>
      <BriefingScopeNotice v-else-if="currentSelection === 'briefing'" />
      <div v-if="!showDailyBriefingIntro" class="article-list-topbars" :class="{ 'headline-list-topbars': useRefinedTopbars }">
        <slot name="before-context" :reader-mode="false" :headline-mode="useRefinedTopbars" />
        <UnreadSelectionContext
          :key="viewMode"
          :headline-mode="useRefinedTopbars"
          v-if="showSelectionContext"
          :article-count="collectionSummary.totalCount ?? currentViewUnreadCount"
          :source-count="currentViewSourceCount ?? 0"
          :oldest-published-at="collectionSummary.oldestPublishedAt"
          :articles="renderedArticles"
          :get-article-element="getArticleElement"
          :hide-save-smart-folder="useRefinedTopbars"
        >
          <template v-if="useRefinedTopbars" #actions>
            <ArticleBulkActionMenu
              :selected-article-id="bulkSelectedArticleId"
              :selected-article-index="bulkSelectedIndex"
              :article-count="articles.length"
              :close-key="bulkCloseKey"
              @open="bulkSelectedArticleId = articles[selectedArticleIndex()]?.id ?? closestArticleIdToViewport()"
              @bulk-action="$emit('bulk-action', $event)"
            />
          </template>
        </UnreadSelectionContext>
        <ArticleBulkActionMenu
          v-if="useRefinedTopbars && !showSelectionContext"
          :selected-article-id="bulkSelectedArticleId"
          :selected-article-index="bulkSelectedIndex"
          :article-count="articles.length"
          :close-key="bulkCloseKey"
          @open="bulkSelectedArticleId = articles[selectedArticleIndex()]?.id ?? closestArticleIdToViewport()"
          @bulk-action="$emit('bulk-action', $event)"
        />
      </div>
      <!-- Include in-place Article edits and keyboard state alongside immutable page patches. -->
      <div ref="windowStart" aria-hidden="true"></div>
      <ArticleItem
        v-for="{ article, index, space } in rows"
        v-measure-row="virtualizer"
        :data-index="index"
        :data-article-id="article.id"
        :style="space ? { marginTop: space + 'px' } : undefined"
        v-memo="[index, space, article, article.status, article.savedInd, article.openedOriginalCount, article.tags,
          viewMode, isArticleSelected(article.id), headlinesArticleTabindex(article.id),
          String(article.id) === String(activeHeadlinesArticleId)]"
        v-bind="article"
        :key="article.id"
        :ref="element => setArticleRef(element, article.id)"
        :class="{
          'article-list-card-selected': isHeadlinesArticleSelected(article.id),
          'article-stream-card-selected': isStreamArticleSelected(article.id)
        }"
        :aria-current="isArticleSelected(article.id) ? 'true' : null"
        :tabindex="headlinesArticleTabindex(article.id)"
        :isHeadlinesContentOpen="String(article.id) === String(activeHeadlinesArticleId)"
        @update-tags="$emit('update-tags', $event)"
        @update-saved="$emit('update-saved', $event)"
        @update-openedOriginal="$emit('update-opened-original', $event)"
        @headlines-article-opened="openHeadlinesArticle"
        @headlines-article-closed="$emit('headlines-article-closed', $event)"
        @toggle-read-status="$emit('toggle-read-status', $event)"
        @toggle-headlines-read-status="$emit('toggle-headlines-read-status', $event)"
        @event-articles-loaded="$emit('event-articles-loaded', $event)"
        @event-articles-collapsed="$emit('event-articles-collapsed', $event)"
        @duplicate-articles-loaded="$emit('duplicate-articles-loaded', $event)"
        @duplicate-articles-collapsed="$emit('duplicate-articles-collapsed', $event)"
        @article-not-interested="$emit('article-not-interested', $event)"
        @article-deleted="$emit('article-deleted', $event)"
        @inspect-interest="$emit('inspect-interest', $event)"
      />
      <div v-if="trailingSpace" aria-hidden="true" :style="{ height: trailingSpace + 'px' }"></div>
    </div>
    <div id="article-load-sentinel" ref="loadMoreSentinel" class="article-load-sentinel" aria-hidden="true"></div>
    <button
      v-if="hasLoadedContent && collectionProgress.hasMore && !collectionProgress.paginationError"
      type="button"
      class="app-button app-button--outline-secondary app-button--compact"
      :disabled="collectionProgress.isLoading"
      @click="$emit('load-more')"
    >Load more articles</button>
    <ArticleLoadError
      v-if="collectionProgress.paginationError"
      @retry="$emit('retry-pagination')"
    />
    <div
      id="no-more"
      v-if="hasLoadedContent"
      :class="{
        'article-empty-state-container': isCollectionEmpty,
        'article-scroll-completion': viewMode === 'expanded' && currentSelection === 'unread'
          && selectionStore.effectiveMarkAsReadOnScroll && collectionProgress.hasMore === false
          && !collectionProgress.paginationError && !isCollectionEmpty
      }"
    >
      <ArticleEmptyState
        :newer-article-count="unreadsSinceLastUpdate"
        :no-feeds="overviewStore.overviewStructureStatus === 'success' && !overviewStore.categories.some(category => category.feeds?.length)"
        @add-feed="uiStore.setShowModal('NewFeed')"
        @import-opml="uiStore.setShowModal('ImportSubscriptions')"
        v-if="isCollectionEmpty"
        :current-status="currentSelection"
        :selected-tag="selectedTag"
        :search-query="selectionStore.currentSelection.smartFolderId === null ? selectionStore.currentSelection.search : null"
        :showing-new-only="collectionProgress.showingNewOnly"
        :refresh-progress="feedRefreshStore.progress"
        :refresh-status="feedRefreshStore.completionStatus"
        @dismiss-refresh="feedRefreshStore.dismissProgress()"
        :show-refresh-progress="showFeedRefreshProgress"
        @clear-filters="$emit('clear-filters')"
        @clear-search="$emit('clear-search')"
        @clear-tag="$emit('clear-tag')"
        @refresh-feeds="$emit('refresh-feeds')"
        @open-smart-folders="$emit('open-smart-folders')"
        @view-tag-status="$emit('view-tag-status', $event)"
      />
      <p v-if="collectionProgress.updatingReadStatus && !collectionProgress.hasMore && !collectionProgress.paginationError"
        role="status">Updating read status…</p>
      <ArticleEndState
        v-if="collectionTailState.showEndState"
        :unread-count="currentViewUnreadCount"
        :has-unread-articles="collectionTailState.hasUnreadArticles"
        :show-actions="collectionTailState.showEndStateActions"
        :show-dismiss="collectionTailState.showEndStateDismiss"
        @mark-all-read="flushPool"
        @dismiss="dismissArticleEndState"
      />
    </div>
    <div id="no-more" v-else-if="!collectionProgress.paginationError">
      <ArticleLoadingState />
    </div>
  </div>
</template>

<script>
import { mapStores } from 'pinia';
import { useUiStore } from '../../store/ui.js';
import { useOverviewStore } from '../../store/overview.js';
import { useSelectionStore } from '../../store/selection.js';
import { useFeedRefreshStore } from '../../store/feedRefresh.js';
import {
  getArticleCollectionTailState,
  shouldShowDailyBriefingIntro
} from '../../services/articleCollectionState.js';
import {
  ARTICLE_KEYBOARD_COMMAND,
  getArticleKeyboardCommand
} from '../../services/articleKeyboardCommands.js';
import ArticleItem from "./Article.vue";
import ArticleEmptyState from "./ArticleEmptyState.vue";
import ArticleEndState from "./ArticleEndState.vue";
import ArticleLoadError from "./ArticleLoadError.vue";
import ArticleLoadingState from "./ArticleLoadingState.vue";
import DailyBriefingIntro from "../briefing/DailyBriefingIntro.vue";
import BriefingScopeNotice from "../briefing/BriefingScopeNotice.vue";
import UnreadSelectionContext from "./UnreadSelectionContext.vue";
import ArticleBulkActionMenu from "./ArticleBulkActionMenu.vue";

import { measureRow, useArticleWindow } from '../../composables/useArticleWindow.js';

export default {
  directives: { measureRow },
  setup(props) {
    return useArticleWindow(props);
  },
  components: {
    ArticleItem,
    ArticleEmptyState,
    ArticleEndState,
    ArticleLoadError,
    ArticleLoadingState,
    DailyBriefingIntro,
    BriefingScopeNotice,
    UnreadSelectionContext,
    ArticleBulkActionMenu
  },
  emits: [
    'before-article-window-change',
    'rendered-articles-changed',
    'update-tags',
    'update-saved',
    'update-opened-original',
    'headlines-article-opened',
    'headlines-article-closed',
    'toggle-read-status',
    'toggle-headlines-read-status',
    'event-articles-loaded',
    'event-articles-collapsed',
    'duplicate-articles-loaded',
    'duplicate-articles-collapsed',
    'article-not-interested',
    'article-deleted',
    'inspect-interest',
    'shortcut-toggle-read',
    'shortcut-toggle-saved',
    'flush-pool',
    'bulk-action',
    'clear-filters',
    'clear-search',
    'clear-tag',
    'refresh-feeds',
    'open-smart-folders',
    'retry-pagination',
    'load-more',
    'view-tag-status',
    'forceReload'
  ],
  props: {
    scrollRoot: {
      type: Object,
      default: null
    },
    articles: {
      type: Array,
      required: true
    },
    container: {
      type: Array,
      required: true
    },
    collectionSummary: {
      type: Object,
      required: true
    },
    collectionProgress: {
      type: Object,
      required: true
    },
    viewMode: {
      type: String,
      required: true
    },
    activeHeadlinesArticleId: {
      type: [Number, String],
      default: null
    }
  },
  data() {
    return {
      articleRefs: {},
      selectedArticleId: null,
      bulkSelectedArticleId: null,
      isArticleEndStateDismissed: false
    };
  },
  mounted() {
    window.addEventListener('keydown', this.handleArticleKeydown);
  },
  beforeUnmount() {
    window.removeEventListener('keydown', this.handleArticleKeydown);
  },
  computed: {
    ...mapStores(useOverviewStore, useSelectionStore, useFeedRefreshStore, useUiStore),
    bulkSelectedIndex() {
      if (this.bulkSelectedArticleId == null) return -1;
      return this.articles.findIndex(article => String(article.id) === String(this.bulkSelectedArticleId));
    },
    bulkCloseKey() {
      return this.viewMode + ':' + this.container.join(',');
    },
    showSelectionContext() {
      const selection = this.selectionStore;
      return (selection.currentSelection.smartFolderId == null && this.currentSelection !== 'briefing')
        || (this.currentSelection === 'unread' && ((this.hasLoadedContent && this.loadedCount > 0 && this.currentViewSourceCount !== null)
          || selection.ageCutoff !== 'all' || selection.dateRange !== 'all'));
    },
    useRefinedTopbars() {
      return ['headlines', 'expanded', 'summarized', 'summaryBullets'].includes(this.viewMode);
    },
    // Exposes the active status from the explicit collection presentation contract.
    currentSelection() {
      return this.collectionSummary.status;
    },
    // Exposes the active tag from the explicit collection presentation contract.
    selectedTag() {
      return this.collectionSummary.selectedTag;
    },
    // Exposes the current unread count from the collection presentation contract.
    currentViewUnreadCount() {
      return this.collectionSummary.unreadCount;
    },
    // Exposes the current source count from the collection presentation contract.
    currentViewSourceCount() {
      return this.collectionSummary.sourceCount;
    },
    totalCount() {
      return this.collectionSummary.totalCount ?? this.container.length;
    },
    loadedCount() {
      return this.collectionProgress.loadedCount ?? this.container.length;
    },
    isCollectionEmpty() {
      return this.collectionProgress.isCollectionEmpty ?? this.loadedCount === 0;
    },
    // Exposes whether the initial collection request has completed.
    hasLoadedContent() {
      return this.collectionProgress.hasLoadedContent;
    },
    // Exposes whether the current unread collection was explicitly flushed.
    isFlushed() {
      return this.collectionProgress.isFlushed;
    },
    // Exposes whether feed refresh feedback belongs in the empty state.
    showFeedRefreshProgress() {
      return this.collectionProgress.showFeedRefreshProgress;
    },
    // Shows the briefing introduction only for the unfiltered all-sources briefing.
    showDailyBriefingIntro() {
      const selection = this.selectionStore.currentSelection;
      return shouldShowDailyBriefingIntro({
        status: this.currentSelection,
        categoryId: selection.categoryId,
        feedId: selection.feedId,
        tag: selection.tag
      });
    },
    // Returns the number of unread articles received since the last update.
    unreadsSinceLastUpdate() {
      return this.collectionProgress.newerArticleCount ?? 0;
    },
    // Returns whether loading or unread-review progress has reached the collection boundary.
    hasReachedArticleListEnd() {
      return this.collectionProgress.hasReachedEnd;
    },
    // Returns whether this stream supports the end state, including mobile Reader fallback.
    supportsArticleEndState() {
      return ['expanded', 'reader', 'summarized'].includes(this.viewMode);
    },
    // Returns the shared end, action, dismissal, and refresh presentation state.
    collectionTailState() {
      return getArticleCollectionTailState({
        supportsEndState: this.supportsArticleEndState,
        hasReachedEnd: this.hasReachedArticleListEnd,
        isDismissed: this.isArticleEndStateDismissed,
        status: this.currentSelection,
        isFlushed: this.isFlushed,
        unreadCount: this.currentViewUnreadCount,
        articles: this.articles,
        markAsReadOnScroll: this.selectionStore.effectiveMarkAsReadOnScroll,
        unreadsSinceLastUpdate: this.unreadsSinceLastUpdate,
        articleCount: this.totalCount,
        newerArticlesAvailable: this.collectionProgress.newerArticlesAvailable === true
      });
    }
  },
  watch: {
    renderedArticles: [
      function beforeScrollUpdate(next) {
        if (this.virtualizer.scrollDirection === 'forward') this.$emit('before-article-window-change', next);
      },
      {
        flush: 'post',
        handler() { this.$emit('rendered-articles-changed'); }
      }
    ],
    container() {
      this.isArticleEndStateDismissed = false;
    },
    // Restores compact-article focus after content changes.
    articles() {
      this.$nextTick(() => this.focusSelectedHeadlinesArticle({ preventScroll: true }));
    },
    activeHeadlinesArticleId() {
      this.$nextTick(() => this.focusSelectedHeadlinesArticle({ preventScroll: true }));
    }
  },
  methods: {
    // Keeps the openedOriginal headline in place when the previously open article collapses.
    openHeadlinesArticle(article) {
      const element = this.getArticleElement(article.id);
      const top = element?.getBoundingClientRect().top;
      const scrollRoot = this.getPaginationScrollRoot();
      this.$emit('headlines-article-opened', article);
      this.$nextTick(() => {
        if (!element) return;
        const offset = element.getBoundingClientRect().top - top;
        if (offset === 0) return;
        if (scrollRoot) scrollRoot.scrollTop += offset;
        else window.scrollBy({ top: offset, behavior: 'instant' });
      });
    },
    // Returns the rendered article root owned through this layout's component refs.
    getArticleElement(articleId) {
      return this.articleRefs[articleId]?.$el || null;
    },
    // Returns the component-owned pagination sentinel.
    getLoadMoreSentinel() {
      return this.$refs.loadMoreSentinel || null;
    },
    // Uses the existing layout surfaces and their effective CSS overflow, including mobile.
    getPaginationScrollRoot() {
      const candidates = [
        this.$refs.expandedArticleScrollRef,
        this.scrollRoot
      ];
      return candidates.find(element => element
        && ['auto', 'scroll', 'overlay'].includes(window.getComputedStyle(element).overflowY)) || null;
    },

    // Returns the active inset viewport edge when the article list owns scrolling.
    getReadingViewportTop() {
      const scrollContainer = this.$refs.expandedArticleScrollRef;
      const overflowY = scrollContainer
        ? window.getComputedStyle(scrollContainer).overflowY
        : null;
      if (!['auto', 'scroll', 'overlay'].includes(overflowY)) return 0;

      const top = scrollContainer?.getBoundingClientRect?.().top;
      return Number.isFinite(top) ? top : 0;
    },
    // Restores the component-owned article surface to the beginning.
    scrollToTop() {
      const articleStream = this.$refs.expandedArticleScrollRef;
      if (articleStream) articleStream.scrollTop = 0;
    },
    // Stores compact article component refs by article id.
    setArticleRef(element, articleId) {
      if (element) {
        this.articleRefs[articleId] = element;
      } else {
        delete this.articleRefs[articleId];
      }
    },
    // Returns whether an article is the active compact selection.
    isHeadlinesArticleSelected(articleId) {
      return this.viewMode === 'headlines' && String(articleId) === String(this.activeHeadlinesArticleId);
    },
    // Returns whether keyboard navigation selected an article in a reading stream.
    isStreamArticleSelected(articleId) {
      return this.viewMode !== 'headlines' && String(articleId) === String(this.selectedArticleId);
    },
    // Returns whether either article presentation currently owns the selection.
    isArticleSelected(articleId) {
      return this.isHeadlinesArticleSelected(articleId) || this.isStreamArticleSelected(articleId);
    },
    // Returns the compact article focus order without touching other modes.
    headlinesArticleTabindex(articleId) {
      if (this.viewMode !== 'headlines') return null;
      const hasActiveArticle = this.activeHeadlinesArticleId !== null;
      const isInitialArticle = !hasActiveArticle && String(articleId) === String((this.renderedArticles ?? this.articles)[0]?.id);
      return this.isHeadlinesArticleSelected(articleId) || isInitialArticle ? 0 : -1;
    },
    // Hides the article end state until the current article session changes.
    dismissArticleEndState() {
      this.isArticleEndStateDismissed = true;
    },
    // Requests that the parent marks the remaining unread articles as read.
    flushPool() {
      this.$emit('flush-pool');
    },
    // Handles compact headline keyboard navigation.
    handleArticleKeydown(event) {
      const command = getArticleKeyboardCommand(event);
      if (!command) return;
      if (!this.articles.length) return;

      if (command === ARTICLE_KEYBOARD_COMMAND.OPEN) {
        event.preventDefault();
        this.openSelectedArticle();
        return;
      }

      if (command === ARTICLE_KEYBOARD_COMMAND.TOGGLE_READ) {
        event.preventDefault();
        this.toggleSelectedReadStatus();
        return;
      }

      if (command === ARTICLE_KEYBOARD_COMMAND.TOGGLE_SAVED) {
        event.preventDefault();
        this.toggleSelectedSaved();
        return;
      }

      const currentIndex = this.selectedArticleIndex();
      const isNextCommand = command === ARTICLE_KEYBOARD_COMMAND.NEXT;
      const fallbackIndex = isNextCommand ? 0 : this.articles.length - 1;
      const nextIndex = currentIndex === -1
        ? fallbackIndex
        : isNextCommand
          ? Math.min(currentIndex + 1, this.articles.length - 1)
          : Math.max(currentIndex - 1, 0);

      event.preventDefault();
      this.selectArticleByIndex(nextIndex);
    },
    // Returns the selected article index for the active list mode.
    selectedArticleIndex() {
      const selectedId = this.viewMode === 'headlines'
        ? this.activeHeadlinesArticleId
        : this.selectedArticleId ?? this.closestArticleIdToViewport();

      return this.articles.findIndex(article => String(article.id) === String(selectedId));
    },
    // Returns the article nearest to the top of the reading viewport.
    closestArticleIdToViewport() {
      const scrollRoot = this.getPaginationScrollRoot();
      const viewportTop = scrollRoot?.getBoundingClientRect?.().top || 0;
      let closestArticleId = null;
      let closestDistance = Infinity;

      for (const article of this.renderedArticles ?? this.articles) {
        const element = this.articleRefs[article.id]?.$el;
        if (!element) continue;

        const distance = Math.abs(element.getBoundingClientRect().top - viewportTop);
        if (distance < closestDistance) {
          closestDistance = distance;
          closestArticleId = article.id;
        }
      }

      return closestArticleId;
    },
    // Selects an article and keeps it visible for keyboard users.
    selectArticleByIndex(index) {
      const article = this.articles[index];
      if (!article) return;
      this.ensureRow?.(index);

      if (this.viewMode === 'headlines') {
        this.$emit('headlines-article-opened', { id: article.id, status: article.status });
        this.$nextTick(() => this.focusSelectedHeadlinesArticle());
        return;
      }

      this.selectedArticleId = article.id;
      this.$nextTick(() => this.scrollSelectedArticleIntoView());
    },
    // Focuses and scrolls the selected compact article into view.
    focusSelectedHeadlinesArticle({ preventScroll = false } = {}) {
      if (this.viewMode !== 'headlines' || this.activeHeadlinesArticleId === null) return;

      const selectedComponent = this.articleRefs[this.activeHeadlinesArticleId];
      const selectedElement = selectedComponent?.$el;
      if (!selectedElement) return;

      selectedElement.focus({ preventScroll });
      if (!preventScroll) {
        const headline = selectedElement.querySelector('.article-list-row');
        (headline || selectedElement).scrollIntoView({ block: 'nearest' });
      }
    },
    // Scrolls the selected expanded article into view.
    scrollSelectedArticleIntoView() {
      const selectedComponent = this.articleRefs[this.selectedArticleId];
      const selectedElement = selectedComponent?.$el;
      selectedElement?.scrollIntoView({ block: 'nearest' });
    },
    // Returns the currently selected article for shortcut actions.
    selectedArticle() {
      const selectedId = this.viewMode === 'headlines'
        ? this.activeHeadlinesArticleId
        : this.selectedArticleId ?? this.closestArticleIdToViewport();

      return this.articles.find(article => String(article.id) === String(selectedId)) || null;
    },
    // Opens the selected article through the existing article link behavior.
    openSelectedArticle() {
      const selectedArticle = this.selectedArticle();
      if (!selectedArticle) return;

      const selectedComponent = this.articleRefs[selectedArticle.id];
      selectedComponent?.openOriginalArticle?.();
    },
    // Requests a read status toggle for the selected article.
    toggleSelectedReadStatus() {
      const article = this.selectedArticle();
      if (!article) return;

      this.$emit('shortcut-toggle-read', { id: article.id, status: article.status });
    },
    // Requests a saved toggle for the selected article.
    toggleSelectedSaved() {
      const article = this.selectedArticle();
      if (!article) return;

      this.$emit('shortcut-toggle-saved', { id: article.id });
    }
  }
}
</script>

<style scoped>
/* Landscape phones and portrait tablets */
@media (min-width: 880px) {
  .article-list-view {
    --expanded-scrollbar-thumb: var(--scrollbar-thumb-strong);
    flex: 1;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior-y: contain;
    scrollbar-color: var(--color-transparent) var(--color-transparent);
    scrollbar-width: thin;
    transition: scrollbar-color var(--motion-duration-normal) var(--motion-easing-standard);
  }

  .article-list-view::-webkit-scrollbar {
    width: 6px;
  }

  .article-list-view::-webkit-scrollbar-track {
    background: var(--color-transparent);
  }

  .article-list-view::-webkit-scrollbar-thumb {
    background-color: var(--color-transparent);
    border-radius: 999px;
    transition: background-color var(--motion-duration-normal) var(--motion-easing-standard);
  }

  .article-list-view:hover,
  .article-list-view:focus-within {
    scrollbar-color: var(--expanded-scrollbar-thumb) var(--color-transparent);
  }

  .article-list-view:hover::-webkit-scrollbar-thumb,
  .article-list-view:focus-within::-webkit-scrollbar-thumb {
    background-color: var(--expanded-scrollbar-thumb);
  }

  :global(:root[data-theme='dark'] .article-list-view) {
    --expanded-scrollbar-thumb: var(--scrollbar-thumb-strong-dark);
  }

  .article-list-view .article-list-view__items {
    padding-top: 0;
    width: 100%;
  }
}

.article-list-topbars { display: contents; }
.article-list-view__items > :deep(.article-card[data-index="0"].article-list-card) {
  border-top: 1px solid var(--border-subtle);
}
.article-list-view__items > :deep(.article-card[data-index="0"]:not(.article-list-card))::before {
  content: '';
  display: block;
  height: 1px;
  margin-inline: 16px 18px;
  background-color: var(--border-subtle);
}
@media (max-width: 767px), (max-width: 879px) and (orientation: portrait) {
  .article-list-view__items > :deep(.article-card[data-index="0"]:not(.article-list-card))::before {
    display: none;
  }
}
.headline-list-topbars {
  container: headline-topbars / inline-size;
  display: grid;
  gap: 12px;
  margin: 0.5rem 16px 12px;
}
.headline-list-topbars:not(:has(> *)) { display: none; }
@media (max-width: 767px), (max-height: 560px) and (min-width: 480px) {
  .headline-list-topbars { margin-inline: 0.5rem; }
}

.article-list-view { overflow-anchor: none; }
.article-list-view__items {
  padding-top: 0;
  right: 0;
  left: 0;
}

.article-list-view__items :deep(.article-stream-card-selected .article-body) {
  background: var(--reader-list-item-selected-background);
  box-shadow: inset 3px 0 0 var(--reader-list-item-selected-accent);
}

:global(:root[data-theme='dark']) .article-list-view__items :deep(.article-stream-card-selected .article-body) {
  background: var(--reader-list-item-selected-background);
}

.article-list-view.article-list-view--empty {
  display: flex;
  flex: 1 0 auto;
  flex-direction: column;
}

@media (min-width: 880px) {
  /* Loading and empty states must fit the same scroll pane as populated lists. */
  .article-list-view.article-list-view--empty {
    flex: 1;
  }
}

:global(:root[data-theme='dark'] .article-list-view__items) {
  color: var(--text-inverted);
  background: var(--surface-page);
  border-color: var(--surface-page);
  border-bottom-color: var(--text-inverted);
}
</style>

<style scoped>
#no-more {
  padding-top: 10px;
  text-align: center;
}

/* Let the final card pass the same top edge as every earlier card. */
#no-more.article-scroll-completion {
  min-height: 100dvh;
}

#no-more.article-empty-state-container {
  padding-top: 0;
}

@media (orientation: portrait) {
  #no-more {
    padding-top: 0;
    padding-bottom: 0;
  }
}

#no-more.article-empty-state-container {
  display: flex;
  flex: 1;
  flex-direction: column;
}

:global(:root[data-theme='dark'] #no-more) {
  color: var(--text-inverted);
}

#no-more p {
  margin: 0 0 10px;
  vertical-align: middle;
}

.article-load-sentinel {
  height: 1px;
  width: 100%;
}

:global(:root[data-theme='dark'] #no-more p) {
  color: var(--text-inverted);
}
</style>
