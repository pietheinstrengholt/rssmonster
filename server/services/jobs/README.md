# Processing Jobs

A semantic label job treats an explicit `null` suggestion as a completed
attempt without a generated label (`unlabelled`, `no_suggestion`). The
existing title stays in place. Malformed non-null suggestions still fail
with `SEMANTIC_LABEL_INVALID_RESULT`. This distinction affects presentation
only and leaves Event and Interest Island membership and scoring unchanged.

Article enrichment reads the visible body only during preparation. The
locked persistence, failure and retry checks reload the fields needed for
ownership, eligibility and the analysis input hash. They do not retrieve
publisher HTML or vectors. The work still revalidates the version and
provider tags under the Article lock before writing.

## Personalization refresh status

The authenticated `GET /api/setting/processing-jobs` response includes `personalization`:
the user's durable refresh and at most ten recently updated explicit-refresh jobs.
States distinguish `pending`, `running`, `completed`, `failed`, `cancelled`, and
`untracked` when no retained job exists. This is job status, not a claim that every
article has been refreshed. Explicit refreshes only evaluate their related unread subset.

`latestRequestedAt` and `requestAgeMs` measure the current request; reusable-job
`createdAt` is never used as the current request clock. The payload preserves
`lastCompletedRefresh` through terminal reactivation and requests arriving mid-run.
Public `lastCompletedAt`/`refreshAgeMs` measure completion age, while
`lastCompletedLatency` separates queue wait, processing time and request-to-completion
latency for the last completed pass. Timing begins with the latest coalesced request
captured by that run. Missing legacy timing remains null; a pending follow-up does not
overwrite the preceding completed run's timing. A request received during execution
may still show `running`; completion leaves the newer request `pending`.

`lastCompletedEvaluation` reports evaluated/changed counts and explicit-refresh skip
reasons, distinguishing successful jobs that did no scoring. Article-level
`interestScoredAt` remains the authority for recorded score evaluation, including
neutral results. Clearing job history removes retained job timing, not article clocks.
Payloads, vectors, article bodies and error messages are not exposed in this status.

This directory owns RSSMonster's database-backed optional-work queue. Producers persist
identifier-only jobs in the same transaction as their owned target. The dedicated
`rssmonster-ai-worker` claims bounded batches and dispatches them through
`processingJobHandlers.js`. PostgreSQL claims use row locks with `SKIP LOCKED`
so workers can lease disjoint batches.

`processingJobQueue.js` owns enqueue, claim, lease, retry, completion, dead-letter, and expired
lease recovery transitions. `processingJobObservability.js` exposes aggregate operational
snapshots without reading payloads. `processingJobOperator.js` provides bounded, ownership-scoped
dead-job inspection and explicit requeue operations. Handlers must reload and revalidate owned
targets, use version guards before writes, remain idempotent, and never trust content in payloads.
The authenticated Settings cleanup deletes only owned `succeeded` and `dead` history; active and
cancelled jobs are retained. Settings retry requeues up to 100 owned dead jobs per request,
resetting the attempt budget and errors. Matching failed article versions return to pending in
the same transaction; stale jobs cannot reset newer article state. Active jobs are never reset.
The same retry action also recovers owned, unfiltered pending/processing articles without a pending
or running article-enrichment job, including articles whose old jobs succeeded without inference
or whose job history was cleared. Recovery uses current persisted tags/content and retained action
score overrides, only for analysis-enabled feeds. Dead retries and recovery share the 100-item
request limit. Article locking and an active-job recheck prevent concurrent recovery duplicates.
Status exposes these eligible articles separately as `summary.stranded`.

A publisher revision may also leave an older job active. For unfinished initial
analysis, revision scheduling compares the previous input hash with the current
persisted inputs and uses the versioned job key. A stale job cannot cover the
new input. Exact-version operator recovery must recheck the owner, Article,
eligibility and both hashes before scheduling. Verify completion against
`aiAnalysisProvenance.inputHash` because obsolete jobs can also succeed.

Optional processing must not move embeddings or deterministic semantic graph work out of the
crawl path. New job types belong in the handler registry and need focused lifecycle, ownership,
staleness, and retry tests.

Within the same explicit priority, claims prefer the newest job first. This makes newly ingested
articles visible with completed analysis before an older backlog is drained. A database-visible
crawl lease pauses new AI-worker claims while embedding and semantic graph work is active.

## Inference outages and recovery

When an Article enrichment or semantic label job receives
`INFERENCE_UNAVAILABLE` (including queue saturation) or
`INFERENCE_CIRCUIT_OPEN`, the worker defers that job type. Under the live
owner's lease the queue returns the job to pending, releases the lease,
refunds only that claim and sets `availableAt` at least 30 seconds ahead.
A longer provider or circuit retry delay takes precedence. The failure
remains visible in diagnostics. Execution timeouts, malformed output,
persistence errors and expired leases retain their existing handling.

Each worker tracks its own pause by job type. Other types can still run.
After the cooldown the worker refreshes the existing inference status
(health, readiness and capability probes). If the dependency remains down
the worker waits another 30 seconds before probing again. Once ready, it
tries one job of the affected type before allowing normal concurrency.
Disabled or removed configurations can reach the existing obsolete-job
checks. The health file includes `inferencePausedUntil` keyed by job type
with Unix timestamps in milliseconds. An empty map means no active cooldown.
A pause is distinct from a stale worker heartbeat.

Restarting a worker clears its local pause. Database retry times and attempt
counts survive restarts. Multiple workers can each observe an initial failure
and probe independently. Work already in flight can finish under its lease.

### Inspecting and retrying an outage

Check readiness and capacity first. From `server/`, inspect the affected
owner's jobs before selecting exact IDs. These examples use shell variables
for the intended owner and job.

```bash
npm run jobs:operator -- list-dead --user-id "$OWNER_ID" --type article_enrichment --error-code ARTICLE_ENRICHMENT_UNAVAILABLE --limit 20
```

Only after reviewing the targets and authorizing recovery, run the following
write operation. Repeat `--job-id` for up to 100 reviewed jobs per request.

```bash
npm run jobs:operator -- requeue-dead --user-id "$OWNER_ID" --job-id "$JOB_ID" --error-code ARTICLE_ENRICHMENT_UNAVAILABLE
```

The optional error filter is checked again under the transaction lock along
with ownership and dead status. Existing Article revision guards still apply.
Compare requested and requeued totals and monitor the backlog before another
batch. The worker does not automatically reopen historical dead jobs.

## Behavior-driven personalization refresh

Normal Article actions and Fever/GReader saved mutations use
`articles/updateArticleBehavior.js` to commit behavior and a `personalization_refresh`
job together. Saved/unsaved, explicit positive/negative feedback, clicks and
observed deep reads request a refresh. Read-state toggles alone do not.

There is one reusable job per user. A two-second window from the first request
coalesces pending actions without letting continuous activity postpone work forever.
A request identifier changes with each write. Completion checks it under a row lock:
activity during execution leaves one pending follow-up; otherwise the job succeeds.
New activity reactivates terminal jobs. Existing leases, retries, dead-job reporting
and Settings retry remain in effect. User locks serialize producers, and the job
lease prevents two workers from claiming the same active refresh.

The existing AI worker dispatches `runIslandCalibrationForUser`, which recalibrates
only the job owner and rescores their unread, canonical, unfiltered Articles in
batches of 200. Eligibility is checked again when each score is written. Events and
recommendation mathematics are unchanged. Refresh jobs have priority 10 and respect
the worker's crawl-priority pause. They do not call inference for calibration;
behavior-driven calibration does not enqueue generated-label inference jobs.

The worker must be running. Recommended reflects the updated scores on the next
fetch after the job completes, without requiring a crawl. An immediate fetch during
the batching window can still see previous scores; no HTTP request waits for
calibration.

## Expired Article interest

The hourly personalization check uses remaining batch slots after scheduling
full calibrations. For recently calibrated users, Island expiry or early
archival can enqueue one `expired_interest_refresh` job. Full calibration
rescores only unread Articles. A stale read archive can therefore require a
scan even when the calibration is newer than the deadline. The first library
scan also catches up accounts whose previous scan covered only unread Articles.
An outstanding full refresh
takes precedence. The expiry job uses the normal processing queue, lease,
retry and operator recovery mechanisms.

The worker processes unread Articles first, then read Articles for mixed
views such as All Feeds. It checks its lease per 200-Article page and uses the same expiry
checks and scorer as Recommended. It skips locked rows and leaves candidates
with qualifying explicit fallback or implicit signals for the request because
their contributions decay with time. It does not calibrate Islands or advance
`User.personalizationRefreshedAt`. Reads still check expiry, including when
the worker has no capacity or has only completed part of the scan.

## Elapsed-time refresh

The AI worker checks for aging personalization at startup and then hourly by
default, after the crawl-priority pause and when worker capacity is available.
`PERSONALIZATION_REFRESH_INTERVAL_MS` defaults to 86400000 (24 hours),
`PERSONALIZATION_REFRESH_CHECK_INTERVAL_MS` to 3600000 (one hour), and
`PERSONALIZATION_REFRESH_BATCH_SIZE` to 25 (bounded to 1000).

Selection uses `User.personalizationRefreshedAt`, never Island `updatedAt` or
job-history retention. It records the evidence time of a successful full Island
calibration and unread rescore, including manual runs. Null history is due.
Scoring failures do not advance it; checkpoint retries retain the original
calibration time so delayed retries cannot disguise stale weights as fresh.
Article `interestScoredAt` remains the per-article evaluation timestamp.

The scheduler selects the oldest due users with Island history, canonical
behavioral vectors, or nonzero interest needing reevaluation. It queues at most
one bounded batch per check and spreads availability across that check interval.
Pending/running jobs are left intact, including backoff. Dead/cancelled jobs
require the existing recovery path or new behavior; the timer never resets their
retry budget. Eligible users behind those jobs can still be selected. Large
backlogs, crawl pauses and worker availability can extend refresh latency beyond
24 hours; this is an age-based work schedule, not a freshness SLA.

The existing user lock and job deduplication serialize competing workers and
behavior requests. Jobs carry `elapsed_time` as their trigger reason. A real
interaction expedites a waiting scheduled job to the normal two-second deadline;
behavior during a running job retains the existing pending follow-up semantics.
Elapsed-only jobs preserve matched Island vectors/model identifiers while
recomputing weights, snapshots, lifecycle/capacity and all eligible unread scores.
New profiles still use normal formation/matching rules. Jobs also carrying new
behavior use normal vector blending. No interaction timestamps are changed and
no inference or Event processing is added.

Worker scheduling logs expose checked users and queued IDs; refresh completion
logs include `refreshedAt`. Apply the additive user-timestamp migration before
starting the updated worker. Existing accounts need no fabricated refresh history.

## Fast explicit feedback versus durable calibration

`more-like-this` and `not-interested` additionally enqueue an
`explicit_feedback_refresh` job in the behavior transaction. It is immediately
eligible, with priority 20 ahead of durable calibration's priority 10, and has no
two-second delay. Repeated feedback on the same article reuses one job; an action
during execution requests an immediately eligible follow-up using the existing
request-identifier completion guard. The handler reloads current owned, canonical,
unfiltered source state, so an older queued positive action cannot replay an old
sign after a newer negative action.

This fast job calls the existing scoring service with a source-article scope. It
uses the unchanged explicit positive/negative fallback, Island confidence, intent
attenuation and path deduplication. It neither builds Islands nor alters weights.
Eligible unread candidates qualify by similarity to the source vector or an active
Island whose support that source can affect, using the existing thresholds. Other
candidates keep their persisted scores. Missing source vectors produce no fast work.

There is no indexed vector-neighbor lookup in the current persistence layer. The
worker scans eligible owned articles in batches of 200, but evaluates and writes
only the related subset. This bounds memory and avoids full-library rescoring; it
does not promise constant-time candidate discovery.

Saved remain strong explicit fallback evidence under the existing evaluator,
and saved/unsaved continue requesting durable calibration. They do not
schedule this extra fast job. Clicks and deep reads likewise retain the durable
path. Recommended sees fast results on the next fetch after the worker finishes;
HTTP responses do not wait for scoring, and worker availability/crawl pauses still
apply. The durable job subsequently updates long-lived Islands and all eligible
unread scores through the existing calibration flow.

## Conservative scoping and replay

Full calibration still needs all existing eligible behavioral evidence for the
changed user. Greedy magnitude ordering, centroid changes, shared capacity, matching
and archival can affect other Islands; an arbitrary recent-history limit or local
Island rebuild would change semantics. Formation already performs the authoritative
magnitude/Article-ID sort in memory, so its redundant SQL sort has been removed.
No Article vectors are regenerated and no Event processing is invoked.

Durable refresh retains complete unread-user scoring because new/removed Islands,
confidence changes and explicit-fallback suppression can affect candidates outside
the last interacted article's neighborhood. The explicit fast path retains its
existing source/Island scope. Both paths suppress writes when the evaluated score
already equals its stored representation, using PostgreSQL double precision. They do not use an approximate similarity or recommendation tolerance.

A calibration checkpoint is committed to the job payload in the same transaction
as Island persistence. If scoring fails afterwards, retry reuses that calibration
and completes scoring instead of blending vectors and appending evidence again.
A new behavior request has a new identifier and requires its own calibration;
requests received during execution retain the existing follow-up behavior. If the
checkpoint cannot commit, the Island changes roll back too. This is request-scoped
replay protection, not a cross-request semantic cache.

Each completed pass emits `[PERSONALIZATION REFRESH]` JSON with `triggerReasons`,
`userId`, `jobId`, `type`, `calibrationDurationMs`, `islandsChanged`,
`candidatesRescored`, `interestScoresChanged`, and `calibrationReused`.
`islandsChanged` counts differences in persisted vectors, weights, signal snapshots
and archival state, including additions/removals; presentation labels and audit
metadata are excluded. Candidate counts include neutral evaluations. Score-change
counts include only successful eligible updates. A checkpoint replay reports zero
new calibration time/Island changes. Fast skips report their reason and zero work.

The two-second per-user coalescing window remains anchored to the first pending
request, so a burst produces one durable refresh without starving continuous users.
Fast explicit jobs retain their immediately eligible behavior. Replaying a claimed
job still requires its live lease; completing a scoring retry cannot consume a newer
behavior request accidentally.
