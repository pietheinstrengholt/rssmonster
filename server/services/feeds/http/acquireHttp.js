// Classifies neutral HTTP responses into the closed feed-fetch outcome set.

import {
  FETCH_OUTCOMES,
  createHttpBodyContent,
  createHttpError,
  createFetchOutcome,
  createHttpRequest
} from './contracts.js';
import { executeHttpRequest } from './fetchTransport.js';
import { cancelResponseBody, getFeedResponseMaxBytes, readResponseText } from './responseBody.js';
import { parseResponsePolicy } from './responsePolicy.js';
import {
  canonicalizeRequestUrl,
  requestCoalescer
} from './requestCoordination.js';
import { resolveDeadlineAt } from '../executionDeadline.js';
import { feedAuthenticationIdentity } from './feedRequestAuthentication.js';

const TRANSIENT_HTTP_STATUSES = new Set([408, 425, 500, 502, 503, 504]);
const CHALLENGE_MAX_BYTES = 32 * 1024;

const isBotChallenge = (text = '') =>
  /verify (?:that )?you(?: are|'re) (?:a )?human|checking your browser|captcha-delivery\.com|\/cdn-cgi\/challenge-platform\//i.test(text)
  || (/document\.cookie\s*=/i.test(text) && /location\.reload\s*\(/i.test(text)
    && /bots?|scrapers?|automated requests/i.test(text));

// Creates a failure outcome from a neutral transport error.
const outcomeFromError = (
  request,
  error,
  response,
  policy = undefined,
  attempts = 1
) => createFetchOutcome(
  error.type,
  { request, response, policy, error, attempts }
);

// Builds a coalescing key without merging requests with different validators.
const requestIdentity = (request, inspectChallenge) => JSON.stringify({
  inspectChallenge,
  url: canonicalizeRequestUrl(request.url),
  headers: request.headers,
  authentication: feedAuthenticationIdentity(request.authentication),
  previousContentHash: request.previousContentHash,
  retries: request.retries,
  connectTimeoutMs: request.connectTimeoutMs,
  bodyTimeoutMs: request.bodyTimeoutMs,
  responseMaxBytes: getFeedResponseMaxBytes()
});

// Cancels a policy-discarded body without exposing transport-specific behavior.
const cancelDiscardedBody = (response, type) => cancelResponseBody(
  response,
  createHttpError({
    type,
    message: `The HTTP ${response.status} response body is not consumed`
  })
);

// Acquires one already-normalized request and returns one neutral outcome.
const acquireRequest = async (request, transport, inspectChallenge) => {
  const transportResult = await transport(request);
  if (transportResult.error) {
    return outcomeFromError(
      request,
      transportResult.error,
      null,
      undefined,
      transportResult.attempts
    );
  }

  const { response } = transportResult;
  const attempts = transportResult.attempts ?? 1;
  const policy = parseResponsePolicy(response.headers);

  if (response.status === 304) {
    cancelDiscardedBody(response, FETCH_OUTCOMES.NOT_MODIFIED);
    return createFetchOutcome(FETCH_OUTCOMES.NOT_MODIFIED, {
      request,
      response,
      policy,
      attempts
    });
  }

  if (
    response.status === 429 ||
    (response.status === 503 && policy.retryAfterAt)
  ) {
    cancelDiscardedBody(response, FETCH_OUTCOMES.RATE_LIMITED);
    return createFetchOutcome(FETCH_OUTCOMES.RATE_LIMITED, {
      request,
      response,
      policy,
      attempts,
      error: {
        type: FETCH_OUTCOMES.RATE_LIMITED,
        message: `Server rate limited the request (HTTP ${response.status})`,
        status: response.status,
        retryAfter: policy.retryAfterAt
      }
    });
  }

  if (response.status < 200 || response.status >= 300) {
    const type = TRANSIENT_HTTP_STATUSES.has(response.status)
      ? FETCH_OUTCOMES.TRANSIENT_FAILURE : FETCH_OUTCOMES.PERMANENT_FAILURE;
    let botProtection = false;
    // Only direct validation inspects small challenge pages. Never retain their contents.
    if (inspectChallenge && (response.status === 403 || type === FETCH_OUTCOMES.TRANSIENT_FAILURE)) {
      const { text } = await readResponseText(response, {
        maxBytes: Math.min(CHALLENGE_MAX_BYTES, getFeedResponseMaxBytes()),
        timeoutMs: Math.min(1000, request.bodyTimeoutMs),
        deadlineAt: request.deadlineAt,
        signal: request.signal
      });
      botProtection = isBotChallenge(text);
    } else {
      cancelDiscardedBody(response, type);
    }
    return createFetchOutcome(type, {
      ...(botProtection ? { botProtection } : {}),
      request,
      response,
      policy,
      attempts,
      error: {
        type,
        message: request.authentication && response.status === 401
          ? 'Authentication failed. Check the username and password.'
          : request.authentication && response.status === 403
            ? 'Access to this feed was denied.'
            : `Server returned HTTP ${response.status}`,
        status: response.status,
        retryAfter: policy.retryAfterAt
      }
    });
  }

  const bodyResult = await readResponseText(response, {
    timeoutMs: request.bodyTimeoutMs,
    deadlineAt: request.deadlineAt,
    signal: request.signal
  });
  if (bodyResult.error) {
    return outcomeFromError(request, bodyResult.error, response, policy, attempts);
  }

  const bodyHash = bodyResult.contentHash;
  // The reader already copied transport chunks into a private, exact-size array.
  const bodyContent = createHttpBodyContent(bodyResult, { copyBytes: false });
  const type = request.previousContentHash === bodyHash
    ? FETCH_OUTCOMES.UNCHANGED
    : FETCH_OUTCOMES.CHANGED;

  return createFetchOutcome(type, {
    ...(inspectChallenge && /text\/html/i.test(response.headers['content-type'])
      && isBotChallenge(bodyResult.text.slice(0, CHALLENGE_MAX_BYTES)) ? { botProtection: true } : {}),
    request,
    response,
    policy,
    attempts,
    bodyContent,
    bodyText: bodyResult.text,
    bodyHash
  });
};

// Acquires one HTTP resource while sharing semantically identical in-flight work.
export const acquireHttp = async (
  requestInput,
  { transport = executeHttpRequest, inspectChallenge = false } = {}
) => {
  const request = createHttpRequest(requestInput);
  const callerDeadlineAt = resolveDeadlineAt(
    request.deadlineAt,
    request.connectTimeoutMs + request.bodyTimeoutMs
  );
  try {
    const sharedOutcome = await requestCoalescer.run(
      requestIdentity(request, inspectChallenge),
      sharedSignal => {
        const sharedRequest = createHttpRequest({
          ...request,
          deadlineAt: callerDeadlineAt,
          signal: sharedSignal
        });
        return acquireRequest(sharedRequest, transport, inspectChallenge);
      },
      {
        deadlineAt: callerDeadlineAt,
        signal: request.signal
      }
    );
    const { type, ...details } = sharedOutcome;
    return createFetchOutcome(type, { ...details, request });
  } catch (error) {
    return outcomeFromError(request, createHttpError({
      type: FETCH_OUTCOMES.TIMED_OUT,
      message: error?.message || 'The fetch operation timed out',
      code: 'REQUEST_TIMEOUT'
    }), null);
  }
};

export default { acquireHttp };
