import { openAuthenticatedEvents } from './authenticatedEvents.js';
import { API_BASE_URL } from './client.js';

export const FEED_REFRESH_EVENT_TYPES = Object.freeze([
  'refresh_started',
  'feed_started',
  'feed_parsed',
  'articles_inserted_updated',
  'feed_error',
  'feed_completed',
  'done',
  'error',
  'progress'
]);

// Parses one named refresh event without applying application state.
export function parseFeedRefreshEvent(event) {
  return {
    type: event.type,
    payload: JSON.parse(event.data || '{}')
  };
}

// Opens an authenticated SSE-compatible stream for one feed-refresh job.
export function openFeedRefreshEvents(jobId) {
  return openAuthenticatedEvents(`${API_BASE_URL}/feeds/refresh/${encodeURIComponent(jobId)}/events`);
}
