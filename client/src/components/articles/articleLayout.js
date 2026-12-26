import { getArticleCollectionTailState, shouldShowDailyBriefingIntro } from '../../services/articleCollectionState.js';
import { ARTICLE_KEYBOARD_COMMAND } from '../../services/articleKeyboardCommands.js';

export const collectionProps = {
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
  }
};

export const collectionComputed = {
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
  }
};

// Each layout decides which rows belong to the collection and whether its end state is supported.
export function collectionTail(layout, { articles, isDismissed, supportsEndState }) {
  return getArticleCollectionTailState({
    articles,
    isDismissed,
    supportsEndState,
    hasReachedEnd: layout.hasReachedArticleListEnd,
    status: layout.currentSelection,
    isFlushed: layout.isFlushed,
    unreadCount: layout.currentViewUnreadCount,
    markAsReadOnScroll: layout.selectionStore.effectiveMarkAsReadOnScroll,
    unreadsSinceLastUpdate: layout.unreadsSinceLastUpdate,
    articleCount: layout.totalCount,
    newerArticlesAvailable: layout.collectionProgress.newerArticlesAvailable === true
  });
}

// Keep row lookup, focus and opening the original Article in the owning layout.
export function runArticleCommand(layout, event, command, length, index) {
  event.preventDefault();
  switch (command) {
    case ARTICLE_KEYBOARD_COMMAND.OPEN:
      return layout.openSelectedArticle();
    case ARTICLE_KEYBOARD_COMMAND.TOGGLE_READ:
      return layout.toggleSelectedReadStatus();
    case ARTICLE_KEYBOARD_COMMAND.TOGGLE_SAVED:
      return layout.toggleSelectedSaved();
  }

  // Reader has already resolved its filtered index. Streams may need a viewport lookup.
  const current = index ?? layout.selectedArticleIndex();
  const next = command === ARTICLE_KEYBOARD_COMMAND.NEXT
    ? Math.min(current + 1, length - 1)
    : current === -1 ? length - 1 : Math.max(current - 1, 0);
  layout.selectArticleByIndex(next);
}
