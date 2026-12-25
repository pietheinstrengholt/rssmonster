import { fetchArticleDetails } from '../../../api/articles.js';

export class MissingArticleDetailsError extends Error {}

export function emptyCollection() {
  return {
    distance: 0,
    articles: [],
    // container is retained as the ordered set of loaded collection IDs only.
    container: [],
    totalCount: 0,
    hasMore: false,
    nextCursor: null,
    cursorPageSize: null,
    paginationError: null,
    retryContinuation: false,
    snapshotMaxArticleId: null,
    loadedSelection: null,
    usesCursorPagination: false,
    legacyItemIds: [],
    currentViewSourceCount: null,
    oldestPublishedAt: null
  };
}

export const finiteCount = (value, fallback = 0) => {
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? count : fallback;
};

const uniquePage = (itemIds = [], articles = [], existingIds = []) => {
  const existing = new Set(existingIds.map(id => String(id)));
  const articleMap = new Map(articles.map(article => [String(article.id), article]));
  const ids = [];
  const pageArticles = [];
  for (const id of itemIds) {
    const key = String(id);
    if (existing.has(key)) continue;
    const article = articleMap.get(key);
    if (!article) throw new MissingArticleDetailsError('Missing article details for a requested ID.');
    existing.add(key);
    ids.push(id);
    pageArticles.push(article);
  }
  return { ids, articles: pageArticles };
};

// Only collection IDs participate in pagination. Reader recommendations can
// coexist with a regular result, while other supplemental rows yield to it.
export function cursorCollection(data, current) {
  const { page } = data;
  if (!Array.isArray(page?.itemIds) || !Array.isArray(page.articles)
    || typeof page.hasMore !== 'boolean' || (page.hasMore && !page.nextCursor)) {
    throw new Error('Incomplete article page.');
  }
  const incoming = uniquePage(page.itemIds, page.articles, current?.container);
  const container = current ? [...current.container, ...incoming.ids] : incoming.ids;
  let articles = incoming.articles;
  if (current) {
    const ids = new Set(incoming.ids.map(String));
    const retained = current.articles.filter(article => article.readerRecommendationInd || !ids.has(String(article.id)));
    articles = [...retained, ...articles];
  }
  return {
    container,
    articles,
    distance: container.length,
    totalCount: finiteCount(data.totalCount, container.length),
    currentViewSourceCount: Number.isFinite(Number(data.sourceCount)) ? Number(data.sourceCount) : null,
    ...(!current && { oldestPublishedAt: data.oldestPublishedAt ?? null, legacyItemIds: [] }),
    hasMore: page.hasMore,
    nextCursor: page.hasMore ? page.nextCursor : null,
    paginationError: null,
    snapshotMaxArticleId: finiteCount(data.snapshot?.snapshotMaxArticleId),
    usesCursorPagination: true
  };
}

export function appendLegacyPage({ articles, container, distance, legacyItemIds }, ids, details) {
  const unique = uniquePage(ids, details, articles.map(article => article.id));
  const next = distance + ids.length;
  return {
    distance: next,
    container: [...container, ...unique.ids],
    articles: [...articles, ...unique.articles],
    hasMore: next < legacyItemIds.length,
    paginationError: null
  };
}

export const prepareLegacyCollection = async (data, fetchCount, sort) => {
  if (!Array.isArray(data.itemIds)) throw new Error('Missing article IDs.');
  const ids = [...new Map(data.itemIds.map(id => [String(id), id])).values()];
  let articles = Array.isArray(data.firstPage) ? data.firstPage : null;
  if (ids.length > 0 && (!articles || articles.length === 0)) {
    const detailResponse = await fetchArticleDetails(ids.slice(0, fetchCount), sort);
    articles = detailResponse.data || [];
  }
  const loaded = uniquePage(ids.slice(0, fetchCount), articles || []);
  const distance = Math.min(ids.length, fetchCount);
  return {
    container: loaded.ids,
    articles: loaded.articles,
    distance,
    totalCount: ids.length,
    currentViewSourceCount: Number.isFinite(Number(data.sourceCount)) ? Number(data.sourceCount) : null,
    oldestPublishedAt: data.oldestPublishedAt ?? null,
    hasMore: distance < ids.length,
    legacyItemIds: ids,
    nextCursor: null,
    cursorPageSize: null,
    snapshotMaxArticleId: data.snapshot?.snapshotMaxArticleId == null
      ? null
      : finiteCount(data.snapshot.snapshotMaxArticleId, null),
    usesCursorPagination: false
  };
};
