import { defineStore } from 'pinia';
import { articleAgeCutoffOptions } from '../services/articleAgeCutoff.js';
import { articleDateRangeOptions, resolveArticleDateRange } from '../services/articleDateRange.js';
import { fetchSettings as fetchSettingsAPI, fetchReadingCapabilities, saveReadingSelection, saveViewMode, completeOnboarding } from '../api/settings';
import { useOverviewStore } from './overview.js';
import { normalizeResourceError } from './resourceState.js';
import { notifyActionError } from '../services/actionNotifications.js';
import { useOfflineReadingStore } from './offlineReading.js';
import { useUiStore } from './ui.js';
import { completeSmartFolderQuery, detachSmartFolderQuery, smartFolderPresentation } from '../services/smartFolderPresentation.js';

// Only a validated session can supply the one-use settings response to its first shell.
const startupSettings = new WeakMap();

const readingFields = ['categoryId', 'feedId', 'status', 'sort', 'grouping'];
const readingSelection = selection => Object.fromEntries(readingFields.map(key => [key, selection[key]]));

const DEFAULT_BRIEFING_SELECTION_PERIOD = '7d';
// This selection subset defines the canonical unfiltered article collection.
const DEFAULT_ARTICLE_FILTERS = Object.freeze({
  status: 'unread',
  categoryId: '%',
  feedId: '%',
  search: null,
  tag: null,
  smartFolderId: null,
  minAdvertisementScore: 0,
  minToneScore: 0,
  minOverallQualityScore: 0,
  minQualityScore: 0
});
const SUPPORTED_SELECTION_FIELDS = [
  'AIEnabled',
  'AssistantEnabled',
  'status',
  'categoryId',
  'feedId',
  'search',
  'tag',
  'smartFolderId',
  'minAdvertisementScore',
  'minToneScore',
  'minOverallQualityScore',
  'minQualityScore',
  'sort',
  'viewMode',
  'grouping',
  'includeDevelopingEvents',
  'markAsReadOnScroll',
  'briefingRevision'
];

// This function maps a stored Briefing period to the existing article date filters.
const briefingDateFilter = selectionPeriod => (
  selectionPeriod === '24h' ? '@today' : '@lastweek'
);

// This function builds the existing article-search query for configured Briefing filters.
const briefingSearchQuery = ({
  selectionPeriod,
  includeOnlyUnreadArticles
}) => [
  'briefing:true',
  includeOnlyUnreadArticles ? 'unread:true' : null,
  briefingDateFilter(selectionPeriod),
  'sort:recommended'
].filter(Boolean).join(' ');

// This function creates the default article selection contract.
const defaultSelection = () => ({
  AIEnabled: false,
  AssistantEnabled: false,
  ...DEFAULT_ARTICLE_FILTERS,
  sort: 'desc',
  grouping: 'none',
  viewMode: 'expanded',
  includeDevelopingEvents: false,
  markAsReadOnScroll: true,
  briefingRevision: 0
});

// This function restricts persisted sort values to supported article orderings.
const normalizeSort = value => {
  const normalized = String(value ?? 'desc').toLowerCase();
  if (normalized === 'topstories') return 'topStories';
  return ['asc', 'desc', 'recommended', 'quality'].includes(normalized)
    ? normalized
    : 'desc';
};

// This function removes sort tokens when the explicit sort selection takes ownership.
const removeSortTokens = query => {
  if (!query || !/(^|[\s,])sort:/i.test(query)) return query;

  const cleaned = String(query)
    .split(/([\s,]+)/)
    .filter(part => !/^sort:(desc|asc|topStories|recommended|quality)[.,;]*$/i.test(part.trim()))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned || null;
};

// This function restricts grouping to the supported event mode.
const normalizeGrouping = value => {
  const normalized = String(value ?? 'none');
  if (normalized === 'event') return 'event';
  return 'none';
};

// This function retains only fields that participate in supported selection behavior.
const supportedSelection = selection => Object.fromEntries(
  SUPPORTED_SELECTION_FIELDS
    .filter(field => Object.prototype.hasOwnProperty.call(selection, field))
    .map(field => [field, selection[field]])
);

// This function creates selection and settings-resource state for one user session.
const initialSelectionState = () => ({
  currentSelection: defaultSelection(),
  ageCutoff: 'all',
  dateRange: 'all',
  customDateRange: { start: '', end: '' },
  activeSmartFolderMarkAsReadOnScroll: false,
  ordinaryPresentation: null,
  beforeDevelopingSearch: null,
  briefingSelectionPeriod: DEFAULT_BRIEFING_SELECTION_PERIOD,
  briefingIncludeOnlyUnreadArticles: false,
  briefingMarkAsReadOnScroll: false,
  briefingPrioritizeHighTrust: false,
  briefingShowOnlyDevelopingEventArticles: false,
  selectionRevision: 0,
  selectionSaving: false,
  pendingSelection: null,
  selectionSessionId: 0,
  viewModeRevision: 0,
  viewModeSaving: false,
  onboardingCompleted: false,
  settingsStatus: 'idle',
  settingsError: null,
  settingsRequestId: 0
});

export const useSelectionStore = defineStore('selection', {
  // This state owns article selection, display filters, and Briefing preferences.
  state: initialSelectionState,

  getters: {
    // This getter selects the scrolling behavior owned by the active article collection.
    effectiveMarkAsReadOnScroll: state => {
      if (state.currentSelection.status === 'briefing') {
        return state.briefingMarkAsReadOnScroll;
      }

      if (state.currentSelection.smartFolderId !== null) {
        return state.activeSmartFolderMarkAsReadOnScroll;
      }

      return state.currentSelection.markAsReadOnScroll;
    }
  },

  actions: {
    async completeOnboarding() {
      const sessionId = this.selectionSessionId;
      await completeOnboarding();
      if (sessionId !== this.selectionSessionId) return false;
      this.onboardingCompleted = true;
      return true;
    },
    setDateRange(value, custom = this.customDateRange) {
      if (!articleDateRangeOptions.some(option => option.value === value)) return false;
      if (value === 'custom' && !resolveArticleDateRange(value, custom)) return false;
      this.$patch({ dateRange: value, ageCutoff: 'all', ...(value === 'custom' ? { customDateRange: { ...custom } } : {}) });
      return true;
    },
    setAgeCutoff(value) {
      if (articleAgeCutoffOptions.some(option => option.value === value)) this.$patch({ ageCutoff: value, dateRange: 'all' });
    },
    // This action clears collection filters while preserving presentation and capability settings.
    resetArticleFilters() {
      this.setCurrentSelection(DEFAULT_ARTICLE_FILTERS);
      void this.persistReadingSelection();
    },

    // Invalidate pending settings and preference writes in the same reset.
    resetSessionState() {
      startupSettings.delete(this.$state);
      this.$patch({
        ...initialSelectionState(),
        settingsRequestId: this.settingsRequestId + 1,
        selectionSessionId: this.selectionSessionId + 1
      });
    },

    provideStartupSettings(request, userId) {
      startupSettings.set(this.$state, request.then(data => data?.userId === userId ? data : null));
    },

    // This action applies persisted selection settings and delegates theme ownership to the UI store.
    async fetchSettings({ deferCapabilitiesUntil } = {}) {
      const requestId = ++this.settingsRequestId;
      const uiStore = useUiStore();
      const selectionRevision = this.selectionRevision;
      const hadPendingSelection = this.selectionSaving;
      const viewModeRevision = this.viewModeRevision;
      const hadPendingViewMode = this.viewModeSaving;
      const themeRevision = uiStore.themeRevision;
      const sidebarSettingsRevision = uiStore.sidebarSettingsRevision;
      const hadPendingTheme = uiStore.pendingThemeMode !== null;
      const startup = this.settingsStatus === 'idle';
      this.settingsStatus = 'loading';
      this.settingsError = null;

      try {
        const preload = startupSettings.get(this.$state);
        startupSettings.delete(this.$state);
        const saved = preload && await preload;
        if (requestId !== this.settingsRequestId) return false;
        const data = saved || (await fetchSettingsAPI({ startup })).data;
        if (requestId !== this.settingsRequestId) return false;

        // A settings response must not undo a local choice made while it was loading.
        if (!hadPendingTheme && uiStore.pendingThemeMode === null && uiStore.themeRevision === themeRevision) {
          uiStore.setThemeMode(data.themeMode);
        }
        if (hadPendingSelection || this.selectionRevision !== selectionRevision) {
          Object.assign(data, readingSelection(this.currentSelection));
        }
        if (hadPendingViewMode || this.viewModeSaving || this.viewModeRevision !== viewModeRevision) {
          data.viewMode = this.currentSelection.viewMode;
        }
        if (data.sidebarSettings && uiStore.sidebarSettingsRevision === sidebarSettingsRevision) {
          uiStore.setSidebarSettings(data.sidebarSettings);
        }
        uiStore.setOpenArticleLinksInNewTab(data.openArticleLinksInNewTab);
        this.setCurrentSelection(this.currentSelection.smartFolderId !== null ? {
          AIEnabled: data.AIEnabled,
          AssistantEnabled: data.AssistantEnabled,
          markAsReadOnScroll: data.markAsReadOnScroll
        } : data);
        this.onboardingCompleted = this.onboardingCompleted || Boolean(data.onboardingCompleted);
        this.settingsStatus = 'success';
        if (data.capabilitiesPending) void this.loadReadingCapabilities(requestId, deferCapabilitiesUntil);
        return true;
      } catch (error) {
        if (requestId === this.settingsRequestId) {
          this.settingsStatus = 'error';
          this.settingsError = normalizeResourceError(error);
        }
        throw error;
      }
    },

    async loadReadingCapabilities(requestId, deferUntil) {
      try {
        // Leave the initial connections available for Articles and counts.
        if (deferUntil) await deferUntil.catch(() => {});
        if (requestId !== this.settingsRequestId) return;
        const { data } = await fetchReadingCapabilities();
        if (requestId !== this.settingsRequestId) return;
        // A late capability response must never restore a previous selection.
        this.currentSelection.AIEnabled = data.AIEnabled;
        this.currentSelection.AssistantEnabled = data.AssistantEnabled;
      } catch {
        // Optional features stay disabled until the next settings refresh.
      }
    },

    // This action normalizes a partial selection while preserving unspecified values.
    setCurrentSelection(selection = {}) {
      useUiStore().setChatAssistantOpen(false);

      const previous = this.currentSelection;
      const previousGrouping = previous.grouping;
      const previousStatus = previous.status;
      const previousIncludeDevelopingEvents = Boolean(previous.includeDevelopingEvents);
      const supported = supportedSelection(this.resolveSearchPresentation(selection));
      const includeDevelopingEvents = supported.includeDevelopingEvents != null
        ? Boolean(supported.includeDevelopingEvents)
        : Boolean(previous.includeDevelopingEvents);
      const markAsReadOnScroll = supported.markAsReadOnScroll != null
        ? Boolean(supported.markAsReadOnScroll)
        : Boolean(previous.markAsReadOnScroll);
      this.currentSelection = {
        ...previous,
        ...supported,
        sort: supported.sort != null
          ? normalizeSort(supported.sort)
          : normalizeSort(previous.sort),
        grouping: supported.grouping != null
          ? normalizeGrouping(supported.grouping)
          : normalizeGrouping(previous.grouping),
        includeDevelopingEvents,
        markAsReadOnScroll
      };
      if (
        this.currentSelection.grouping !== previousGrouping ||
        this.currentSelection.status !== previousStatus ||
        (
          this.currentSelection.grouping === 'event' &&
          this.currentSelection.includeDevelopingEvents !== previousIncludeDevelopingEvents
        )
      ) {
        void useOverviewStore().fetchTopTags();
      }
    },

    // Serialize writes and capture the latest ordinary selection before entering a Smart Folder.
    async persistReadingSelection() {
      const offline = useOfflineReadingStore();
      if (!offline.account || offline.readOnly || this.currentSelection.smartFolderId !== null) return;
      this.selectionRevision++;
      this.pendingSelection = readingSelection({ ...this.currentSelection, ...this.beforeDevelopingSearch });
      if (this.selectionSaving) return;
      this.selectionSaving = true;
      const sessionId = this.selectionSessionId;
      try {
        while (this.pendingSelection && sessionId === this.selectionSessionId) {
          const choice = this.pendingSelection;
          this.pendingSelection = null;
          try {
            await saveReadingSelection(choice);
          } catch (error) {
            if (sessionId === this.selectionSessionId && !this.pendingSelection) {
              notifyActionError('Selection changed, but could not be saved.', error);
            }
          }
        }
      } finally {
        if (sessionId === this.selectionSessionId) this.selectionSaving = false;
      }
    },

    // This action applies selection and related UI changes as one coherent transition.
    applySelection(selection, { closeChat = true } = {}) {
      const previous = this.currentSelection.smartFolderId === null ? readingSelection(this.currentSelection) : null;
      selection = this.resolveSearchPresentation(selection);
      const previousStatus = this.currentSelection.status;
      this.$patch({
        currentSelection: {
          ...this.currentSelection,
          ...selection
        }
      });
      if (!previous || readingFields.some(key => previous[key] !== this.currentSelection[key])) void this.persistReadingSelection();
      if (closeChat) useUiStore().setChatAssistantOpen(false);
      if (this.currentSelection.status !== previousStatus) {
        void useOverviewStore().fetchTopTags();
      }
    },

    // Restore ordinary choices before applying the next expression's overrides.
    resolveSearchPresentation(selection) {
      if (this.currentSelection.smartFolderId !== null && selection.smartFolderId === null) {
        selection = { ...this.ordinaryPresentation, ...selection };
        this.ordinaryPresentation = null;
        this.activeSmartFolderMarkAsReadOnScroll = false;
      }
      if (!Object.hasOwn(selection, 'search')) return selection;

      if (this.beforeDevelopingSearch) {
        selection = { ...this.beforeDevelopingSearch, ...selection };
        this.beforeDevelopingSearch = null;
      }
      if (selection.smartFolderId == null && smartFolderPresentation(selection.search).includeDevelopingEvents) {
        const { grouping, includeDevelopingEvents } = { ...this.currentSelection, ...selection };
        this.beforeDevelopingSearch = { grouping, includeDevelopingEvents };
        return { ...selection, grouping: 'event', includeDevelopingEvents: true };
      }
      return selection;
    },

    // This action selects an article status and constructs an active Briefing query when required.
    setSelectedStatus(status) {
      this.applySelection({
        status,
        search: status === 'briefing'
          ? briefingSearchQuery({
            selectionPeriod: this.briefingSelectionPeriod,
            includeOnlyUnreadArticles: this.briefingIncludeOnlyUnreadArticles
          })
          : null,
        smartFolderId: null,
        ...(status === 'briefing' ? { sort: 'recommended', grouping: 'event' } : {}),
        ...(status === 'briefing' && this.briefingShowOnlyDevelopingEventArticles
          ? { includeDevelopingEvents: true }
          : {})
      });
    },

    // This action applies configured Briefing filters to future and active selections.
    setBriefingFilters({
      selectionPeriod,
      includeOnlyUnreadArticles,
      markAsReadOnScroll,
      prioritizeHighTrust,
      showOnlyDevelopingEventArticles
    }) {
      const previousSelectionPeriod = this.briefingSelectionPeriod;
      const previousIncludeOnlyUnreadArticles = this.briefingIncludeOnlyUnreadArticles;
      const previousShowOnlyDevelopingEventArticles =
        this.briefingShowOnlyDevelopingEventArticles;
      const normalizedPeriod = selectionPeriod === '24h'
        ? '24h'
        : DEFAULT_BRIEFING_SELECTION_PERIOD;
      this.briefingSelectionPeriod = normalizedPeriod;
      this.briefingIncludeOnlyUnreadArticles = Boolean(includeOnlyUnreadArticles);
      this.briefingMarkAsReadOnScroll = this.briefingIncludeOnlyUnreadArticles
        && Boolean(markAsReadOnScroll);
      this.briefingPrioritizeHighTrust = Boolean(prioritizeHighTrust);
      this.briefingShowOnlyDevelopingEventArticles = Boolean(
        showOnlyDevelopingEventArticles
      );

      if (this.currentSelection.status !== 'briefing') return;

      const search = briefingSearchQuery({
        selectionPeriod: normalizedPeriod,
        includeOnlyUnreadArticles: this.briefingIncludeOnlyUnreadArticles
      });
      if (this.currentSelection.search !== search) {
        this.currentSelection.search = search;
      }
      const groupingChanged = this.currentSelection.grouping !== 'event';
      this.currentSelection.sort = 'recommended';
      this.currentSelection.grouping = 'event';
      if (this.briefingShowOnlyDevelopingEventArticles) {
        this.currentSelection.includeDevelopingEvents = true;
      }
      if (
        normalizedPeriod !== previousSelectionPeriod ||
        this.briefingIncludeOnlyUnreadArticles !== previousIncludeOnlyUnreadArticles ||
        this.briefingShowOnlyDevelopingEventArticles
          !== previousShowOnlyDevelopingEventArticles ||
        groupingChanged
      ) {
        void useOverviewStore().fetchTopTags();
      }
    },

    // This action applies only a Briefing period while preserving the other preferences.
    setBriefingSelectionPeriod(selectionPeriod) {
      this.setBriefingFilters({
        selectionPeriod,
        includeOnlyUnreadArticles: this.briefingIncludeOnlyUnreadArticles,
        markAsReadOnScroll: this.briefingMarkAsReadOnScroll,
        prioritizeHighTrust: this.briefingPrioritizeHighTrust,
        showOnlyDevelopingEventArticles:
          this.briefingShowOnlyDevelopingEventArticles
      });
    },

    // This action invalidates the active Briefing list after non-query preferences change.
    refreshBriefingSelection() {
      if (this.currentSelection.status !== 'briefing') return;
      this.currentSelection.briefingRevision = Number(
        this.currentSelection.briefingRevision || 0
      ) + 1;
      void useOverviewStore().fetchTopTags();
    },

    // This action delegates a forced count refresh to the overview owner.
    async refreshOverviewCounts() {
      await useOverviewStore().refreshOverviewCounts();
    },

    // This action selects a category and removes competing feed and query filters.
    selectCategory(categoryId) {
      this.applySelection({
        categoryId: String(categoryId),
        feedId: '%',
        tag: null,
        search: null,
        smartFolderId: null
      });
    },

    // This compatibility action delegates category selection to the atomic contract.
    setSelectedCategoryId(categoryId) {
      this.selectCategory(categoryId);
    },

    // This action selects a feed and optional parent category in one transition.
    selectFeed(feedId, categoryId = this.currentSelection.categoryId) {
      this.applySelection({
        categoryId: String(categoryId),
        feedId: String(feedId),
        tag: null,
        search: null,
        smartFolderId: null
      });
    },

    // This compatibility action preserves the selected category while selecting a feed.
    setSelectedFeedId(feedId) {
      this.selectFeed(feedId);
    },

    // This action selects a free-form search and clears the competing tag filter.
    setSelectedSearch(search) {
      const detached = this.currentSelection.smartFolderId !== null
        ? detachSmartFolderQuery(search, this.currentSelection.search)
        : { search };
      this.applySelection({
        ...detached,
        tag: null,
        smartFolderId: null,
        // A manual search leaves Briefing so its server-owned query cannot replace the expression.
        ...(this.currentSelection.status === 'briefing' && String(search ?? '').trim()
          ? { status: 'unread', sort: 'desc', grouping: 'none', includeDevelopingEvents: false }
          : {})
      });
    },

    // This action normalizes explicit sorting and removes embedded query sorting.
    setSelectedSort(sort) {
      if (this.currentSelection.smartFolderId !== null) return;
      this.applySelection({
        sort: normalizeSort(sort),
        search: removeSortTokens(this.currentSelection.search)
      });
    },

    // This action selects a tag and clears competing navigation filters.
    setTag(tag) {
      this.applySelection({
        tag,
        categoryId: '%',
        feedId: '%',
        search: null,
        smartFolderId: null
      });
    },

    // This action converts a smart folder into the existing article selection contract.
    setSmartFolder(smartFolder) {
      if (smartFolder && this.currentSelection.smartFolderId === null) {
        const { sort, grouping, includeDevelopingEvents } = this.currentSelection;
        this.ordinaryPresentation = { sort, grouping, includeDevelopingEvents, ...this.beforeDevelopingSearch };
      }
      const search = smartFolder ? completeSmartFolderQuery(smartFolder.query, smartFolder.limitCount) : null;
      this.activeSmartFolderMarkAsReadOnScroll = Boolean(
        smartFolder?.markAsReadOnScroll
      );

      this.applySelection({
        categoryId: '%',
        feedId: '%',
        status: 'unread',
        tag: null,
        smartFolderId: smartFolder?.id ?? null,
        search,
        ...(smartFolder ? smartFolderPresentation(search) : {})
      });
    },

    // This action updates the advertisement score threshold.
    setMinAdvertisementScore(value) {
      this.currentSelection.minAdvertisementScore = value;
    },

    // This action updates the tone score threshold.
    setMinToneScore(value) {
      this.currentSelection.minToneScore = value;
    },

    // This action updates the quality score threshold.
    setMinOverallQualityScore(value) {
      this.currentSelection.minOverallQualityScore = value;
    },
    setMinQualityScore(value) {
      this.currentSelection.minQualityScore = value;
    },

    // This action updates the article list presentation mode.
    async setViewMode(value) {
      this.applySelection({ viewMode: value });
      this.viewModeRevision++;
      if (this.viewModeSaving) return;
      this.viewModeSaving = true;
      const sessionId = this.selectionSessionId;
      try {
        let revision;
        do {
          revision = this.viewModeRevision;
          try {
            await saveViewMode(this.currentSelection.viewMode);
          } catch (error) {
            if (sessionId !== this.selectionSessionId) return;
            if (revision !== this.viewModeRevision) continue;
            notifyActionError('View changed, but your preference could not be saved.', error);
            return false;
          }
          if (sessionId !== this.selectionSessionId) return;
        } while (revision !== this.viewModeRevision);
      } finally {
        if (sessionId === this.selectionSessionId) this.viewModeSaving = false;
      }
    },

    // This action normalizes grouping and refreshes its dependent overview and tag resources.
    setGrouping(value) {
      if (this.currentSelection.smartFolderId !== null) return;
      const grouping = normalizeGrouping(value);
      const groupingChanged = grouping !== this.currentSelection.grouping;
      this.currentSelection.grouping = grouping;
      const overviewStore = useOverviewStore();
      if (groupingChanged) {
        void this.persistReadingSelection();
        void overviewStore.fetchTopTags();
      }
      overviewStore.fetchOverviewSplit({ forceUpdate: true }).catch(err => {
        if (import.meta.env.DEV) {
          console.warn('Grouping refresh failed', err);
        }
      });
    }
  }
});
