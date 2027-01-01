# RSSMonster settings and multi-user end-to-end testing prompt

Run this investigation from the repository root. Follow [AGENTS.md](../../AGENTS.md)
and [GLOSSARY.md](../../GLOSSARY.md). Exercise the current working tree from an
empty installation through repeated crawls, configuration changes and Cleanup.

**Real browser execution is mandatory. Use Playwright (preferred) or the
[rssmonster-browser skill](../../.agents/skills/rssmonster-browser/SKILL.md)
with a real browser for every user workflow.** If neither can drive the UI,
report the run as BLOCKED. Never substitute code review, unit tests, direct
API calls, database writes or fabricated browser results. Run the scenarios,
collect evidence and report findings. A plan alone is insufficient.

Create users, Categories, subscriptions and rules through the rendered UI.
Upload OPML using the file input. Save, revise, cancel, delete, trigger crawls,
read Articles and execute Cleanup through visible controls. Use read-only
API, database, log and network observations to corroborate UI assertions.
Use browser requests to inspect generated RSS output. Do not seed application
records, inject saved state or call mutation endpoints to accelerate setup.
Keep test scripts and fixtures separate from application code. Investigate
without fixing the application, installing dependencies, committing, pushing
or deploying.

## Environment and evidence

- Use a fresh disposable PostgreSQL 18 database and an isolated application
  stack. Verify the actual URLs, database identity and connections of the UI,
  Express API and all workers before any writes. Confirm zero users, Categories,
  Feeds, Articles, crawl history and jobs. Never clear or use a development,
  production or shared database. Stop before writes if isolation is uncertain.
- Use the production client build, real workers and available real inference
  services. Record revision, working tree, browser versions, time zone, model
  versions, capabilities and scheduling defaults. Keep outbound deliveries
  confined to test services. Use dedicated browser contexts and disposable
  accounts. Preserve personal browser sessions. Follow the browser skill's
  authentication instructions when using it.
- Start with Chromium. Repeat critical flows in Firefox and WebKit where
  available. Capture traces where supported, screenshots, console errors,
  failed requests, relevant responses, worker failures and timings from the
  beginning. Protect raw evidence locally. Redact credentials, tokens, private
  URLs, generated Feed URLs and sensitive content from reports.
- Build a coverage matrix before execution. Give each case an ID, account,
  preconditions, input, expected result, UI steps, actual result, evidence and
  status. Inventory every control, supported value and conditional state in the
  running build. Reconcile differences against repository contracts. Report
  unclear requirements as inconclusive. Keep independent scenarios running
  when one fails. Record the original failure before retrying.
- For each setting capture its initial value, change it, save, reopen, reload
  and verify persistence **and its observable effect**. Apply a second distinct
  change. Test cancellation, invalid input, boundaries, repeat submissions,
  failed saves and recovery where applicable. Check another user and a fresh
  session according to account, installation or device scope. Restore temporary
  changes after dependent tests. Check deletion and recreation on disposable
  examples. Wait for observable UI and worker conditions with bounded timeouts.
- Cover every supported option and transition. Exhaust high-risk combinations
  specified below and generate pairwise coverage for remaining interactions.
  Record excluded combinations and reasons. Never equate a successful save
  notification with correct behavior.

## Test data and execution order

Prepare a controlled publisher and a versioned manifest of input items, stable
identifiers, dates, source URLs, expected matches and later revisions. Serve
real RSS 2.0, Atom and HTML over the test network. Keep the application empty
until phase 1. Use normal application fetch and parsing paths. Treat publisher
content as untrusted. Do not weaken network safeguards.

Target the following volumes, recording actual totals and any product limits.

| Account | Role and purpose | Categories | Subscriptions | Smart Folders | Actions |
|---|---|---:|---:|---:|---:|
| Administrator | Admin, broad baseline | 8 | 40 | 6 | 5 |
| Alice | Power user | 15 | 100 | 25 | 20 |
| Bob | Overlapping subscriptions | 10 | 50 | 12 | 10 |
| Charlie | Strict filtering and automation | 8 | 40 | 10 | 15 |
| Diana | Interests and Daily Briefing | 6 | 30 | 15 | 8 |
| Edward | Empty states and defaults | 0 | 0 | 0 | 0 |
| Total | Six accounts | 47 | 260 | 68 | 58 |

Aim for 10,000–25,000 stored Articles across accounts. Include a smaller
deterministic set for exact membership checks and real AI processing. Include
shared and unique subscriptions, multiple languages, short and long content,
HTML, media, missing metadata, multiple authors, ads, official announcements,
empty selections, exact duplicates, syndication, revisions, developing stories,
separate occurrences with similar titles and multiple publishers per Event.

Reserve three independent publisher Feeds per active account for semantic
checks. Keep them enabled for classification and embeddings. Publish separate
reports of the same occurrence with different wording, a syndicated copy,
and a later occurrence with similar wording. Include positive and negative
examples for each phase 16 profile. Keep the high-volume OPML cohort separate
and record effective processing flags per Feed. Wait for imported subscriptions
and initial ingestion to settle before releasing the main batch.

**Execute in order.** Create all users first, then Categories, then many Feeds
including OPML, then Smart Folders, Actions, Official Sources and Scores.
Crawl, reconcile correctness, revise settings and crawl again before completing
the remaining areas. Coordinate scheduled work through supported configuration.
If subscription triggers ingestion, record it separately and hold the main
publisher batch until the rules are saved. Do not mistake already ingested
items for new inputs to an Action.

## 1. Users and baseline

Create the initial administrator with the local `setup:admin` command and
register five regular users through the supported UI. Check empty states,
initial counts, duplicate and invalid names,
email validation, password confirmation, login and account edits. Keep six
independent sessions. Open every available Settings section, including lazy
loads. Check that regular users lack administrator controls and see no other
account's subscriptions, folders, rules or history.

## 2. Category configuration

Create the Categories before subscribing. Include news, technology, AI, gaming,
science and other topics. Exercise icons, pinning, manual reordering, renaming
and Event clustering choices (Server default, Aggressive, Moderate, Conservative).
Test blank, whitespace, duplicate, similar, long, numeric, accented, non-Latin,
emoji and punctuation-heavy names. Cancel and double-submit. Delete an empty
temporary Category. After subscriptions exist, move Feeds and test deleting
a populated temporary Category against the documented association behavior.
Verify navigation, counts, persistence and isolation.

## 3. Manual subscriptions and Feed setup

- Add direct RSS and Atom URLs, discovered websites with zero, one and several
  candidates, HTML/XPath previews, custom names and descriptions, existing and
  inline Categories, and test HTTP Basic authentication. Exercise initial crawl
  periods of seven days, one month, three months, one year and everything.
- Try repeated URLs, equivalent variants, redirects, different Categories,
  different users and unsubscribe/resubscribe. Verify actual identity rules.
- Distribute active, disabled, pinned and unpinned subscriptions. Cover adaptive,
  5/15/30-minute, 1/2/6/12-hour, daily and manual-only refresh. Cover ongoing
  admission windows of three days, one/two weeks, one/three months and one,
  three and five years. Exercise all four combinations of AI analysis and
  embedding generation. Use zero, one and several tags.
- Test item filters on title, content, URL, author and category, supported
  combinations and exclusions, case, Unicode, empty and invalid expressions.
  Include both matching and nonmatching publisher items.

## 4. OPML

Complete the target subscription volume through browser uploads. Prepare
files with five simple subscriptions, multiple and nested Categories, 100
subscriptions, duplicates, existing subscriptions, mixed valid/invalid URLs,
Unicode and XML escapes, missing titles/descriptions, malformed XML, empty
documents and mixed existing/new Categories. Check preview counts, duplicate
flags, selection and deselection, Category reassignment and creation,
description edits and cancellation. Compare resulting URLs, names, descriptions
and Category membership to each manifest. Repeat imports under the same and
another account. Check partial failures, reload and absence of unintended copies.

## 5. Smart Folders

Create folders before the main crawl. Include unread, read, saved, opened
originals, Hot, one tag containing spaces, title, author, text, English, Dutch,
German, French, Spanish, freshness, deliberately empty and compound selections.
Exercise every publication and first-seen preset, custom hours/days, Event and
non-Event, developing and non-developing, minimum counts 2/3/5/10, limits
50/100/250/500, all sorts, grouping and scroll-read preferences. Test dependent
and incompatible controls. Inspect and copy generated expressions. Rename,
edit, cancel, save a copy, verify the original, delete the copy and reload.
After ingestion compare exact membership, order, limits, pagination and counts.
Verify folder-owned sort/grouping and restoration when leaving the folder.

## 6. Actions

Create Discard, Saved, Read, Opened originals, Mark as advertisement, Mark as
low quality and Assign tag rules. Exercise keywords, phrases, multiple fields,
case, punctuation, partial words, Unicode, supported logical combinations and
invalid/empty conditions. Provide positive and negative controls for each rule.
Include overlapping tags, Read plus Saved, Saved plus Opened originals, both
score overrides, tag plus Saved, Discard plus other rules and no matches.
Determine execution order from the contract. Test reordering, edits, tag
normalization, cancellation, deletion and recreation against fresh items.

## 7. Official Sources

Configure organizations with root domains, subdomains, multiple domains,
enabled and disabled entries. Test case, www variants, whitespace, duplicates,
invalid domains, missing fields and similar unrelated domains. Verify actual
matching rules, indicators, trust explanations and account scope. Later rename,
disable, change and remove entries. Compare existing and newly ingested items.

## 8. Scores

Start with thresholds off for the administrator, moderate Overall quality for
Alice, Ad-free content for Bob, strict combinations for Charlie, Writing quality
and Tone for Diana and defaults for Edward. Exercise each threshold independently
at 0, 1, 25, 50, 75, 99 and 100 plus invalid boundaries. Test combined advanced,
overall plus advanced, disabled and empty-result profiles. After processing use
actual observed scores to place thresholds below, at and above a known value.
Check waiting, processing, failed, disabled and completed analysis, including
Action-supplied scores and exemptions. Verify visibility and count restoration.

## 9. Initial crawl

Release the main batch and click Fetch new articles. Observe loading, refresh
history, Feed health, worker progress, AI Processing and completion. Record
publisher items, admission eligibility, item filters, Action effects, persisted
Articles, revisions, canonical duplicates, failures, AI eligibility and visible
results per subscription. Respect actual processing order. Repeat unchanged
and check identity, read/save state, duplicate prevention and count stability.

## 10. Correctness checkpoint

Before further configuration changes, reconcile the manifest, rendered results,
API observations and stored records. Compare IDs and set differences, not just
totals. Inspect titles, URLs, Feed and Category ownership, publication and
first-seen dates, authors, description, visible content, images, tags, state,
scores, official status, Events, duplicates and recommendation eligibility.
Keep publisher source, sanitized HTML and visible text distinct.

Reconcile All feeds, Categories, Feeds, Smart Folders, Unread, Read, Saved, Hot,
Opened originals, Pinned, Top Tags, search and grouped/ungrouped results using
their respective scopes. Check loaded versus total results. Trace Action tags
into folders, Read into counts, score changes into visibility, Feed moves into
Category counts and saved state into all relevant views. Distinguish manual-only
from disabled Feeds. Check shared publisher items under different accounts.

Maintain a cross-feature ledger keyed by account, Feed, publisher item and
Article ID. Snapshot it before and after each wave, feedback, preference
changes and Cleanup. Trace at least one inclusion and one exclusion through
Actions, Scores, Smart Folders, Generated Feeds and Daily Briefing. Record
the specific predicate responsible for differences between surfaces, including
deduplication, grouping, source minimums, page limits and time windows.
Compare every shared item's owner and state across accounts. Distinguish an
empty response from a check that never exercised an eligible candidate.

## 11. Configuration revisions

In separate batches rename/reorder Categories, move Feeds, change tags, filters
and processing flags, rewrite folders, change Action conditions/types/order,
revise Official Sources, raise/lower Scores, deactivate/reactivate subscriptions
and delete/recreate temporary configurations. Reconcile after each batch.
Distinguish effects on existing Articles from effects on future arrivals.
Preserve representative read, saved, opened and tagged Articles for phase 12.

## 12. Incremental crawls and recovery

Trigger and verify a browser refresh after each publisher wave.

1. New matches and misses for revised rules, folders and Official Sources.
2. Stable identifiers with changed title, description, content, metadata,
   URL and image. Verify revision identity and preservation of user state.
3. Exact duplicates, syndicated items, multiple sources covering one Event and
   similar titles covering separate occurrences. Keep canonical identity and
   semantic Event grouping separate.
4. Temporary HTTP failures, malformed XML, authentication failures, slow and
   empty responses, then recovery. Check failure details, timings, retries,
   health restoration, preserved Articles and lack of unintended duplicates.

Repeat the phase 10 reconciliation after each wave.

## 13. Generated Feeds

Create broad, keyword, tag, status, language, compound, score-filtered and
empty expressions where supported. Copy and retrieve the actual URL. Parse
RSS/XML and check HTTP status, title, description, membership, order, stable
identifiers, links, dates, escaping, HTML and visibility. Rename, edit, disable,
re-enable, regenerate and delete. Verify old and new URL behavior at each step,
including after new arrivals and Cleanup. Never publish private URLs.

## 14. Sidebar configuration

Test total counts, decluttering, zero-count hiding, favicons, pinned Categories
and Feeds, collapsible groups and visible-only bulk reading with hidden and
unloaded Articles. Test inactive Feed hiding at 30/60/90 days with cases on
both sides of each boundary and at the cutoff. Verify inactive access. Reorder
Pinned, Smart Folders, All feeds, Top tags and Categories repeatedly. Exercise
manual, name, selected count, total count, recently active, personal interests
and current-selection sorting. Recheck after reads, arrivals, moves, renames,
preference changes and Cleanup. Revisit interest sorting after phase 16.

## 15. Reading and presentation preferences

Exercise all supported desktop combinations of the following 150 candidates.
Record feature gates and unavailable combinations.

- Reader, Expanded, Summarized, Summary bullets, Headlines.
- Newest, Oldest, Top Stories, Recommended, Quality & source trust.
- No grouping or Events.
- Light, Dark or System theme.

Repeat representative combinations across all statuses, Category, Feed, Smart
Folder and search selections. Check Reader Small/Medium/Large text, pane
navigation, next/previous, resizing and reload. Test scroll-read with slow and
rapid scrolling, keyboard navigation and selection changes. Check developing
Events, high-trust priority, original-link tab behavior, default versus last-used
startup, new-only versus full lists, age and date ranges, publication versus
first-seen boundaries, combined queries, empty results and clearing filters.
Verify read state, focus, order, pagination, persistence and restoration.

## 16. Your interests

Develop distinct engagement histories through actual reading, scrolling, time
spent, saving, opening originals, More like this, Not Interested and Feed muting
where available. Use Apple/technology for Alice, news/business for Bob, gaming
for Charlie, AI/science for Diana and no engagement for Edward. Wait for eligible
processing. Inspect, search, filter and sort learned interests and evidence.
Mute, reload, verify effects and unmute. Check account ownership and empty states.
Verify every eligible Article has a finite Recommended score, unmatched interest
is neutral and hidden Articles stay excluded. Check observed ordering and ties.
Do not require invented model scores, cluster memberships or nonzero matches.

Record per-account counts of admitted, embedded, evaluated, neutral, positive,
negative, duplicate and discarded Articles. Separate unevaluated defaults
from evaluated neutral scores. Recompute Recommended from observed inputs
and configured weights at a common timestamp, including rule and Hot boosts.
Check the browser's returned IDs against the eligible set and verify rank
after applying the documented diversity adjustments. Inspect Island support
IDs for ownership and verify the same Article before mute, after reload and
after unmute. Never export embedding vectors or model caches with evidence.

## 17. Daily Briefing

Exercise developing Events, developing-only, Hot, unread-only, interest-matched
only, high-trust priority, scroll-read, 24 hours versus seven days and minimum
distinct sources 1–5. Cover every pair and targeted broad, breaking, high-trust,
personalized, unread, strict, Hot and empty combinations. Verify conditional
controls, time boundaries, distinct source counts, Event membership, selection
order, counts and actual read behavior. Compare before and after new arrivals,
preference revisions, reload and a different user's session.

For each browser response record the effective filters, Event and representative
IDs and context counts. Reconcile representatives with their owners and
Events. Include a positive multi-source case and a stricter empty control.
For incompatible switches assert the effective last choice after reopening.

## 18. Article Cleanup

Run last among destructive feature tests, only on disposable test data. Prepare
equivalent independent cohorts through UI subscriptions and controlled crawls
so earlier deletions cannot invalidate later cases. Include old and recent
unread, read, saved, opened, overlapping protected states, duplicates, Event
members and tagged Articles across multiple Feeds.

- Exercise all eight combinations of protect unread, saved and opened originals.
- Test days, weeks, months and years immediately before, at and after cutoffs.
  Check blanks, invalid values and accepted minima/maxima.
- Test per-Feed and total limits separately and together, below/at/above limits,
  equal timestamps and protected counts exceeding limits. Verify count limits
  take precedence over age, oldest unprotected Articles go first and protected
  Articles can keep totals above limits.
- Before each run capture IDs and independently calculate survivors. Cancel
  first and verify zero deletion. Execute through the UI, compare removed and
  retained IDs, repeat for stability and crawl again. Distinguish retention
  deletion from manual deletion tombstones. Verify other users, sidebar counts,
  folders, Generated Feeds, Events and Daily Briefing.

## 19. Multi-user and concurrency regression

Repeat isolation checks across every focus area, respecting shared server and
device settings. Exercise concurrent read/save on shared sources, score edits
during another user's crawl, OPML during briefing use, Action edits during
arrivals and isolated Cleanup while others browse. Use two tabs for conflicting
preference changes, read state, reload during save and closing pending dialogs.
Verify authoritative state after reload, error recovery and no cross-user leaks.

## 20. Final browser regression

- Check 1920×1080, 1440×900, 1280×800, 1024×768, 1023×768, 880×900,
  879×900, 768×1024, 767×1024, 390×844 and 360×800. Inspect supported layouts
  in light and dark modes, overflow, clipping, long labels, large counts,
  controls, dropdowns, sticky footers, loading, empty and error states.
- Test Tab, Shift+Tab, Escape, Enter, Space, arrows, focus containment and
  restoration, accessible names, validation, disabled controls and touch.
- After normal runs, use isolated browser fault injection where supported for
  slow/failed Settings loads, saves, Article retrieval, subscription and OPML
  failures, network interruption, stale assets and retries. Remove overrides,
  verify recovery and ensure no silent data loss or false successes.
- Repeat critical creation, revision, crawl, membership and isolation checks.
  Compare final state to the recorded baseline and intended changes. Preserve
  evidence before disposing of run-owned resources.

## Required outputs

Return reusable browser automation and publisher/OPML fixtures where supported,
a run log, coverage matrix, reconciliation report, protected evidence paths,
prioritized defect register and recommended fixes. For browser-skill-only runs
without exportable automation, provide reproducible browser steps and disclose
the missing automation or traces. Include browser, viewport, account, input,
steps, expected/actual results, screenshots or traces and reproducibility per
defect. Separate confirmed failures from suggestions.

Report totals by phase and status: PASS, FAIL, BLOCKED, INCONCLUSIVE,
NOT APPLICABLE and NOT RUN. Distinguish planned cases, executed cases and
assertions. The planning estimate of roughly 1,295 scenarios is not a result
or a quota. Report actual coverage, gaps, runtime, browser limitations and
unavailable dependencies. Never claim full coverage with outstanding gaps.

Prioritize P0 data loss or cross-user exposure, P1 incorrect ingestion,
filtering or lost configuration, P2 incorrect counts, sorting or interaction,
P3 minor visual issues and P4 improvements. Preserve the baseline findings
for a separate fix and regression pass.
