const STORAGE_KEY = 'rssmonster.recentSearches';
const storageKey = account => account?.apiOrigin && account.userId != null
  ? JSON.stringify([STORAGE_KEY, account.apiOrigin, account.userId, account.accountKey]) : null;
const MAX_SEARCHES = 10;

function normalizeSearches(queries) {
  if (!Array.isArray(queries)) return [];
  return [...new Set(queries.filter(query => typeof query === 'string').map(query => query.trim()).filter(Boolean))].slice(0, MAX_SEARCHES);
}

export function getRecentSearches(account) {
  try {
    // Legacy history has no trustworthy owner.
    localStorage.removeItem(STORAGE_KEY);
    const key = storageKey(account);
    return key ? normalizeSearches(JSON.parse(localStorage.getItem(key))) : [];
  } catch {
    return [];
  }
}

export function saveRecentSearches(account, queries) {
  const normalized = normalizeSearches(queries);
  try {
    const key = storageKey(account);
    if (key) localStorage.setItem(key, JSON.stringify(normalized));
  } catch {
    // Keep search usable when browser storage is unavailable or full.
  }
  return normalized;
}
