---
layout: page
title: Crawling
parent: Administration
nav_order: 2
---

# Crawling

RSSMonster's crawler keeps subscribed feeds current and passes new or revised
articles into the semantic processing pipeline. A normal crawl iteration:

1. loads users in bounded batches;
2. claims each user's feeds that are due according to `nextFetchAt`;
3. fetches, validates, and parses each claimed feed;
4. resolves article identity and revisions before duplicate detection;
5. normalizes and sanitizes content, applies rules, and persists articles;
6. records the feed outcome and calculates its next fetch time; and
7. embeds touched articles, updates Events, and refreshes Interest
   Island scores for affected users.

Repeated runs are expected. Stable publisher IDs, normalized URLs, duplicate
checks, crawl-run guards, and feed leases make ingestion idempotent and prevent
the same due work from being processed concurrently.

Individual feeds can also reject entries before identity lookup, persistence,
and semantic processing. See [Filtering Feed Items]({% link feed-item-filters.md %}) for
the supported expressions and non-retroactive behavior.

## Manually deleted Articles

Deleting an Article removes it and records its publisher identity and URL
hashes in `deleted_articles` in the same transaction. Each crawl checks
entries against the current user's Feed before Article processing. A matching
publisher ID and type, exact URL hash or normalized URL hash suppresses the
entry, even if its title or content has changed. Titles and content alone
never trigger this check.

Each skipped entry increments `articlesSkippedDeleted` for the Feed and crawl
run. It does not count as a duplicate, filtered or unchanged Article. A Feed
that returns HTTP 304 supplies no entries to check.

Removing the Feed or user clears its deletion records. Automatic retention
cleanup leaves no deletion record. The protection applies to manual deletions
made after migration 0009.

## Scheduling Due Feeds

`nextFetchAt` is the scheduling authority. A feed is eligible only when that
time has arrived. The next time is derived from publisher activity, configured
update cadence, cache headers, `Retry-After`, failure classification, backoff,
and deterministic jitter. An HTTP `304` or unchanged response is successful
and skips parsing and article processing.

`FEED_MAX_COUNT` limits how many feeds one crawl invocation claims for one
user; the default is `100`. The scheduled all-user pipeline therefore processes
up to that many due feeds per user during each iteration. A later worker poll
claims the next due batch.

The sidebar shows a clock and the Feed overview shows **Waiting for initial crawl**
for active, scheduled subscriptions with no attempt or completed initial import.
The indicator clears after the first attempt, even if it fails or finds no Articles.
Existing sidebar visibility filters still apply.

The account-wide refresh stream reports `remainingDueFeeds` on completion when
the count is available. This counts Feeds eligible for a claim at that moment,
including subscriptions added during the refresh. It can change before the
next worker poll. The progress total only describes the current batch.

The dedicated worker waits `CRAWL_WORKER_INTERVAL_MS` after an iteration has
finished before starting the next one. It defaults to 60,000 ms. This is a
delay between complete runs, not a timer that interrupts an active run, so a
slow iteration cannot overlap the next iteration in the same worker.

## Sequential and Parallel Modes

By default, RSSMonster processes feeds sequentially:

```env
CRAWL_PARALLELPROCESSFLAG=0
```

For PostgreSQL, set the flag to `1` to enable parallel feed workers. The number of
simultaneous feed workers is bounded by `FEED_PARALLEL_CONCURRENCY`, which
defaults to `3`:

```env
CRAWL_PARALLELPROCESSFLAG=1
FEED_PARALLEL_CONCURRENCY=3
```

Parallel workers claim feeds one at a time just before processing them. A
process-wide slot pool also bounds concurrent feeds when multiple user crawls
are active. `CRAWL_USER_BATCH_SIZE` controls how many users the scheduled
pipeline crawls concurrently and defaults to `5` on PostgreSQL.

Increase concurrency gradually while
watching connection usage, crawl duration, timeouts, publisher rate limits,
and embedding-provider limits.

## Limits and Safety Controls

The principal execution controls are:

| Variable | Default | Purpose |
| --- | ---: | --- |
| `FEED_MAX_COUNT` | `100` | Due feeds claimed per user and crawl invocation. |
| `CRAWL_USER_BATCH_SIZE` | `5` | Users crawled concurrently. |
| `CRAWL_PARALLELPROCESSFLAG` | `0` | Enable parallel feed processing on PostgreSQL when set to `1`. |
| `FEED_PARALLEL_CONCURRENCY` | `3` | Maximum simultaneous feed workers in the process. |
| `FEED_TIMEOUT_MS` | `60000` | Complete processing deadline for one feed. |
| `FEED_CONNECT_TIMEOUT_MS` | `10000` | TCP/TLS connection deadline for each feed request. |
| `FEED_BODY_TIMEOUT_MS` | `30000` | Body download deadline starting after response headers arrive. |
| `FEED_LEASE_MS` | `120000` | Feed-claim lease; the effective value is at least twice the feed timeout. |
| `CRAWL_TIMEOUT_MS` | `600000` | Overall deadline for one user's crawl invocation. |
| `CRAWL_RUN_HEARTBEAT_INTERVAL_MS` | `30000` | Renewal interval for an active per-user crawl run. |
| `CRAWL_RUN_STALE_AFTER_MS` | `120000` | Missing-heartbeat age at which a crawl run is considered stale; effectively at least three heartbeat intervals. |
| `CRAWL_WORKER_INTERVAL_MS` | `60000` | Delay between complete worker iterations. |
| `PROCESSING_JOB_POLL_INTERVAL_MS` | `1000` | Delay between optional-job polls with no available work. |
| `PROCESSING_JOB_CONCURRENCY` | `1` | Optional jobs executed concurrently. |
| `PROCESSING_JOB_SHUTDOWN_TIMEOUT_MS` | `30000` | Grace period for in-flight optional jobs during shutdown. |
| `PROCESSING_JOB_REPORT_INTERVAL_MS` | `60000` | Interval for structured optional-queue operational snapshots. |
| `CRAWL_PRIORITY_LEASE_MS` | `90000` | Renewable database lease used to pause new AI claims during the critical semantic pipeline. |
| `CRAWL_PRIORITY_HEARTBEAT_MS` | `30000` | Crawl-priority lease renewal interval. |
| `CRAWL_VERBOSE_LOGGING` | `false` | Include candidate, retry, and discovery diagnostics in crawl logs. |

Additional response-size, parser, HTTP, per-origin, retry, and article-field
limits are documented in [Configuration]({% link configuration.md %}#feed-crawling-and-scheduling).

### Overlap protection

RSSMonster uses two database-backed layers of protection:

- A per-user active crawl-run constraint prevents a scheduled and API-triggered
  crawl from running for the same user at the same time. A duplicate trigger
  becomes a no-op. Active runs renew an ownership heartbeat; runs missing that
  heartbeat for `CRAWL_RUN_STALE_AFTER_MS` are marked failed so work can recover
  after a crashed process.
- Each due feed is claimed with an expiring lease. Active work renews that lease,
  and persistence checks ownership before writing. This protects against
  overlap across worker processes and hosts that share the same database.

Use exactly one scheduled worker in normal operation. The database safeguards
prevent duplicate processing, but extra workers still add polling and database
load.

## Running One Crawl

From `server`, run one all-user incremental pipeline and exit:

```bash
npm run crawl
```

Authenticated users can also trigger their own crawl through the application.
The `GET /api/crawl` endpoint starts that user's crawl asynchronously, while
the feed-refresh API provides progress events for the web interface. A manual
trigger follows the same run guard and feed-lease rules as the scheduled
worker.

## Running the Workers

For a direct foreground process:

```bash
cd server
npm run start:worker
```

Run the optional-job consumer separately for manual deployments:

```bash
cd server
npm run start:ai-worker
```

Each process authenticates its own Sequelize connection set. On `SIGINT` or
`SIGTERM`, the crawl worker waits for its active crawl and current user's archiving
transaction, and the AI worker stops
claiming, interrupts its poll, and waits up to
`PROCESSING_JOB_SHUTDOWN_TIMEOUT_MS` for in-flight work. Remaining handlers are
signalled to abort and their fenced leases can recover after expiry. Each
process closes its own database connections once.

Compose starts all three workers, including the processing-job consumer.

The web process does not schedule this loop. Keeping the crawler separate
means a long crawl cannot prevent PM2 from supervising and restarting the web
application independently.

### Nightly article archiving

See [Article Archiving]({% link archiving.md %}) to configure protections and
retention limits in the Cleanup dialog.

The crawl worker starts article cleanup every night at **03:00 in its configured
local timezone** (`TZ`; typically UTC in Docker). It uses a separate timer, so a
long crawl does not postpone the scheduled start. Keep the worker running; a
restart schedules the next 03:00 rather than replaying missed nights.

Users are processed sequentially using their `archiving_settings` and the same
cleanup service as the Cleanup dialog. Users without a settings row use the model
defaults. Count limits take priority over age; checked unread, saved and openedOriginal
protections remain in effect. The worker logs each successful user transaction,
including when nothing was removed:

```text
[Archiving] Completed user=42: removed 503 articles.
```

A user failure is logged and processing continues with the next user. Runs do not
overlap within the worker. Shutdown cancels the next timer and stops between users,
allowing the current transaction to finish before closing the database.

## PM2 Production Setup

The root `ecosystem.config.cjs` defines separate web, crawl, AI-worker,
webhook-worker, and inference processes:

- `rssmonster-web` runs `server/bootstrap.js`;
- `rssmonster-worker` runs `server/src/workers/crawlWorker.js` as one fork-mode
  instance and does not consume optional jobs;
- `rssmonster-ai-worker` runs `server/src/workers/aiWorker.js` as one fork-mode
  instance and consumes `processing_jobs`;
- `rssmonster-webhook-worker` runs `server/src/workers/webhookWorker.js` and sends
  queued [webhooks]({% link webhooks.md %});
- `rssmonster-inference` runs `inference/src/index.js` as one fork-mode
  instance; see [Inference]({% link inference.md %}).

From the repository root, start or reload all processes with the production
environment:

```bash
pm2 startOrReload ecosystem.config.cjs --env production --update-env
pm2 save
pm2 status rssmonster-web rssmonster-worker rssmonster-ai-worker rssmonster-webhook-worker rssmonster-inference
```

Useful operational commands include:

```bash
pm2 logs rssmonster-worker
pm2 logs rssmonster-ai-worker
pm2 logs rssmonster-webhook-worker
pm2 restart rssmonster-worker --update-env
pm2 restart rssmonster-ai-worker --update-env
pm2 restart rssmonster-webhook-worker --update-env
pm2 describe rssmonster-worker
pm2 describe rssmonster-ai-worker
```

The crawl worker's PM2 shutdown timeout is intentionally long so an in-progress
crawl can finish before PM2 terminates it. The AI worker has a bounded shutdown
grace for leased work. The ecosystem file contains no secrets; all server
processes load `server/.env`.

After enabling the worker, disable any OS cron job that calls `/api/crawl` or
runs `npm run crawl`. Leaving both schedulers enabled creates redundant crawl
attempts. If an older installation still has the obsolete `rssmonster-dev` PM2
process, inspect it and remove it once:

```bash
pm2 delete rssmonster-dev
pm2 save
```

Keep one scheduled crawl worker. PostgreSQL can safely run more than one AI-worker
instance because claiming uses transactional row locks with `SKIP LOCKED`, but
start with one process and increase `PROCESSING_JOB_CONCURRENCY` gradually.

## Monitoring and Troubleshooting

The worker logs iteration start, completion, duration, and failures. Each feed
also records its last outcome, diagnostic state, failure count, next fetch
time, and crawl history. Feed observability and crawl statistics are available
from the Settings interface.

Every `PROCESSING_JOB_REPORT_INTERVAL_MS`, the AI worker collects a structured
`processing_jobs.snapshot` and includes the latest object in its own health
file without writing the periodic snapshot to standard output. It contains
pending counts by type, oldest pending age, running and
retry counts, dead and successful completion counts, and a bounded recent
processing-latency sample. Per-job lifecycle events contain the job ID, type,
attempt, user ID, and only safe article or semantic target identifiers. Payloads,
article text, and inference prompts are never logged. Retry, dead-letter, lease
loss, and expired-lease recovery outcomes are also retained in processing
failure observability when an owned target is available.

Authenticated clients can read the same user-scoped operational view from
`GET /api/setting/processing-jobs`. The response includes worker availability,
queue totals, per-job-type backlog, bounded recent completion latency, and at
most ten safe dead-job summaries. It never includes payloads, deduplication
keys, lease owners, prompts, or article content. The supplied Compose profiles
share only the worker health file with the web container; queue data remains in
the configured database. Retained dead jobs remain visible in the totals and
failure list, but only a dead job from the most recent 60 minutes degrades an
otherwise healthy queue.

`DELETE /api/setting/processing-jobs` permanently removes only the authenticated
user's `succeeded` and `dead` job records. Pending, retrying, running, cancelled,
and other users' jobs remain untouched.

When feeds fall behind, check:

1. `pm2 status rssmonster-worker` and the crawl-worker logs;
2. database connectivity and pending migrations;
3. whether feeds have a future `nextFetchAt` because of cache policy, backoff,
   or `Retry-After`;
4. timeouts, parser limits, and per-origin throttling;
5. whether concurrency is too high for the database or provider limits; and
6. whether a stale crawl run or expired feed lease is recovering.

Verbose crawl logging can help with discovery and retry diagnosis, but it is
noisier and should normally remain disabled.

## Durable Optional Processing Queue

Article enrichment and generated Event and Island presentation labels
are optional database-backed jobs. Article rows and their enrichment jobs are
committed atomically. Job payloads contain identifiers and version guards, not
article content. Handlers reload the current owned target before inference and
lock and recheck it before persistence. A newer article revision therefore
cannot be overwritten by an older job. Article enrichment replaces only
inferred tags; provider, feed, rule, manual, and unknown tag provenance remains
intact.

Jobs move through these states:

- `pending`: available now or after the recorded backoff time;
- `running`: claimed by one lease owner until `leaseUntil`;
- `succeeded`: completed or safely obsolete;
- `dead`: failed terminally or exhausted `maxAttempts`; and
- `cancelled`: explicitly excluded from future claims.

Availability is an eligibility gate. Claims are ordered by explicit priority,
then newest creation time, then stable ID, so recent articles are analyzed
before an older same-priority backlog. Each claim
increments `attempts`. Retryable failures use bounded exponential backoff with
jitter; the fifth attempt is terminal by default. Active handlers renew their
lease during long inference. Succeeded and dead records are retained for
deduplication and operational history; they are not deleted on completion.
Completion, retry, and dead-letter updates require
the same user, lease owner, running state, and unexpired lease. On startup the
worker performs one bounded recovery pass for expired running leases. An
expired final attempt is dead-lettered; otherwise the job becomes claimable
again.

PostgreSQL uses
`rssmonster-ai-worker` and transactional row locks with
`SKIP LOCKED`, so multiple AI workers sharing the database claim disjoint jobs.
Increase `PROCESSING_JOB_CONCURRENCY` gradually while watching database, CPU,
memory, and inference capacity. Optional claims pause while any scheduled,
manual, or API-triggered critical pipeline has an active holder row in
`worker_leases`; concurrent crawls do not exclude one another.
Embeddings still complete before Event creation and Island
scoring, and optional inference failures cannot fail that deterministic path.

Deploy the schema migration that creates `worker_leases` before starting the
split workers. If the crawl process exits unexpectedly, the lease expires and
AI claiming resumes without an operator repair.

### Dead-job recovery

First list a bounded set for one explicit owner. The command never prints job
payloads and lists at most 100 rows:

```bash
cd server
npm run jobs:operator -- list-dead --user-id 42 --type article_enrichment --limit 20
```

After inspecting the output and correcting the underlying issue, requeue exact
job IDs. Requeue requires both the owner and one or more IDs, resets their
attempt counter, and only changes matching `dead` rows:

```bash
npm run jobs:operator -- requeue-dead --user-id 42 \
  --job-id 11111111-1111-4111-8111-111111111111
```

The operator command performs no automatic scan, unbounded repair, migration,
or semantic rebuild. Requeued handlers still enforce ownership, eligibility,
and version guards, so obsolete work completes without overwriting current
state.

When verifying a retry, compare the job status with the owned Article's
`aiAnalysisStatus`. A successful job may have discarded obsolete work.
A changed `contentTextHash` identifies a change to the visible text. The
analysis input hash also covers title, description, language and normalized
provider tags. An input hash mismatch alone cannot identify the changed field.

Publisher revisions preserve completed analysis. If the initial analysis is
pending, processing or failed and its inputs change, RSSMonster schedules the
current version for eligible Articles in the revision transaction. Skipped,
filtered and duplicate Articles are excluded. Both Feed and instance analysis
must be enabled.

For older mismatches, check for a job matching the current input and owner.
Retrying an obsolete job cannot analyze a newer version. Recover only explicitly
selected versions and verify the resulting Article provenance against the
current input. Never overwrite the original job's version guards.
