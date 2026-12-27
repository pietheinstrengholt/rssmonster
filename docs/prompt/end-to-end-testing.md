# RSSMonster 3.0 end-to-end testing prompt

Run this investigation from the repository root using Playwright or the
`rssmonster-browser` skill. Follow `AGENTS.md` and `GLOSSARY.md`. Exercise the
rendered application against the real API, PostgreSQL, workers and inference
service. Use the **current RSSMonster development database** and the account
with username **piethein** that owns **Windows 11** and **Silksong**. Preserve
real subscriptions, expressions, limits, scores and preferences except for
the controlled tests below. Do not substitute seed data, mocked responses
or a synthetic benchmark account.

For optional development login, use `ENABLE_DEVELOPMENT_LOGIN=true` and set
`DEVELOPMENT_LOGIN_USER_ID` to the verified positive numeric ID of **piethein**.
Verify the authenticated account before proceeding.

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

**Count integrity takes precedence over all other coverage.** Apply the
section 4 checks throughout. After ingestion, prioritize sections 4–6 and
the count cases in 7–12 over performance repetitions and optional features.
Run the destructive global action in section 13 last. Preserve evidence
and isolate any unexpected writes before another reset.

Record original settings and restore temporary changes after each case,
including interrupted runs. Include folder presentation edits, cohort resets
and the second crawl in the approved plan. Obtain separate authorization
for additional accounts, subscription or automation changes, feedback with
lasting effects, external deliveries or service interruptions. Use browser
network controls for isolated failures without fabricating responses.
Mark missing prerequisites **Blocked** and continue independent checks.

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
- Coordinate a second account-scoped crawl during section 9 after the first
  has settled. Compare unchanged items, conditional responses, revisions
  and genuine arrivals by source identity. Check that unchanged items do
  not create extra Articles and revisions preserve identity, read and saved
  state while updating accepted content. Inspect cross-Feed duplicates and
  canonical links alongside similar but distinct stories.
- Compare disabled and manual-only Feeds under scheduled and explicit
  refresh rules. Observe recovery of a previously failed Feed in health
  and history. During the second crawl, check repeat-click protection and
  overlapping refresh handling without launching another parallel job.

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

Rapidly replace and clear searches under latency, then select a Smart Folder
before the old response arrives. Reject stale results and counts. Recover
from malformed expressions and empty results with a valid query. Combine
search with Unread, Saved, Category, Feed and Tag restrictions in supported
combinations. Switch sort, age cutoff and calendar range mid-pagination.
Verify fresh page boundaries, stable date bounds across pages and publication
times near local midnight against UTC. Exercise filtered reads in section 8.

### Timed sidebar navigation

Use the desktop sidebar with **Summarized** view, **Recommended** sort,
All categories selected and scroll marking disabled. Start outside Daily
briefing. Choose an account with at least one Tag under Opened originals
and a visible Category with a Feed. Repeat the route six times, returning to
All categories before each repeat. Exclude setup clicks from the measurements.

1. Click **Daily briefing**, then **Unread**, **Read**, **Saved**, **Hot** and
   **Opened originals**.
2. Wait for Top tags in Opened originals and click its first displayed Tag.
3. Click the first Category immediately below **All categories**, then the
   first Feed shown inside that Category. Keep Opened originals selected.

For every click, time the wait from the browser click event until the matching
Article response has arrived and the first returned Article appears with text
or the correct empty state is visible. Verify that every Article request uses
`sort=recommended` and `viewMode=summarized`. Check the active sidebar item,
filters, Article IDs and counts. Use displayed order, excluding pinned shortcuts.
Record the actual labels, wait and Article API times in milliseconds, initial
page size and total matches. Report the first run, median and maximum by step.
Flag missing targets and stale results explicitly. Compare persisted read
states before and after the route.

## 3. Offline reading and notifications

Use a service-worker-enabled production build on a supported origin.
Follow [PWA testing](../../client/PWA_TESTING.md) and
[Web app and notifications](../web-app-and-notifications.md).
You may need to install the PWA when seeing the Install RSSMonster pop-up.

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
5. Interrupt a replacement download and inspect the prior snapshot and
   failure status. Check clear-download safeguards with pending intent
   without discarding it. Verify offline counts reflect download scope
   and unavailable account totals are hidden.
6. Keep the browser online but block API access locally. Confirm downloaded
   Articles remain readable and edits survive failed validation. Restore
   access and foreground the app without a reload or connectivity event.
   Repeat with intermittent connectivity and simultaneous recovery in an
   installed PWA and browser tab. Apply section 7 replay checks.
7. Exercise session expiry while offline and sign back in. Verify no replay
   under an invalid session. With a separately approved account, check
   snapshot isolation, stale tabs and resumption by the original owner.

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
the final action through acknowledgement and visible agreement.
Use two seconds as the normal online convergence target
including under 220 ms latency. Flag slower runs and separate batching,
retry delays, peer takeover, background throttling and polling from settled
mismatches and unexplained rebounds. A reading observation alone must not change read status.

For every mutation capture T0 (interaction), T1 (optimistic UI), T2 (server
acknowledgement) and T3 (both tabs, API and database agree). Correlate IDs
with batches and record unavailable stages explicitly. Compare before/after
state per ID against independently expected transitions. List missing,
unexpected, duplicate and pending transitions even when totals agree.
Separate repeated requests from repeated effective writes.

### Required sort and grouping matrix for sections 4 and 5

| Run | Sort | Grouping | Independent check |
| --- | --- | --- | --- |
| A | Newest | None | Turn off **Prioritize trusted feeds in Unread** for strict chronology. Verify publication order, ties and individual Article transitions. |
| B | Recommended | Events | Verify effective ranking, Event representatives, developing Articles and standalone Articles. Record developing coverage settings and tie order. |

Run **both pairs separately for every layout below and for each named
folder in section 5**. Verify controls, outgoing query and returned order
after every switch and reload. Record each combination separately. Restore
the same eligible unread cohort before each run and capture a fresh order.
Test trusted Feed priority separately, then restore its original value.

In B, count displayed rows, distinct Events and underlying Article IDs
separately. Map each grouped row to eligible unread canonical members before
reading. Verify each member changes once, including eligible members from
other Feeds. Check exclusions and date bounds for the operation. In A,
reading one Article must leave its siblings alone. Compare grouped counts
with the grouped result and ungrouped deltas with actual Article changes.
Never use a single row decrement as proof of a single Article transition.

### Repeat the full traversal in each layout

| Layout | Minimum unique unread Articles | Interaction |
| --- | ---: | --- |
| Desktop Reader | 200 | Scroll the list without changing selection first. Then select successive Articles by click or keyboard and verify the previous selection becomes read independently of scroll marking |
| Desktop Expanded | 200 | Scroll visible Articles past the top of the viewport |
| Desktop Summarized | 200 | Exercise short rows, fast bursts and batch boundaries |
| Desktop Headlines | 200 | Expand and collapse rows, then scroll past them |
| Desktop Summary bullets | 200 | Vary content heights and scrolling speed |
| Tablet portrait | 100 | Navigate and change selections by touch |
| Mobile landscape | 100 | Rotate during pagination and recheck position |
| Mobile portrait | 200 | Use touch scrolling, inspect mobile menus and verify counts in the desktop peer tab |

- Before **each** run, restore the same approved cohort to unread and
  reconcile both tabs. Prefer newly ingested Articles. If necessary, mark
  enough existing eligible Articles unread using supported account-scoped
  operations. Record their origin. Do not fabricate Articles, count repeat
  visits or count unseen Event members toward the viewport minimum.
  Report shortfalls by layout and pair.
- Select **Unread**, **All feeds / all Categories**, no Smart Folder, no
  search, Tag, date or age restriction. Apply the current matrix pair.
  Verify effective scroll preferences. Record viewport,
  starting ID order and counts. Keep one observer tab stationary.
- Mix slow scrolling, rapid bursts, pauses, backward navigation and a reload
  while reads are pending. Capture checkpoints before scrolling, at batch
  boundaries, every 25 unique Articles, around reload, at the layout minimum and after
  settling. Resume from the last verified position. Inspect the final page
  and end action on a bounded traversal.
- Track IDs across responses and actual viewport visits. Distinguish virtual
  row reuse, intentional backtracking and reloads from duplicate page
  entries. Verify every expected next batch loads, no skipped IDs or
  premature end prompts, and no changes outside the expected Article or
  grouped Event scope. Account for the final visible or selected Article.
- Record time to first Article, total traversal, frame stalls, retained DOM
  rows, memory, request and batch counts, next-page latency, synchronization
  latency and count convergence. Report p95 only with adequate samples.
  Separate scripted waits from active scrolling and network time.

### Count boundaries and reversals

- Exercise Unread → Read → Unread, including the last unread Article in a
  Feed, Category and folder. Check zero hiding and the first restored badge.
  Save an unread Article, read it, then unsave it. Verify Saved and read
  state independently at every step and after reload.
- Alternate selections rapidly with earlier count requests still pending.
  Capture response order and reject stale overwrites. Background the peer,
  resume it and verify automatic convergence without a manual refresh.
- With scroll marking enabled, rapidly scroll forward across loaded rows
  between frames. Compare the ordered IDs passed above the viewport with
  read transitions, including rows never rendered. Verify skipped rows gain
  no exposure or attention. Repeat with scroll marking disabled and with
  scroll restoration. Neither should mark skipped rows read.
  Revisit manually restored unread Articles.
  Check explicit choices survive automatic reads. Repeat with pending
  reads immediately followed by bulk marking and check for double changes.

## 5. Windows 11 and Silksong Smart Folders

Run the entire sequence for **Windows 11 and Silksong in A, then both
again in B**, on desktop and mobile portrait. First capture each original
folder's behavior. [Smart Folders](../smart-folders.md) derive presentation
from the saved query. Where necessary use the authorized Settings editor
to temporarily set only `sort:desc grouping:none` or
`sort:recommended grouping:event` on the same IDs. Preserve all predicates,
quoted values, limits and other settings. Check for conflicting tokens and
forced grouping from developing coverage. Verify the saved query, active
folder ID and effective presentation in both tabs. A detached search does
not count. If a pair cannot be applied without changing eligibility, mark
that combination **Blocked**. Restore and verify original definitions after
each pair. For folders with explicit `unread:true`, record and temporarily
enable folder-specific scroll marking for traversal, then repeat a short
disabled control. Restore the original switch. If unsupported, use manual
reads and report automatic marking as blocked.

1. Restore eligible matches to unread as needed. Open **Windows 11** with
   **Unread** selected. Verify the intended query and effective limit.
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
   not claim the entire folder is read or mark unseen matches
   outside the expected grouped read scope.
   Use the real numbers if they differ. If overflow cannot be exercised,
   report that coverage gap.
4. Load the next list and continue until exhausted. Check uniqueness,
   exact counts below the cap and persistence after refresh.
   Repeat with **Silksong** as the starting folder.
5. For limit L check L+1, L, L−1, 1 and 0 where attainable (51, 50, 49,
   1 and 0 for L=50). Exactly L still shows a plus. Apply the example
   above only to one-for-one transitions. Recompute grouped membership,
   capped rows and remaining unread after each batch. Expand related
   coverage and verify extra rows do not inflate the end action. Track
   shared IDs, folder-exclusive IDs and unrelated folders independently.
6. Delay or interrupt count requests. Verify last-known counts, unavailable
   values and **Retry counts** or **Retry** recovery. Finish scrolling with
   writes pending. Check **Updating read status…**, the remaining snapshot
   action and overflow after acknowledgement. Switch folders during the
   final action and ensure late completion cannot replace the new list.

## 6. Daily Briefing

1. Select **Daily briefing** from the sidebar and repeat via **Show** on
   mobile. Start with all sources and no Tag. Verify AI availability,
   saved period, source thresholds, Hot and developing coverage settings
   against [Daily Briefing](../daily-briefing.md). Record the generated
   overview, eligible Article and source totals, highlights, ordered list
   IDs and unread subset. Distinguish highlights from collection rows.
   Verify the list remains usable if the overview request fails.
2. Open **Tune your briefing**, enable **Only unread articles** and **Mark
   as read while scrolling**, then save. Set ordinary Unread scroll marking
   off to prove independence. Verify persistence after reopening. Restore
   eligible real Articles to unread as approved if necessary.
3. In desktop Expanded and mobile portrait, traverse the full Briefing.
   Pause on the introduction, scroll slowly past individual Articles,
   then use fast bursts, pauses, backtracking and page boundaries. **Prove
   automatic reads before using any manual or end action.** Record each
   visible ID crossing above the viewport and its synchronized transition.
   Check skipped rows, the final visible Article, explicitly restored
   unread choices and any grouped Event effects against section 4.
4. Reconcile at the start, every batch, every 25 unique Articles, after a
   pending-read reload and at completion. Compare the remaining unread
   snapshot with the end action, global totals, Feeds, Categories and
   overlapping folders in both tabs, API and database. Save an Article
   and verify persistence. Complete the snapshot and check that later
   arrivals outside its scope remain untouched. Reopen and verify fresh
   membership, including the empty state when applicable.
5. Restore the cohort, disable Briefing scroll marking and enable ordinary
   Unread scroll marking. Repeat scrolling in Expanded. Expect no automatic
   reads there and verify normal Unread still works. Disable **Only unread
   articles**, verify the scroll option is unavailable and check mixed
   read/unread membership. Test both periods, Hot inclusion and mutually
   exclusive learned-preference and developing-story filters. Restore
   both collections' settings and verify them after reload.

## 7. Concurrent tabs and interrupted synchronization

- Close the writer tab during a burst before reads are sent. Observe the
  peer taking over pending work. Repeat with all tabs closed and reopen.
  Record lease recovery time, queue depth, effective writes and counts.
- Read in A, then explicitly restore the same Article to unread in B.
  Reverse the order and repeat with a delayed acknowledgement. Change
  server state from the online peer while the other browser is offline.
  Record intent order, server versions where available and the conflict
  outcome. Verify the last accepted choice persists across both clients.
- Interrupt a write after submission but before acknowledgement. Confirm
  whether it committed, correlate the retry by operation UUID and verify
  one effective transition. Check pending indicators survive failure and
  clear after successful reconciliation, including recovery by the peer.
  Report an unproven interruption point as a coverage gap.

## 8. Bulk-read scope and selection boundaries

Use separate restored cohorts with visible, loaded off-screen and unloaded
matches plus excluded controls. Capture the target IDs at click time.

- Enable visible-only sidebar marking. With hundreds loaded where possible,
  verify **Mark all visible as read** targets viewport intersections. Test
  empty and loading states without broadening scope. Disable visible-only
  and verify **Mark selection read** includes unloaded matches.
- Repeat with a Category, Feed, Smart Folder, search, Tag, calendar range
  and age cutoff. Switch Category or folder before acknowledgement. Check
  the original target, protected exclusions, pending automatic reads and
  the new active selection after completion. Include a failed request and
  retry. Verify cancel leaves state unchanged where confirmation is offered.
- In Reader and Expanded, exercise **More actions** separately for visible
  reads, above, below, older, save visible and mark visible originals opened.
  Use Recommended order so list position and publication time can differ.
  Relative reads exclude the current Article and use loaded rows. Check
  unavailable actions, grouped scope, unchanged unrelated fields and that
  marking originals opened does not launch a batch of publisher tabs.

## 9. New arrivals, snapshots and pagination recovery

- Halfway through an Unread traversal, run the second crawl from section 1.
  Record the original snapshot, unread baseline and new matching IDs.
  Confirm stable pagination, peer count refresh and no silent replacement
  of either selection. Check arrivals in an overlapping Smart Folder.
- Dismiss the arrivals banner and verify unchanged state and baseline.
  Open **new-only** on a subsequent opportunity with older unread matches
  still present. Verify a fixed cutoff across pages. Mark only the new
  snapshot read, return to full Unread and reconcile older matches and
  later arrivals. Check a full refresh advances the baseline. If arrivals
  disappear before opening, verify recovery to the normal list.
- Interrupt a continuation request. Verify a visible error, bounded retries,
  no premature end action and successful manual retry without gaps or
  duplicates. Switch selections during a delayed page and reject obsolete
  results and errors. If the server requires a cursor restart, verify a
  fresh coherent snapshot. Record an unavailable restart case separately.

## 10. Events, Saved Articles and Article identity

- Follow [Events](../events.md) through expanding and collapsing coverage,
  inspecting sources, and reading the same restored cohort grouped and
  ungrouped. Compare representative, developing and standalone IDs before
  and after. Check already-read, hidden and out-of-window siblings under
  the applicable read rules. Verify membership alone does not mark read.
  Check later developing coverage with its inclusion preference on and off.
- Save, reload, search for and unsave across layouts. Add and remove an
  approved Tag, filter by it and verify persistence and counts. Recheck
  revised and duplicate Articles from section 1 for retained user state.
- With authorization, compare **More like this** and **Not interested**
  on distinct Articles before and after normal processing. Inspect evidence
  and Recommended ordering without requiring a specific rank change.
  Distinguish explicit feedback from read-state changes.

## 11. Layouts, preferences and additional feature coverage

- With scroll marking disabled, pass 100 unique Articles in each supported
  continuous layout. Verify no automatic reads. In Reader scroll the list
  alone, then use J/K, arrows and manual toggles. Leaving a selection
  still marks it read unless explicitly kept unread. Check typing in a
  field does not trigger shortcuts.
- Switch Reader → Expanded → Summarized → Headlines with pending reads.
  Exercise back/forward where supported, orientation changes, long content,
  late images, embeds, sanitized markup, links and missing-content fallbacks.
  Check position, selected ID, filters, counts and layout shifts.
- Change preferences, cancel a draft, then save and reload. Create, edit,
  validate and remove a temporary Smart Folder. Verify peer updates and
  stale draft handling. Exercise logout, expiry and account isolation.
- In separately authorized cases add, edit, move and disable a temporary
  Feed. Export OPML privately and preview duplicate import handling.
  Verify Action matching, execution order and resulting Article state
  without unintended deliveries. Check Generated Feed filters and ownership.
  Test reading with inference unavailable in isolation. Record unavailable
  capabilities separately. Restore changes and remove only test artifacts.

## 12. Sustained use and recovery

Run 30–60 minutes without manual page refreshes. Alternate reading, folder
and Category switching, searches, saving, restoring unread, layout changes,
backgrounding, disconnecting and reconnecting. At five-minute intervals
and after recovery, reconcile section 4 counts and record memory, retained
DOM nodes, request rates, pending queue depth, interaction latency and
frame stalls. Compare similar early and late interactions. Capture drift
before intervention and drain pending writes before the final reset.

## 13. Mark all as read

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

| Checkpoint / scope | Sort / grouping | Unique IDs | Expected count | UI | Peer tab | API | PostgreSQL | Pending writes | Convergence |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |

| Checkpoint / batch | Expected IDs | Actual IDs | Missing | Unexpected | Duplicate transitions | Pending | T0 | T1 | T2 | T3 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

Link large ID sets to protected evidence. Report each layout, pair, folder,
network and Briefing setting separately. Lead with count failures and
unverified combinations. Include T1−T0, T2−T0 and T3−T0 timings.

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
