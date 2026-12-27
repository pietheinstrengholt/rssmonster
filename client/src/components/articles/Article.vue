<template>
  <div ref="articleRoot" :data-reader-text-size="isReaderDetail ? readerTextSize : undefined" class="article-card" :id="`article-${id}`" :class="[{ 'event-article': isEventArticle }, { 'article-list-card': isHeadlinesView, 'article-reader-detail': isReaderDetail }]" v-bind="filteredAttrs">
    <ArticleReaderToolbar v-if="isReaderDetail && readerToolbar" :text-size="readerTextSize" @update-text-size="$emit('update-reader-text-size', $event)" :expanded="readerExpanded" @toggle-expanded="$emit('toggle-reader-expanded')" :article-id="id" :get-reading-content="getReadingContent" :language="language" :url="url" :status="status" :saved-ind="savedInd" :saved-pending="savedMutationPending" :opened-original-count="openedOriginalCount" :opened-original-pending="openedOriginalMutationPending" :tag-editing-disabled="Boolean(duplicateOfArticleId)" @article-openedOriginal="articleOpenedOriginal" @toggle-openedOriginal="toggleOpenedOriginal" @toggle-saved="markAsSaved" @toggle-read-status="$emit('toggle-read-status', { id, status })" @not-interested="markNotInterested" @more-like-this="moreLikeThis" @mute-feed="muteFeedSevenDays" @delete-article="deleteArticle" @add-tags="tagDialogMode = 'add'" @manage-tags="tagDialogMode = 'manage'" />
    <div v-if="isHeadlinesView" class="mobile-swipe-shell">
      <div class="mobile-swipe-action" :class="{ 'mobile-swipe-action--ready': isSwipeReady }" aria-hidden="true">
        <BootstrapIcon :icon="savedInd === 1 ? 'bookmark-x-fill' : 'bookmark-fill'" aria-hidden="true" />
        <span>{{ savedInd === 1 ? 'Remove from saved' : 'Save article' }}</span>
      </div>
      <ArticleHeadlineRow
        ref="articleHeading"
        :article-id="storyArticleId"
        :tag-editing-disabled="Boolean(duplicateOfArticleId)"
        :is-mobile-portrait="isMobilePortrait"
        :image-url="imageUrl"
        :url="url"
        :title="title"
        :highlight-terms="highlightTerms"
        :status="status"
        :opened-original-count="openedOriginalCount"
        :opened-original-pending="openedOriginalMutationPending"
        :saved-ind="savedInd"
        :saved-pending="savedMutationPending"
        :hot-ind="hotInd"
        :mobile-swipe-style="mobileSwipeStyle"
        :feed-favicon="feedFavicon"
        :source-label="author || feed.feedName"
        :event-id="event?.id"
        :source-count="event?.sourceCount || 0"
        :event-article-count-total="eventArticleCountTotal"
        :grouping="selectionStore.currentSelection.grouping"
        :is-event-article="isEventArticle"
        :is-developing-story="isDevelopingStory"
        :duplicate-count="duplicateCount"
        :event-expanded="eventExpanded"
        :duplicates-expanded="duplicatesExpanded"
        :tags="articleTags"
        :published-at="publishedAt"
        :has-article-preview="hasArticlePreview"
        :has-audio-media="hasAudioMedia"
        @article-openedOriginal="articleOpenedOriginal"
        @article-touched="articleTouched"
        @swipe-touch-start="onSwipeTouchStart"
        @swipe-touch-move="onSwipeTouchMove"
        @swipe-touch-end="onSwipeTouchEnd"
        @swipe-cancel="resetSwipe"
        @toggle-read-status="toggleHeadlinesReadStatus"
        @toggle-openedOriginal="toggleOpenedOriginal"
        @view-event-articles="viewEventArticles"
        @view-duplicate-articles="viewDuplicateArticles"
        @select-tag="selectTag"
        @toggle-saved="markAsSaved"
        @not-interested="markNotInterested"
        @more-like-this="moreLikeThis"
        @mute-feed="muteFeedSevenDays" @delete-article="deleteArticle" @add-tags="tagDialogMode = 'add'" @manage-tags="tagDialogMode = 'manage'"
      />
    </div>
    <div v-else class="mobile-swipe-shell">
      <div class="mobile-swipe-action" :class="{ 'mobile-swipe-action--ready': isSwipeReady }" aria-hidden="true">
        <BootstrapIcon :icon="savedInd === 1 ? 'bookmark-x-fill' : 'bookmark-fill'" aria-hidden="true" />
        <span>{{ savedInd === 1 ? 'Remove from saved' : 'Save article' }}</span>
      </div>
      <div class="article-body mobile-swipe-content" :class="isUnread && predictedAffinity ? `affinity-${predictedAffinity}` : ''" :style="mobileSwipeStyle" @click="articleTouched($event)" @touchstart.passive="onSwipeTouchStart" @touchmove="onSwipeTouchMove" @touchend="onSwipeTouchEnd" @touchcancel="resetSwipe">
        <div class="article-layout">
          <ArticleHeader :reader-toolbar="isReaderDetail && readerToolbar" :tag-editing-disabled="Boolean(duplicateOfArticleId)" :reader-detail="isReaderDetail" ref="articleHeading" :articleId="storyArticleId" :url="url" :title="title" :highlightTerms="highlightTerms" :openedOriginalCount="openedOriginalCount" :openedOriginalPending="openedOriginalMutationPending" :savedInd="savedInd" :savedPending="savedMutationPending" :hotInd="hotInd" :status="status" :viewMode="selectionStore.currentSelection.viewMode" :hasVideoMedia="hasVideoMedia" :hasAudioMedia="hasAudioMedia" :isDeveloping="isDevelopingStory" :hasInterestScore="hasInterestScore" :isGroupedView="isGroupedView" :eventArticleCountTotal="eventArticleCountTotal" @article-openedOriginal="articleOpenedOriginal" @toggle-openedOriginal="toggleOpenedOriginal" @toggle-saved="markAsSaved" @toggle-read-status="$emit('toggle-read-status', { id, status })" @not-interested="markNotInterested" @more-like-this="moreLikeThis" @mute-feed="muteFeedSevenDays" @delete-article="deleteArticle" @add-tags="tagDialogMode = 'add'" @manage-tags="tagDialogMode = 'manage'" />
          <component :is="isReaderDetail ? 'ArticleReaderMetabar' : 'div'" class="meta-row" :class="{ 'article-reader-metabar': isReaderDetail }">
            <template #leading>
              <img v-if="feedFavicon && !faviconFailed" :src="feedFavicon" class="article-reader-favicon" alt="" @error="faviconFailed = true" />
              <BootstrapIcon v-else icon="rss-fill" context="control" class="article-reader-favicon" aria-hidden="true" />
            </template>
            <ArticleMeta :authors="authors" :original-source="originalSource" :hide-provenance="isReaderDetail" :articleId="storyArticleId" :published-at="publishedAt" :feed="feed" :author="author" :event="event" :eventArticleCountTotal="eventArticleCountTotal" :duplicateCount="duplicateCount" :grouping="selectionStore.currentSelection.grouping" :isEventArticle="isEventArticle" :eventExpanded="eventExpanded" :duplicatesExpanded="duplicatesExpanded" :hasInterestScore="hasInterestScore" :interest-score="interestScore" :isRecommendationView="isRecommendationView" :recommendation="recommendation" :isMobilePortrait="isMobilePortrait" :advertisementScore="advertisementScore" :toneScore="toneScore" :aiAnalysisStatus="aiAnalysisStatus" :neutralScore="NEUTRAL_SCORE" @view-event-articles="viewEventArticles" @view-duplicate-articles="viewDuplicateArticles" @inspect-interest="$emit('inspect-interest', $event)" />
            <ArticleTagsScores v-if="selectionStore.currentSelection.viewMode !== 'headlines'" :categoryName="categoryName" :tags="articleTags" :isMobilePortrait="isMobilePortrait" :advertisementScore="advertisementScore" :toneScore="toneScore" :qualityScore="qualityScore" :quality="quality" :aiAnalysisStatus="aiAnalysisStatus" @select-category="selectCategory" @select-tag="selectTag" />
          </component>
          <ArticlePreviewFallback v-if="!hasArticlePreview" :url="url" @open-original="articleOpenedOriginal" />
          <div v-if="articleSignals.length" class="article-signal-bar" aria-label="Article relevance signals">
            <template v-for="(signal, index) in articleSignals" :key="signal.label">
              <span v-if="index > 0" class="signal-divider" aria-hidden="true"></span>
              <span class="signal-badge" :title="signal.description">
                <BootstrapIcon :icon="signal.icon" class="signal-icon" aria-hidden="true" />
                {{ signal.label }}
              </span>
            </template>
          </div>
        </div>
        <ArticleMedia v-if="!needsReadingBody && shouldRenderMedia" :media="media" :articleUrl="url" :imageUrl="imageUrl" :contentHtml="displayContent" :title="title" :feedTitle="feed.feedName" @media-openedOriginal="articleOpenedOriginal" />
        <ArticleContent v-if="!needsReadingBody" :viewMode="selectionStore.currentSelection.viewMode" :content="displayContent" :openArticleLinksInNewTab="uiStore.openArticleLinksInNewTab" :contentText="contentText || previewText" :highlightTerms="highlightTerms" :imageUrl="imageUrl" :contentSummaryBullets="contentSummaryBullets" :aiAnalysisStatus="aiAnalysisStatus" :visibleBulletCount="visibleBulletCount" :shouldShowImage="shouldShowImage && !hasVideoMedia" :showHeadlinesContent="showHeadlinesContent" />
      </div>
    </div>
    <button v-if="needsReadingBody && bodyLoadFailed" type="button" @click="requestBody">Retry loading article</button>
    <p v-else-if="needsReadingBody" role="status">Loading article…</p>
    <ArticleMedia v-if="!needsReadingBody && isHeadlinesView && shouldShowHeadlinesContent && shouldRenderMedia" :media="media" :articleUrl="url" :imageUrl="imageUrl" :contentHtml="displayContent" :title="title" :feedTitle="feed.feedName" @media-openedOriginal="articleOpenedOriginal" />
    <ArticleContent v-if="!needsReadingBody && isHeadlinesView && shouldShowHeadlinesContent" :viewMode="selectionStore.currentSelection.viewMode" :content="displayContent" :openArticleLinksInNewTab="uiStore.openArticleLinksInNewTab" :contentText="contentText || previewText" :highlightTerms="highlightTerms" :imageUrl="imageUrl" :contentSummaryBullets="contentSummaryBullets" :aiAnalysisStatus="aiAnalysisStatus" :visibleBulletCount="visibleBulletCount" :shouldShowImage="shouldShowImage && !hasVideoMedia" :showHeadlinesContent="shouldShowHeadlinesContent" />
    <ArticleTagDialog v-if="tagDialogMode" :article-id="id" :tags="articleTags" :mode="tagDialogMode" @close="tagDialogMode = null" @updated="updateTags" />
    <div class="article-divider"></div>
  </div>
</template>

<script>
import { defineAsyncComponent } from 'vue';
import { mapStores } from 'pinia';
import { useUiStore } from '../../store/ui.js';
import { useSelectionStore } from '../../store/selection.js';
import { useOverviewStore } from '../../store/overview.js';
import ArticleHeader from './ArticleHeader.vue';
import ArticleReaderToolbar from './ArticleReaderToolbar.vue';
import ArticleMeta from './ArticleMeta.vue';
import ArticleReaderMetabar from './ArticleReaderMetabar.vue';
import ArticleTagsScores from './ArticleTagsScores.vue';
import ArticleContent from './ArticleContent.vue';
import ArticleHeadlineRow from './ArticleHeadlineRow.vue';
import ArticleMedia from './ArticleMedia.vue';
import ArticlePreviewFallback from './ArticlePreviewFallback.vue';
import { articleStateActions } from '../../services/articleStateActions.js';
import { articleActionMethods } from './helpers/articleActions.js';
import {
  createArticleExpansionState,
  articleExpansionMethods
} from './helpers/articleExpansion.js';
import { articleSignalComputed } from './helpers/articleSignals.js';
import {
  createArticleMobileSwipeState,
  articleMobileSwipeComputed,
  articleMobileSwipeMethods
} from './helpers/mobileSwipe.js';
import { hasRenderableContent } from '../../utils/content';
import { useMediaQuery } from '../../composables/useMediaQuery.js';
import { safeDescriptionFallbackHtml } from '../../services/articleContentService.js';
import { parseSearchHighlightTerms } from '../../services/searchHighlight.js';

const NEUTRAL_SCORE = 70;

function isSafeMediaUrl(value) {
  try {
    return ['http:', 'https:'].includes(new URL(String(value || '')).protocol);
  } catch {
    return false;
  }
}

export default {
  inheritAttrs: false,
  components: { ArticleTagDialog: defineAsyncComponent(() => import('./ArticleTagDialog.vue')), ArticleHeader, ArticleReaderToolbar, ArticleReaderMetabar, ArticleMeta, ArticleTagsScores, ArticleContent, ArticleHeadlineRow, ArticleMedia, ArticlePreviewFallback },
  emits: ['update-reader-text-size', 'toggle-reader-expanded', 'update-tags', 'update-saved', 'update-opened-original', 'toggle-read-status', 'headlines-article-opened', 'headlines-article-closed', 'toggle-headlines-read-status', 'event-articles-loaded', 'event-articles-collapsed', 'duplicate-articles-loaded', 'duplicate-articles-collapsed', 'article-not-interested', 'article-deleted', 'inspect-interest'],
  inject: { loadArticleBody: { default: null } },
  props: {
    bodyDeferred: Boolean,
    readerPreview: String,
    previewText: String,
    duplicateOfArticleId: { type: [Number, String], default: null },
    readerDetail: { type: Boolean, default: false },
    readerToolbar: { type: Boolean, default: false },
    readerExpanded: { type: Boolean, default: false },
    readerTextSize: { type: String, default: 'medium' },
    id: { type: [Number, String], required: true },
    url: { type: String, default: '' },
    title: { type: String, default: '' },
    publishedAt: { type: [String, Date], default: '' },
    feed: { type: Object, default: () => ({}) },
    content: { type: String, default: '' },
    description: { type: String, default: '' },
    descriptionHtml: { type: String, default: '' },
    descriptionText: { type: String, default: '' },
    author: { type: String, default: '' },
    authors: { type: Array, default: null },
    originalSource: { type: Object, default: null },
    hotInd: { type: Number, default: 0 },
    status: { type: String, default: '' },
    savedInd: { type: Number, default: 0 },
    openedOriginalCount: { type: Number, default: 0 },
    imageUrl: { type: String, default: '' },
    media: { type: [Boolean, Object, Array, String], default: null },
    contentHtml: { type: String, default: '' },
    contentText: { type: String, default: '' },
    language: { type: String, default: '' },
    createdAt: { type: [String, Date], default: '' },
    updatedAt: { type: [String, Date], default: '' },
    feedId: { type: [Number, String], default: null },
    tags: { type: Array, default: () => [] },
    advertisementScore: { type: Number, default: undefined },
    toneScore: { type: Number, default: undefined },
    quality: { type: Number, default: undefined },
    qualityScore: { type: Number, default: undefined },
    aiAnalysisStatus: { type: String, default: '' },
    recommendationScore: { type: Number, default: undefined },
    recommendation: { type: Object, default: null },
    isOfficialSource: { type: Boolean, default: false },
    officialOrganization: { type: String, default: '' },
    interestScore: { type: [Number, String], default: 0 },
    isDevelopingStory: { type: Boolean, default: false },
    event: { type: Object, default: null },
    duplicateCount: { type: Number, default: 0 },
    contentSummaryBullets: { type: Array, default: () => [] },
    isEventArticle: { type: Boolean, default: false },
    presentation: { type: Object, default: null },
    isHeadlinesContentOpen: { type: Boolean, default: false }
  },
  // Exposes portrait eligibility while swipe gesture behavior remains component-owned.
  setup() {
    return {
      isMobilePortrait: useMediaQuery('(max-width: 879px) and (orientation: portrait)')
    };
  },
  data() {
    return {
      ...createArticleExpansionState(),
      ...createArticleMobileSwipeState(),
      showHeadlinesContent: false,
      tagDialogMode: null,
      updatedTags: null,
      bodyLoadFailed: false,
      faviconFailed: false,
      savedMutationPending: false,
      NEUTRAL_SCORE
    };
  },
  watch: {
    bodyRequestId: {
      immediate: true,
      handler() { this.requestBody(); }
    },
    feedFavicon() { this.faviconFailed = false; },
    tags() { this.updatedTags = null; },
    // This function cancels an active swipe when portrait eligibility ends.
    isMobilePortrait(matches) {
      if (!matches) this.resetSwipe();
    }
  },
  computed: {
    needsReadingBody() {
      const mode = this.selectionStore.currentSelection.viewMode;
      return this.bodyDeferred && (mode === 'expanded' || mode === 'reader' ||
        (mode === 'headlines' && this.shouldShowHeadlinesContent) ||
        (mode === 'summarized' && !this.previewText));
    },
    bodyRequestId() {
      return this.needsReadingBody || this.isReaderDetail ? this.id : null;
    },
    openedOriginalMutationPending() { return articleStateActions.isOpeningOriginal(this.id); },
    articleTags() { return this.updatedTags ?? this.tags; },
    isReaderDetail() {
      return this.readerDetail && this.selectionStore.currentSelection.viewMode === 'reader';
    },
    // Returns text-bearing terms only for a direct search, not a saved Smart Folder query.
    highlightTerms() {
      if (this.selectionStore.currentSelection.smartFolderId !== null) return [];
      return parseSearchHighlightTerms(this.selectionStore.currentSelection.search);
    },
    ...mapStores(useSelectionStore, useOverviewStore, useUiStore),
    ...articleSignalComputed,
    ...articleMobileSwipeComputed,

    // Removes internal article metadata from the root element.
    filteredAttrs() {
      const attrs = { ...this.$attrs };
      [
        'attentionbucket',
        'attentionBucket',
        'attentionscore',
        'attentionScore',
        'articlevector',
        'articleVector',
        'contentsourcehash',
        'contentSourceHash',
        'contentoriginal',
        'contentOriginal',
        'contenttext',
        'contentText',
        'contenttexthash',
        'contentTextHash',
        'description',
        'embedding_model',
        'embeddingModel',
        'externalid',
        'externalId',
        'externalidtype',
        'externalIdType',
        'freshness',
        'hotlinks',
        'negativeind',
        'negativeInd',
        'normalizedurl',
        'normalizedUrl',
        'normalizedurlhash',
        'normalizedUrlHash',
        'positiveind',
        'positiveInd',
        'publishinferred',
        'publishInferred',
        'uniqueness',
        'userid',
        'userId',
        'urlhash',
        'urlHash'
      ].forEach(attribute => delete attrs[attribute]);
      return attrs;
    },
    // Returns the article feed's category name.
    categoryName() {
      if (!this.feed?.categoryId) return '';
      const category = this.overviewStore.categories.find(c => c.id === this.feed.categoryId);
      return category?.name || '';
    },
    // Returns sanitized article HTML, escaping raw descriptions for legacy rows only.
    displayContent() {
      return this.contentHtml ||
        this.content ||
        this.descriptionHtml ||
        safeDescriptionFallbackHtml(this.description);
    },
    // Returns whether the article card will actually render content, a description, or video media.
    hasArticlePreview() {
      return this.bodyDeferred || hasRenderableContent(this.displayContent)
        || this.shouldRenderMedia;
    },
    // Returns the predicted reading affinity.
    predictedAffinity() {
      return this.presentation?.predictedAffinity || null;
    },
    // Determines whether the article is unread.
    isUnread() {
      return this.status === 'unread';
    },
    // Returns the summary bullet limit for the article affinity.
    visibleBulletCount() {
      if (!this.isUnread || !this.predictedAffinity) return Infinity;

      switch (this.predictedAffinity) {
        case 'deep':   return 7;
        case 'medium': return 4;
        case 'skim':   return 1;
        case 'cold':   return 3;
        default:       return 3;
      }
    },
    // Determines whether the article image should be displayed.
    shouldShowImage() {
      if (!this.isUnread || !this.predictedAffinity) return true;
      return this.predictedAffinity !== 'cold';
    },
    // Returns whether normalized video metadata is available for this article.
    hasVideoMedia() {
      return this.media && typeof this.media === 'object' && this.media.type === 'video';
    },
    // Returns whether structured audio has a safe source for native playback.
    hasAudioMedia() {
      if (this.media?.type !== 'audio') return false;
      const sources = Array.isArray(this.media.sources) && this.media.sources.length
        ? this.media.sources.map(source => source?.url)
        : [this.media.url];
      return sources.some(isSafeMediaUrl);
    },
    // Returns whether normalized media exposes at least one safe client-renderable asset.
    hasPresentableMedia() {
      if (!this.media || typeof this.media !== 'object' || Array.isArray(this.media)) return false;

      const sourceUrls = Array.isArray(this.media.sources)
        ? this.media.sources.map(source => source?.url)
        : [];

      if (this.media.type === 'gallery') {
        return Array.isArray(this.media.items) && this.media.items.some(item => isSafeMediaUrl(item?.url));
      }
      if (this.media.type === 'image') return isSafeMediaUrl(this.media.url);
      if (this.media.type === 'audio') return [this.media.url, ...sourceUrls].some(isSafeMediaUrl);
      if (this.media.type === 'video') {
        return [this.media.url, this.media.thumbnailUrl, this.url, ...sourceUrls].some(isSafeMediaUrl);
      }
      return isSafeMediaUrl(this.media.url);
    },
    // Returns whether normalized media belongs in the active article view.
    shouldRenderMedia() {
      if (!this.hasPresentableMedia) return false;

      const viewMode = this.selectionStore.currentSelection.viewMode;
      return viewMode === 'expanded' ||
        viewMode === 'reader' ||
        (viewMode === 'headlines' && this.shouldShowHeadlinesContent);
    },
    // Returns the total number of articles in the active event view.
    eventArticleCountTotal() {
      if (!this.event) return 0;
      return Number(this.event.articleCount || 0);
    },
    // Resolves the developing article pointer when a partially refreshed card has not retained its id prop.
    storyArticleId() {
      return this.id ?? this.event?.developingArticleId ?? this.event?.representativeArticleId ?? null;
    },
    // Determines whether the active view is grouped.
    isGroupedView() {
      return this.selectionStore.currentSelection.grouping !== 'none';
    },
    // Determines whether the article has a non-zero interest score.
    hasInterestScore() {
      const score = Number(this.interestScore);
      return Number.isFinite(score) && score !== 0;
    },
    // Returns whether the active collection is explicitly ranked by recommendation score.
    isRecommendationView() {
      const selection = this.selectionStore.currentSelection;
      return selection.status === 'briefing'
        || String(selection.sort || '').toLowerCase() === 'recommended'
        || /(?:^|\s)sort:recommended(?:\s|$)/i.test(String(selection.search || ''));
    },
    // Returns whether the article should use the compact list row.
    isHeadlinesView() {
      return this.selectionStore.currentSelection.viewMode === 'headlines';
    },
    // Returns whether the headlines content panel should be visible.
    shouldShowHeadlinesContent() {
      return this.isHeadlinesView ? this.isHeadlinesContentOpen : this.showHeadlinesContent;
    },
    // Returns the article feed favicon from the payload or loaded sidebar feed data.
    feedFavicon() {
      if (this.feed?.favicon) return this.feed.favicon;

      const targetFeedId = String(this.feed?.id ?? this.feedId ?? '');
      if (!targetFeedId) return '';

      for (const category of this.overviewStore.categories) {
        const matchedFeed = category.feeds?.find(feed => String(feed.id) === targetFeedId);
        if (matchedFeed?.favicon) return matchedFeed.favicon;
      }

      return '';
    }
  },
  methods: {
    async requestBody() {
      const id = this.bodyRequestId;
      this.bodyLoadFailed = false;
      if (!id || !this.loadArticleBody) return;
      const loaded = await this.loadArticleBody(id, this.isReaderDetail);
      if (this.bodyRequestId === id) this.bodyLoadFailed = !loaded;
    },
    getReadingContent() { return this.$refs.articleRoot?.querySelector('[data-reading-content]'); },
    updateTags(tags) {
      this.updatedTags = tags;
      this.$emit('update-tags', { id: this.id, tags });
      void this.overviewStore.fetchTopTags();
    },
    ...articleActionMethods,
    ...articleExpansionMethods,
    ...articleMobileSwipeMethods,

    // Opens the original article through the active presentation component's public contract.
    openOriginalArticle() {
      this.$refs.articleHeading?.openOriginalArticle?.();
    },

    // Toggles headlines article content when the article is touched.
    articleTouched(event) {
      if (this.swipeSuppressClick) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      if (this.selectionStore.currentSelection.viewMode === 'headlines') {
        if (event.target?.closest?.('a, button, .app-dropdown__menu')) return;
        if (this.isHeadlinesContentOpen) {
          this.$emit('headlines-article-closed', { id: this.id });
          return;
        }

        this.$emit('headlines-article-opened', { id: this.id, status: this.status });
      }
    },
    // Requests a read/unread toggle from the compact list status control.
    toggleHeadlinesReadStatus() {
      this.$emit('toggle-headlines-read-status', { id: this.id, status: this.status });
    },
    // Selects a tag in the current view.
    selectTag(tag) {
      this.selectionStore.setTag(tag?.name || '');
    },
    // Selects the article feed's category.
    selectCategory() {
      if (this.feed?.categoryId) {
        this.selectionStore.selectCategory(this.feed.categoryId);
      }
    }
  }
};
</script>

<style src="./articleContentOverrides.css"></style>

<style scoped>
.article-body.affinity-cold,
.article-body.affinity-ignore {
  --article-affinity-title-color: var(--text-secondary);
  --article-affinity-title-weight: 500;
  --article-affinity-meta-color: var(--text-muted);
}

.article-body.affinity-compact {
  --article-title-size: 17px;
}

.article-body.affinity-expanded {
  --article-title-size: 20px;
}

/* Landscape phones and portrait tablets */
@media (max-width: 879px) {
  .article-body {
    display: inline-block;
    position: relative;
  }
}

.article-card {
  --article-space-tight: 4px;
  --article-space-normal: 8px;
  --article-space-section: 12px;
  --article-inline-padding: 16px;
  background-color: var(--surface-card);
  /* Keep article contents rendered to avoid Chromium crashes when an actions menu closes. */
  content-visibility: visible;
  contain-intrinsic-size: auto 720px;
  margin-bottom: 0px;
}

.article-card .article-body {
  padding: var(--article-space-normal) var(--article-inline-padding) var(--article-space-tight);
  font-family: var(--font-family);
  width: 100%;
}

.article-divider {
  height: 1px;
  margin: var(--article-space-section) 18px var(--article-space-section) 16px;
  background-color: var(--border-subtle);
}

:global(:root[data-theme='dark'] .article-card .article-divider) {
  background-color: var(--border-subtle);
}

:global(:root[data-theme='dark'] .article-card .article-body) {
  background-color: var(--surface-page);
  border-bottom-color: var(--border-subtle);
}

.article-card .meta-row {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  flex-wrap: wrap;
  gap: var(--article-space-section);
  margin-top: var(--article-space-normal);
}

/* Lets every metadata badge share one wrapping row across child components. */
.article-card .meta-row :deep(.article-meta),
.article-card .meta-row :deep(.article-tags) {
  display: contents;
}

.article-signal-bar {
  align-items: center;
  background: var(--article-signal-surface);
  border: 1px solid var(--article-signal-border);
  border-radius: 8px;
  color: var(--article-signal-text);
  display: flex;
  flex-wrap: wrap;
  font-size: 14px;
  font-weight: 600;
  gap: var(--article-space-normal);
  margin: var(--article-space-section) 0 0;
  padding: var(--article-space-normal) var(--article-space-section);
}

.signal-badge {
  align-items: center;
  display: inline-flex;
  gap: 6px;
  white-space: nowrap;
}

.signal-icon {
  font-size: 15px;
  line-height: 1;
}

.signal-divider {
  background: var(--article-signal-divider);
  height: 16px;
  opacity: 0.8;
  width: 1px;
}

:global(:root[data-theme='dark'] .article-card .article-signal-bar) {
  background: var(--article-signal-surface);
  border-color: var(--article-signal-border);
  color: var(--article-signal-text);
}

:global(:root[data-theme='dark'] .article-card .signal-divider) {
  background: var(--article-signal-divider);
}

@media (max-width: 879px) and (orientation: portrait) {
  .article-card {
    --article-inline-padding: 8px;
  }

  .article-divider {
    margin-right: 8px;
    margin-left: 8px;
  }

  .article-card .meta-row {
    align-items: center;
    gap: 8px;
  }

}

/* Keeps phone typography stable when viewport orientation changes. */
@media (max-width: 767px) {
  .article-card .article-body {
    --article-title-size: 18px;
  }
}

@media (min-width: 768px) and (max-width: 879px) and (orientation: portrait) {
  .article-card .article-body {
    --article-title-size: 18px;
  }
}

.article-card.active {
  background-color: var(--article-active-background);
}

@media (min-width: 880px) {
  .article-card .meta-row {
    gap: var(--article-space-section);
  }
}

.article-list-card {
  contain-intrinsic-size: auto 72px;
  margin-bottom: 0;
}

@media print {
  .article-card {
    content-visibility: visible;
    contain-intrinsic-size: none;
  }
}

.article-list-card.article-list-card-selected {
  background: var(--color-transparent);
}

.article-list-card:focus:not(:focus-visible) {
  outline: none;
}

.article-list-card:focus-visible {
  outline: 3px solid var(--border-focus);
  outline-offset: -3px;
}

.article-list-card .article-divider {
  display: none;
}

.mobile-swipe-action {
  display: none;
}

.article-list-card > .article-media {
  width: auto;
  max-width: none;
  margin: 0;
  padding: var(--article-space-section) 16px 0 70px;
  background: var(--surface-page);
}

@media (max-width: 879px) and (orientation: portrait) {
  .mobile-swipe-shell {
    position: relative;
    overflow: hidden;
  }

  /* Let open article menus escape swipe clipping and cover adjacent articles. */
  .article-card :deep(.mobile-swipe-shell:has(.article-actions .app-dropdown__menu--open)) {
    overflow: visible;
    z-index: var(--layer-dropdown);
  }

  .mobile-swipe-action {
    position: absolute;
    inset: 0 auto 0 0;
    width: 128px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: var(--text-primary);
    font-size: 15px;
    font-weight: 700;
    line-height: 1.2;
    text-align: center;
    pointer-events: none;
    transition: background-color var(--motion-duration-fast) var(--motion-easing-standard), color var(--motion-duration-fast) var(--motion-easing-standard);
  }

  .mobile-swipe-action--ready {
    background: var(--surface-brand-soft);
    color: var(--color-brand-hover);
  }

  .mobile-swipe-action .bi {
    font-size: 30px;
    line-height: 1;
    transition: transform var(--motion-duration-fast) var(--motion-easing-standard);
  }

  .mobile-swipe-action--ready .bi {
    transform: scale(1.12);
  }

  .mobile-swipe-content {
    position: relative;
    z-index: 1;
    background: var(--surface-card);
    touch-action: pan-y pinch-zoom;
  }

  .article-list-card > .article-media {
    padding-inline: var(--article-space-section, 12px);
  }

  :global(:root[data-theme='dark'] .article-card .mobile-swipe-shell),
  :global(:root[data-theme='dark'] .article-card .mobile-swipe-action) {
    color: var(--text-primary);
  }

  :global(:root[data-theme='dark'] .article-card .mobile-swipe-content) {
    background: var(--surface-card);
  }
}

@media (prefers-reduced-motion: reduce) {
  .mobile-swipe-action,
  .mobile-swipe-action .bi,
  .mobile-swipe-content {
    transition: none !important;
  }
}

:global(:root[data-theme='dark'] .article-card),
:global(:root[data-theme='dark'] .article-card .article-body) {
  color: var(--article-content-text);
  background: var(--surface-page);
  border-color: var(--surface-page);
  border-bottom-color: var(--border-subtle);
  background-color: var(--surface-page);
}

:global(:root[data-theme='dark'] .article-card) {
  border-bottom-color: var(--surface-page);
}

:global(:root[data-theme='dark'] .article-card .article-body) {
  border-bottom-color: var(--surface-page);
  border-width: 0px;
  border-radius: 0px;
}

:global(:root[data-theme='dark'] .article-card.article-list-card) {
  background: var(--surface-page);
  border-bottom-color: var(--border-subtle);
}

:global(:root[data-theme='dark'] .article-card.article-list-card.article-list-card-selected) {
  background: var(--color-transparent);
}

:global(:root[data-theme='dark'] .article-card.article-list-card > .article-media) {
  background: var(--surface-page);
}
.article-reader-detail {
  /* Scale reading text together while keeping Reader chrome at its existing size. */
  --reader-text-scale: 1;
  --reader-title-size: clamp(calc(26px * var(--reader-text-scale)), calc(3cqi * var(--reader-text-scale)), calc(32px * var(--reader-text-scale)));
  --reader-body-size: calc(14px * var(--reader-text-scale));
  --reader-h1-size: calc(24px * var(--reader-text-scale));
  --reader-h2-size: calc(20px * var(--reader-text-scale));
  --reader-h3-size: calc(18px * var(--reader-text-scale));
  --reader-h4-size: calc(16px * var(--reader-text-scale));
  --reader-h5-size: calc(15px * var(--reader-text-scale));
  --reader-h6-size: calc(14px * var(--reader-text-scale));
  --reader-caption-size: calc(0.8125rem * var(--reader-text-scale));
  /* Relative code sizes follow their surrounding reading text without scaling twice. */
  --reader-inline-code-size: 0.875em;
  --reader-pre-size: 0.875em;
}

.article-reader-detail[data-reader-text-size='small'] {
  --reader-text-scale: 0.93;
}

.article-reader-detail[data-reader-text-size='large'] {
  --reader-text-scale: 1.14;
}

.article-reader-detail .article-body {
  padding: 24px clamp(24px, 3cqi, 32px);
  --article-affinity-title-color: var(--text-primary);
}

.article-reader-detail > .mobile-swipe-shell {
  overflow: visible;
}

.article-reader-detail .article-reader-metabar {
  flex-wrap: nowrap;
  gap: 6px;
  margin-top: 14px;
}

.article-reader-metabar .article-reader-favicon {
  display: block;
  margin: 0;
  width: 22px;
  height: 22px;
  object-fit: contain;
  flex: 0 0 auto;
}

.article-reader-metabar :deep(.tag),
.article-reader-metabar :deep(.tag-badge),
.article-reader-metabar :deep(.tag-disclosure) {
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  min-height: 24px;
}

.article-reader-detail :deep(.article-content-wrapper) {
  max-width: 900px;
  padding-top: 24px;
}
</style>
