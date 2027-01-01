import { normalizeSortValueForApi } from './queryValidation.js';

// Keep quoted values intact for both the visual editor and Article search.
export const tokenizeSmartFolderQuery = query => (
  String(query || '').match(/(?:[A-Za-z]+:)?"(?:\\.|[^"\\])*"|[^\s,]+/g) || []
);

function readFilters(query) {
  const filters = {};
  for (const token of tokenizeSmartFolderQuery(query)) {
    const match = token.replace(/[.,;]+$/, '').match(/^(unread|read):(true|false)$/i);
    if (match) filters[match[1].toLowerCase()] = match[2].toLowerCase() === 'true';
  }
  return filters;
}

// The Settings API requires an explicit unread:true for scroll marking.
export function hasExplicitUnreadFilter(query) {
  return readFilters(query).unread === true;
}

// Article search applies the read filter after unread when both are present.
export function smartFolderRequiresUnread(query) {
  const { read, unread } = readFilters(query);
  return read === undefined ? unread === true : !read;
}

// A full result can hide additional matches. Only the server knows when the count drops below the cap.
export function smartFolderAtLimit({ query, limitCount, ArticleCount }) {
  const limits = tokenizeSmartFolderQuery(query)
    .map(token => token.match(/^limit:(\d+)[.,;]*$/i))
    .filter(Boolean);
  return ArticleCount === (Number(limits.at(-1)?.[1]) || Number(limitCount) || 50);
}

export function smartFolderCountLabel(folder) {
  return smartFolderAtLimit(folder) ? `${folder.ArticleCount}+` : folder.ArticleCount;
}

// Resolves the same last-token-wins presentation used by article search.
export function smartFolderPresentation(query, defaultSort = 'desc') {
  const presentation = { sort: defaultSort, grouping: 'none', includeDevelopingEvents: false };
  for (const token of tokenizeSmartFolderQuery(query)) {
    const cleaned = token.replace(/[.,;]+$/, '');
    const sort = cleaned.match(/^sort:(desc|asc|topStories|recommended|quality)$/i);
    const grouping = cleaned.match(/^grouping:(none|event)$/i);
    const developing = cleaned.match(/^developing:(true|false)$/i);
    if (sort) presentation.sort = normalizeSortValueForApi(sort[1].toLowerCase());
    if (grouping) presentation.grouping = grouping[1].toLowerCase();
    if (developing) presentation.includeDevelopingEvents = developing[1].toLowerCase() === 'true';
  }
  if (presentation.includeDevelopingEvents) presentation.grouping = 'event';
  return presentation;
}

// Makes legacy folders explicit without rebuilding or discarding their search expression.
export function completeSmartFolderQuery(query, limitCount) {
  const tokens = tokenizeSmartFolderQuery(query).map(token => token.replace(/[.,;]+$/, ''));
  const presentation = smartFolderPresentation(query);
  const parts = [String(query || '').trim()];
  if (!tokens.some(token => /^sort:(desc|asc|topStories|recommended|quality)$/i.test(token))) {
    parts.push(`sort:${presentation.sort}`);
  }
  const groupingTokens = tokens.filter(token => /^grouping:(none|event)$/i.test(token));
  if (groupingTokens.at(-1)?.toLowerCase() !== `grouping:${presentation.grouping}`) {
    parts.push(`grouping:${presentation.grouping}`);
  }
  if (limitCount && !tokens.some(token => /^limit:\d+$/i.test(token))) parts.push(`limit:${limitCount}`);
  return parts.filter(Boolean).join(' ');
}

// Carries search edits out of a folder without retaining its unchanged presentation overrides.
export function detachSmartFolderQuery(query, previousQuery) {
  const previous = smartFolderPresentation(previousQuery);
  const edited = smartFolderPresentation(query);
  const presentation = {};
  const tokens = tokenizeSmartFolderQuery(query).filter(token => {
    const match = token.replace(/[.,;]+$/, '').match(/^(sort|grouping):/i);
    if (!match) return true;
    const key = match[1].toLowerCase();
    if (edited[key] === previous[key]) return false;
    presentation[key] = edited[key];
    return true;
  });
  return { search: tokens.join(' ') || null, ...presentation };
}
