import { getCrawlSetting } from '../../../config/crawlSettings.js';
// Reads neutral HTTP body streams while retaining bounded bytes for deterministic decoding.

import { createHash } from 'node:crypto';

import { createHttpError } from './contracts.js';
import { decodeResponseBytes } from './bodyDecoding.js';
import { remainingDeadlineMs } from '../executionDeadline.js';

export const DEFAULT_FEED_RESPONSE_MAX_BYTES = 32 * 1024 * 1024;

// Resolves the shared feed and discovery response limit from configuration.
export const getFeedResponseMaxBytes = () => {
  const configured = Number.parseInt(
    getCrawlSetting('FEED_RESPONSE_MAX_BYTES') || '',
    10
  );

  return Number.isSafeInteger(configured) && configured > 0
    ? configured
    : DEFAULT_FEED_RESPONSE_MAX_BYTES;
};

// Cancels an unused neutral body without letting cancellation failure mask policy.
export const cancelResponseBody = (response, reason) => {
  try {
    void Promise.resolve(response?.body?.cancel(reason)).catch(() => {});
  } catch {
    // Cancellation remains best effort for an already discarded response.
  }
};

// Cancels an oversized body and returns the stable neutral size error.
const rejectOversizedResponse = (response, maxBytes) => {
  const error = createHttpError({
    type: 'too_large',
    message: `Response body exceeds the configured limit of ${maxBytes} bytes`
  });

  cancelResponseBody(response, error);

  return { error };
};

// Reads one neutral response once while enforcing both raw and decoded byte limits.
export const readResponseText = async (
  response,
  {
    maxBytes = getFeedResponseMaxBytes(),
    timeoutMs = null,
    deadlineAt = null,
    signal = null
  } = {}
) => {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    return {
      error: createHttpError({
        type: 'permanent_failure',
        message: 'maxBytes must be a positive safe integer'
      })
    };
  }

  const normalizedContentLength = String(
    response?.headers?.['content-length'] || ''
  ).trim();
  if (/^\d+$/.test(normalizedContentLength)) {
    const contentLength = BigInt(normalizedContentLength);
    if (contentLength > BigInt(maxBytes)) {
      return rejectOversizedResponse(response, maxBytes);
    }
  }

  if (!response?.body) {
    return {
      bytes: new Uint8Array(),
      text: '',
      charset: 'utf-8',
      charsetSource: 'default'
    };
  }

  const contentHasher = createHash('sha256');
  const byteChunks = [];
  let rawBytes = 0;
  const configuredBodyDeadlineAt = Number.isSafeInteger(timeoutMs) && timeoutMs > 0
    ? Date.now() + timeoutMs
    : null;
  const parsedOverallDeadlineAt = Number(deadlineAt);
  const overallDeadlineAt = Number.isFinite(parsedOverallDeadlineAt) &&
    parsedOverallDeadlineAt > 0
    ? parsedOverallDeadlineAt
    : null;
  const bodyDeadlineAt = configuredBodyDeadlineAt && overallDeadlineAt
    ? Math.min(configuredBodyDeadlineAt, overallDeadlineAt)
    : configuredBodyDeadlineAt || overallDeadlineAt;

  // Race the whole stream once. A stalled read must still time out, and a
  // late chunk after cancellation must never trigger another read.
  const deadline = Promise.withResolvers();
  let expired = false;
  const abortBody = () => {
    expired = true;
    deadline.resolve();
  };
  const readChunks = async () => {
    while (!expired) {
      if (bodyDeadlineAt && Date.now() >= bodyDeadlineAt) {
        expired = true;
        return;
      }
      const result = await response.body.read();
      if (expired) return;
      if (result.error?.type === 'timed_out') {
        return {
          error: createHttpError({
            type: 'timed_out',
            message: result.error.message || 'The fetch operation timed out',
            code: 'BODY_TIMEOUT'
          })
        };
      }
      if (result.error) return { error: result.error };
      if (result.done) return;

      rawBytes += result.chunk.byteLength;
      if (rawBytes > maxBytes) return rejectOversizedResponse(response, maxBytes);
      contentHasher.update(result.chunk);
      byteChunks.push(result.chunk);
    }
  };

  if (signal?.aborted) abortBody();
  else signal?.addEventListener('abort', abortBody, { once: true });
  const timeoutId = bodyDeadlineAt ? setTimeout(abortBody, remainingDeadlineMs(bodyDeadlineAt)) : null;
  try {
    const failure = await Promise.race([readChunks(), deadline.promise]);
    if (failure) return failure;
    if (expired) {
      const error = createHttpError({
        type: 'timed_out',
        message: 'The fetch operation timed out',
        code: 'BODY_TIMEOUT'
      });
      cancelResponseBody(response, error);
      return { error };
    }
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', abortBody);
  }

  const bytes = new Uint8Array(rawBytes);
  let offset = 0;
  for (const chunk of byteChunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let decoded;
  try {
    decoded = decodeResponseBytes(bytes, response.headers);
  } catch (error) {
    return {
      error: createHttpError({
        type: 'malformed',
        message: error?.message || 'Feed body encoding is invalid',
        code: error?.code || 'INVALID_FEED_ENCODING'
      })
    };
  }
  if (Buffer.byteLength(decoded.text, 'utf8') > maxBytes) {
    return rejectOversizedResponse(response, maxBytes);
  }

  return {
    bytes,
    text: decoded.text,
    charset: decoded.charset,
    charsetSource: decoded.charsetSource,
    contentHash: contentHasher.digest('hex')
  };
};

export default { cancelResponseBody, getFeedResponseMaxBytes, readResponseText };
