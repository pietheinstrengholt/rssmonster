# PostgreSQL Article search measurements

## Decision

Keep the existing `lower(column) LIKE pattern` predicates. Migration
[0002](../../migrations/0002-indexes-and-references.mjs) adds separate `pg_trgm` GIN
indexes for title and `contentText`. PostgreSQL can combine them with a bitmap
OR or use just the title index. The database rechecks the original predicates.
The application still applies ownership, visibility, grouping and ordering.
No search parser, ranking, embedding or Recommended changes are required.

On 40,000 Articles the indexed keyword search read or hit 265 shared blocks
across its SELECTs, down from 906. The phrase used 246. With 2,000 Articles
the planner usually preferred the existing scan. Two-character `AI` matched
inside `Daily` and used no trigram index at either size. Short or common
terms can still be expensive.

A combined `simple` full-text GIN index on title and visible text did not help
the existing substring query. A direct `plainto_tsquery` lookup used that
index but returned 8 instead of 12 IDs on the small dataset and 166 instead
of 254 on the large one. It dropped `Preaurora` for `aurora`. Checking
substrings after a token filter cannot recover the lost rows. Combining fields
can also create a phrase across the field boundary. No full-text index ships.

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

The initial run used the Phase 3 application and schema at `f36ace82`, then
built the experimental indexes over the same generated data in separate
databases. Replay uses the migrated schema and removes the two search indexes
in the baseline and full-text databases before loading data. The trigram
database retains the actual migration indexes during load. Physical sizes and
timings can vary with index build order and host contention.

A second run using provisional migration 0004 reproduced all 74 result digests, including
the two separate full-text probes. Plans used the deployed trigram indexes for
the large keyword, phrase, title and Smart Folder queries. That replay ran
alongside separate validation jobs, so the tables below use the original run.

## Workload

- Linux amd64 under WSL, Intel Core i5-13500H, 16 logical CPUs, 19.5 GiB
  available to Linux, Node 22.23.2. One sequential client. PostgreSQL 18.6
  with 128 MiB shared buffers, 4 MiB work memory, effective cache size 4 GiB,
  random page cost 4 and up to two parallel workers per gather.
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
  and inserted batch length. Every application digest agreed across variants.
  [Regression tests](../../tests/articleSearch/postgresSearch.test.js) also
  cover raw markup, accents, punctuation, multilingual text, negative filters,
  ownership, duplicates, Event representatives, tied cursor pages and revisions.

## Before and after

Each pair runs from Phase 3 to trigram indexes. Latencies are p50/p95
milliseconds. SQL count stayed constant. Blocks are shared block accesses.

### 2,000 Articles

Article indexes totaled 2.07 MiB before and 3.02 MiB after. The full-text experiment used 2.24 MiB in total.

| Workload | Cold ms | Warm ms | Warm ops/s | SQL | Blocks |
|---|---|---|---|---|---|
| Keyword | 10.5/20.1 → 9.9/17.6 | 12.5/14.4 → 8.6/10.8 | 83 → 111 | 3 | 51 → 51 |
| Quoted phrase | 14.8/17.6 → 10.2/16.1 | 8.7/9.8 → 8.9/13.3 | 113 → 101 | 3 | 51 → 51 |
| Title | 8.1/10.9 → 4.3/7.1 | 3.5/4.0 → 3.6/6.1 | 277 → 237 | 3 | 51 → 21 |
| Two characters | 8.1/12.7 → 7.5/12.5 | 5.9/7.0 → 8.5/11.6 | 166 → 114 | 3 | 51 → 51 |
| Smart Folder | 9.1/16.1 → 10.0/16.2 | 8.9/11.3 → 9.0/13.8 | 105 → 101 | 3 | 51 → 51 |
| Unread list | 5.0/9.1 → 5.6/8.3 | 4.0/4.5 → 4.0/4.8 | 244 → 242 | 3 | 16 → 16 |
| Unread count | 4.7/11.2 → 5.4/8.1 | 3.3/3.8 → 5.2/10.4 | 299 → 170 | 3 | 16 → 16 |
| Cursor page | 7.2/11.0 → 6.1/9.8 | 4.2/5.0 → 4.6/6.6 | 234 → 206 | 3 | 51 → 51 |
| Recommended | 7.3/10.7 → 7.4/13.5 | 5.6/6.3 → 7.1/11.6 | 174 → 128 | 4 | 19 → 19 |
| Crawl identity | 1.6/2.3 → 2.0/3.3 | 1.0/1.4 → 1.8/2.5 | 971 → 512 | 1 | 47 → 47 |
| Worker claim | 10.5/15.0 → 10.3/15.8 | 9.2/13.1 → 8.8/20.5 | 100 → 90 | 5 | 19 → 19 |
| Insert ten | 9.3/13.4 → 8.3/14.6 | 5.3/8.0 → 6.1/6.7 | 178 → 162 | 1 | — |

### 40,000 Articles

Article indexes totaled 31.98 MiB before and 43.45 MiB after. The full-text experiment used 34.98 MiB in total.

| Workload | Cold ms | Warm ms | Warm ops/s | SQL | Blocks |
|---|---|---|---|---|---|
| Keyword | 115.7/135.5 → 10.4/18.8 | 104.1/127.7 → 6.9/11.2 | 9 → 138 | 3 | 906 → 265 |
| Quoted phrase | 106.5/132.2 → 9.3/12.3 | 103.2/127.9 → 6.4/7.4 | 9 → 153 | 3 | 906 → 246 |
| Title | 14.7/20.0 → 7.2/21.3 | 9.4/10.4 → 3.9/4.4 | 103 → 251 | 3 | 906 → 265 |
| Two characters | 64.0/87.7 → 53.1/64.8 | 51.7/61.2 → 54.1/65.9 | 18 → 18 | 3 | 906 → 906 |
| Smart Folder | 103.8/128.4 → 9.8/16.5 | 101.5/121.6 → 5.3/6.2 | 9 → 186 | 3 | 906 → 265 |
| Unread list | 7.9/12.2 → 7.5/19.0 | 6.9/8.7 → 4.8/6.7 | 147 → 197 | 3 | 207 → 207 |
| Unread count | 5.7/7.3 → 5.4/9.1 | 4.3/7.3 → 3.6/6.5 | 202 → 224 | 3 | 207 → 207 |
| Cursor page | 5.8/11.1 → 5.5/8.0 | 4.5/6.1 → 5.4/7.5 | 208 → 177 | 3 | 12 → 12 |
| Recommended | 14.0/17.3 → 12.4/19.6 | 10.3/12.3 → 10.4/16.5 | 95 → 89 | 4 | 211 → 211 |
| Crawl identity | 5.6/10.0 → 5.4/10.7 | 2.4/2.7 → 2.3/2.7 | 408 → 430 | 1 | 902 → 902 |
| Worker claim | 9.7/17.1 → 13.0/15.1 | 8.5/10.7 → 7.4/8.5 | 113 → 131 | 5 | 19 → 19 |
| Insert ten | 8.0/14.7 → 10.4/14.7 | 5.5/6.6 → 7.0/9.2 | 177 → 138 | 1 | — |

The large dataset used about 36% more Article index space and 1.5 ms more
per warm ten-row batch at the median. The selective keyword, phrase and
Smart Folder improvements justify this cost for this corpus. No additional
list, identity, queue or ranking index was added.

The identity probe selected only IDs. Its equality predicate on `externalId`
did not use the index expression `left("externalId", 255)`. PostgreSQL scanned
the user index and filtered 9,999 rows in the large dataset. This warrants
a separate test of the actual crawl lookup with long IDs and shared prefixes
before changing it. The probe does not establish end-to-end crawl latency.

Real publisher text, concurrent writers and larger libraries can change this trade-off.

## Cursor counts and crawl identity follow-up

The updated harness adds first cursor pages (25 rows), marks 1% of Articles
saved, and calls the real crawl update planner for an identity near the end of
the first user's history. The earlier identity numbers above use a different
probe. To reproduce the comparison, use the same updated benchmark script on
both revisions and compare the 40,000-row trigram records.

The control used the application and four migrations at `8f94ce2f`. The
candidate adds [0005](../../migrations/0005-article-search-indexes.mjs), combines
the two cursor counts and, for unlimited unread lists, their highest unread ID.
Limited lists still derive the unread boundary from the requested window.
The crawl lookup checks both the indexed 255-character prefix and the exact
publisher ID within the same owner, Feed and identity type.

| Workload | SQL before → after | Shared blocks | Warm p50/p95 ms |
|---|---|---|---|
| First unread page | 7 → 5 | 4,116 → 238 | 16.73/18.50 → 7.67/11.16 |
| First saved page | 6 → 5 | 4,510 → 137 | 21.74/29.38 → 8.06/9.48 |
| First keyword page | 6 → 5 | 4,087 → 529 | 24.24/39.45 → 12.36/15.40 |
| Crawl identity | 1 → 1 | 902 → 4 | 3.37/4.78 → 2.30/4.57 |
| Standalone unread count | 3 → 3 | 207 → 207 | 4.06/5.29 → 5.07/7.72 |

All 15 result digests matched. The control's snapshot query skipped 30,000
other users' rows. The new plan used the owner and ID index for the snapshot
and the respective partial indexes for unread and saved page retrieval.
Keep the user-only index too. Dropping it in a separate trial increased
two-character search block accesses from 906 to 1,800. The final schema
restored 906 and added about 0.95 MiB of Article indexes over the control.

These are 20 warm observations per case on one host. The fixture clusters
Articles by owner, which amplifies the snapshot cost. Standalone count-only
queries did the same work and showed higher latency in this sample. The crawl
measurement excludes network access, parsing and writes.
