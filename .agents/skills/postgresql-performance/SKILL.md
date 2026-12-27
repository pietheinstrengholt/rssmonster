---
name: postgresql-performance
description: "Analyze and optimize PostgreSQL performance for RSSMonster, including any rssmonster_* database. Use when investigating slow crawls and endpoints, long-running queries, blocking, Sequelize query performance, missing or inefficient indexes, pg_stat_statements, slow-query logs, EXPLAIN or EXPLAIN ANALYZE, excessive query counts, temporary-file spills, and before/after performance comparisons."
---

# RSSMonster PostgreSQL performance

## Scope and stack

Diagnose measurable database performance problems and implement evidence-backed
optimizations while preserving application behavior.

- RSSMonster uses Node.js 22.19.0 or later, JavaScript ES modules and npm.
- The client uses Vue 3 and Vite 8.
- The server uses Express 5, Sequelize 6 and the `pg` 8 PostgreSQL driver.
- The separate inference service uses Node.js and Express 5.
- Inspect `server/models/index.js`, `server/migrations/` and
  `server/scripts/migrateDatabase.js` for model and migration conventions.
- The project uses Vitest and ESLint. Server tests use PostgreSQL 18.

Read applicable repository instructions and `GLOSSARY.md` before changing code.
Trace queries to their application source before optimizing them.

## Connection and environment

Diagnostics may target `rssmonster` or any database whose name begins with the
literal prefix `rssmonster_`, including baseline, candidate and crawl databases.
Use the exact database named in the task or the configured `DB_DATABASE` when
no target is specified. For comparisons, verify each connection separately.
Reserve database-resetting server tests for the isolated `rssmonstertest` database.

Read the connection settings from the environment used by `server/config/config.cjs`.
Verify the role, port, schema, PostgreSQL version and deployment type.

Use the configured application account. Do not create a diagnostic account,
request superuser access or repeat grants that are already configured.

Use `psql`, the existing application database utilities or the configured Node.js
driver. Keep passwords out of command arguments, output and committed files.
Do not print `.env` contents or connection URLs containing credentials.

Confirm the connection before executing workload queries:

```sql
SELECT
    current_database() AS database_name,
    current_user AS database_user,
    inet_server_addr() AS server_address,
    inet_server_port() AS server_port,
    current_setting('server_version') AS server_version,
    current_setting('search_path') AS search_path;
```

Confirm that the database, role and instance match the intended environment.
A database name alone cannot establish the environment.

The application account may own application tables. Its write permissions do
not authorize incidental data or schema changes during diagnosis.

## Diagnostic boundaries

Use read-only diagnostic queries by default.

- Bound query output and use practical statement and lock timeouts.
- Do not change global settings, restart PostgreSQL, install extensions, reset
  statistics, cancel sessions or terminate backends during routine diagnosis.
- Do not run VACUUM, ANALYZE, REINDEX or other maintenance automatically.
- Do not flush caches or reset databases during diagnosis.
- Report unavailable statistics, logs, permissions and tooling explicitly.
- Keep sampled SQL and logs local; redact sensitive values from reports.

When useful, execute diagnostics in a short transaction:

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';

-- Diagnostic SELECT statements.

COMMIT;
```

Do not keep diagnostic transactions open between investigation steps.

## Check available instrumentation

Inspect extension availability and relevant settings:

```sql
SELECT e.extname, e.extversion, n.nspname AS schema_name
FROM pg_extension AS e
JOIN pg_namespace AS n ON n.oid = e.extnamespace
WHERE e.extname = 'pg_stat_statements';

SELECT name, setting, unit, pending_restart
FROM pg_settings
WHERE name IN (
    'shared_preload_libraries',
    'compute_query_id',
    'track_activities',
    'track_counts',
    'track_io_timing',
    'log_min_duration_statement',
    'log_parameter_max_length',
    'log_line_prefix',
    'log_lock_waits',
    'log_temp_files',
    'logging_collector',
    'log_destination',
    'log_directory'
)
ORDER BY name;
```

Account for PostgreSQL and extension version differences before using
version-dependent columns.

Verify settings on each target instance rather than relying on prior setup.
Extension objects alone do not prove the module is preloaded and collecting.
Settings shown in an administrator session do not establish the effective values
for application connections if database, role or session overrides exist.

On local Homebrew PostgreSQL, the `rssmonster` database provides
`extensions.pg_stat_statements` for the whole instance. If a target lacks
the view, verify that it shares this instance, then connect to `rssmonster`
as the application role for the statistics query below. Keep workload queries,
plans and table statistics on the original target. Check
`extensions.pg_stat_statements_info` before and after each measurement for
resets and entry evictions. Newly created databases have new OIDs.

If `pg_stat_statements` is unavailable, continue with activity views, execution
plans and available logs. Report the missing historical evidence.

## Find expensive query patterns

When available, inspect `pg_stat_statements` using the schema discovered above.
The example assumes the schema is `extensions`. Substitute the discovered
schema if it differs. Do not change
`search_path` just to access statistics.

Verify access as the application account. A schema permission error does not mean
the extension is absent. Report missing schema USAGE or view SELECT permissions
without attempting grants during routine diagnosis. SQL text and query IDs for
other database users may be hidden without `pg_read_all_stats`; do not request
that broader privilege merely to inspect the application account’s own queries.
Bind the exact verified target database name as `$1` using the pg driver.

```sql
SELECT
    queryid,
    calls,
    round(total_exec_time::numeric, 2) AS total_ms,
    round(mean_exec_time::numeric, 2) AS mean_ms,
    round(max_exec_time::numeric, 2) AS max_ms,
    rows,
    shared_blks_hit,
    shared_blks_read,
    temp_blks_written,
    left(query, 1500) AS query
FROM extensions.pg_stat_statements
WHERE dbid = (
    SELECT oid
    FROM pg_database
    WHERE datname = $1
)
AND userid = current_user::regrole
ORDER BY total_exec_time DESC
LIMIT 20;
```

Compare cumulative cost, frequency and average duration. A frequent moderately
expensive query may matter more than an occasional slow query.

Statistics are cumulative, not a complete execution history. Record the
collection period when available or take comparable snapshots without resetting
counters. Calculate interval averages from changes in total time and calls.

When `track_io_timing` was enabled after collection began, existing execution
counters include activity without I/O timing. Compare snapshot differences over
a new observation window with timing enabled throughout; do not interpret older
zero timings as proof that no I/O occurred. Confirm counters have not reset and
entries have not been evicted or recreated between snapshots.

Normalized query text does not identify the parameter values responsible for
a slow execution. Buffer reads do not necessarily mean physical disk reads.

## Inspect active queries, transactions and blocking

```sql
SELECT
    pid,
    usename,
    application_name,
    state,
    clock_timestamp() - xact_start AS transaction_age,
    CASE
        WHEN state = 'active'
        THEN clock_timestamp() - query_start
    END AS active_query_age,
    wait_event_type,
    wait_event,
    pg_blocking_pids(pid) AS blocking_pids,
    left(query, 1500) AS query
FROM pg_stat_activity
WHERE datname = current_database()
  AND backend_type = 'client backend'
  AND pid <> pg_backend_pid()
  AND state IS DISTINCT FROM 'idle'
ORDER BY xact_start NULLS LAST
LIMIT 30;
```

Distinguish executing queries from lock waits and idle-in-transaction sessions.
For inactive sessions, the displayed SQL is the last query, not a currently
running statement.

Use `pg_locks` and blocker details when needed. Do not cancel or terminate
sessions as part of diagnosis.

## Inspect table and index health

Review:

- Actual table definitions, constraints and indexes.
- Table and index sizes.
- `pg_stat_user_tables` and `pg_stat_user_indexes`.
- Sequential and index scan counters.
- Estimated live and dead tuples.
- Last vacuum, autovacuum, analyze and autoanalyze times.
- Long-running transactions that may interfere with cleanup.

Treat counters and dead-tuple estimates as investigation leads. They do not
independently prove bloat, missing indexes or maintenance failures.

An index with zero recorded scans is not automatically removable: consider
statistics resets, observation period, constraints and infrequent workloads.

## Investigation workflow

1. Reproduce the affected crawl or endpoint with representative filters, pagination,
   data volume and authorization context.
2. Locate the crawl stage or route, service and Sequelize query or existing raw SQL.
3. Measure query count and distinguish expensive statements from repeated
   relationship loading, connection-pool waits and application processing.
4. Correlate the workload with statistics, active sessions and available logs.
5. Compare ORM models and migrations with the actual database schema.
6. Obtain generated SQL and representative bound parameters using existing
   Sequelize logging in an isolated environment. Keep values parameterized.
7. Capture a baseline execution plan and repeatable timings.
8. Identify the measured cause before choosing a change.
9. Implement the smallest justified optimization when implementation is requested.
10. Repeat measurements and validate correctness under comparable conditions.

## Execution plans

Start with plain EXPLAIN when execution cost or safety is uncertain:

```sql
EXPLAIN (FORMAT JSON)
SELECT ...;
```

For inspected, safe SELECT statements on confirmed local development:

```sql
EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
SELECT ...;
```

EXPLAIN ANALYZE executes the statement. Do not use it for writes, locking reads
or queries invoking side-effecting functions. A rollback is not a universal
safeguard against side effects.

Inspect:

- Estimated versus actual rows.
- Actual rows and execution time together with loop counts.
- Rows removed by filters.
- Sequential, index, index-only and bitmap scans.
- Nested-loop, hash and merge joins.
- Sort methods, disk spills and hash batches.
- Shared and temporary buffer activity.
- Index-only scan heap fetches.
- Planning and execution times.

Plan node timings include child work; do not sum them as independent durations.
EXPLAIN ANALYZE timing is not equivalent to endpoint latency.

A sequential scan can be optimal. An index scan can still process excessive
rows. Use measurements rather than plan-node labels alone.

## Sequelize and query changes

When Sequelize generates the query, improve the ORM implementation rather
than replacing it with raw SQL solely for performance.

Preserve:

- Bound parameters and typed results.
- Transaction boundaries.
- Authorization and domain filters.
- NULL, timezone and case-matching behavior.
- Duplicate handling and stable pagination.
- API response contracts.

Check relationship loading, repeated count queries, correlated subqueries,
large offsets, unnecessary joins and excessive selected columns.

For existing raw SQL, optimize it directly while retaining parameterization.

## Indexes and migrations

Inspect existing indexes before adding another. Justify each index using the
actual predicates, joins, ordering and execution plan.

Consider composite, partial, expression, covering, GIN or BRIN indexes only when
the workload and data justify them.

Review predicate compatibility, column order, selectivity, operator classes and
write/storage costs. Do not add speculative or redundant indexes.

Implement schema changes through the repository migrations and keep model metadata aligned.
Review locking and migration transaction behavior. Concurrent index operations
require explicit migration handling and cannot run inside a transaction block.

Verify applicable upgrade and downgrade operations on isolated
`rssmonstertest`. Never reset the development application database for tests.

## Logs

Discover logging configuration and deployment type before choosing a log path.

For local Homebrew PostgreSQL with the collector off, inspect the active
LaunchAgent's `StandardErrorPath`. PostgreSQL 19 was verified at
`/opt/homebrew/var/log/postgresql@19.log`. This log is shared across databases.
Match the target backend PID and time window before inspecting SQL. If the
prefix omits the database, avoid attributing unrelated lines to RSSMonster.
Check the effective slow-query and temporary-file thresholds on a fresh
application connection. SQL literals may still appear when parameter logging
is disabled.

Use existing PostgreSQL logs, container logs or configured collector
files as appropriate. Read bounded excerpts and correlate timestamps, database,
application name, process ID and query ID where available.

Confirm that configured logs are actually accessible and receiving entries; an
enabled setting alone does not establish usable log evidence. Lock-wait logging
uses `deadlock_timeout` as its reporting threshold.

Slow-query logging records qualifying completed statements. Use
`pg_stat_activity` for queries that are still running.

Do not change filesystem permissions or grant server-file access just to read
logs. Report inaccessible logs and continue with available evidence.

## Measurement and validation

Compare equivalent queries, parameters, data and authorization context.
Record dataset size, PostgreSQL version, relevant indexes, concurrent load and
cache conditions. Repeat timings where practical; do not claim improvement
from one noisy result.

Capture before and after:

- Crawl duration or endpoint latency, plus query count.
- Query execution time.
- Relevant plan nodes, actual rows and loops.
- Buffer activity and temporary I/O.
- Sort or hash spills.
- Index choices.
- Added write and storage costs.

Follow the repository validation rules in `AGENTS.md`. For backend changes,
first configure the isolated PostgreSQL 18 role, password, host, port and
`rssmonstertest` database through the server DB environment variables.
Verify the target before running these commands from `server/`.

```bash
npm run test:ci
npm run lint
```

For model or migration changes, also run
`bash scripts/test-postgres-candidate.sh --ci` from the repository root.

Use focused regression tests for changed behavior and isolated PostgreSQL for
database integration tests. Keep tests that reset a shared test database
sequential.

For crawl comparisons, replay identical inputs against equivalent isolated
snapshots. Measure first imports and repeat crawls separately. Compare Article
identity, revisions, duplicates, content fields, filtering, Hotlinks, tags,
queued jobs and Feed outcomes. Verify existing vectors and scores separately
from any new enrichment. Report missing recordings and excluded timestamps.

Review the final diff and leave unrelated changes untouched.

## Final report

Report:

1. Affected crawl or endpoint and source query.
2. Evidence-backed cause.
3. Implemented change or prioritized recommendation.
4. Before/after measurements and comparison conditions.
5. Correctness, locking, write-cost and storage tradeoffs.
6. Exact validation commands and actual PASS/FAIL outcomes.
7. Missing evidence, blockers and remaining uncertainty.

Separate measured improvements from hypotheses. If comparable measurements are
unavailable, explicitly state that performance improvement remains unverified.
