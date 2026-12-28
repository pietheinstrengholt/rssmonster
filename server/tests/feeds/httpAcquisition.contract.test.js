import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import { withCrawlConfiguration } from '../../config/crawlSettings.js';
import { acquireHttp } from '../../services/feeds/http/acquireHttp.js';
import { buildFeedRequestAuthentication } from '../../services/feeds/http/feedRequestAuthentication.js';
import {
  FETCH_OUTCOMES,
  createConditionalHeaders,
  createHttpBodyStream,
  createHttpError,
  createHttpRequest,
  createHttpResponse,
  resolveFeedBodyTimeoutMs,
  resolveFeedConnectTimeoutMs
} from '../../services/feeds/http/contracts.js';
import {
  executeHttpRequest,
  translateTransportError
} from '../../services/feeds/http/fetchTransport.js';

// Creates a neutral response with a finite byte body for outcome tests.
const neutralResponse = ({ status = 200, body = 'feed', headers = {} } = {}) => {
  let delivered = false;
  return createHttpResponse({
    status,
    url: 'https://example.com/feed.xml',
    headers,
    body: createHttpBodyStream({
      read: async () => {
        if (delivered) return { done: true, chunk: null };
        delivered = true;
        return { done: false, chunk: new TextEncoder().encode(body) };
      },
      cancel: vi.fn()
    })
  });
};

// Creates an injected neutral transport result for acquisition classification.
const transportWith = result => vi.fn().mockResolvedValue(result);

// Creates an origin policy stub so transport retry tests isolate retry decisions.
const immediateRequestPolicy = () => ({
  acquire: vi.fn().mockResolvedValue(vi.fn())
});

// Runs one assertion with temporary feed phase timeout environment values.
const withFeedPhaseTimeouts = (connectValue, bodyValue, assertion) => {
  const previousHttp = process.env.FEED_HTTP_TIMEOUT_MS;
  const previousConnect = process.env.FEED_CONNECT_TIMEOUT_MS;
  const previousBody = process.env.FEED_BODY_TIMEOUT_MS;
  try {
    delete process.env.FEED_HTTP_TIMEOUT_MS;
    if (connectValue === undefined) delete process.env.FEED_CONNECT_TIMEOUT_MS;
    else process.env.FEED_CONNECT_TIMEOUT_MS = connectValue;
    if (bodyValue === undefined) delete process.env.FEED_BODY_TIMEOUT_MS;
    else process.env.FEED_BODY_TIMEOUT_MS = bodyValue;
    assertion();
  } finally {
    if (previousHttp === undefined) delete process.env.FEED_HTTP_TIMEOUT_MS;
    else process.env.FEED_HTTP_TIMEOUT_MS = previousHttp;
    if (previousConnect === undefined) delete process.env.FEED_CONNECT_TIMEOUT_MS;
    else process.env.FEED_CONNECT_TIMEOUT_MS = previousConnect;
    if (previousBody === undefined) delete process.env.FEED_BODY_TIMEOUT_MS;
    else process.env.FEED_BODY_TIMEOUT_MS = previousBody;
  }
};

describe('feed HTTP acquisition contract', () => {
  it.each([
    [503, '<script>document.cookie="test";window.location.reload()</script>JavaScript required to stop scrapers', true],
    [403, '<html>Verify you are human</html>', true],
    [200, '<html>Checking your browser</html>', true],
    [403, 'Forbidden', false],
    [401, 'Verify you are human', false],
    [503, 'Maintenance', false],
    [503, 'Checking your browser' + 'x'.repeat(32768), false]
  ])('inspects bounded validation challenges for HTTP %i (%#)', async (status, body, expected) => {
    const response = neutralResponse({ status, body, headers: { server: 'nginx', 'content-type': 'text/html' } });
    const outcome = await acquireHttp({ url: response.url }, {
      transport: transportWith({ response }), inspectChallenge: true
    });
    expect(Boolean(outcome.botProtection)).toBe(expected);
    if (status !== 200) expect(outcome.bodyText).toBeUndefined();
  });

  it('keeps simultaneous crawl and validation response handling separate', async () => {
    const transport = vi.fn(async () => ({
      response: neutralResponse({ status: 503, body: 'Checking your browser' })
    }));
    const request = { url: 'https://example.com/feed.xml' };
    const [crawl, validation] = await Promise.all([
      acquireHttp(request, { transport }), acquireHttp(request, { transport, inspectChallenge: true })
    ]);
    expect(crawl.botProtection).toBeUndefined();
    expect(validation.botProtection).toBe(true);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('isolates concurrent crawl timeouts while honoring explicit environments', async () => {
    const read = value => withCrawlConfiguration({
      FEED_CONNECT_TIMEOUT_MS: value, FEED_BODY_TIMEOUT_MS: value * 2
    }, async () => {
      await Promise.resolve();
      expect(resolveFeedBodyTimeoutMs({})).toBe(30000);
      return createHttpRequest({ url: 'https://example.com/feed.xml' });
    });
    expect(await Promise.all([read(111), read(222)])).toMatchObject([
      { connectTimeoutMs: 111, bodyTimeoutMs: 222 },
      { connectTimeoutMs: 222, bodyTimeoutMs: 444 }
    ]);
  });

  it('inspects browser challenges only for validation while a concurrent crawl discards the body', async () => {
    const url = 'https://publisher.example.test/feed';
    const body = 'Please enable JavaScript and cookies to continue';
    const read = vi.fn();
    const crawl = createHttpResponse({ url, status: 403, body: createHttpBodyStream({ read, cancel: vi.fn() }) });
    const transport = vi.fn()
      .mockResolvedValueOnce({ response: crawl })
      .mockResolvedValueOnce({ response: neutralResponse({ status: 403, body }) });
    const [regular, validation] = await Promise.all([
      acquireHttp({ url }, { transport }),
      acquireHttp({ url }, { transport, inspectChallenge: true })
    ]);
    expect(read).not.toHaveBeenCalled();
    expect(crawl.body.cancel).toHaveBeenCalledOnce();
    expect(regular).not.toHaveProperty('botProtection');
    expect(validation).toMatchObject({ type: 'permanent_failure', botProtection: true });
    expect(validation).not.toHaveProperty('bodyText');
  });

  it('discards an oversized challenge page once and preserves the HTTP failure', async () => {
    const response = neutralResponse({ status: 503, body: 'Verify you are human' + 'x'.repeat(16384) });
    const result = await acquireHttp({ url: response.url }, {
      inspectChallenge: true, transport: transportWith({ response })
    });
    expect(result).toMatchObject({ type: 'transient_failure', error: { status: 503 } });
    expect(result).not.toHaveProperty('botProtection');
    expect(response.body.cancel).toHaveBeenCalledOnce();
  });

  it('separates coalesced responses by credentials and keeps authorization out of outcomes', async () => {
    const url = 'https://private.example.test/partitioned';
    const authentication = password => buildFeedRequestAuthentication(url, { authenticationType: 'basic', authenticationUsername: 'test', authenticationPassword: password });
    const fetchImplementation = vi.fn(async (_url, options) => new Response(new Headers(options.headers).get('authorization') ? 'private' : 'public'));
    const transport = request => executeHttpRequest(request, fetchImplementation, { requestPolicy: immediateRequestPolicy() });
    const outcomes = await Promise.all([
      acquireHttp({ url, authentication: authentication('secret') }, { transport }),
      acquireHttp({ url, authentication: authentication('different') }, { transport }),
      acquireHttp({ url }, { transport }),
      acquireHttp({ url, authentication: authentication('secret') }, { transport })
    ]);
    expect(fetchImplementation).toHaveBeenCalledTimes(3);
    expect(outcomes.map(outcome => outcome.bodyText)).toEqual(['private', 'private', 'public', 'private']);
    expect(JSON.stringify(outcomes)).not.toContain('authorization');
    expect(JSON.stringify(outcomes)).not.toContain('dGVzdDpzZWNyZXQ=');
  });

  it('does not expose credential-bearing transport errors', async () => {
    const url = 'https://private.example.test/failure';
    const authentication = buildFeedRequestAuthentication(url, { authenticationType: 'basic', authenticationUsername: 'test', authenticationPassword: 'secret' });
    const result = await executeHttpRequest(createHttpRequest({ url, authentication, retries: 0 }),
      vi.fn().mockRejectedValue(new Error(`Rejected ${authentication.authorization} test:secret`)),
      { requestPolicy: immediateRequestPolicy() });
    expect(result.error.type).toBe('permanent_failure');
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(JSON.stringify(result)).not.toContain(authentication.authorization);
  });

  it('does not expose credential-bearing response stream errors', async () => {
    const url = 'https://private.example.test/body-failure';
    const authentication = buildFeedRequestAuthentication(url, { authenticationType: 'basic', authenticationUsername: 'test', authenticationPassword: 'secret' });
    const fetchImplementation = vi.fn(async () => new Response(new ReadableStream({
      start(controller) { controller.error(new Error(`Rejected ${authentication.authorization} test:secret`)); }
    })));
    const result = await acquireHttp({ url, authentication }, {
      transport: request => executeHttpRequest(request, fetchImplementation, { requestPolicy: immediateRequestPolicy() })
    });
    expect(result.type).toBe('permanent_failure');
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(JSON.stringify(result)).not.toContain(authentication.authorization);
  });

  it('defaults connections to ten seconds and bodies to thirty seconds', () => {
    expect(resolveFeedConnectTimeoutMs({})).toBe(10000);
    expect(resolveFeedBodyTimeoutMs({})).toBe(30000);
    withFeedPhaseTimeouts(undefined, undefined, () => {
      expect(createHttpRequest({ url: 'https://example.com/feed.xml' }))
        .toMatchObject({ connectTimeoutMs: 10000, bodyTimeoutMs: 30000 });
    });
  });

  it('ignores the retired shared HTTP timeout', () => {
    expect(resolveFeedConnectTimeoutMs({ FEED_HTTP_TIMEOUT_MS: '1234' })).toBe(10000);
    expect(resolveFeedBodyTimeoutMs({ FEED_HTTP_TIMEOUT_MS: '1234' })).toBe(30000);
  });

  it('uses valid configured feed phase timeouts', () => {
    expect(resolveFeedConnectTimeoutMs({ FEED_CONNECT_TIMEOUT_MS: '12000' }))
      .toBe(12000);
    expect(resolveFeedBodyTimeoutMs({ FEED_BODY_TIMEOUT_MS: '35000' }))
      .toBe(35000);
    withFeedPhaseTimeouts('12000', '35000', () => {
      expect(createHttpRequest({ url: 'https://example.com/feed.xml' }))
        .toMatchObject({ connectTimeoutMs: 12000, bodyTimeoutMs: 35000 });
    });
  });

  it.each(['invalid', '0', '-1', '1.5', 'Infinity', ''])(
    'falls back to phase defaults for invalid timeout value %j',
    value => {
      expect(resolveFeedConnectTimeoutMs({ FEED_CONNECT_TIMEOUT_MS: value }))
        .toBe(10000);
      expect(resolveFeedBodyTimeoutMs({ FEED_BODY_TIMEOUT_MS: value }))
        .toBe(30000);
      withFeedPhaseTimeouts(value, value, () => {
        expect(createHttpRequest({ url: 'https://example.com/feed.xml' }))
          .toMatchObject({ connectTimeoutMs: 10000, bodyTimeoutMs: 30000 });
      });
    }
  );

  it('preserves explicit phase timeout overrides', () => {
    expect(createHttpRequest({
      url: 'https://example.com/feed.xml',
      connectTimeoutMs: 2500,
      bodyTimeoutMs: 7500
    })).toMatchObject({ connectTimeoutMs: 2500, bodyTimeoutMs: 7500 });
  });

  it('defines exactly the supported closed outcome set', () => {
    expect(Object.values(FETCH_OUTCOMES)).toEqual([
      'changed',
      'unchanged',
      'not_modified',
      'rate_limited',
      'transient_failure',
      'permanent_failure',
      'malformed',
      'security_rejected',
      'too_large',
      'timed_out'
    ]);
  });

  it.each([
    [
      'both validators',
      { etag: '"feed-v2"', lastModified: 'Sun, 09 Aug 2026 11:55:00 GMT' },
      {
        'if-none-match': '"feed-v2"',
        'if-modified-since': 'Sun, 09 Aug 2026 11:55:00 GMT'
      }
    ],
    ['ETag only', { etag: 'W/"feed-v2"' }, { 'if-none-match': 'W/"feed-v2"' }],
    ['Last-Modified only', { lastModified: 'valid-date' }, {
      'if-modified-since': 'valid-date'
    }],
    ['no validators', {}, {}]
  ])('creates conditional headers with %s', (_label, feed, expected) => {
    expect(createConditionalHeaders(feed)).toEqual(expected);
  });

  it.each([
    [304, {}, 'not_modified'],
    [429, {}, 'rate_limited'],
    [429, { 'retry-after': '120' }, 'rate_limited'],
    [503, { 'retry-after': '120' }, 'rate_limited'],
    [408, {}, 'transient_failure'],
    [425, {}, 'transient_failure'],
    [500, {}, 'transient_failure'],
    [502, {}, 'transient_failure'],
    [503, {}, 'transient_failure'],
    [504, {}, 'transient_failure'],
    [404, {}, 'permanent_failure'],
    [410, {}, 'permanent_failure']
  ])('maps HTTP %i deterministically to %s', async (
    status,
    headers,
    expectedType
  ) => {
    const outcome = await acquireHttp(
      { url: 'https://example.com/feed.xml' },
      { transport: transportWith({ response: neutralResponse({ status, headers }) }) }
    );

    expect(outcome.type).toBe(expectedType);
    expect(outcome.response.headers.get).toBeUndefined();
    if (outcome.error) expect(outcome.error.status).toBe(status);
  });

  it.each([
    [304, 'not_modified'],
    [429, 'rate_limited'],
    [500, 'transient_failure'],
    [404, 'permanent_failure']
  ])('cancels the unused HTTP %i body for %s', async (status, expectedType) => {
    const cancel = vi.fn();
    const response = createHttpResponse({
      status,
      url: 'https://example.com/feed.xml',
      body: createHttpBodyStream({ read: vi.fn(), cancel })
    });

    const outcome = await acquireHttp(
      { url: `https://example.com/cancel-${status}.xml` },
      { transport: transportWith({ response }) }
    );

    expect(outcome.type).toBe(expectedType);
    expect(cancel).toHaveBeenCalledOnce();
    expect(cancel.mock.calls[0][0]).toMatchObject({ type: expectedType });
  });

  it.each([
    ['120', '2026-08-09T12:02:00.000Z'],
    ['Sun, 09 Aug 2026 12:05:00 GMT', '2026-08-09T12:05:00.000Z']
  ])('normalizes Retry-After %s on rate limits', async (header, expected) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-09T12:00:00.000Z'));
    const outcome = await acquireHttp(
      { url: 'https://example.com/feed.xml' },
      {
        transport: transportWith({
          response: neutralResponse({
            status: 429,
            headers: { 'retry-after': header }
          })
        })
      }
    );

    expect(outcome.policy.retryAfterAt.toISOString()).toBe(expected);
    expect(outcome.error.retryAfter).toBe(outcome.policy.retryAfterAt);
    vi.useRealTimers();
  });

  it('distinguishes changed and unchanged decoded bodies by neutral hash input', async () => {
    const body = 'same feed';
    const previousContentHash = createHash('sha256').update(body).digest('hex');
    const changed = await acquireHttp(
      { url: 'https://example.com/feed.xml' },
      { transport: transportWith({ response: neutralResponse({ body }) }) }
    );
    const unchanged = await acquireHttp(
      { url: 'https://example.com/feed.xml', previousContentHash },
      { transport: transportWith({ response: neutralResponse({ body }) }) }
    );

    expect(changed.type).toBe('changed');
    expect(unchanged.type).toBe('unchanged');
  });

  it('coalesces simultaneous semantically identical canonical URLs', async () => {
    let releaseTransport;
    const transport = vi.fn(() => new Promise(resolve => {
      releaseTransport = resolve;
    }));

    const first = acquireHttp(
      { url: 'https://EXAMPLE.com:443/feed.xml#first' },
      { transport }
    );
    const second = acquireHttp(
      { url: 'https://example.com/feed.xml#second' },
      { transport }
    );
    await Promise.resolve();
    expect(transport).toHaveBeenCalledOnce();

    releaseTransport({ response: neutralResponse({ body: 'shared feed' }) });
    await expect(Promise.all([first, second])).resolves.toMatchObject([
      { type: 'changed', bodyText: 'shared feed' },
      { type: 'changed', bodyText: 'shared feed' }
    ]);
  });

  it('keeps concurrent crawl response-size limits isolated', async () => {
    let release;
    const barrier = new Promise(resolve => { release = resolve; });
    const transport = vi.fn(async () => {
      await barrier;
      return { response: neutralResponse({ body: 'shared feed' }) };
    });
    const acquire = maxBytes => withCrawlConfiguration(
      { FEED_RESPONSE_MAX_BYTES: maxBytes },
      () => acquireHttp({ url: 'https://example.com/size-isolation.xml' }, { transport })
    );
    const small = acquire(3);
    const large = acquire(100);
    release();
    await expect(Promise.all([small, large])).resolves.toMatchObject([
      { type: 'too_large' },
      { type: 'changed', bodyText: 'shared feed' }
    ]);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('coalesces callers whose absolute deadlines differ slightly', async () => {
    let releaseTransport;
    const transport = vi.fn(() => new Promise(resolve => {
      releaseTransport = resolve;
    }));
    const now = Date.now();
    const first = acquireHttp({
      url: 'https://example.com/deadline-shared.xml',
      deadlineAt: now + 2000
    }, { transport });
    const second = acquireHttp({
      url: 'https://example.com/deadline-shared.xml',
      deadlineAt: now + 2050
    }, { transport });
    await Promise.resolve();

    expect(transport).toHaveBeenCalledOnce();
    releaseTransport({ response: neutralResponse({ body: 'shared deadline' }) });
    await expect(Promise.all([first, second])).resolves.toMatchObject([
      { type: 'changed' },
      { type: 'changed' }
    ]);
  });

  it.each([
    ['longer parent deadline', 5000, 5000],
    ['shorter parent deadline', 500, 500],
    ['missing parent deadline', null, 1000]
  ])('uses the %s as the hard request deadline', async (
    _label,
    parentOffsetMs,
    expectedOffsetMs
  ) => {
    vi.useFakeTimers();
    const now = new Date('2026-08-10T12:00:00.000Z');
    vi.setSystemTime(now);
    const transport = vi.fn().mockResolvedValue({
      response: neutralResponse({ body: 'deadline feed' })
    });
    const request = {
      url: `https://example.com/shared-deadline-${expectedOffsetMs}.xml`,
      connectTimeoutMs: 250,
      bodyTimeoutMs: 750,
      ...(parentOffsetMs === null
        ? {}
        : { deadlineAt: now.getTime() + parentOffsetMs })
    };

    try {
      await expect(acquireHttp(request, { transport })).resolves.toMatchObject({
        type: 'changed'
      });
      expect(transport.mock.calls[0][0].deadlineAt).toBe(
        now.getTime() + expectedOffsetMs
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts the body timeout after response headers arrive', async () => {
    vi.useFakeTimers();
    const now = new Date('2026-08-10T12:00:00.000Z');
    vi.setSystemTime(now);
    let delivered = false;
    const body = createHttpBodyStream({
      read: async () => {
        if (delivered) return { done: true, chunk: null };
        await new Promise(resolve => setTimeout(resolve, 750));
        delivered = true;
        return { done: false, chunk: new TextEncoder().encode('slow feed') };
      },
      cancel: vi.fn()
    });
    const transport = vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, 1500));
      return {
        response: createHttpResponse({
          status: 200,
          url: 'https://example.com/slow-body.xml',
          body
        })
      };
    });

    try {
      const pending = acquireHttp({
        url: 'https://example.com/slow-body.xml',
        connectTimeoutMs: 1000,
        bodyTimeoutMs: 1000,
        deadlineAt: now.getTime() + 5000
      }, { transport });

      await vi.advanceTimersByTimeAsync(3000);
      await expect(pending).resolves.toMatchObject({
        type: FETCH_OUTCOMES.CHANGED,
        bodyText: 'slow feed'
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps shared transport alive when only one coalesced caller aborts', async () => {
    const firstController = new AbortController();
    let releaseTransport;
    let sharedSignal;
    const transport = vi.fn(request => {
      sharedSignal = request.signal;
      return new Promise(resolve => { releaseTransport = resolve; });
    });
    const first = acquireHttp({
      url: 'https://example.com/independent-cancel.xml',
      signal: firstController.signal
    }, { transport });
    const second = acquireHttp({
      url: 'https://example.com/independent-cancel.xml'
    }, { transport });
    await Promise.resolve();

    firstController.abort(new Error('caller stopped'));
    await expect(first).resolves.toMatchObject({ type: 'timed_out' });
    expect(sharedSignal.aborted).toBe(false);
    expect(transport).toHaveBeenCalledOnce();

    releaseTransport({ response: neutralResponse({ body: 'surviving caller' }) });
    await expect(second).resolves.toMatchObject({
      type: 'changed',
      bodyText: 'surviving caller'
    });
  });

  it('preserves REQUEST_TIMEOUT for a timeout before a usable response', async () => {
    const outcome = await acquireHttp(
      { url: 'https://example.com/pre-response-timeout.xml' },
      {
        transport: transportWith({
          error: createHttpError({
            type: FETCH_OUTCOMES.TIMED_OUT,
            message: 'The fetch operation timed out',
            code: 'REQUEST_TIMEOUT'
          })
        })
      }
    );

    expect(outcome).toMatchObject({
      type: FETCH_OUTCOMES.TIMED_OUT,
      response: null,
      error: { code: 'REQUEST_TIMEOUT' }
    });
  });

  it('reports BODY_TIMEOUT with HTTP status after response body timeout', async () => {
    const response = createHttpResponse({
      status: 200,
      url: 'https://example.com/body-timeout.xml',
      body: createHttpBodyStream({
        read: vi.fn().mockResolvedValue({
          error: createHttpError({
            type: FETCH_OUTCOMES.TIMED_OUT,
            message: 'The fetch operation timed out',
            code: 'REQUEST_TIMEOUT'
          })
        }),
        cancel: vi.fn()
      })
    });
    const outcome = await acquireHttp(
      { url: response.url },
      { transport: transportWith({ response }) }
    );

    expect(outcome).toMatchObject({
      type: FETCH_OUTCOMES.TIMED_OUT,
      response: { status: 200 },
      error: {
        message: 'The fetch operation timed out',
        code: 'BODY_TIMEOUT'
      }
    });
  });

  it('consumes a neutral response body only once while retaining its bytes', async () => {
    const chunk = new TextEncoder().encode('single read body');
    const read = vi.fn()
      .mockResolvedValueOnce({
        done: false,
        chunk
      })
      .mockResolvedValueOnce({ done: true, chunk: null });
    const response = createHttpResponse({
      status: 200,
      url: 'https://example.com/feed.xml',
      body: createHttpBodyStream({ read, cancel: vi.fn() })
    });

    const outcome = await acquireHttp(
      { url: 'https://example.com/feed.xml' },
      { transport: transportWith({ response }) }
    );

    expect(read).toHaveBeenCalledTimes(2);
    chunk.fill(0);
    expect(outcome.bodyText).toBe('single read body');
    expect(outcome.bodyContent).toMatchObject({
      text: 'single read body',
      charset: 'utf-8',
      charsetSource: 'default'
    });
    expect(outcome.bodyContent.bytes).toEqual(
      new TextEncoder().encode('single read body')
    );
  });

  it('classifies unsupported declared charsets as malformed outcomes', async () => {
    const outcome = await acquireHttp(
      { url: 'https://example.com/feed.xml' },
      {
        transport: transportWith({
          response: neutralResponse({
            body: '<?xml version="1.0"?><rss></rss>',
            headers: {
              'content-type': 'application/rss+xml; charset=koi8-r'
            }
          })
        })
      }
    );

    expect(outcome).toMatchObject({
      type: 'malformed',
      error: { message: 'Unsupported feed charset: koi8-r' }
    });
  });

  it.each([
    ['malformed', 'malformed'],
    ['security_rejected', 'security_rejected'],
    ['too_large', 'too_large'],
    ['timed_out', 'timed_out']
  ])('preserves neutral %s transport errors as outcomes', async (
    errorType,
    expectedType
  ) => {
    const error = createHttpError({ type: errorType, message: errorType });
    const outcome = await acquireHttp(
      { url: 'https://example.com/feed.xml' },
      { transport: transportWith({ error }) }
    );

    expect(outcome.type).toBe(expectedType);
    expect(outcome.error).toBe(error);
  });
});

describe('Fetch transport exception translation', () => {
  it.each([
    [Object.assign(new Error('wrapped'), { cause: { code: 'SSRF_BLOCKED' } }), 'security_rejected'],
    [Object.assign(new Error('deadline'), { name: 'TimeoutError' }), 'timed_out'],
    [Object.assign(new Error('aborted'), { name: 'AbortError' }), 'timed_out'],
    [Object.assign(new Error('socket timeout'), { code: 'ETIMEDOUT' }), 'timed_out'],
    [new TypeError('fetch failed'), 'transient_failure'],
    [Object.assign(new Error('reset'), { code: 'ECONNRESET' }), 'transient_failure'],
    [new Error('unsupported client failure'), 'permanent_failure']
  ])('translates client exception %# deterministically', (error, expectedType) => {
    const translated = translateTransportError(error);

    expect(translated.type).toBe(expectedType);
    expect(translated).not.toHaveProperty('cause');
  });

  it('translates redirect limits into a stable neutral crawl code', () => {
    const translated = translateTransportError(
      Object.assign(new Error('too many redirects'), {
        code: 'REDIRECT_LIMIT_EXCEEDED'
      })
    );

    expect(translated).toMatchObject({
      type: 'permanent_failure',
      code: 'REDIRECT_LOOP'
    });
  });

  it.each([
    ['ENOTFOUND', 'DNS_ERROR'],
    ['EAI_AGAIN', 'DNS_ERROR'],
    ['ECONNRESET', 'CONNECTION_RESET'],
    ['ECONNREFUSED', 'CONNECTION_REFUSED'],
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'TLS_ERROR']
  ])('normalizes %s into %s', (clientCode, expectedCode) => {
    const translated = translateTransportError(
      Object.assign(new Error('connection failed'), { code: clientCode })
    );

    expect(translated.code).toBe(expectedCode);
  });

  it('classifies the guarded connector deadline as a connection timeout', () => {
    const translated = translateTransportError(Object.assign(
      new Error('connection timed out'),
      { code: 'UND_ERR_CONNECT_TIMEOUT' }
    ));

    expect(translated).toMatchObject({
      type: FETCH_OUTCOMES.TIMED_OUT,
      code: 'CONNECT_TIMEOUT'
    });
  });

  it('returns translated errors instead of throwing client exceptions', async () => {
    const clientError = new TypeError('fetch failed');
    const result = await executeHttpRequest(
      createHttpRequest({
        url: 'https://example.com/feed.xml',
        retries: 0,
        bodyTimeoutMs: 1000
      }),
      vi.fn().mockRejectedValue(clientError)
    );

    expect(result).toEqual({
      error: {
        type: 'transient_failure',
        message: 'fetch failed',
        status: null,
        retryAfter: null,
        code: 'NETWORK_ERROR'
      },
      attempts: 1
    });
    expect(result.error).not.toBe(clientError);
  });

  it('reports the total transport attempts after retry exhaustion', async () => {
    const result = await executeHttpRequest(
      createHttpRequest({
        url: 'https://example.com/feed.xml',
        retries: 1,
        bodyTimeoutMs: 2000
      }),
      vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    );

    expect(result).toMatchObject({
      attempts: 2,
      error: { type: 'transient_failure', code: 'NETWORK_ERROR' }
    });
  });

  it('allows the first attempt to use more than half of a ten-second deadline', async () => {
    vi.useFakeTimers();
    try {
      const fetchImplementation = vi.fn(() => new Promise(resolve => {
        setTimeout(() => resolve(new Response('feed', { status: 200 })), 6000);
      }));
      const pendingResult = executeHttpRequest(
        createHttpRequest({
          url: 'https://example.com/slow-success.xml',
          retries: 1,
          bodyTimeoutMs: 10000
        }),
        fetchImplementation,
        { requestPolicy: immediateRequestPolicy() }
      );

      await vi.advanceTimersByTimeAsync(6000);
      await expect(pendingResult).resolves.toMatchObject({
        attempts: 1,
        response: { status: 200 }
      });
      expect(fetchImplementation).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [
      'request timeout',
      Object.assign(new Error('deadline'), { name: 'TimeoutError' })
    ],
    [
      'connection reset',
      Object.assign(new Error('reset'), { code: 'ECONNRESET' })
    ],
    [
      'temporary DNS failure',
      Object.assign(new Error('try DNS again'), { code: 'EAI_AGAIN' })
    ]
  ])('retries one eligible %s and reports both attempts', async (
    _label,
    firstError
  ) => {
    const fetchImplementation = vi.fn()
      .mockRejectedValueOnce(firstError)
      .mockResolvedValueOnce(new Response('feed', { status: 200 }));
    const result = await executeHttpRequest(
      createHttpRequest({
        url: 'https://example.com/retry-success.xml',
        retries: 1,
        bodyTimeoutMs: 2000
      }),
      fetchImplementation,
      { requestPolicy: immediateRequestPolicy() }
    );

    expect(result).toMatchObject({
      attempts: 2,
      response: { status: 200 }
    });
    expect(fetchImplementation).toHaveBeenCalledTimes(2);
  });

  it('does not retry a timeout after the parent deadline is exhausted', async () => {
    const deadlineAt = Date.now() + 100;
    const timeoutError = Object.assign(new Error('deadline'), {
      name: 'TimeoutError'
    });
    const fetchImplementation = vi.fn().mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 120));
      throw timeoutError;
    });

    const result = await executeHttpRequest(
      createHttpRequest({
        url: 'https://example.com/no-retry-budget.xml',
        retries: 1,
        bodyTimeoutMs: 10000,
        deadlineAt
      }),
      fetchImplementation,
      {
        requestPolicy: immediateRequestPolicy()
      }
    );

    expect(result).toMatchObject({
      attempts: 1,
      error: { type: FETCH_OUTCOMES.TIMED_OUT }
    });
    expect(fetchImplementation).toHaveBeenCalledOnce();
  });

  it('does not retry after the parent signal is aborted', async () => {
    const parentController = new AbortController();
    const fetchImplementation = vi.fn().mockRejectedValue(
      Object.assign(new Error('reset'), { code: 'ECONNRESET' })
    );
    const pendingResult = executeHttpRequest(
      createHttpRequest({
        url: 'https://example.com/parent-abort.xml',
        retries: 1,
        bodyTimeoutMs: 2000,
        signal: parentController.signal
      }),
      fetchImplementation,
      { requestPolicy: immediateRequestPolicy() }
    );
    setTimeout(() => parentController.abort(), 10);
    const result = await pendingResult;

    expect(result).toMatchObject({
      attempts: 1,
      error: { type: 'transient_failure' }
    });
    expect(fetchImplementation).toHaveBeenCalledOnce();
  });

  it.each([
    ['redirect loop', Object.assign(new Error('redirects'), { code: 'REDIRECT_LIMIT_EXCEEDED' })],
    ['security rejection', Object.assign(new Error('blocked'), { code: 'SSRF_BLOCKED' })],
    ['malformed URL', Object.assign(new Error('URL is invalid'), { code: 'SSRF_BLOCKED' })],
    ['missing DNS name', Object.assign(new Error('missing host'), { code: 'ENOTFOUND' })],
    ['connection refused', Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })],
    ['TLS failure', Object.assign(new Error('certificate failed'), { code: 'ERR_TLS_CERT' })]
  ])('does not retry %s failures', async (_label, error) => {
    const fetchImplementation = vi.fn().mockRejectedValue(error);
    const result = await executeHttpRequest(
      createHttpRequest({
        url: 'https://example.com/non-retryable.xml',
        retries: 1,
        bodyTimeoutMs: 1000
      }),
      fetchImplementation,
      { requestPolicy: immediateRequestPolicy() }
    );

    expect(result.attempts).toBe(1);
    expect(fetchImplementation).toHaveBeenCalledOnce();
  });

  it('keeps all timeout attempts within the absolute parent deadline', async () => {
    const startedAt = Date.now();
    const deadlineAt = startedAt + 120;
    const fetchImplementation = vi.fn((_url, { signal }) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      })
    );
    const result = await executeHttpRequest(
      createHttpRequest({
        url: 'https://example.com/absolute-deadline.xml',
        retries: 1,
        bodyTimeoutMs: 1000,
        deadlineAt
      }),
      fetchImplementation,
      { requestPolicy: immediateRequestPolicy() }
    );

    expect(result).toMatchObject({
      attempts: 1,
      error: { type: FETCH_OUTCOMES.TIMED_OUT }
    });
    expect(fetchImplementation).toHaveBeenCalledOnce();
    expect(Date.now()).toBeLessThan(deadlineAt + 100);
  });
});
