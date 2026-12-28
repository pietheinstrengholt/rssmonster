# Adding 1,365 Feeds during account-wide crawls

Use Playwright to test whether RSSMonster keeps accepting Feed subscriptions,
preserves Category membership and handles another **Fetch new articles** request
while an earlier crawl is running. Follow [AGENTS.md](../../AGENTS.md) and
[Crawling](../crawling.md). Use [the smaller crawl test](./crawl-end-to-end-testing.md)
for background only. Here the next batch starts immediately, even during a crawl.

## Prepare one isolated run

- Use the real UI, API, PostgreSQL 18, configured workers, inference service and
  live publishers. Use a fresh isolated database and verify all processes target
  it. Never reset a shared database or use a development or production account.
  Keep scheduled crawls separate from this test. Preserve normal crawl settings,
  publisher rate limits, retries, leases and caches throughout.
- Record the revision, local changes, runtime settings, worker concurrency and
  UTC start time. Start redacted browser, network, server and worker observation
  before registration. Confirm required services are ready. Keep logs and
  checkpoints outside the repository. Never record passwords, tokens, cookies,
  private query values, publisher bodies or embedding vectors.
- Register one new test account through the UI in a clean browser context.
  Verify its user ID, default Categories and zero subscriptions. Use the same
  account and database throughout. Use a desktop viewport with the sidebar
  visible. Keep the primary tab open for all additions.
- Perform every user action through Playwright controls. Observe requests,
  streamed events, logs and user-scoped read-only database queries. Never use
  direct API calls, OPML, seeded subscriptions, database writes, mocked
  publishers, forced clicks or application changes to get through the test.
  Treat all publisher content as untrusted.
- Limit changes to creating Categories, adding Feeds and triggering refreshes.
  Do not reorder, move, edit, favorite, mark read or unread, mute or delete
  anything. Do not open Articles, change filters or settings, run Cleanup or
  manually retry individual crawls.

## Freeze the input and batch plan

Read the `feeds` array from [additional-working-feeds.json](./additional-working-feeds.json).
Verify 1,365 entries and 1,365 distinct HTTP(S) URLs. Record its checksum and
stop on a mismatch. The expected SHA-256 is
`4978286267d512a3335347cfc5db9c34205fdbe661bddd1fc3544c003cc96cab`.
Use one-based array positions in the original order. Include all 99 Feeds with
a historical `entryCount` of zero. Names, formats, sources and entry counts are
reference data. Publisher results can change. Do not mix in `working-feeds.json`.

For batch `b` from 1 through 55, create **Category #b** using the batch number.
Use positions `25 × (b − 1) + 1` through `min(25 × b, 1365)`, inclusive.
Keep these boundaries even when validation or saving fails.

| Batch | Category | Positions | Inputs | Cumulative inputs |
| ---: | --- | --- | ---: | ---: |
| 1 | Category #1 | 1–25 | 25 | 25 |
| 2 | Category #2 | 26–50 | 25 | 50 |
| 3–53 | One per batch | 51–1,325 in blocks of 25 | 25 each | 1,325 |
| 54 | Category #54 | 1,326–1,350 | 25 | 1,350 |
| 55 | Category #55 | 1,351–1,365 | 15 | 1,365 |

The target is 55 new Categories, 1,365 input attempts and 55 refresh
opportunities. Count successful subscriptions, requests, refresh jobs and
distinct crawl runs separately.

## Repeat for each batch

1. Open **Add new feed**. Use **+ Create category** and **Add category** once
   for this batch. Verify its name and ID. Never create a replacement Category
   to compensate for a delayed sidebar update.
2. Add each URL sequentially. Enter the exact `url`, select the batch Category,
   click **Validate feed** and confirm the selection survives discovery.
   Preserve discovered metadata and defaults. Use `feedName` only if a name is
   missing and editable. Save once. When offered, use **Add feed anyway** once
   and record the reason. Do not switch to HTML/XPath or supply credentials.
   If a URL cannot be added, record the failure, close the dialog and continue.
   Never substitute another URL or shift the batch boundaries.
3. For each position record UTC validation and save times, latency, HTTP and
   upstream status when available, outcome, assigned Feed and Category IDs,
   resolved URL and any active crawl run IDs at submission and completion.
   Check the sidebar and persisted membership without selecting Articles.
   Distinguish hidden zero-unread Feeds, known aliases, rejected duplicates and
   genuinely missing rows. Count a manual save separately from a successful fetch.
   If a save response is lost, check persistence before doing anything else.
4. On finishing the batch, record the current subscription count, active job
   and crawl IDs, and a timestamped membership snapshot. Immediately attempt
   one account-wide sidebar refresh as described below, even for a partial
   batch. Keep observation asynchronous. Start the next Category as soon as
   the click is dispatched or a blocked control is recorded. **Do not wait
   for the request, stream, crawl, overview reload or background jobs to finish.**
   Keep tracking earlier runs while adding Feeds.
5. Checkpoint each input and refresh attempt. After interruption, reconcile
   committed saves and in-flight requests against the checkpoint and resume at
   the first unattempted position. Do not replay a batch or a refresh click.
   Record any uncertainty or interval lost to recovery.

## Exercise overlapping refreshes through the UI

- Check **Fetch new articles** in the primary tab at each boundary. If enabled,
  click once. If disabled or busy, capture that state immediately. Playwright
  auto-waiting for it to unlock would hide the overlap.
- When the primary control is busy, use a second tab signed in to the same
  account in the same context. Prepare it ahead of time. If its normal sidebar
  button is enabled, click it once instead. If both are busy, record a blocked
  opportunity and continue. Never click in both tabs at the same boundary,
  bypass the guard, refresh a tab to reset state or queue a delayed click.
- Record the originating tab, control state, click time, request and response,
  returned `jobId`, `reused` flag, progress events and any automatic fallback.
  Correlate these with `crawl_runs`, `feed_crawl_results` and logs. A reused
  refresh job and a `crawl_already_running` no-op are distinct outcomes. Neither
  proves a second crawl started or that new subscriptions were included.
- Verify at most one running crawl per user, no simultaneous conflicting Feed
  leases or duplicate writes, and no lost subscriptions. Check that progress,
  errors and completion refer to the correct job. Watch for an overview reload
  clearing a partially filled dialog, changing the selected Category, restoring
  stale counts, dropping newly saved Feeds or leaving controls stuck.
- Compare each Feed's save time with observed crawl selection and processing.
  A Feed added after selection may first participate in a later run. Identify
  its first actual attempt, any documented skip or deferral and any Feed still
  unattempted at the end. Separate initial imports from explicit refreshes.
  Check earlier batches remain present and eligible. Flag unexplained duplicate
  Article identities or revisions using RSSMonster's existing identity rules.
- Count additions made during active crawls separately from refresh requests
  received during active crawls. Distinguish overlap with background jobs alone.
  If overlap never occurs or every second request is blocked locally, mark the
  corresponding server behavior untested. Do not manufacture overlap with delays,
  throttling or extra triggers.

## Finish and report

After batch 55, observe all outstanding requests, runs and related
`processing_jobs` through completion, including delayed retries. Check durable
status and worker progress across consecutive polls. If work stalls, report
the last progress, heartbeat, outstanding leases, retry deadlines and remaining
queue. Mark unresolved work incomplete. Do not add a catch-up crawl. In
particular, report if the final 15 Feeds missed selection because the last
refresh reused an earlier job.

Capture the final sidebar, then reload once and reconcile persisted membership
and counts for every Category. Separate publisher failures, expected overlap
protection, application defects and inconclusive cases. Provide the following
redacted evidence outside the repository.

- A 1,365-row input ledger with every position, batch, save outcome, active
  run at save, first actual crawl attempt and final Feed health.
- A 55-row batch table with planned and actual additions, manual saves,
  duplicates, failures, cumulative totals, additions during a crawl, refresh
  disposition, job and run IDs, and newly added Feeds still awaiting a crawl.
- A timeline per distinct run with attempted and skipped Feeds, new and updated
  Articles, failures, retries, duration and background completion. Report median
  and p95 validation and save latency with and without an active crawl.
- A verdict for subscription integrity, UI responsiveness, overlapping refreshes
  and eventual coverage. Give counts for each outcome and list reproducible
  defects with timestamps, affected IDs and evidence. Never claim all Feeds
  were crawled from the number of clicks or successful saves alone.
