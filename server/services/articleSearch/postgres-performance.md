# PostgreSQL Article search benchmark

## Decision

Keep the existing `lower(column) LIKE pattern` predicates. Migration
[0002](../../migrations/0002-indexes-and-references.mjs) adds separate `pg_trgm` GIN
indexes for title and `contentText`. PostgreSQL can combine them with a bitmap
OR or use just the title index. The database rechecks the original predicates.
The application still applies ownership, visibility, grouping and ordering.
No search parser, ranking, embedding or Recommended changes are required.

Short or common terms can still require a scan. Full-text token matching
can miss substrings such as `aurora` in `Preaurora`. Combining title and
body can also create a phrase across the field boundary.

## Replay

From the repository root with server dependencies and Docker available, run

```bash
bash scripts/test-postgres-candidate.sh --benchmark > /tmp/rssmonster-postgres.log
grep '^{"size"' /tmp/rssmonster-postgres.log > /tmp/rssmonster-postgres.jsonl
```

Run on an idle host. The wrapper starts one private PostgreSQL 18.6 cluster
on a random loopback port and creates six disposable databases. Only the
benchmark uses the cluster administrator for `pg_buffercache` and checkpoints.
Never run its Node entry point against a shared cluster. The wrapper removes
the project and volume on exit. Each JSON record contains settings and counts
or timings, query count, result digest and SELECT plans. Compare `digest` by
size and workload across variants. `lexeme` is a separate SQL-only probe.

Replay uses the migrated schema and removes the two search indexes
in the baseline and full-text databases before loading data. The trigram
database retains the actual migration indexes during load. Physical sizes and
timings can vary with index build order and host contention.

## Workload

- Four users have 500 or 10,000 Articles each across two Feeds split 90/10.
  Each has 2% unread, all on the larger Feed. Every eighth body repeats
  the test paragraph 80 times instead of five. Publication times include
  ties. The queue starts with 1,000 pending jobs.
- Each operation has 20 cold and 20 warm samples. Before each cold sample
  the harness checkpoints and requests shared buffer eviction. The OS file
  cache stays warm. Warm requests run consecutively. Timings include Node,
  Sequelize and loopback transport. Throughput is serial operations per
  second. The p95 is the 19th sorted observation, so small differences
  should be treated cautiously.
- Query counts include transaction commands. Blocks sum shared hits and reads
  from root nodes of separate `EXPLAIN (ANALYZE, BUFFERS)` SELECTs. Claim
  buffers cover the locking SELECT only. Writes use elapsed time for an
  Article bulk insert of ten rows with repeated text. This excludes acquisition,
  parsing, model work and sustained GIN maintenance.
- The list and count use unread state, the page resumes after 25 results,
  Smart Folder counts use `aurora`, Recommended orders unread Articles with
  neutral evidence, identity looks up a Feed item by external ID, and each
  claim leases one job. Results compare ordered IDs or counts, claim status
  and inserted batch length.

The harness also checks cursor pages and crawl identity. The crawl lookup
checks both the indexed 255-character prefix and the exact publisher ID
within the same owner, Feed and identity type.
