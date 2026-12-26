# RSSMonster 3.0 end-to-end testing prompt

Run this investigation from the repository root using Playwright or the
`rssmonster-browser` skill. Follow `AGENTS.md` and `GLOSSARY.md`. Exercise the
rendered application against the real API, PostgreSQL, workers and inference
service. Use the **current RSSMonster development database** and the account
that owns **Windows 11** and **Silksong**. Keep the actual subscriptions,
saved expressions, limits, scores and preferences. Do not substitute seed
data, mocked responses or a synthetic benchmark account.

Investigate and report. Do not change application code, commit, push or
deploy. The data changes below are part of the test. Treat the count checks
as the highest priority. Record failures before refreshing or retrying.

## Preparation and data safety

1. Identify the revision, working tree changes, actual URLs, database name,
   environment, account, time zone, browser version and running services.
   Reuse existing processes. Verify the browser and workers point to the
   intended database. Confirm both folder names, IDs, expressions, effective
   limits, grouping, sort and scroll-read settings. If the target is ambiguous,
   shared without authorization or production, stop before writes.
2. Explain the scope and impact of the reset. Obtain explicit authorization
   for deletion and repeated read-state resets on this account if it has
   not already been granted. Verify a recoverable PostgreSQL backup and an
   account-scoped recovery plan before deleting anything. Protect backups,
   credentials, browser state and reports. Never restore over other users'
   changes. Check for pending offline writes, active crawls, scheduled work,
   outgoing webhooks and notification recipients before proceeding. Avoid
   unintended deliveries. Coordinate a quiet test window.
3. Record initial totals and the IDs and states needed to explain every
   change. Capture a single UTC cutoff time T. Interpret “today and yesterday”
   as **the rolling 24 hours** from T minus 24 hours inclusive to T exclusive.
   Use Article creation time (`createdAt`) for recently ingested records.
   Show the proposed count, time bounds and a sample alongside publication
   dates. Resolve any ambiguity about the intended field before deletion.
4. **Start with zero unread Articles.** Mark the account's existing unread
   Articles **read**. Verify zero in the unrestricted Unread view, API and
   database. Then remove only the approved account's Articles in the window
   above. Use the supported deletion path after checking dependency cleanup,
   duplicate and Event handling, and whether deletion prevents re-ingestion.
   Do not truncate tables, reset the schema or clear deduplication history.
   If a safe reset is unavailable, report the blocker. Verify the deleted
   IDs, retained older records, saved folder definitions and zero unread
   again. Record any intentionally excluded records.
5. Use two authenticated tabs for count checks. Capture errors, request
   timing, payload sizes and status codes, plus screenshots at checkpoints.
   Redact tokens, private URLs and Article bodies. Record cold and warm runs
   separately. Use normal networking first and repeat the critical scrolling,
   switching and reconnect cases with 220 ms simulated latency. Document
   the actual throttle and any unsupported controls.

## 1. Crawl, embeddings and Interest Islands

- Start one account-scoped **Fetch new articles** in the UI. Follow progress
  through completion, including asynchronous work. Avoid simultaneous
  scheduled or all-user crawls. Distinguish a database reload from a crawl.
  See [Crawling](../crawling.md).
- Record elapsed time, due, skipped, successful and failed Feeds, fetched
  items, new Articles, revisions, duplicates, filtered items and persisted
  unread totals. Track representative IDs through fetching, parsing,
  extraction, normalization, identity, filtering, enrichment and persistence.
  Compare deleted IDs with returned source items. Explain retention windows,
  conditional responses and unchanged items that were not re-ingested.
- Inspect each failed Feed using its history, response and logs. Verify
  external unavailability independently where safe. Record provider outages
  separately and continue. Trace parser, timeout, retry, lease or application
  failures. Keep uncertain causes open. Avoid retry storms.
- Follow processing jobs and the inference service until completion or a
  stated timeout. Measure queue depth, oldest wait, throughput, retries,
  failed and pending work, CPU and peak memory. Reconcile eligible new
  Articles against successful embeddings. Check model, dimensions, finite
  values, current revision and skip reasons. Never export vectors. Distinguish
  disabled capabilities, legitimate exclusions and failed processing.
- Capture newly ingested Article scores before calibration. Run the existing
  Interest Island process for this account and await rescoring. Inspect
  `server/services/islands/runIslandCalibration.js` and use
  `runIslandCalibration({ userId })` with the verified ID. The bare
  `npm run islands` and `npm run crawl` commands in `server/` can affect
  all users. Do not broaden scope.
- Compare Island counts, memberships, match coverage, interest, affinity,
  quality and Recommended ordering for the same IDs before and after.
  Show distributions and representative examples. Verify every eligible
  Article receives a finite Recommended score. An unmatched Article can
  have neutral interest. Distinguish stored evidence from runtime ranking.
  See [Interest Islands](../interest-islands.md) and [Scoring](../scoring.md).
- Record a post-processing baseline of eligible IDs and their states before
  reading. Track later arrivals and background updates separately.

## 2. Search and PostgreSQL performance

Run free text, an exact phrase, `title:"Windows 11"`, `Silksong`,
`unread:true`, `read:true`, a real Feed or Category filter, a no-match
query, and both saved expressions verbatim. Include ascending, descending
and Recommended order, a result limit and a multi-page query. Use
[Search](../search.md) for supported syntax.

Check returned IDs, ownership, filters, ordering, counts and page boundaries
against independent database results. Include tied timestamps and deep
pages when available. Verify no overlap or gaps. Record the first run and
repeat representative queries at least five times. Separate browser
input-to-results, API latency and database execution. Report sample sizes,
median, maximum, request count, rows examined and returned, and query plans.
Use existing PostgreSQL statistics when available and bounded read-only
`EXPLAIN (ANALYZE, BUFFERS)` on safe SELECTs. Do not reset shared statistics.
Flag expensive scans, sorts, repeated queries or lock waits with evidence.
Keep diagnostic overhead separate from normal timings.

## 3. Offline reading and notifications

Use a service-worker-enabled production build on a supported origin.
Follow [PWA testing](../../client/PWA_TESTING.md) and
[Web app and notifications](../web-app-and-notifications.md).

1. Prepare an offline download. Record snapshot size, account, IDs, counts
   and service worker state. Disconnect the browser and verify API traffic
   actually fails. Cold-open or reload offline and read downloaded Articles.
2. Mark several read, undo one to unread, save and unsave another, then
   restart offline. Confirm the final choices and pending indicators persist.
   Check the server has not changed while disconnected.
3. Reconnect, foreground the second tab and monitor replay. Verify one
   effective final state per Article, no lost or duplicate changes, an empty
   pending queue and agreement after reload. Capture recovery time.
4. Check permission denial, opt-in, subscription, authorized test delivery,
   notification click destination and revocation. Check logout isolation.
   Use only the authorized account and device. Distinguish simulated events
   from actual push delivery. Mark unsupported physical-device or provider
   checks **Blocked** with the missing prerequisite. Restore preferences
   and sign back in before continuing.

## 4. Count integrity and continuous scrolling

### Establish the expected counts

Use an independent, account-scoped read-only database check and compare it
with the real API and rendered values in both tabs. Inspect
[API contracts](../rssmonster-api.md) and [read behavior](../marking-articles-read.md).
Record the following at each checkpoint.

| Surface | What to verify |
| --- | --- |
| Sidebar, navbar and mobile menus | Active status, scope, selected and total counts, zero hiding and compact formatting |
| Global Unread and Read | Each actual unread-to-read transition decreases Unread and increases Read once in a stable ungrouped scope |
| Categories and Feeds | Correct owning Feed and parent Category deltas, unaffected siblings and category aggregation |
| Hot, Saved and grouped Events | Apply their own eligibility and grouping rules. Reading alone need not remove a Hot or Saved Article |
| Every Smart Folder | Evaluate its own saved expression, overlap, grouping and limit, including Windows 11 and Silksong |
| List and end actions | Distinguish full matching population, capped result IDs, loaded IDs, visible rows and remaining unread in the open list |

Capture the actual `/api/manager/overview-counts`, `/api/smartfolders/counts`,
Article list, details, observations and synchronization requests. Compare
immediate optimistic values and settled values separately. Measure from
the final action through acknowledgement and visible agreement. Flag
settled mismatches, unexplained rebounds, or convergence beyond two seconds
under the stated online throttle. Record pending requests and retries before
classifying a delay. A reading observation alone must not change read status.

### Repeat the full traversal in each layout

| Layout | Minimum unique unread Articles | Interaction |
| --- | ---: | --- |
| Desktop Reader | 200 | Scroll the list without changing selection first. Then select successive Articles by click or keyboard and verify the previous selection becomes read as configured |
| Desktop Expanded | 200 | Scroll visible Articles past the top of the viewport |
| Desktop Summarized | 200 | Exercise short rows, fast bursts and batch boundaries |
| Mobile portrait | 200 | Use touch scrolling, inspect mobile menus and verify counts in the desktop peer tab |

- Before **each** run, restore the same approved cohort to unread and
  reconcile both tabs. Prefer newly ingested Articles. If necessary, mark
  enough existing eligible Articles unread using supported account-scoped
  operations. Record their origin. Do not fabricate Articles, count repeat
  visits or claim 200 when fewer are available.
- Select **Unread**, **All feeds / all Categories**, no Smart Folder, no
  search, Tag, date or age restriction, no Event grouping and a stable
  chronological sort. Verify effective scroll preferences. Record viewport,
  starting ID order and counts. Keep one observer tab stationary.
- Mix slow scrolling, rapid bursts, pauses, backward navigation and a reload
  while reads are pending. Capture checkpoints before scrolling, at batch
  boundaries, every 25 unique Articles, around reload, at 200 and after
  settling. Resume from the last verified position. Inspect the final page
  and end action on a bounded traversal.
- Track IDs across responses and actual viewport visits. Distinguish virtual
  row reuse, intentional backtracking and reloads from duplicate page
  entries. Verify every expected next batch loads, no skipped IDs or
  premature end prompts, and no off-screen or already-read Article is
  incorrectly changed. Account for the final visible or selected Article.
- Record time to first Article, total traversal, frame stalls, retained DOM
  rows, memory, request and batch counts, next-page latency, synchronization
  latency and count convergence. Report p95 only with adequate samples.
  Separate scripted waits from active scrolling and network time.

## 5. Windows 11 and Silksong Smart Folders

1. Restore eligible matches to unread as needed. Open **Windows 11** with
   **Unread** selected. Preserve the actual saved query and result limit.
   Record the uncapped matching population, capped count and ordered IDs in
   the open list. Check the sidebar and navbar after every batch.
2. Scroll slowly and quickly, pause halfway for a count refresh, then switch
   to **Silksong** while reads are pending. Return to Windows 11 and check
   both tabs. Undo a pending read, reload and verify that the last choice
   wins. Track shared matches separately from unrelated folder changes.
3. Finish the open list. With a limit of 50, a full badge shows `50+`.
   For example, with 88 matches, after reading 24 the live population is
   64 and the badge stays `50+`. After reading 50, 38 remain. The page
   should offer **Load more unread articles** once synchronized. It must
   not claim the entire folder is read or silently mark unseen matches.
   Use the real numbers if they differ. If overflow cannot be exercised,
   report that coverage gap.
4. Load the next list and continue until exhausted. Check uniqueness,
   exact counts below the cap and persistence after refresh. Repeat the
   full folder traversal for **Silksong** and repeat the switching case
   on mobile portrait. Do not change a folder's expression to force a pass.

## 6. Mark all as read

Ensure a nonzero unread population across several Feeds and Categories,
including unloaded Articles and folder matches where possible. Record IDs
and totals. Exit the Smart Folder and clear all restrictions. Select global
**Unread**, disable visible-only marking and verify the action's scope.
Use the UI's **Mark selection read** action for the full selection and
confirm it. Do not substitute a database update.

Verify the affected IDs and totals, including unloaded Articles. Confirm
zero eligible unread across the account, Categories, Feeds and unread-only
folders, matching Read totals, unchanged saved state and no unrelated
account changes. Recheck both tabs, refresh, reopen the application and
confirm no delayed rebound. Account explicitly for new arrivals, exclusions
and folders whose expressions also include read Articles. Leave the tested
account at zero unread unless a different recovery plan was agreed. Restore
temporary preferences, network settings and service schedules.

## Report and diagnosis

Report every scenario, including partial runs, in tables. Use **Pass**,
**Fail**, **Blocked** or **Not run**. Separate unavailable external Feeds,
environment limitations and confirmed RSSMonster defects.

| Phase / scenario | Layout and network | Sample size | Expected | Observed | Result | Evidence |
| --- | --- | ---: | --- | --- | --- | --- |

| Checkpoint / scope | Unique IDs | Expected count | UI | Peer tab | API | PostgreSQL | Pending writes | Convergence |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |

| Operation | Samples | Median | p95 or max | Requests | Resource use | Notes |
| --- | ---: | ---: | ---: | ---: | --- | --- |

For each issue, preserve the first failing checkpoint, sanitized request
sequence, timestamps and affected IDs. Reproduce it in isolation. Trace the
rendered control through the client store, network, controller, service and
database as applicable. Cite exact files and lines. Separate confirmed root
causes from hypotheses. Suggest the smallest fix, a regression test and a
verification procedure. Rank findings by severity and user impact.

Finish with the revision tested, final database state, unresolved risks,
coverage gaps, evidence locations and a release recommendation. Never count
an unexecuted scenario as passed. If using the browser skill, follow its
required closing format.
