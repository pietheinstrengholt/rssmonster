// client/src/api/manager.js
import api, { API_BASE_URL } from './client';
import { openAuthenticatedEvents } from './authenticatedEvents.js';
import { requestCounts } from '../services/countRequests.js';

export const subscribeToOverview = token =>
  openAuthenticatedEvents(`${API_BASE_URL}/manager/overview-events`, `Bearer ${token}`);

// This function limits overview requests to the filters consumed by manager endpoints.
const overviewCountFilters = currentSelection => ({
  grouping: String(currentSelection.grouping ?? 'none'),
  includeDevelopingEvents: currentSelection.includeDevelopingEvents === true
});

/**
 * Fetch overview data with current selection
 * Backend expects POST with body
 */
export const fetchOverview = (currentSelection) =>
  api.post('/manager/overview', overviewCountFilters(currentSelection));

/**
 * Fetch overview structure only.
 */
export const fetchOverviewLite = () =>
  api.get('/manager/overview-lite');

/**
 * Fetch overview counts for current selection.
 */
export const fetchOverviewCounts = (currentSelection, account) => {
  const filters = overviewCountFilters(currentSelection);
  return requestCounts(account, filters, () => api.post('/manager/overview-counts', filters));
};

/**
 * Update category order
 */
export const updateCategoryOrder = (order) =>
  api.post('/manager/updateorder', { order });

export const updateFeedOrder = (categoryId, order) =>
  api.post('/manager/feedorder', { categoryId, order });
