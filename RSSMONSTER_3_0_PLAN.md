# RSSMonster 3.0 implementation plan

Status — proposed implementation sequence. Each numbered phase ends with evidence required to start the next. Check boxes track future work. Keep this plan in the repository until release.

## Release contract

RSSMonster 3.0 is a fresh PostgreSQL installation. Retain the Vue PWA, Express API, Sequelize model factories, workers and optional inference. Retire Electron, MySQL, MariaDB and server-side SQLite. Browser storage remains essential for offline reading. A server is required for initial sign-in and synchronization.

There is no 2.x database import, upgrade, schema adoption, dual write or Electron data conversion. Users can export subscriptions via OPML before switching. OPML does not transfer accounts, credentials, Article history, read/save state, Interest Islands or learned preferences. Keep the old installation and backups intact. Never repurpose its database or volumes.

Preserve API and reader behavior unless a change is separately documented and tested. Keep database portability work out of 3.0. Preserve ownership, visibility, Article identity, revisions, processing order and the distinct source, sanitized HTML and visible text fields in [AGENTS.md](AGENTS.md). Use the [glossary](GLOSSARY.md) throughout.

## 0. Isolate the release and record the starting point

See the [Phase 0 evidence and replay instructions](RSSMONSTER_3_0_BASELINE.md). Changes to workflows take effect only after they reach the relevant GitHub branches.

- [x] Create the local `rssmonster-3.0` branch. Record the 2.4 source, published image digests, restore instructions and in-flight work.
- [x] Separate CI from manual candidate publishing and production deployment. Require the exact tested revision. Reserve an isolated Compose project, volumes, credentials and origin.
- [x] Record representative search, synchronization, repeated crawl and worker outcomes, test results and known limitations. Run a fresh semantic trace immediately before any semantic change.
- [x] Pin PostgreSQL 18.6 in the candidate Compose configuration used by CI. Verify startup and check amd64 and arm64 manifests.
- [x] Approved for Phase 1 installation on Linux amd64 and arm64 — PostgreSQL 18, Sequelize 6, `pg` 8 and `pg-hstore` 2. Pin and test exact driver versions during installation.

**Exit** — a candidate build cannot replace 2.x automatically. Baseline results can be reproduced without production data.

## 1. Consolidate 2.4 into a provisional PostgreSQL baseline

[Schema inventory, decisions and verification](server/migrations/README.md) · [PostgreSQL tests](server/tests/migrations/postgres.test.js)

**Goal** — produce the smallest installable schema for the first empty-database test. Do this before performance work or desktop removal.

- [x] Inventory the 35 tables in the 2.4 MySQL definition, reconcile SQLite corrections and all subsequent migrations against [model factories](server/models/index.js), associations, service queries and seeders. Record types, defaults, nullability, unique keys, foreign keys, deletion rules, indexes and bootstrap data. Resolve discrepancies with behavior tests. Use the existing definitions as evidence only.
- [x] Fold in case-sensitive Feed URL identity, semanticAffinityScore and the Article crawl identity index. Omit the retired multiIslandScore and historical SQLite date repairs. Preserve the single C++ taxonomy bootstrap row unless a verified replacement supplies it. Keep optional taxonomy and official source loading separate. Never seed users or secrets.
- [x] Write an ordered set of ESM migrations under server/migrations covering tables in dependency order, deferred foreign keys, indexes and required bootstrap data. Map unsigned IDs, large integers, timestamps, booleans, JSON, scores, embeddings and long indexed values explicitly. Test round trips through Sequelize and API serialization. Preserve the one-active-Crawl-per-user constraint.
- [x] Keep the existing npm run db entry point. Replace dialect selection, schema fingerprints, adoption and legacy locks with PostgreSQL configuration, a migration ledger and a session advisory lock held on one connection. Validate the target before writing. Accept an empty application schema or known 3.x history only. Reject incompatible configuration, unrelated tables, unknown or incomplete history and migration drift without destructive repair.
- [x] Apply transactional migrations with their ledger updates atomically. Release locks on success and failure. Remove superseded 2.4 definitions, pre-2.4 scripts, translation utilities and obsolete tests once the inventory has equivalent coverage. Keep the old source available through Git history.

**Exit** — reviewed schema inventory maps every retained constraint and required row to a migration and test. The provisional migration set is disposable until phase 6. No external installations yet.

### Phase 1 verification

Two isolated PostgreSQL 18.6 installations succeeded on Linux amd64. The final candidate script passed eight integration tests, the CLI restart and status checks, and optional taxonomy seeding. An additional permission-denied probe left zero tables. The catalog comparison matched all 49 foreign key definitions and the retained index keys. Phase 2 covers the complete server suite.

After retiring 2.x migration tests, MySQL passed 4,416 tests with eight PostgreSQL-only skips and two existing TODOs. SQLite passed 566 with nine skips. Server lint passed with one existing unused import warning. The before/after MySQL semantic traces matched in both batches apart from timing. Preserve the ignored local reports separately.

Phase 3 replaces the 2.x deployment paths.

## 2. Prove a fresh installation and application parity

- [x] Start a new isolated PostgreSQL instance with a dedicated test database and application role. Run `npm run db` from server twice. Compare catalog entries, ledger and bootstrap counts. The second run must make no changes. Repeat from another empty database.
- [x] Test concurrent starters, an injected migration failure followed by retry, an unknown schema and insufficient permissions. Verify rollback, lock release, actionable errors and no changes to rejected schemas.
- [x] Connect the API to the migrated database with no optional seeds. Create the first account, import OPML, crawl a controlled Feed twice, process a revision, search, read, save, synchronize and restart. Verify persisted state. Add a second user and test isolation across direct IDs, counts, search, Smart Folders and worker results.
- [x] Port dialect-specific SQL and write behavior. Start with Feed observability date arithmetic, Article search, identifier quoting, JSON comparisons, null ordering, timestamp precision, generated IDs and unique-conflict recovery. Implement correct search first. Optimize in phase 4.
- [x] Exercise concurrent Feed claims, Article insert races, processing jobs, email outbox, lease expiry and recovery with independent database connections. Verify that only one worker owns a claim at a time and retries preserve user state. Check transaction rollback after constraint errors.
- [x] Replace database-specific fixtures and reset helpers, including explicit-ID sequence handling. Update CI, server scripts, lockfiles, environment examples and repository validation instructions together. Retain behavior tests when removing dialect tests. Run database-resetting suites sequentially.

**Exit** — a blank PostgreSQL database supports the complete server suite and smoke flows. No MySQL or SQLite service is needed. Stop here to resolve any correctness gaps before infrastructure cleanup.

### Phase 2 verification

The final local CI command passed 4,395 server coverage tests with 93.93% line coverage. Eight migration tests and one application smoke test ran separately before coverage. Two existing Google Reader decisions remain marked TODO. Optional seeding and the final schema check passed. Lint reported one existing unused import in the push ownership test. Review concurrent queries sharing a client before adopting pg 9 because pg 8 emits a deprecation warning.

- PostgreSQL 18.6 on Linux amd64, Node 22.23.2 and npm 10.9.8. Two empty installations retained identical catalog, ledger and bootstrap snapshots on restart. The application role owned the test database without cluster privileges. Its attempt on the admin-owned database failed before any migration was applied.
- The [installation script](scripts/test-postgres-candidate.sh) runs migration tests and an [unseeded application smoke test](server/tests/app/postgres.smoke.test.js) before optional taxonomy seeding. The smoke test uses a controlled Feed and reloads the application with a fresh connection pool. A separate two-process check persisted read and saved state and returned two duplicate receipts after a new login.
- The local MySQL 8.0 and PostgreSQL 18.6 traces used identical fixtures, model and vector fingerprints. Both produced 128 then 267 Events, identical memberships and 20 active Islands in both snapshots. The second batch reused 47 Events for 196 Articles. Of the 160 held-out Articles, 91 scored positive, 28 negative and 41 neutral in each run. Recommended coverage stayed at 100%. The largest absolute Recommended score change was below 0.000001. Processing took 89.95 s and 65.07 s respectively on these local test instances. These timings do not establish production throughput.

## 3. Retire Electron and consolidate deployment

- [x] Remove desktop/, desktop-release.yml, packaging dependencies, download links, desktop-only runtime paths and release checks. Inspect client feature detection before deleting shared code. Preserve desktop browser layouts, keyboard navigation and PWA installation.
- [x] Replace both Compose configurations with one PostgreSQL deployment. Provide a standard reader with scheduled crawling and optional AI services. Account for webhook and email processing, remote inference and local inference. Document which processes run in each configuration.
- [x] Align Dockerfile, deploy.sh, process configuration, health checks and CI. Ensure one migration step completes before API and workers become ready. Confirm clean failure when PostgreSQL is unavailable. Use persistent storage and document connection limits across worker pools.
- [x] Test Compose configuration, build images and boot with new volumes. Exercise standard and AI configurations, restart with existing volumes, interrupt a worker, restore a backup into a separate instance and verify accounts, Articles and jobs. Run the complete validation matrix below.

**Exit** — a clean checkout runs from the documented instructions without Electron or old database drivers. A restored instance passes the same smoke tests. Review deployment and release workflows before proceeding.

### Phase 3 verification

- `docker build -t rssmonster/rssmonster:3-dev .` followed by `bash scripts/test-compose.sh` exercises startup failures, fresh installation, worker restart, volume reuse and independent PostgreSQL restore. Each successful boot verifies login, a saved Article and a pending processing job.
- Local Linux amd64 validation also exercised `local-ai` with cached models and checked readiness from the API. The release workflow retains amd64 and arm64 targets. Publication and production deployment remain separate manual actions.

## 4. Measure PostgreSQL performance and improve search

- [x] Create reproducible, isolated small and large datasets with multiple users, varied Feed sizes, sparse unread state and long Article bodies. Record row counts, data distribution, hardware, PostgreSQL settings and concurrency. Benchmark the phase 3 revision first.
- [x] Measure cold and warm p50/p95 latency, throughput, query count, buffers, index size and crawl write cost. Cover Article lists and counts, pagination, search, Smart Folders, crawl identity, worker claims and Recommended. Capture EXPLAIN (ANALYZE, BUFFERS) on isolated data only.
- [x] Inspect [Article search](server/services/articleSearch/README.md). Build regression cases for title filters, quoted phrases, short words, punctuation, accents, multilingual text, negation, grouping and stable page boundaries. Compare IDs and ordering to the recorded contract. Document intentional differences before changing expectations.
- [x] Evaluate PostgreSQL full-text search with a GIN index over title and contentText. Verify matching against the original predicates where tokenization could alter results. Test inserts and revisions for stale matches. Add partial or composite indexes only when plans and timings justify the write cost.

**Exit** — publish a before/after table for each changed query with correctness results and trade-offs. Revert ineffective indexes. No cross-user matches, missing eligible Articles or unexplained ranking changes.

### Phase 4 verification

See the [PostgreSQL performance report](server/services/articleSearch/postgres-performance.md) for the full matrix and replay instructions. Against Phase 3 (`f36ace82`), trigram GIN indexes preserved ordered results and reduced warm median keyword search from 104.1 to 6.9 ms on 40,000 synthetic Articles. The full-text alternative missed 88 of 254 valid matches. Provisional migration 0004 required `pg_trgm`, bundled with the tested image. The frozen baseline includes it and both indexes in 0002.

## 5. Evaluate pgvector and improve semantic retrieval

**Decision** — keep inference optional and retain exact JavaScript scoring over bounded PostgreSQL reads. The pgvector prototype changed an inclusive threshold decision. No pgvector dependency or projection is required.

- [x] Inventory Article, Event and Interest Island vector storage, model metadata, dimensions, missing values and update paths. Prevent comparisons across incompatible models or dimensions. Verify behavior on a fresh instance with inference disabled.
- [x] Establish an exact reference using existing similarity functions and a fixed eligible corpus. Prototype one bounded retrieval path first. Compare exact PostgreSQL results against the reference before considering approximate indexes. Keep eligibility, user scope and visibility ahead of limiting. Measure selective filters and empty results.
- [x] Compare candidate recall, final decisions, p95 latency, memory, index size, ingestion time and rebuild cost. Agree on acceptance criteria from the reference run before tuning. Expand to additional paths only where measurements justify it. If approximate retrieval fails quality checks, retain exact retrieval.
- [x] Preserve deterministic duplicate and revision handling. Event occurrence and personal interest remain separate. Keep final Recommended weights unchanged. Every eligible Article must receive a finite score, with neutral interest when unmatched. Do not restrict Recommended to vector hits.
- [x] Run the semantic protocol for each behavior change. Add PostgreSQL integration tests for real retrieval queries with small hand-written inputs. Verify the model-backed evaluation actually exercises the changed path or supply a separate local comparison.

**Exit** — record the chosen retrieval strategy, extension requirements, quality deltas and costs. Resolve regressions before consolidation. A failed experiment must leave no unused schema or runtime dependency.

### Phase 5 verification

[Reader retrieval evidence](server/services/recommendations/reader-retrieval.md) covers the vector inventory, candidate window correction, model-backed comparison, restore checks and semantic traces. Exact pgvector retrieval on a disposable PostgreSQL 18.6 image recovered all 12,000 candidates and matched all 37 corpus selections. A separate boundary case lost a valid match at 0.64. The agreed criteria require every check to pass. Retain the dimension filter and existing scorer, with no new schema or approximate index.

## 6. Consolidate again and freeze the 3.0 baseline

- [x] Stop schema changes. Build database A from the provisional chain including accepted search and vector changes. Save a normalized catalog inventory, required rows and representative query results.
- [x] Fold accepted changes into a clean ordered migration set. Remove temporary columns, superseded indexes and experimental migrations. Build database B from empty using only the final set. Compare tables, column types, defaults, sequences, constraints, indexes, extensions, bootstrap rows and behavior against A. Exclude only documented differences such as provisional ledger entries.
- [x] Repeat phase 2 failure, concurrency and no-op tests. Test backup/restore and a test-only future migration against B. Rebuild all candidate environments from empty. Reject provisional histories explicitly.

**Exit** — identical intended schema and behavior on two independent fresh builds. Freeze the baseline before distributing a release candidate. All subsequent schema changes use new forward migrations.

### Phase 6 verification

The [frozen three-file baseline](server/migrations/README.md#freeze-verification) reproduced the provisional catalog, bootstrap rows and probe results at `519a6638`. Both commands refused the restored provisional history. The integration suite pins the baseline SQL checksums. The candidate script applies a test-only future migration from a private copy and verifies a no-op restart. New schema work starts at 0004.

Fresh Compose projects passed standard startup, worker restart, volume reuse and independent restore. The local AI profile reached readiness with cached models for embeddings, generation and classification. Assistant support remained disabled. These tests used disposable Linux amd64 projects.

## 7. Make the PWA reliable under failure

Build on [offline reading](client/src/services/offlineReading.js), offlineDatabase, offlineIdentity, offlineCoordination, session recovery, push notifications and the existing browser tests. Inspect current changes before implementation. Keep PostgreSQL authoritative for synchronized state.

| Scenario | Required outcome |
|---|---|
| Fresh install, slow server, offline cold start | Distinguish no download, usable snapshot, expired session and unreachable server. No blank screen or login loop. |
| Same URL reused for a fresh server | Isolate cached identity, snapshots, push subscriptions and queued assignments even when user and Article IDs repeat. Test an old open tab against the new server. |
| Logout, account switch, expired session | Never display another account’s content or send its changes. Resume only after the right identity is validated. |
| Read/unread and save/unsave while offline | Persist the latest intent through reload and tab closure. Test repeated edits, partial acknowledgement, lost responses and simultaneous tabs. |
| Clear downloads, quota exhaustion, interrupted writes | Preserve unsynchronized intent on clear downloads. Require explicit discard. Report storage failures accurately and recover from an absent snapshot. |
| Reconnect after server or network failure | Retry with bounded backoff and foreground recovery. Test deleted Articles and conflicting device changes against the existing synchronization contract. |
| Service worker update during reading or synchronization | Avoid mixed assets and forced reload loops. Preserve position and pending changes. Verify old tabs, offline restart and subsequent online update. |
| Push denied, revoked or clicked after logout | Reading remains available. Verify notification destinations, subscription ownership and account changes. |

- [x] Isolate 3.0 browser state and reject stale assignments. [Migration 0004](server/migrations/0004-account-identity.mjs) adds a persistent account UUID after the frozen baseline. The server verifies the signed UUID for each account and requires a matching key on replay and push registration. Browser storage and the session cookie use separate 3.0 names.
- [x] Measure startup to first readable Article, large-list scrolling, navigation, synchronization duration, downloaded bytes and storage use before and after changes. Check bounded downloads, cache invalidation and bundle/precache budgets.
- [ ] Test Reader and Expanded views, keyboard and touch, mobile, tablet and desktop, light and dark themes. Exercise installed and browser modes on desktop Chromium, Android Chrome and iOS/iPadOS Safari where available. Record device and browser versions and untested cases. Verify foreground recovery without background sync.

**Exit** — reproducible browser tests cover offline startup, account isolation, durable intent, reconnect and updates. Manual device results and performance comparisons are attached to the candidate review.

### Phase 7 browser evidence

The [Chromium checks](client/PWA_TESTING.md#phase-7-browser-comparison) exercise an isolated browser profile, same-origin replacement, offline reload, partial acknowledgement, recovery and a waiting service worker. PostgreSQL tests separately cover signed account identity, legacy replay rejection and receipt handling. The candidate script verified distinct UUIDs for existing users on upgrade and stable UUIDs on restart. The browser API is intercepted. The [follow-up](client/PWA_TESTING.md#phase-7-follow-up) covers a standalone desktop Chrome installation, foreground recovery without an online event and activation with a changed stylesheet hash. Physical mobile installation, storage pressure, OS notification delivery and the effect of slower online startup samples still need review before release.

## 8. Review, test and clean up

The [Phase 8 release review](RSSMONSTER_3_0_REVIEW.md) records the verified `7212e61e` source tree, both architecture runs, and the remaining physical device and push delivery checks.

- [x] Review the complete diff by domain. Trace ownership through search, semantic candidates, subscriptions and offline replay. Review migration failure handling, secrets, worker recovery, accessibility and performance regressions.
- [x] Audit runtime code, dependencies, workflows, scripts, docs, links and examples for stale database or Electron requirements. Include the MySQL-only `.devcontainer` configuration in this audit. Keep deliberate historical references in release notes. Update setup, configuration, backup/restore, PWA troubleshooting and contributor instructions.
- [x] Rebuild the candidate from a clean checkout. Repeat the matrix below on the final revision. Resolve failures and rerun affected checks. Record skipped checks as release risks. Verify the generated documentation and run an independent install using only published instructions.
- [ ] Complete physical Android and iOS/iPadOS checks and verify real push delivery and notification taps after logout.

**Exit** — attach revision, CI results, restore evidence, query benchmarks, semantic comparisons, browser matrix and outstanding risks to the release review. Block release on data loss, isolation failures, broken fresh installs or unexplained correctness regressions.

## 9. Release 3.0

- [ ] Publish a breaking-change notice before promotion. Explain server requirements, Electron retirement, OPML limitations, old image pinning, backups and the absence of an in-place upgrade. Recommend a new origin for side-by-side testing.
- [ ] Produce a versioned candidate from the reviewed revision. Rehearse installation, OPML import, crawl, search, offline reconnect, notifications, optional inference and restore using the candidate images.
- [ ] After release approval, tag 3.0.0, promote the tested image digests, publish release notes and verify the documented download and install paths. Make changing latest and deploying production explicit decisions.
- [ ] Monitor startup, migration errors, worker backlog, search latency and synchronization failures. On a release blocker, stop promotion and preserve the 3.0 database. Restore service from the previous isolated installation and its matching data if needed. Changes made in 3.0 cannot be replayed into 2.x automatically.

## Validation matrix

These are implementation checks, not results. Use the repository scripts from the listed directories. Follow the [CI workflow](.github/workflows/ci.yml) and workspace instructions for affected code. Never run resets or seeds against development or production.

| Scope | Checks |
|---|---|
| Server | Run focused Vitest tests first, then `bash scripts/test-postgres-candidate.sh --ci` from the root for isolated PostgreSQL installation, smoke tests and server coverage. Run `npm run lint` and `npm run check:vector-artifacts` from server. |
| Client | `npm run test:coverage`, `npm run lint`, `npm run build` and `npm run verify:build`. Run `npm run test:offline-browser`, `npm run test:reading-browser` and `npm run test:article-browser` with their browser prerequisites. |
| Inference | From inference run `npm run lint` and `npm run test:coverage`. Verify image build and optional service startup. |
| Deployment | Validate Compose configurations, build and boot images, check readiness, restart, backup and restore. Verify a failed migration prevents worker startup. |
| Final review | Inspect git diff and git status. Check staged paths, lockfiles, generated files and secrets. Retain test evidence outside production artifacts. |

### Semantic comparison protocol

Follow [service invariants](server/services/AGENTS.md) and the [required workflow](server/tests/semantic/README.md#required-beforeafter-workflow-for-semantic-changes) for every semantic change, including configuration, embeddings, fixtures and runner changes. Run `npm run test:semantic-trace` from server before implementation and after the final change. Preserve both logs, exit codes, batch reports and input fingerprints separately before the runner overwrites them.

Hold corpus, dates, feedback, model and vectors constant. Compare initial and final metrics, memberships, candidate decisions, held-out results, failures and runtime. Explain deltas and unavailable baselines. Never weaken thresholds. Keep generated vectors and reports local and ignored. Keep model-backed evaluation out of CI and retain ordinary service tests in CI.
