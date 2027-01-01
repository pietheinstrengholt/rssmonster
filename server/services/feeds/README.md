# Feed processing

This directory owns RSSMonster's feed subscription, discovery, HTTP acquisition,
parsing, identity, reconciliation, and refresh-scheduling behavior. It turns an
untrusted HTTP(S) URL into a bounded, canonical feed result and records a
deterministic next action.

The design was informed by and replicates much of the operational work studied
in [CommaFeed](https://github.com/Athou/commafeed), especially conditional HTTP
requests, publisher-aware retry decisions, and empirical activity-based refresh
scheduling. RSSMonster adapts those ideas to its own data model, subscription
flows, security requirements, and concurrency model rather than treating
CommaFeed's exact behavior as a compatibility contract.

## Design goals

Feed authentication settings are stored separately from subscription URLs. The
management API accepts `authenticationType: null` or `basic`; Basic requires a
username and password when adding a feed. On edit, an empty or omitted password
retains the existing password, and selecting None clears both credentials.
Passwords use the shared `secretEncryption.js` abstraction and `ENCRYPTION_KEY`
when assigned to the Feed model. Normal queries and JSON responses exclude the
password; credential writes disable SQL logging. Validation and creation pass
credentials through `http/feedRequestAuthentication.js`; acquisition loads and
decrypts the saved secret only at the retrieval boundary. The shared Fetch
transport applies Basic authentication to the configured origin, including
same-origin discovery and publisher-self checks. Authorization is stripped on
cross-origin redirects and is never restored within that redirect chain. An
authenticated subscription cannot automatically promote a different-origin URL:
the owner must explicitly update it so a later crawl cannot leak credentials.
Request coalescing separates different credentials, and fetch outcomes omit the
authentication context. Authentication failures use safe 401/403 diagnostics;
the validation API returns these as 422 responses without expiring the user's
RSSMonster session. Validation of an owned existing feed can include `feedId`;
an empty password retains and uses the saved secret without modifying it.
Changing credentials resets endpoint validators and fetch failure state, using
the same lease invalidation and rescheduling path as an explicit URL change.

Feed processing must remain:

- respectful of publisher cache and rate-limit instructions;
- safe when handling attacker-controlled URLs, redirects, headers, and bodies;
- bounded in response size, parser memory, and total execution time;
- resilient to temporary network and publisher failures;
- efficient when content has not changed;
- deterministic about retry and refresh scheduling;
- safe under concurrent crawl workers; and
- independent of any particular HTTP-client library outside the transport
  adapter.

## End-to-end flow

```text
Subscription or scheduled crawl
        |
        v
Normalize URL and resolve known aliases
        |
        v
Claim feed lease and establish execution deadline
        |
        v
Discover endpoint and acquire HTTP response
        |
        +--> SSRF validation for every request and redirect
        +--> per-origin concurrency and spacing
        +--> conditional request validators
        +--> bounded, single-pass body read
        |
        v
Parse in an isolated worker and normalize to RSSMonster fields
        |
        v
Verify redirects, publisher self URL, and recovery evidence
        |
        v
Reconcile aliases or duplicate feed records transactionally
        |
        v
Persist articles and durable fetch state
        |
        v
Calculate nextFetchAt and release the owned lease
```

The fetch layer reports a closed outcome contract instead of throwing
transport-specific errors through the crawler. Outcomes are `changed`,
`unchanged`, `not_modified`, `rate_limited`, `transient_failure`,
`permanent_failure`, `malformed`, `security_rejected`, `too_large`, and
`timed_out`.

During direct Feed validation, RSSMonster checks the primary
response for bot protection. It can inspect up to 16 KiB of a 403 or transient
HTTP error page for up to one second within the existing request deadline.
Validation never executes publisher scripts. Ordinary crawls still discard
error bodies and respect rate limits.

The Add Feed dialog offers **Add feed anyway** only with a ten-minute
`manualSubscriptionToken` bound to the user, normalized URL and credentials.
A detected challenge, server-side timeout, transient connection failure without
an HTTP response (DNS, reset, refusal or network error), or HTTP
408/429/500/502/503/504 can grant permission. TLS and security failures
remain ineligible. Authentication denials take precedence. A client-side
timeout without a server response requires another validation attempt.
Manual creation verifies the token, skips rediscovery and retains URL,
ownership and transactional duplicate checks. A publisher retry deadline
delays the first fetch. Subsequent crawls use the usual scheduling and recovery
rules. Validation logs include classification, upstream status when available
and elapsed milliseconds without the full URL, credentials or response body.

## Main components

| Component | Responsibility |
| --- | --- |
| `feedManagement.js` | Shared subscription creation, update, removal, category ownership, and duplicate checks. |
| `feedAcquisition.js` | Orchestrates discovery, download, parsing, recovery diagnostics, and neutral outcomes. |
| `discoverRssLink.js` | Resolves direct feeds, HTTP redirects, HTML alternates, publisher self links, known service patterns, and conservative fallback candidates. |
| `http/contracts.js` | HTTP-client-independent requests, responses, body streams, errors, redirects, and fetch outcomes. |
| `http/fetchTransport.js` | The native Fetch/Undici adapter. No other feed policy should depend on Fetch API response shapes. |
| `http/acquireHttp.js` | Classifies neutral responses, reads accepted bodies, compares content hashes, and cancels discarded bodies. |
| `http/requestCoordination.js` | Per-origin concurrency/spacing and coalescing of identical in-flight requests. |
| `http/responsePolicy.js` | Parses and bounds cache validators, freshness, and `Retry-After`. |
| `http/responseBody.js` | Performs a deadline-aware, size-limited, single-pass body read and hashing. |
| `feedsmith/` | Isolated parsing and immediate conversion to RSSMonster's canonical feed contract. |
| `feedClaims.js` | Transactional due-feed claims, lease renewal, ownership checks, and owner-only completion. |
| `executionDeadline.js` | Shared cancellation, deadline, and lease-ownership checks across nested operations. |
| `feedFetchState.js` | Durable state transitions for attempts, successes, failures, validators, and content hashes. |
| `feedScheduling.js` | Adaptive refresh intervals, backoff classification, publisher constraints, and stable jitter. |
| `feedUrlAliases.js` | User-scoped historical URL identity and safe URL promotion. |
| `feedSelfIdentity.js` | Validation and persistence of publisher-declared feed identity. |
| `feedReconciliation.js` | Transactional convergence of duplicate feed records, articles, subscriptions, and aliases. |
| `crawlResult.js` | Stable crawl result construction and reporting. |
| `feedLogging.js` | Feed diagnostics with sensitive URL values redacted. |

## Feed state, Feed overview health, and Feed crawl result

Use these distinct terms when describing subscription condition and diagnostics:

- **Feed state** is persisted `Feed.status`: `active`, `error`, or `disabled`.
- **Feed overview health** is derived by `feedOverviewHealth.js`: `NEW`, `HEALTHY`,
  `RECOVERED`, `DEGRADED`, `FAILING`, or `DISABLED`. It combines current state and
  recent reliability, and remains separate from FeedTrust.
- **Feed crawl result** is one final `FeedCrawlResult.status` within a crawl run:
  `SUCCESS`, `RECOVERED`, or `FAILED`. Recovery describes that attempt, while overview
  health summarizes the source's current condition.

API field names and enum values remain unchanged. Fetch outcomes describe the
acquisition layer and are separate from these three contracts.

## HTTP caching and unchanged feeds

Accepted `ETag` and `Last-Modified` validators are stored on the feed and sent as
`If-None-Match` and `If-Modified-Since` on later requests. A `304 Not Modified`
response is successful and does not download or parse a new feed body.

For `200` responses, RSSMonster hashes the raw bounded response bytes. If the
hash matches the last accepted body, the result is `unchanged`, which avoids
unnecessary article processing even when a publisher does not implement
conditional requests correctly.

`Cache-Control`, `Date`, `Age`, and `Expires` are converted into a bounded
`cacheFreshUntil`. `no-cache` and `no-store` prevent future freshness from being
assumed. Publisher freshness is a lower bound on the next request: adaptive
scheduling may choose a later time, but not an earlier one. Persisted freshness
is capped by `FEED_CACHE_FRESHNESS_MAX_MS` (24 hours by default).

During crawls, bodies for `304`, rate-limited, transient, and permanent responses are cancelled
without being consumed. This releases network resources and the associated
origin permit promptly.

## Rate limits, retries, and deterministic scheduling

`Retry-After` supports both delta seconds and strict HTTP-date forms. It is
honored for `429` and for `503` when present, and is capped by
`FEED_RETRY_AFTER_MAX_MS` (seven days by default).

The next fetch time is the latest applicable constraint:

```text
max(adaptive or manual interval, cacheFreshUntil, retryAfterAt, failure backoff)
    + deterministic per-feed jitter
```

Stable jitter spreads publisher load by at most one minute without making tests
or repeated calculations random. A user-configured positive interval overrides
the adaptive base interval. An interval of zero disables scheduled refreshes and
stores no `nextFetchAt`.

Retry classification is explicit:

- successful outcomes reset failure state;
- transient failures use exponential backoff starting at five minutes and
  capped at four hours;
- `404` and `410` wait 24 hours;
- other permanent failures and oversized responses wait 12 hours;
- malformed feeds wait 6 hours multiplied by the failure count and are
  moved to daily recovery checks after three consecutive malformed results; and
- security rejections are quarantined immediately and are not automatically
  retried.

The crawler records attempt time separately from successful and changed times,
so failures do not look like successful refreshes. The primary endpoint failure
remains the scheduling cause even when speculative discovery candidates also
fail.

## Adaptive refresh intervals

The default scheduler follows the empirical strategy inspired by CommaFeed:
active feeds are checked frequently, while inactive feeds gradually move toward
a four-hour interval.

- With recent publisher activity and no learned cadence, the base interval is
  five minutes.
- When cadence has been learned, RSSMonster uses half the observed publication
  interval, bounded between five minutes and one hour.
- Seven days without a publication uses one hour.
- Fourteen days without a publication uses two hours.
- Thirty days without a publication, or no known publication time, uses four
  hours.

Cadence is based on the median of adjacent, trustworthy publication intervals.
It ignores future and previously observed timestamps, clamps samples between
five minutes and 30 days, and blends new evidence into the persisted cadence
using an EWMA. This makes the schedule responsive without allowing one malformed
timestamp or one unusual burst to dominate it.

## Request coordination

Requests are coordinated per publisher origin. The default policy allows two
concurrent requests per origin and spaces request starts by at least 250 ms;
`FEED_ORIGIN_MAX_CONCURRENCY` and `FEED_ORIGIN_MIN_SPACING_MS` can change these
limits.

Semantically identical in-flight requests are coalesced by canonical URL,
headers, validators, retry count, and timeout. Callers share network work but
retain independent abort signals and deadlines. One impatient caller therefore
cannot cancel the request for all other callers.

An origin permit covers the complete response-body lifetime. Redirect hops
acquire permits for their actual origins, so redirects cannot bypass publisher
coordination.

## SSRF and URL safety

Only absolute HTTP(S) subscription URLs are accepted. Embedded credentials are
rejected. The outbound safeguard validates the initial endpoint and every
redirect hop. Direct connections also validate and pin DNS results, so a public
hostname cannot redirect or rebind into loopback, link-local, private, or otherwise
prohibited network space. Proxied connections rely on the trusted proxy for
DNS-based destination filtering as described below.

Redirect handling remains manual inside the safeguarded transport boundary.
Code must never replace it with automatic client redirects, because doing so
would bypass per-hop SSRF validation and per-origin permits.

Security failures produce `security_rejected`, are logged without leaking
sensitive URL material, and are quarantined instead of retried automatically.

## Outbound feed proxies

Feed HTTP acquisition supports `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY`,
including lowercase variants. This covers scheduled and manual crawls, feed
validation and discovery, publisher self URL verification, HTML/XPath acquisition
and previews, and OPML connection checks through the shared feed transport.
Webhooks, AI clients, and push notifications retain their existing transports.
This is separate from `TRUST_PROXY`, which controls inbound reverse proxy handling.

Setting a proxy URL opts the deployment into trusting that proxy for remote
DNS resolution and destination filtering. Only HTTP(S) proxy URLs are accepted;
`HTTPS_PROXY` describes the destination protocol and may itself contain an
`http://` proxy URL. Proxy URLs may contain percent-encoded username/password
credentials. Feed diagnostics suppress raw transport and stream error messages
when a proxy is configured so proxy credentials cannot appear in those messages.

Lowercase variables take precedence over uppercase variables, even when empty.
`HTTP_PROXY` serves both HTTP and HTTPS destinations unless `HTTPS_PROXY` overrides
HTTPS. With only `HTTPS_PROXY`, HTTP destinations remain direct. `NO_PROXY` is a
comma- or space-separated hostname list with optional ports, domain suffixes and
wildcards; `*` bypasses every proxy. Matching is delegated to Undici. It is not an
IP/CIDR access allowlist.

Direct connections, including `NO_PROXY` matches and protocol fallback, retain
DNS validation, blocked address checks, IP pinning, and explicit internal-host
exceptions. `NO_PROXY` never grants permission to reach private addresses;
configure `RSSMONSTER_INTERNAL_HOST_ALLOWLIST` for intentional internal feeds.
Proxied destinations retain URL syntax, credential and literal-IP checks on every
redirect, but RSSMonster cannot validate the addresses resolved by the proxy or
apply its CIDR allowlist to that remote resolution. The proxy must reject private,
loopback, link-local/metadata and other prohibited destinations after resolution,
including redirected targets. Hostname checks alone cannot enforce this boundary.

Proxy requests retain configured connection timeouts, overall deadlines, bounded
retries, manual redirects, cross-origin authorization stripping, per-origin
permits and response limits. Proxy failures never trigger direct fallback.

Configure the variables on both the web application and crawl worker: validation
runs in the web process and scheduled acquisition runs in the worker. Both Compose
profiles forward the variables to these two services and preserve lowercase
precedence. For example, use the following deployment environment values:

```dotenv
HTTP_PROXY=http://proxy.example:3128
HTTPS_PROXY=http://proxy.example:3128
NO_PROXY=feeds.internal.example
RSSMONSTER_INTERNAL_HOST_ALLOWLIST=feeds.internal.example
```

Restart both processes after changing proxy URLs. No proxy variables means the
existing guarded direct transport is used.

## Bounded response handling

Response bodies are read once through the neutral pull-and-cancel stream
contract. RSSMonster rejects a response before reading when a valid
`Content-Length` exceeds the configured limit, and also counts actual streamed
bytes so missing or dishonest headers cannot evade the limit. Decoded UTF-8
output is checked again to prevent encoding expansion from exceeding the same
budget.

The default maximum response size is 32 MiB and can be configured with
`FEED_RESPONSE_MAX_BYTES`. Reads observe the caller's abort signal and overall
deadline. Oversized, timed-out, and discarded bodies are cancelled.

Decoding recognizes supported HTTP and XML charset declarations and rejects
unsupported or invalid encodings deterministically. The raw accepted bytes are
hashed while streaming, avoiding a second body read.

## Parser isolation and hostile feeds

Each crawl reuses idle Feedsmith worker threads with the same heap limit.
Each worker handles one parse at a time with its own source, URL, configuration
and deadline. A failed, timed-out or aborted parse terminates its worker.
After a successful parse, a worker whose used heap exceeds half its configured
old-generation budget returns the result and exits to release memory.
The crawl closes its pool on exit. Standalone parses use disposable workers.
Defaults are a two-second parser timeout and a 128 MiB old-generation heap,
configurable with `FEED_PARSER_TIMEOUT_MS` and `FEED_PARSER_MEMORY_MB`.

Before and after parsing, XML cleanup and input validation reject unsafe entity
constructs and hostile shapes. Default normalized limits are:

- 1,000 entries per feed (see archive selection below);
- 4 KiB per external ID;
- 8 KiB per URL;
- 4 KiB per title;
- 2 KiB per author; and
- 2 MiB combined content and description per entry.

For oversized RSS, Atom, RDF and JSON feeds with publication dates on every
entry, the parser keeps the newest entries up to the configured count in
publisher order. Ties favor earlier entries in the source. If any publication
date is missing or invalid, the oversized feed is rejected. Download, heap,
time and per-entry limits still apply.

Worker failures use the transient fetch outcome and the error code
`FEED_PARSER_WORKER_FAILED` under `UNKNOWN_ERROR`. Heap exhaustion is reported
as `TOO_LARGE`. Neither case triggers malformed-feed endpoint discovery.

Each limit has a corresponding `FEED_MAX_*` environment setting. Parsed library
objects are immediately normalized into the canonical contract documented in
`feedsmith/README.md`; code outside `feedsmith/` must not depend on parser-library
namespaces or container shapes.

## Execution deadlines and lease safety

Scheduled crawls claim due feeds in short transactions using row locks and
`SKIP LOCKED`. Active feeds require a due `nextFetchAt`. Error feeds can be
checked once per 24 hours since the last attempt when their deadline is due
or missing. A failed check keeps the error state and respects later deadlines.
Success restores active scheduling. Security rejections, manual-only and
disabled feeds are excluded. Both paths respect mutes and existing leases.
Claims use stable `nextFetchAt`, then feed ID, ordering.

Each claimed feed receives an owner token and lease deadline. A heartbeat renews
the lease at one third of its lifetime while work is active. The default lease
is two minutes. All nested discovery and reconciliation operations receive the
same execution context, containing the abort signal, deadline, and lease
ownership assertion.

Writes that can change feed identity run in transactions and revalidate the
lease while holding the relevant row lock. Terminal fetch state and lease
release are committed only by the live owner. If ownership is replaced or
expires, the old worker raises `FEED_LEASE_LOST`; its transaction rolls back and
it cannot overwrite the newer worker's state. When reconciliation selects a
different surviving feed row, the heartbeat and execution context retarget that
survivor explicitly.

## Discovery and redirects

Discovery first tries the submitted endpoint. A valid direct RSS, Atom, or JSON
Feed ends discovery immediately. HTML responses may contribute explicit
`<link rel="alternate">` candidates. Supported service patterns, homepage
checks, common feed paths, and meta refreshes are bounded fallback mechanisms,
not identity proof by themselves.

Initial subscription is intentionally permissive enough to discover a valid
feed from a website URL. Recovery of an established feed is stricter because it
could otherwise silently move an existing subscription to unrelated content.
Recovery considers persisted aliases, validated publisher self identity, body
hashes, reciprocal self declarations, feed format, title, and overlap between
stable recent entry IDs or URLs. Cross-origin recovery requires stronger
evidence than same-origin recovery.

Only a complete and continuous HTTP redirect chain made entirely of `301` and
`308` hops is treated as permanent redirect evidence. `302` and `307`, mixed
chains, self-hops, malformed hops, discontinuities, and chains that do not end at
the reported final URL are not enough to promote an established feed URL without
additional feed-identity evidence.

## Publisher self identity, aliases, and reconciliation

A feed's publisher-declared self URL is a claim, not an instruction. RSSMonster
resolves and fetches it through the same SSRF, request coordination, body, parser,
and deadline policies. The claim is persisted with a validation status and
diagnostic. It is accepted only with sufficient same-feed evidence.

Every user has an independent URL identity namespace. Input URLs, redirect hops,
final endpoints, historical endpoints, and accepted publisher self URLs can be
registered as aliases. Normalization is conservative and the complete normalized
URL is checked in addition to its indexed hash.

If a newly proven endpoint belongs to another feed record for the same user,
reconciliation locks the relevant user and feed records, selects a deterministic
survivor, transfers subscriptions and articles, merges compatible state and
aliases, and removes the duplicate. The survivor remains pinned if any merged
subscription was pinned, preserving its sidebar shortcut. Lease ownership is asserted throughout the
transaction. Event maintenance runs before overlapping Article deletion, repairing
anchors and dissolving groups with fewer than two eligible members; projections
are reconciled after feed moves. Removing a subscription uses the same pre-deletion
maintenance so representative cascades cannot erase valid cross-feed Events.
This makes repeated discovery, concurrent subscriptions, and URL changes converge
instead of creating parallel feeds.

## Subscription entry points

All subscription paths must converge on `feedManagement.js` rather than
implementing discovery or feed creation independently. Current entry points
include:

- the regular RSSMonster feed validation and creation API;
- Google Reader-compatible quick-add and subscribe operations;
- RSSMonster OPML import;
- Google Reader-compatible OPML import; and
- adding a URL proposed by the separate manual rediscovery assistant.

The shared service normalizes inputs, enforces user/category ownership, resolves
known aliases, prevents duplicate subscriptions, and registers identity evidence
transactionally. Regular additions perform guarded discovery before creation.
OPML input has its own 1 MiB document and 500-feed limit and creates selected subscriptions
from the declared URL and metadata without requiring the remote feed to be
available or parseable during import.

OPML previews reserve one job per user before preparation, with sixteen running
or retained jobs per process. Completed results expire after ten minutes or are
replaced by the owner's next preview. Expanded metadata and individual results
are bounded at 8 MiB, and retained results at 32 MiB in total. Running slots stay
reserved until work settles; a deadline cannot free a slot while requests are
still active. The preview route applies its own rate limit before upload parsing.

`rediscoverRssUrl.js` itself only produces a suggested replacement URL. It does
not prove or persist feed identity. The update dialog presents the suggestion as
a user-authorized manual replacement. Saving it normalizes the URL, resets state
that belonged to the previous endpoint, and schedules the guarded crawler, but
does not prove same-feed identity before the replacement is stored. The next
crawl still applies SSRF protection, redirect policy, response bounds, and
isolated parsing before accepting publisher content.

## Invariants for future changes

1. Keep policy above the HTTP transport adapter. Do not expose `Response`,
   `Headers`, Undici errors, Axios responses, or another client type outside the
   adapter.
2. Apply SSRF checks and origin permits to every redirect hop, not only the first
   URL.
3. Retain an origin permit until the final response body is consumed or
   cancelled.
4. Read a response body once and enforce limits on actual bytes, not only
   `Content-Length`.
5. Propagate the complete execution context through discovery, parsing, aliases,
   publisher identity, and reconciliation.
6. Assert live lease ownership inside any transaction that performs crawl-time
   writes.
7. Treat publisher self URLs and speculative discovery candidates as evidence
   requiring verification, not authoritative replacements.
8. Preserve the primary endpoint outcome for retry scheduling; candidate
   diagnostics must not accidentally change failure classification.
9. Calculate `nextFetchAt` from all durable constraints and stable jitter rather
   than ad hoc timers.
10. Route every subscription protocol through the shared feed-management
    service.

## Tests

The feed tests under `server/tests/feeds/` cover the HTTP contract, response
policy, request coordination, body decoding and limits, hostile parser inputs,
discovery recovery, publisher self identity, scheduling, reconciliation, and
subscription management. Lease and redirect convergence integration tests live
under `server/tests/crawl/`, with schema behavior covered under
`server/tests/migrations/` and `server/tests/models/`.

When changing this pipeline, run at minimum:

```bash
cd server
npm run lint
npx vitest run tests/feeds tests/crawl/feedLeaseLifecycle.integration.test.js \
  tests/crawl/feedRedirectConvergence.integration.test.js tests/migrations \
  tests/models/feed.model.test.js tests/models/feedUrlAlias.model.test.js
```

Run the complete server suite before merging changes that affect acquisition,
scheduling, persistence, or subscription behavior.

## Crawl settings snapshots

During a crawl, response bounds, origin request limits, and both isolated parser
adapters read the immutable crawl settings scope from `config/crawlSettings.js`.
Parser workers receive the allowlisted overrides explicitly. Direct uses outside a
crawl scope continue to resolve environment defaults. No parser or HTTP operation
performs a database lookup. The origin coordinator retains one shared queue across
snapshots, with limits captured on each acquisition. Connection and body deadlines
use `FEED_CONNECT_TIMEOUT_MS` and `FEED_BODY_TIMEOUT_MS` independently.
