import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { FETCH_OUTCOMES } from './http/contracts.js';
import { getJwtSecret } from '../../config/auth.js';

const audience = 'rssmonster-manual-subscription';

// Bind the short-lived permission to the exact validation input without putting
// a private URL or Basic credentials in the readable JWT payload.
const signingKey = (userId, url, authentication) => createHmac('sha256', getJwtSecret())
  .update(JSON.stringify([audience, userId, url, authentication?.authorization ?? null]))
  .digest();

const issueManualSubscriptionToken = (userId, url, authentication, retryAfter) =>
  jwt.sign({ retryAfter }, signingKey(userId, url, authentication), {
    algorithm: 'HS256', audience, expiresIn: '10m'
  });

export const verifyManualSubscriptionToken = (token, userId, url, authentication) => {
  try {
    return jwt.verify(token, signingKey(userId, url, authentication), { algorithms: ['HS256'], audience });
  } catch {
    return null;
  }
};

const publisherMessages = {
  401: 'The publisher requires authentication.',
  403: 'The publisher denied access.',
  404: 'The feed was not found.',
  410: 'The feed is no longer available.',
  429: 'The publisher is limiting requests.'
};

const validationMessage = (classification, status) => {
  if (classification === 'bot_challenge') return 'The publisher requires a browser verification step.';
  if (classification === FETCH_OUTCOMES.TIMED_OUT) return 'The publisher did not respond in time.';
  if (classification === FETCH_OUTCOMES.SECURITY_REJECTED) return 'The feed URL was blocked for safety.';
  if (publisherMessages[status]) return publisherMessages[status];
  if (classification === FETCH_OUTCOMES.TRANSIENT_FAILURE || classification === FETCH_OUTCOMES.RATE_LIMITED) {
    return 'The publisher is temporarily unavailable.';
  }
  return 'Could not retrieve the feed.';
};

export const describeValidationFailure = (primary, userId, url, authentication) => {
  const upstreamStatus = primary.response?.status ?? null;
  const classification = primary.botProtection ? 'bot_challenge' : primary.type;
  const retryAfter = primary.error?.retryAfter ?? null;
  const transportCode = upstreamStatus === null ? primary.error?.code : undefined;
  const details = { upstreamStatus, classification, attempts: primary.attempts, retryAfter, transportCode };
  // Fetch can also classify certificate failures as transient. Keep those excluded.
  const temporaryConnectionFailure = primary.type === FETCH_OUTCOMES.TRANSIENT_FAILURE &&
    ['CONNECTION_RESET', 'CONNECTION_REFUSED', 'DNS_ERROR', 'NETWORK_ERROR'].includes(transportCode);
  const eligible = temporaryConnectionFailure || primary.type === FETCH_OUTCOMES.TIMED_OUT || primary.botProtection ||
    [408, 429, 500, 502, 503, 504].includes(upstreamStatus);
  if (eligible && userId) {
    details.manualSubscriptionToken = issueManualSubscriptionToken(userId, url, authentication, retryAfter);
  }
  const message = validationMessage(classification, upstreamStatus);
  return { message: upstreamStatus ? `${message} (HTTP ${upstreamStatus})` : message, details };
};
