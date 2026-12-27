import api from './client';
import { newerUnreadSelection } from '../services/unreadBaseline.js';
import { normalizeSortValueForApi } from '../services/queryValidation';
import { articleStateActions } from '../services/articleStateActions.js';

// Normalizes sort identifiers and disables settings persistence for folder requests.
const normalizeArticleParams = params => {
  const normalized = { ...params };
  if (normalized.smartFolderId != null) normalized.persistSettings = false;
  if (Object.hasOwn(normalized, 'sort')) {
    normalized.sort = normalizeSortValueForApi(normalized.sort);
  }
  return normalized;
};

const layoutProjection = viewMode => ['headlines', 'reader', 'summarized', 'summaryBullets'].includes(viewMode)
  ? { projection: viewMode } : {};

const overlayResponse = async response => {
  if (!response) return response;
  if (Array.isArray(response.data)) response.data = await articleStateActions.overlay(response.data);
  else {
    if (response.data?.page?.articles) response.data.page.articles = await articleStateActions.overlay(response.data.page.articles);
    if (response.data?.firstPage) response.data.firstPage = await articleStateActions.overlay(response.data.firstPage);
  }
  return response;
};

export const syncArticleActions = (actions, token, accountKey) => api.post('/articles/sync-actions', { actions, accountKey }, {
  headers: { Authorization: `Bearer ${token}` }, allowOfflineSync: true, suppressGlobalError: true
});

/**
 * Fetch article IDs based on current selection
 */
export const fetchArticleIds = async params =>
  overlayResponse(await api.get('/articles', { params: { ...normalizeArticleParams(params), ...layoutProjection(params.viewMode), persistSettings: false, includeFirstPage: true } }));

// Fetches one bounded page from a stable database-native article snapshot.
export const fetchArticlePage = async (params, { pageSize, cursor = null } = {}) =>
  overlayResponse(await api.get('/articles', {
    params: {
      ...normalizeArticleParams(params),
      ...layoutProjection(params.viewMode),
      persistSettings: false,
      pagination: 'cursor',
      pageSize,
      ...(cursor ? { cursor } : {})
    }
  }));

// Counts unread arrivals using the active selection's other filters.
export const fetchNewerArticleCount = (params, snapshotMaxArticleId) =>
  api.get('/articles', {
    params: { ...normalizeArticleParams(newerUnreadSelection(params, snapshotMaxArticleId)), newerThanArticleId: snapshotMaxArticleId }
  });

// This function fetches the structured Daily Briefing for the selected period and status.
export const fetchDailyBriefing = params =>
  api.get('/articles/briefing', { params });

export const fetchArticleBodies = articleIds => api.post('/articles/details', {
  articleIds: articleIds.join(','), projection: 'body'
}, { suppressGlobalError: true });

/**
 * Fetch article details by IDs
 */
export const fetchArticleDetails = async (articleIds, sort, viewMode) =>
  overlayResponse(await api.post('/articles/details', {
    articleIds: articleIds.join(','),
    ...layoutProjection(viewMode),
    sort: normalizeSortValueForApi(sort)
  }));

// This function fetches semantic recommendations for one selected Reader article.
export const fetchArticleRecommendations = (articleId, signal) =>
  api.get(`/articles/${articleId}/recommendations`, {
    signal,
    suppressGlobalError: true
  });

// This function fetches the other articles belonging to one developing story.
export const fetchDevelopingStoryArticles = articleId =>
  api.get(`/articles/${articleId}/developing-story`, {
    suppressGlobalError: true
  });

// This function fetches same-story articles published by different feeds.
export const fetchStorySourceArticles = articleId =>
  api.get(`/articles/${articleId}/story-sources`, {
    suppressGlobalError: true
  });

// This function fetches duplicates belonging to one canonical article.
export const fetchDuplicateArticles = articleId =>
  api.get(`/articles/duplicates/${articleId}`);

export const queueArticleObservation = observation =>
  articleStateActions.queueObservation(observation, observations =>
    api.post('/articles/observations', { observations }, { suppressGlobalError: true, timeout: 30000 }));

/**
 * Mark article as seen
 */
export const markArticleSeen = (id, payload, article = { id }, automatic = false) =>
  articleStateActions.markSeen(article, payload, () =>
    api.post(`/articles/markasseen/${id}`, payload, { suppressGlobalError: true, timeout: 30000 }), automatic);

export const markArticleUnread = (id, article = { id }) =>
  articleStateActions.markUnread(article, () => api.post(`/articles/marktounread/${id}`));

export const markAsSaved = (id, update, article = { id }) =>
  articleStateActions.setSaved(article, update === 'mark', () => api.post(`/articles/mark-saved/${id}`, { update }));

export const markManyAsSaved = (articleIds, update, articles) =>
  articleStateActions.setManySaved(articleIds, articles, update === 'mark', () =>
    api.post('/articles/mark-saved', { articleIds, update }));

/**
 * Mark article as opened original
 */
export const markOpenedOriginal = (articleId) =>
  articleStateActions.openOriginal([articleId], () => api.post(`/articles/mark-opened-original/${articleId}`));

/**
 * Mark / unmark an article as opened original
 */
export const updateOpenedOriginalStatus = (articleId, update) =>
  articleStateActions.openOriginal([articleId], () => api.post(`/articles/mark-opened-original/${articleId}`, { update }));

/**
 * Mark multiple articles as opened original
 */
export const markManyOpenedOriginal = (articleIds) =>
  articleStateActions.openOriginal(articleIds, () => api.post('/articles/mark-opened-original', { articleIds }));

/**
 * Mark article as not interested
 */
export const markNotInterested = (articleId) =>
  api.post(`/articles/marknotinterested/${articleId}`);

/**
 * Mark article as a positive recommendation signal
 */
export const markMoreLikeThis = (articleId) =>
  api.post(`/articles/markmorelikethis/${articleId}`);

/**
 * Delete article
 */
export const deleteArticle = (articleId) =>
  articleStateActions.changeMembership(() => api.delete(`/articles/${articleId}`));

/**
 * Mark all matching articles as read
 */
export const markAllAsRead = (currentSelection, snapshotArticleIds) => {
  // Pinia can mutate the selection while another tab holds the account lease.
  const scope = { ...normalizeArticleParams(currentSelection), scope: 'matching' };
  if (snapshotArticleIds !== undefined) scope.snapshotArticleIds = [...snapshotArticleIds];
  return articleStateActions.online(() => api.post('/articles/markasread', scope), undefined, { bulkRead: true });
};

/**
 * Mark selected articles as read
 */
export const markArticlesAsRead = (articleIds, grouping = 'none', articles) =>
  articleStateActions.markManyRead(articleIds, articles, grouping, () =>
    api.post('/articles/markasread', { articleIds, grouping }));
