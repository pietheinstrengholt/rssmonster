# Semantic regression: two batches

Run from `server/`:

```bash
npm run test:semantic-trace
# Same simulation with less console output:
npm run test:semantic-report
```

The simulation has exactly two article inputs:

- [Batch001](../fixtures/semantic-regression-batch001.json): exactly 1,000 articles.
- [Batch002](../fixtures/semantic-regression-batch002.json): exactly 1,000 articles.

One test owns the sequence: load Batch001, run Event assignment, calibrate Islands and score; then load Batch002 for the **same user**,
run incremental Event assignment, calibrate Islands and score again.
There is no semantic reset, third unread load, separate expansion load, or
auxiliary user in this command. The production incremental scope performs Event
work; Island calibration includes confidence-aware interest scoring.
Thresholds, community limits and models remain fixed. Recommended uses the
configured production ranking formula; explicitly requested ranking changes are
compared separately from stored preference scores and memberships.

## Runner and test database

### CI boundary and vector contract

Never commit generated vectors, model binaries or semantic report artifacts in any
format, including compressed snapshots, renamed archives or Git LFS. Keep them local
and ignored. The root `AGENTS.md` defines this contract; `npm run check:vector-artifacts`
checks tracked/staged artifact paths, including force-added files. Filename checks
cannot replace diff review for renamed or embedded data.

`.github/workflows/ci.yml` runs `npm run test:ci`, which uses `vitest.ci.config.js`.
It excludes `tests/semantic/**` and the three local semantic fixture suites:
`tests/helpers/semanticExpansion.test.js`, `tests/scripts/realIncrementalFixture.test.js`,
and `tests/scripts/semanticLongitudinalFixture.test.js`. These files include both
corpus and frozen-vector checks and remain available in the full local suite.
Ordinary Event, Island, recommendation, embedding and other service tests stay in CI.
CI must not generate, download, restore or upload semantic evaluation vectors.
Put new vector-dependent evaluation tests under `tests/semantic/` so they inherit
the CI exclusion; do not add more implicit cache dependencies to ordinary suites.

`npm test` and `npm run test:coverage` still run the complete local suite, including
semantic evaluations, and require the local caches described below. The dedicated
trace/report commands also remain local-only. Missing vectors must fail clearly;
CI exclusion is explicit and does not silently skip missing files in local evaluation.

Both commands above select only
[`semanticRegression.batches.test.js`](semanticRegression.batches.test.js).
They do not run every test under `tests/`.
[`vitest.config.js`](../../vitest.config.js) disables parallel test files and
[`globalSetup.js`](../setup/globalSetup.js) resets the configured test database
**before each Vitest invocation**. The test setup selects `rssmonstertest`; use
a dedicated local PostgreSQL 18 role with its DB_USERNAME, DB_PASSWORD, DB_HOSTNAME
and DB_PORT. Setup applies the migrations and truncates model tables with identity
restart while preserving the migration ledger. Never use a production database. Run database suites
sequentially. There is one reset before the simulation and none between its batches.

| Step | What happens |
| --- | --- |
| Setup | Load frozen taxonomy vectors and create one test user. Taxonomy records are not additional articles. |
| Batch001 load | Insert 1,000 articles, preserving fixture publication times, behavior and cached article vectors. |
| Batch001 processing | `runIncrementalEventsForUser` assigns Events; `runIslandCalibrationForUser` builds/enriches Islands and scores unread articles. |
| Initial snapshot | Compute runtime Recommended scores for all 1,000 articles and collect membership, interest-path and Island diagnostics. |
| Batch002 load | Insert the next 1,000 articles into the same user's existing semantic state. |
| Batch002 processing | Run incremental Event assignment. Score held-out arrivals before applying their optional feedback; then calibrate Islands and score again. |
| Final snapshot | Validate 2,000 articles and Recommended scores, existing Event membership, Event reuse and increased behavioral support in an existing Island. |

The runner uses the production services, not fixture Event/Island IDs or
preassigned memberships. It has a 600-second test timeout. Diagnostics can derive
profiles and explain matches without performing another persisted calibration.
The final snapshot is cumulative: Batch002 metrics describe all 2,000 articles;
its `newEvents`, `reusedEvents` and similar fields describe the second pass.

## Corpus and chronology

Publication timestamps cover September 7–13, 2026, within one simulated week.
Batch001 occupies hours 0–149; Batch002 occupies hours 150–167. A mocked Date clock
advances to just after the last publication in each batch. Real timers continue
running so reported durations measure actual runtime. These are simulation dates,
not assertions about when the real-world events happened.

The consolidation retains all controlled occurrence/expansion/longitudinal rows,
the former unread probe, and all 250 frozen real background articles. It replaces
227 older neutral, unlabelled background rows to keep the total at exactly 2,000.
Feed IDs are remapped without collisions; article text is preserved. Original
publication dates, origin fixture and source IDs remain in regression metadata
for provenance. Corpus names in that metadata are historical
identifiers, not additional files to load.

Both batches include saved, clicks and explicit dislikes. The 160 held-out
articles arrive in Batch002 with no behavior. They are scored against existing
memory before their optional feedback is applied and before the second Island
calibration. Two F1 held-out articles receive saved/click feedback after their
probe scores, and the suite asserts that at least one existing Island gains
behavioral members. This tests an initial state and one evolution step; it does not claim
to simulate four successive feedback/calibration waves.

The suite checks exactly 2,000 stored articles and finite Recommended scores for
all 2,000. A trustworthy interest match is optional: unmatched interest is zero.
Recommended is a runtime calculation, not a persisted Article score column.
The simulation starts at semantic processing, after ingestion; it does not run a
separate duplicate-marking pass. Duplicate exclusion and syndicated-support rules
remain covered by the focused duplicate tests. Do not reinterpret duplicate
rows as additional independent support in production.

A one-week chronology increases candidate competition, but cannot prove
months-long temporal separation or dormant interest recovery. Original timestamps remain available in provenance metadata. Event identity remains
occurrence-based; Islands represent user-specific preferences. Generated labels are not
independent identity evidence. See [semantic architecture](../../services/README.md).

## Reports

Frozen caches track both the selected source-content hash (`contentSourceHash`) and the
normalized/truncated `embeddingInputHash`. `npm run fixture:semantic-vectors`
refreshes stale content-hash metadata on an unchanged embedding-input cache hit,
reusing the vector. Vector JSON files are ignored by Git, so existing local caches
need that maintenance command after a metadata-only content change. The canonical
fixture integrity test validates both hashes for all 2,000 Articles.

Generated, ignored artifacts in `tests/.semantic-regression/`:

- `batch-report.md`: initial/final metrics and runtime.
- `batch-results.json`: per-article scores and paths, Event membership,
  Island confidence diagnostics, persistence outcomes, held-out probes and timings.
- `batches-decisions.json` / `.md`: bounded Event candidate diagnostics and reason
  codes.

Compare distinct Events reused with articles joining existing Events;
these are different counts. Island persistence outcomes expose creation, updates,
merging and retirement where the calibration actually performs them. No Island
merge is forced merely to produce a desired report count.

Recommended coverage and personalization coverage are separate. Inspect positive,
negative and neutral scores, direct Island/behavioral paths, singleton
confidence and held-out versus seed evidence. A passing coverage simulation is
not proof that every expected Event relationship is correct.

## Focused service tests

The semanticGold suite and its npm commands have been removed. The two-batch
simulation remains available through `test:semantic-trace` and
`test:semantic-report`. Use the existing Event, Island, duplicate, and
recommendation service tests for focused validation alongside the simulation.
Historical gold reports describe the removed suite, not current test commands.

Use held-out articles to assess generalization. Never hardcode runtime Event or
Island IDs. Preserve replay safety, no forced below-threshold Island joins,
singleton attenuation, intent-sensitive explicit negative evidence, and bounded
path aggregation in focused regression coverage.

## Local vector caches

All `*.vectors.json` files are generated and ignored, including the formerly
tracked occurrence and expansion caches. Tests do not call inference and fail
clearly when a required batch or taxonomy cache is missing.

```bash
npm run fixture:semantic-vectors
npm run fixture:taxonomy-vectors
npm run fixture:semantic-select -- --model=onnx-community/Qwen3-Embedding-0.6B-ONNX
```

The batch generator uses the locally installed Qwen provider/model cache and
writes one model-qualified vector cache per batch. The selector validates both
batch caches plus taxonomy; separate occurrence/expansion vector files are not required.
Do not commit generated vectors or model-selection state. Run database-resetting
Vitest commands sequentially, then rerun the simulation if its final 2,000-row
test database state is needed for inspection.

## Required before/after workflow for semantic changes

Every semantic architecture or behavior change requires a fresh
`npm run test:semantic-trace` **before implementation and after the final change**,
followed by an explicit comparison. This includes Event assignment, Island
formation/calibration, embeddings or semantic input preparation, confidence,
behavioral fallback, Recommended scoring, semantic eligibility, configuration,
and changes to fixtures/loaders/assertions that affect this simulation.
Documentation-only clarification does not change semantic behavior; verify its
commands and descriptions against code instead of claiming a new semantic run.

1. Read this guide and the affected service README. Run the baseline against the
   current working tree, preserving any existing user changes. Record pre-existing
   failures before editing; a failed baseline is still evidence.
2. Save the trace log, exit status, reports, fixture fingerprints, selected model
   and vector-cache fingerprints. The runner deletes/replaces `batch-results.json`
   and `batch-report.md`, so keeping only the live report directory loses the baseline.
3. Implement the change and run the relevant focused service tests and lint.
   Capture baseline failures too when comparing those contracts.
4. Rerun the trace after the final behavioral change. Preserve the same artifacts
   separately. Keep input articles, dates, feedback, model and vectors identical
   unless changing one of them is explicitly part of the task; disclose any such
   difference rather than attributing all metric changes to production code.
5. Inspect candidate decisions and representative articles as well as the totals.
   Report before, after, delta, intended changes, unexpected changes, existing/new
   failures and limitations. A passing trace is not a substitute for this review.

One way to capture runs from `server/`, in the same Bash session:

```bash
comparison_dir="tests/.semantic-regression/comparisons/$(date -u +%Y%m%dT%H%M%SZ)"
capture_semantic_trace() {
  local output="$comparison_dir/$1"
  local result=0
  mkdir -p "$output"
  git rev-parse HEAD > "$output/commit.txt"
  git diff --stat > "$output/working-tree.txt"
  sha256sum tests/fixtures/semantic-regression-batch00{1,2}.json > "$output/fixtures.sha256"
  sha256sum tests/fixtures/semantic-regression-batch00*.vectors.json tests/fixtures/island-taxonomy*.vectors.json > "$output/vectors.sha256"
  if [ -f tests/.semantic-regression/active-vector-model.json ]; then
    cp tests/.semantic-regression/active-vector-model.json "$output/"
  fi
  touch "$output/started"
  npm run test:semantic-trace > "$output/trace.log" 2>&1 || result=$?
  printf '%s\n' "$result" > "$output/exit-status.txt"
  for artifact in batch-results.json batch-report.md batches-decisions.json batches-decisions.md; do
    if [ "tests/.semantic-regression/$artifact" -nt "$output/started" ]; then
      cp "tests/.semantic-regression/$artifact" "$output/"
    fi
  done
  return "$result"
}
capture_semantic_trace before
# Implement and validate the change, then:
capture_semantic_trace after
```

The capture preserves the actual npm exit status and copies only newly written
reports. On failure, reports may be absent or incomplete; inspect `trace.log` and
never substitute an older successful report. All comparisons remain under the
ignored report directory. Record Node/npm versions and relevant non-secret
configuration differences when comparing across environments; do not dump `.env`
files or credentials into reports. This is an agent/developer workflow, not an
automatic filesystem watcher or a newly added CI hook.

### What to compare

Compare each initial snapshot and each cumulative final snapshot separately:

| Dimension | Required evidence |
| --- | --- |
| Coverage | Input/stored/eligible/scored counts, finite Recommended coverage and neutral unmatched interest. Preserve 1,000 + 1,000 and 100% coverage. |
| Events | Counts, Eventless articles, distinct new/reused Events, articles joining existing Events, stable initial membership, false merges/splits and reason codes. |
| Islands | Active/singleton counts, unassigned profiles, created/updated/archived outcomes, member support growth, cohesion and confidence. Report actual merges only when demonstrated. |
| Interest | Positive/negative/neutral counts, direct/behavioral paths, contribution ranges and intent attenuation. More non-zero scores are not automatically better. |
| Held-out behavior | The explicit `heldOut` array's pre-feedback positive/negative/neutral results and paths, separately from seed/self matches and final post-feedback scores. Broad snapshot “Held-out” metrics mean non-self matches and are not identical to the 160 designated probes. |
| Runtime and tests | Per-phase/total processing time, Vitest wall time, exit status, focused test failures and skips. Startup/reset time is outside the report's processing timings. |

Match articles across runs by stable fixture `sourceId`/URL and scenarios, not
runtime database IDs. IDs in diagnostics identify relationships within a run.
For changed cases, include titles and the relevant Event/interest decision
evidence. Distinguish fixture/timestamp problems, embedding differences and
implementation defects. Do not lower thresholds, force Island membership, retune
Recommended weights, or weaken regression expectations merely to restore previous totals.
If the baseline or after run cannot execute, state the blocker and the missing
comparison explicitly; do not present historical numbers as a freshly measured baseline.

## Named fixture benchmark

[Baseline and review prompt](../../../docs/prompt/personalization-baseline.md)

From `server/`, export the isolated local PostgreSQL 18 credentials and
`DB_DATABASE=rssmonstertest`, `DB_HOSTNAME`, `DB_PORT`, `DB_USERNAME` and
`DB_PASSWORD`. Each capture runs **the resetting test:semantic-trace command**
and requires the same three frozen vector caches. Run sequentially, including
with respect to other tests and trace writers. Names are unique and never reused.

```bash
npm run benchmark:semantic -- baseline-v1
npm run benchmark:semantic -- repeat-v1
npm run benchmark:compare -- baseline-v1 repeat-v1
```

Each successful run keeps its trace log, exit status, decision files, raw reports
and `benchmark.{json,md}` under the ignored `tests/.semantic-regression/benchmarks/NAME/`.
The comparison reads only those archived benchmark files and writes
`against-BASELINE.{json,md}` under the second run. It refuses incompatible report
versions, fixture digests, model, dimensions, clocks or vector hashes. Different
settings are flagged so configuration experiments remain possible. A successful
comparison means the reports were comparable. Check `reproducible` in the JSON
for identical results and settings, excluding runtime and revision metadata.
Keep the original baseline and use a fresh name after every change.

### Interpretation

- **Events.** Measure unordered pairs within each labelled scenario and only
  among Articles already present in that snapshot. Continuity combines baseline
  with follow-up and separates the later occurrence. Explicit same-Event groups
  and non-temporal expansion Event and multilingual groups supply the remaining
  pairs. Temporal expansion cases have remapped clocks. Coverage-only, duplicate
  and other scenarios without these pair expectations are excluded. Eventless
  Articles never count as joined. Precision divides correct joins by observed
  joins, recall by expected joins. Undefined ratios are blank. Each pair counts
  once within its scenario, so larger groups carry more weight. Disagreements
  are diagnostics against the original expectations under the shared simulated
  week, not new test failures or estimates of production accuracy.
- **Interest Islands.** Compare current bounded behavioral support by fixture
  source ID and report preference, confidence and lifecycle counts. Membership
  comparisons ignore runtime Event and Island IDs. Inspect the JSON for all
  changed support sets and individual Article scores.
- **Held-out interest.** Compare the sign of pre-feedback interest to explicit
  positive, neutral and negative labels only. Report emerging, attenuated and
  unlabelled probes separately without inventing target scores. Pairwise
  ordering measures the fraction of cross-label pairs in the expected raw
  Recommended order with half credit for ties.
- **Ranking.** Before optional feedback, rank all canonical unfiltered unread
  Batch002 arrivals without Event grouping using the production Recommended
  sort and Feed balancing. Include Event corroboration in the probe query.
  Repeat with interest and affinity set to zero on in-memory copies. Count
  explicitly positive probes reaching each cutoff. The other arrivals have
  unknown relevance. This is a controlled comparison, not observed engagement.
  Older traces did not load Event metadata for the pre-feedback score.

## Extended fixture benchmark

Use the [extended replay prompt](../../../docs/prompt/personalization-extended.md) for a repeatable comparison.
This opt-in suite uses private local data. The two-batch trace above remains mandatory.
No generated data or model-backed evaluation belongs in CI.

### Prepare once per dataset

From `server/` use the local restored `rssmonster` connection in the server
environment or `.env`. Set `BENCHMARK_USERNAME` to the exact RSSMonster
username in the restore. `DB_USERNAME` selects the PostgreSQL role.
Both preparation modes require an explicit account and stop before writing
files if the username is blank or does not match exactly one account.
Run preparation outside the isolated test environment.

```bash
npm run benchmark:prepare -- extended-v1
```

Preparation reads the selected account's rows in a read-only repeatable-read transaction.
It creates a new, owner-only directory in `tests/.semantic-regression/datasets/`.
It never replaces a dataset. The manifest records file digests and sample sizes.
Article inputs and interaction outcomes are separate. No original Feed URLs,
login records, existing Event assignments, Islands or personal scores are exported.
Treat all files, traces and reports as private. They contain Article content,
reading history or vectors. Do not commit or share them.

### Replay on the isolated test database

Switch to the explicit local PostgreSQL 18 `rssmonstertest` environment described
above. Each replay **resets the test database**. The first argument is a new run
name. The second selects a frozen dataset. The restore is no longer needed.

```bash
npm run benchmark:extended -- extended-v1 extended-v1
npm run benchmark:extended -- candidate-01 extended-v1
npm run benchmark:compare -- extended-v1 candidate-01
```

Reports use the same named directory and comparison commands as the two-batch
benchmark. Keep the three original vector caches and the private dataset fixed.
Incompatible model, fixture, historical file hashes, clocks or scheduled control
inputs prevent comparison. An unavailable private dataset or a missing vector
cache fails the requested replay. The ordinary local suite skips this opt-in run.

### What the simulation measures

The initial snapshot calibrates from eligible historical saves created and saved
before 13 September 2026 UTC. Each of ten batches combines 800 unfiltered
canonical Articles from the restore with 200 Articles from the original fixtures.
The historical sample retains rare interactions first, then fills remaining
slots deterministically by hashed Article ID. Feed identity and Category clustering
behavior are preserved using local stand-ins. Missing real embeddings stay missing.
There are no network crawls or new embedding requests.

| Batch | Controlled evidence and timing |
| --- | --- |
| 1–2 | Initial coverage and subsequent reporting inside the Event cache horizon |
| 3–4 | Behavioral training, then distinct later occurrences for the same subjects |
| 5–7 | Emerging interests, negative feedback, ambiguous coverage and capacity competition |
| 8 | Resume with December arrivals after a gap in observed activity |
| 9 | Score 160 held-out probes before revealing 12 controlled interactions |
| 10 | New competition and a second interest evaluation of the 148 untouched probes |

The seven September windows start on September 13 UTC and last 60, 42, 78,
60, 60, 60 and 60 hours. December 17 starts three 72-hour windows. Production
arrivals keep their timestamps. Controls are retimed across the windows, with
continuations near the boundary. All arrivals start unread. Each batch ranks
its 1,000 arrivals once at the window end using the profile from earlier batches.
The control zeros both personal scores on copies. Both use the production sort
and Feed balancing without Event grouping. Feedback is available for calibration
after ranking, only at or after its own timestamp. Undated historical signals
do not train the profile. The simulation cannot reconstruct intermediate clicks
from a final interaction count and latest timestamp.

Event counts, memberships and Island snapshots are cumulative. Personal scores
and ranks describe arrival time. Inspect the corresponding arrival batch for
an older Article's rank. The historical target columns count timestamped outcomes
through the final cutoff, separately from the controlled probes. Placement counts
sum positions within each batch. This deliberately enriched sample cannot estimate
live engagement rates. Unseen Articles have unknown relevance. The later probe
scores reflect both intervening evidence and the advancing clock.

### Contamination and lifecycle checks

Two additional isolated users receive the same original entries, saves and
publisher correction through the crawl services. One branch also receives repeated
entries, a tracking URL and syndicated content. The retained-duplicate path
starts at the post-embedding boundary with 50 copies of the near-identical
771/772 family and 50 exact copies of an Orion Event member. These 100 records
are separate from the 10,000 arrivals. Check that the duplicate pass selects the
expected canonical records and that replay adds no conversions. Compare Article
identity via the publisher ID, preserve the Event representative and compare
coverage, support, confidence and ranking between branches. Verify inactivity at
day 100 and reactivation of the same Island after new feedback at day 101.
The main mixed corpus starts at semantic processing and does not rerun crawl
identity resolution on already prepared Articles.

## Complete retained history

Use the [history comparison prompt](../../../docs/prompt/personalization-history.md).
This private replay checks ranking against the selected account’s reading
history alongside the two fixture suites. Keep all datasets, titles, reports and vectors local under
`tests/.semantic-regression/`. Use fresh names and run from `server/`.

### Capture and replay

1. Outside the test shell, use the local restored `rssmonster` connection settings
   in `.env` and set `BENCHMARK_USERNAME` to the RSSMonster username to export.
   Run `npm run benchmark:prepare -- history-v1 --history` once. The
   read-only repeatable-read cursor streams pages of 500 in creation order,
   verifies owner joins against the eligible count and hashes Articles and
   outcomes separately. No sampling, synthetic probes or remote inference.
2. With the isolated PostgreSQL 18 `rssmonstertest` credentials described above,
   run `npm run benchmark:history -- history-v1 history-v1` (run name, dataset).
   This resets the isolated DB. Run alone. It uses the frozen taxonomy cache and
   the vectors already present in the restore. Missing Article vectors remain
   missing. The first run builds both the evidence and the ranking report.
3. For changes to Event assignment, Island formation, interest, affinity or
   evidence inputs, repeat step 2 with a fresh run name and the same dataset.
   For changes only to final ranking, run
   `npm run benchmark:rank -- trial history-v1` (new run, full replay run).
   This verifies and reuses the saved vector-free features without a database.
   It cannot evaluate upstream changes.
4. Run `npm run benchmark:compare -- history-v1 trial`. Read the Markdown and
   JSON under `benchmarks/trial/`. Each successful run refreshes a local
   `benchmarks/history-<key>.md` leaderboard sorted by deep-read NDCG@10.
   Inputs, gap, taxonomy, evaluated IDs, labels and session boundaries must
   match. Preserve the source run. Bump the input version when changing
   evaluation or replay semantics. Use `HISTORY_GAP=15` or `HISTORY_GAP=60`
   on full runs for sensitivity checks with separate leaderboards.

### What the simulation knows

- All retained, unfiltered canonical Articles enter the Event pipeline in
  creation order, including unseen background arrivals. Each session ingests
  through its opening time, followed by any remaining arrivals after the last
  session. The replay uses the current incremental Event service, independent
  of the restored Event assignments, scores and Islands.
- Order first exposures by `firstSeen`. Start another session after a gap over
  30 minutes or when an Article arrived after the current session opened.
  Each Article competes once. This reconstructs sets of exposures, without
  original page positions, search context, repeated impressions or unseen
  alternatives. Ranking is at Article level without Event grouping.
- Build and persist Islands at the first session each UTC day. Use the same
  evidence clock until the next refresh. Reveal only timestamped signals
  strictly before refresh, holding back any Article with a pending first
  exposure. Earlier historical saves without recorded impressions can train.
  Aggregate counts become available at their latest recorded interaction.
  Status changes and bulk reads provide no preference evidence.
- Use retained content, category behavior, vectors and content quality as
  fixed inputs. Revisions, removed records and original enrichment availability
  cannot be recovered. Freshness uses session opening time. Use neutral Feed
  trust, dated rule tags and no Hot boost because past Hot state is unavailable.
  The Feed prior uses earlier dated deep reads and first exposures with a
  fixed smoothing prior of two hits per hundred exposures.
- Credit deep reads (attention bucket at least 3), saves, original opens and
  explicit feedback only with their own timestamps on or after first exposure.
  Outcomes may occur later than the session. Recent sessions have less time
  to accumulate them. No action does not establish dislike.

### Reading the results

Use sessions with at least ten candidates to avoid guaranteed top-ten hits in
short visits. Check the separate 50+ candidate table when comparing longer
cutoffs. Binary deep-read NDCG and reciprocal rank average over sessions with
at least one dated deep read. Recall pools target Articles, including those
in multi-hit sessions. Pairwise AUC counts the share of deep-read versus
other exposed pairs ordered correctly within sessions after tie-breaking.
Same-Feed AUC restricts those pairs to one Feed. Diversity averages distinct
Feeds and repeated Event slots in the first ten. Missing denominators display
as dashes. Lower negative-feedback recall is preferable.

Neutral removes both personal signals while retaining Feed balancing. Each
No… row removes one component. Interest, Affinity and FeedPrior are standalone
orders with newest-first ties. Check the paired difference against Neutral,
Newest and Top Stories alongside the point ranking. The interval uses 2,000
deterministic resamples of UTC days containing positive sessions. Monthly
results show consistency over time. These intervals describe variation within
the observed sample. Reusing the same history to select changes introduces
selection bias. Reserve future observations for independent confirmation.

## Affinity experiments

The two fixture reports and the retained-history report include the same
experimental orders. Use the [history prompt](../../../docs/prompt/personalization-history.md)
and rerank a full replay with `npm run benchmark:rank -- NAME history-v1`.
The original Recommended order is still the reference for cross-run comparisons
and the experiment leaderboard. Compare variants within a run.

| Order | Affinity passed to the production sorter |
| --- | --- |
| Recommended | Original stored affinity |
| NoAffinity | Zero |
| PositiveAffinity | Original affinity only where signed interest is positive |
| CappedAffinity | Lesser of affinity and the positive part of signed interest |
| SquaredAffinity | Square of the stored affinity |

These are offline changes on copies, with the same weights, Feed balancing,
candidate pool and signed interest. Signed interest can reflect both explicit
and implicit evidence. Positive interest alone does not establish explicit
feedback. Zero interest can include weak or cancelled signals. Squaring the
stored affinity also attenuates preference and confidence.

Read the fixture tables for mean rank and placements among all arrivals in
each batch. Read the history report for paired day intervals, monthly changes,
large sessions and the top-ten gains and losses. Check original opens,
same-Feed AUC, repeated Events and Feed diversity alongside deep reads.
The two Feeds with the most deep reads are selected after evaluation, breaking
ties by ascending Feed ID. This is a concentration diagnostic only. Intervals
are exploratory and unadjusted for testing multiple variants on the same history.

## Discovery outside dominant Feeds

For every history run, check the top-ten outcome counts, overall deep-read
NDCG@10, discovery, original opens, saves, distinct Feeds and repeated Event
slots together. The leaderboard sorts by overall NDCG@10 and shows the
discovery measures alongside it. A higher position alone does not establish
a better reading experience.

The two dominant Feeds are the ones with the most dated deep reads across
all evaluated sessions, with lower Feed ID first for ties. Freeze that pair
for every strategy, month and session size. This retrospective grouping never
enters the scorer. Discovery measures relevance beyond those two Feeds.
It does not establish that the reader has never encountered a Feed before.

- `outsideNdcg10` credits only dated deep reads outside the pair. Keep every
  competitor in its original position. Average over sessions containing such
  a target, with an ideal order putting those targets first.
- `outsideRecall10`, `outsideRecall20` and `outsideOpenedRecall10` use the
  corresponding outside outcomes as denominators. Missing outcomes yield
  no measurement. A single Article may have multiple outcomes.
- The comparison reports top-ten gains and losses and paired UTC-day intervals
  for both overall and outside NDCG@10. Older runs without discovery metrics
  can be reranked from their original full evidence. Never reuse old evidence
  to evaluate changes to affinity calculation itself.

## Story coverage in Recommended

Compare Recommended with `WithoutPromotion` (original scores and Feed
balancing) and `NoBalancing` (raw score order). Event grouping is disabled.

Count distinct Events in the first ten and twenty positions. Each Article
without an Event counts as its own story. A dated deep read makes a story
relevant once per session. Story recall credits its first appearance, while
Article recall still requires the exact Article. Never substitute story
recall for Article recall. Check both against discovery outside dominant Feeds.

Across complete evaluated sessions, `repeatArticles` counts all coverage
beyond each Event's first Article and `adjacentRepeats` counts consecutive
pairs for that Event. Three consecutive reports count as two pairs. Compare
these with the number of repeated slots in the top ten, Feed variety and
personal outcomes. The session benchmark covers recorded exposures with
grouping disabled. It cannot reconstruct an entire historical unread queue.

## Interest over time

Use a fresh full history replay for changes to Island evidence. The report
groups dated deep reads by the strongest positive Island before the return
factor. Comparisons use the candidate groups for both orders, even when the
baseline predates these diagnostics. Labels never enter the sorter. Older
features lack these groups and require a new replay to produce them.

- Explicit means the Island has a save or positive feedback.
- For implicit evidence use the latest observed open or deep read per Article.
  Sustained activity spans at least seven days. Recent returns cover at least
  two UTC days in the past seven days without that longer span.
- Single day and earlier returns identify one day's activity and other short
  bursts respectively. Unknown means no usable timing. None means no positive
  affinity contribution.

Check counts and movements at the original session ranks. These groups describe
available evidence, not the reader's actual intentions. Compare large sessions,
story coverage and discovery alongside overall placement. Reserve new sessions
for confirmation when developing a change against a previously studied replay.

## Story selection across Recommended

For selection-only trials use the same frozen evidence on both sides. For
example, run `npm run benchmark:rank -- BEFORE history-v1` before editing,
then `npm run benchmark:rank -- AFTER history-v1` and
`npm run benchmark:compare -- BEFORE AFTER`. The source must be a local full
replay with the current evidence model. Keep the fixture traces as independent
checks. Ranking trials do not need to rebuild Islands or Events.

Read the raw score bands first. Each dated deep read is counted once in
its original score band, even if it moves into the top ten. Established
support means the strongest original positive Island had explicit feedback
or sustained activity. This can coexist with zero signed interest and weak
affinity. Older evidence without this diagnostic cannot establish support.
The affinity-only top ten uses all competitors, with zero affinity excluded
from credited hits. These are diagnostic counts, never inputs to selection.

Compare
gains and losses among established interests at 5, 10, 20 and 50 using the
candidate's groups for both orders. Check median rank and pairwise accuracy
across the entire list alongside top-ten discovery, original opens, saves,
story repetition and large sessions. Record losses even when gains offset them.

## Weak personal evidence and top-ten comparisons

Run a full replay after changes to evidence. The personal evidence table
separates positive and negative signed interest from each reason for a zero.
Recent wins count dated deep reads where recent affinity exceeded the
original Island contribution. Compare those counts with all evaluated
Articles. More matches alone do not demonstrate better ranking.

Use `npm run benchmark:compare -- history-v1 NAME` for the original archived
order and compare separately with the immediate predecessor. Do not rerank
the original features through the new sorter to reconstruct an old order.
When the candidate includes titles, the comparison shows the last evaluated
session in chronological order, including unlabeled Articles. Both lists use
titles from the same snapshot and the original ranks come from archived IDs.
A single example illustrates placement. Use all evaluated sessions to measure
effectiveness. Keep reports and titles private.

## Attention and explicit choices

Run a full replay for changes to reading evidence. Compare against
the previous full replay using `benchmark:compare`.
Use the dated outcomes table for overlapping signals. The separate attention
table assigns one group per Article in this order.

1. Negative feedback overrides other outcomes.
2. Saved or positive feedback indicates an explicit choice.
3. A deep read and an original open provide two signals on one Article.
4. Remaining deep reads are split into high attention (bucket 4) and other
   deep reads. Older feature files without that field show an unsplit group.
5. The remaining original opens are counted separately.

Both orders use the candidate snapshot's groups, even with archived ranks.
Attention is a duration estimate relative to readable content length. Bucket
4 is the maximum recorded, not necessarily the latest observation. The report
uses it only for dated deep reads and removes outcome fields before ranking.
Never infer dislike from an open without a deep read. Compare counts, entries
and losses at the original session ranks. Check the actual rank of every
explicit choice when there are few. A gain in reading does not establish a
gain in reader satisfaction.

### Enduring interests

Use the same private frozen history dataset and isolated PostgreSQL 18
setup as the full replay. Run sequentially from `server/` with fresh run names.

```sh
npm run benchmark:saved -- saved-before history-v1
# After changing the evidence model
npm run benchmark:saved -- saved-after history-v1
npm run benchmark:compare -- saved-before saved-after
```

For each UTC month with saves, calibrate from earlier saves only, score
the whole month before revealing its feedback, then insert those saves.
The first month supplies initial evidence and is excluded from summary
metrics. Each remaining save is a held-out probe. Returning subjects have a
similar earlier save at least 365 days old and none in the previous 90 days
at the start of the month, using compatible embeddings and the Article
affinity threshold. This cohort does not require the scorer's title match.

Measure signed interest and affinity on all probes. Compare personal scores
with other Recommended inputs equal. Select up to 19 vector-bearing unsaved
Articles published in the 30 days ending at publication or save, whichever
came first. Exclude identical titles, prefer the same Feed, then newest
publication and source ID. Average each probe's fraction outranked, counting
ties halfway. Require nine controls for the main rate and report same-Feed
results separately with their own denominator. Compare only identical probes,
controls and dataset inputs. Inspect annual and returning results alongside
the full session replay before accepting a change.

Legacy save dates often equal publication dates. Retained unsaved Articles
may be sparse or missing for older years. These controls describe available
content and cannot demonstrate exposure, dislike or a change in live saves.
Keep titles, vectors and generated reports local.

### Choosing among similar Articles

Use both `benchmark:saved` and `benchmark:history` for changes to how
Recommended distinguishes Articles within an interest. Compare each to
the preceding and original runs using `benchmark:compare`.

Check the number of eligible favorites, same-Feed results and returning
subjects. The saved benchmark does not infer a format from title words.

The full replay also records related alternatives for each dated deep read
in sessions of ten or more. An alternative must have no dated outcome in
that session and reach the Article affinity threshold (default 0.64) with a
compatible embedding. This includes coverage of the same Event. Calculate
the share ranked below each read, then average across reads with at least
one alternative. Give each read equal weight. Missing outcomes do not
establish dislike. Neither peer IDs nor dated outcomes enter scoring.

The comparison applies the candidate's peer IDs to both archived orders
after checking the exposure cohort. Older runs can serve as references
without reprocessing. A fast rerank of evidence captured before this
measurement has no peer IDs. Use a full replay as the candidate in that case.
