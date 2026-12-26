# Reader recommendation retrieval

## Current decision

Keep exact JavaScript cosine scoring over a bounded PostgreSQL read.
PostgreSQL 18.6 in the pinned candidate image has no `vector.control`.
The standard deployment needs no vector extension or inference service to
serve the reader. A source without a usable vector or known model returns
an empty list. An inaccessible source returns 404.

The [pgvector experiment](#pgvector-decision) passed the frozen corpus
comparison but changed a decision at the inclusive 0.64 threshold. Retain the
existing JavaScript scorer and JSONB storage. No approximate index, duplicate
embedding store or new runtime setting ships.

## Storage inventory

The [schema](../../migrations/0001-v3-tables.mjs) uses nullable JSONB vectors and
nullable `embedding_model` strings. Dimension is the stored array length.
The [shared helper](../vectors/embeddingModel.js) requires identical, nonblank
model names and equal, nonzero dimensions. Equal dimensions alone cannot
identify a common embedding space.

| Object | Column | Producer and lifecycle |
|---|---|---|
| Article | `articleVector` | [Article embedding](../articles/embedArticle.js) saves the vector and model. Missing, disabled or failed embeddings can leave both absent. [Publisher revisions](../crawl/persistence/README.md) preserve completed analysis and embeddings. |
| Event | `eventVector` | The [canonical projection](../events/eventProjection.js) averages compatible member vectors. Mixed or unknown provenance prevents using a mixed average. Membership remains on the Article. |
| Interest Island | `islandVector` | [Calibration](../islands/islandPersistence.js) creates, preserves or blends behavioral profiles with their provenance. A missing match gives no Island evidence. |
| Island taxonomy | `vector` | Optional taxonomy vectors supply descriptive labels. Labels do not decide Event identity or Recommended ordering. |

## Bounded retrieval

The Reader endpoint selects up to four related Articles. The source and
candidates are scoped by user, filter state and canonical identity. A source
Event excludes its own members. Candidates require a matching model and
a JSON array of the source dimension **before** the newest-first limit.
The default and maximum window is 600, with Article ID breaking date ties.
Previously a newer wrong-size vector could displace a valid match. With
a one-row window the [integration test](../../tests/recommendations/articleRecommendations.test.js)
returned no result before the change and one eligible result after it.
Removing that result's model yields an empty window. Non-array JSON, including
a serialized string, is excluded from candidate retrieval. Individual component
validation stays in JavaScript, so a malformed same-length array can still
occupy a slot and count as invalid.

The default minimum cosine similarity is 0.64. Similarity ties use publication
time then Article ID, both descending. Only the strongest eligible Article
from each Event survives. This does not change Event assignment, duplicates,
Interest Island membership or Recommended. Unmatched Articles remain eligible
for Recommended with neutral interest.

## Local comparison

With the ignored Batch001 vector cache present, use a dedicated empty
`rssmonstertest` database and the [isolated test settings](../../migrations/README.md).
From `server/` run

```bash
RSSMONSTER_TEST_DEBUG=true npm test -- tests/semantic/readerRetrieval.test.js
```

The [local test](../../tests/semantic/readerRetrieval.test.js) loads 1,000
Batch001 Articles with their original publication dates and cached Qwen3
1024-dimensional embeddings. It probes 20 sources at a fixed stride of 49
in newest-first order. It compares the actual Reader service and exact SQL
against `embeddingSimilarity` on the same recent window. A transaction-local
table projects the vectors to `float8[]`. SQL computes dot products and norms
over the materialized recent window. The fixture has one owner and no Event
assignments. Ordinary integration tests separately cover selective eligibility,
Event diversity, thresholds, missing vectors and empty windows.

All 12,000 ordered candidate positions and threshold decisions agreed between
SQL and the reference. Both SQL and the Reader service reproduced the 37
final selections and their four-decimal similarities. The agreed gate for
a replacement is complete window recall, unchanged final ordered IDs, scores
and eligibility, and lower end-to-end p95. No approximate method was tested.

### Local measurements

Linux amd64, PostgreSQL 18.6, Node 22.23.2, one serial client. The p95 is
the 19th of 20 observations. The application timing includes source and Feed
metadata retrieval and serialization. SQL only returns IDs and scores and
uses a prepared temporary projection, so it has less work to do.

| Metric | Phase 4 reference | With dimension filter |
|---|---:|---:|
| Reader service p95 | 153 ms | 207 ms |
| SQL array scoring p95 | 16,609 ms | 16,704 ms |
| Article fixture ingestion | 8.93 s | 8.86 s |
| Temporary projection build | 1.02 s | 1.03 s |
| Extra table size | 6,299,648 bytes | 6,299,648 bytes |
| Additional user indexes | 0 bytes | 0 bytes |
| Node RSS before / after probes | 193 / 171 MiB | 195 / 174 MiB |

The SQL p95 includes very slow observations. The second run also analyzed the
temporary table after loading. Neither run supports adopting that projection.
The service p95 increased in this sample. Retain the dimension filter for
correctness and repeat the timing on representative libraries before drawing
capacity conclusions. RSS snapshots include the in-memory reference corpus
and do not measure peak or database memory. The temporary projection disappears
on commit. No production write or rebuild is required.

## pgvector decision

The disposable image used the same PostgreSQL 18.6 digest as
`docker-compose.postgres.yml` on Linux amd64. A package installation attempted
to upgrade PostgreSQL to 18.7 and failed the version check. Copying just the
PostgreSQL 18 extension files from `postgresql-18-pgvector=1.0.0-1.pgdg13+1`
preserved the database version. The server reported 18.6 and extension 1.0.0.

### Acceptance results

All criteria must pass. Use the same model, corpus, source IDs, 600-candidate
window and threshold as the local comparison above.

| Criterion | Observed | Result |
|---|---|---|
| Full eligible window | 12,000 of 12,000 IDs across 20 probes | Pass |
| Identical ordered selections and four-decimal scores | All 37 corpus selections matched. The boundary probe lost one selection. | Fail |
| Unchanged threshold and visibility decisions | Zero corpus threshold changes. One boundary false negative. Wrong dimensions, filtered and duplicate entries excluded under a two-row limit. Foreign access returned no rows. | Fail |
| Lower p95 | 207.93 ms for the current Reader service and 14.35 ms for the exact pgvector prototype | Pass on this sample |

The prototype projected the fixed corpus into a disposable table keyed by
Article ID, with `"articleVector"::text::vector` as the embedding. It scoped
the source by ownership, filter and canonical state. A materialized recent
window enforced those rules again on candidates, excluded the source and
its Event, required matching model and `vector_dims`, and ordered by
publication then ID descending before the limit. The query calculated
`1 - (candidate <=> source)` exhaustively inside the window, mapping NaN
from a zero vector to zero similarity. It filtered at 0.64, retained the
strongest member per Event and each standalone Article, and joined Article
and owned Feed metadata for the top four. The timed comparison included
metadata retrieval and result mapping, excluding HTTP, projection build and
the separate full-window audit.

The largest absolute cosine difference in the frozen corpus was 1.79 × 10⁻⁷.
A small numerical difference can still change eligibility. Reproduce the
failure on a disposable database where pgvector is enabled with

```sql
SELECT 1 - ('[1,0]'::vector <=> '[0.64,0.7683749084919419]'::vector) AS similarity;
```

The shared helper gives 0.64. PostgreSQL returned 0.6399999856948853.
The hand-written pair just below the threshold also mapped to that same
pgvector score. Rounding before comparison would admit the wrong pair.
The [boundary test](../../tests/recommendations/articleRecommendations.test.js)
protects both decisions. No threshold adjustment or approximate search was
attempted after the exact comparison failed.

### Cost and operation

Ingesting the 1,000 fixture Articles took 8.76 s. The additional projection
took 230.3 ms to build and its primary key took 3.3 ms. It occupied 5,660,672
bytes including 40,960 bytes for the primary key. There was no vector index.
Node RSS went from 191 to 236 MiB over the paired run. These are process
snapshots, not isolated peak memory. Storage costs exclude ongoing revision
and rebuild synchronization. No production table was created.

The non-superuser database owner could not create the extension or restore
it into an empty database. After administrator provisioning, restoring the
extension comment still required ownership. Preinstalling it and using
`pg_restore --no-comments --no-owner --no-acl --exit-on-error` in a separate
empty database succeeded. The provisional schema check reported four applied migrations
and none pending. The shipping image and normal restore workflow stay unchanged.

## Semantic trace

Both pairs of runs passed with the same corpus, model and cached vectors. The Reader
endpoint is outside the trace. The trace checks for unintended changes to
the other semantic paths.

| Measure | Batch001 both runs | Batch002 both runs |
|---|---:|---:|
| Articles / Recommended coverage | 1,000 / 100% | 2,000 / 100% |
| Events / Eventless | 128 / 520 | 267 / 865 |
| New Events / reused / Articles joining existing Events | 128 / 0 / 0 | 139 / 47 / 196 |
| Active Islands / singleton / unassigned profiles | 20 / 2 / 35 | 20 / 0 / 53 |
| Created / updated / archived Islands | 20 / 0 / 0 | 3 / 17 / 3 |
| Positive / negative / neutral interest | 40 / 6 / 954 | 164 / 43 / 1,793 |
| Direct / behavioral matches | 34 / 12 | 169 / 51 |
| Contribution range | −0.5681 to 0.7050 | −0.5681 to 0.7026 |
| Cross-intent attenuated paths | 1 | 12 |
| Dimension filter, seconds before → after | 43.02 → 33.92 | 51.58 → 53.33 |
| pgvector evaluation, seconds before → after | 33.26 → 34.23 | 55.76 → 63.40 |

All 5,179 recorded candidate and assignment decisions matched. Article
membership by fixture source ID, Island summaries and persistence outcomes
were identical. In the first pair, Batch001 Event report order differed, but records matched by
ID. Maximum absolute Recommended change was zero. Every run had 91 positive,
28 negative and 41 neutral pre-feedback outcomes on the 160 designated probes.
All paths matched, including the attenuated Cedar router promotion (−0.0051),
the self-hosting guide (0.2971) and the neutral piano recital review.
For the dimension filter, processing took 96.03 → 88.63 seconds and Vitest
wall time was 97.86 → 90.16 seconds. For the pgvector evaluation, processing
took 90.31 → 98.88 seconds and Vitest wall time was 91.89 → 100.40 seconds.
The traces ran on the standard image and do not measure Reader latency.
The separate pgvector comparison above ran on the disposable image.
