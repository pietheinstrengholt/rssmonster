# Reader recommendation retrieval

## Current decision

Keep exact JavaScript cosine scoring over a bounded PostgreSQL read.
The standard deployment needs no vector extension or inference service to
serve the reader. A source without a usable vector or known model returns
an empty list. An inaccessible source returns 404.

Keep JSONB storage and compare unrounded scores. Changing numeric precision
can change eligibility at the inclusive 0.64 threshold. The [boundary
test](../../tests/recommendations/articleRecommendations.test.js) covers
scores at and just below the threshold.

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
Candidate retrieval excludes non-array JSON, including serialized strings.
Individual component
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

Compare the entire eligible window, threshold decisions, final ordered IDs
and scores before comparing end-to-end p95 latency. The [semantic trace](../../tests/semantic/README.md#required-beforeafter-workflow-for-semantic-changes)
covers other semantic paths and does not measure Reader latency.
