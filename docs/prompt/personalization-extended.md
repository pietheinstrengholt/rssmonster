# Compare extended fixture runs

Use the [extended fixture benchmark](../../server/tests/semantic/README.md#extended-fixture-benchmark)
from `server/`. Keep the [two-batch baseline](personalization-baseline.md) and
its before/after workflow intact. Investigate and report without modifying
algorithms, fixtures, vector caches or thresholds.

1. Reuse the frozen local dataset named `extended-v1`. If unavailable, identify
   the missing input. The preparation command requires the local restore and a
   fresh dataset name. A newly generated snapshot must match the reference
   manifest before comparing it with previous runs.
2. Verify explicit isolated PostgreSQL 18 credentials for `rssmonstertest`.
   The suite resets this database. Run standalone and sequentially.
3. Run `npm run benchmark:extended -- NAME extended-v1` with a fresh name.
   Retain failed logs. For an initial baseline, repeat twice under unique names.
4. Run `npm run benchmark:compare -- extended-v1 NAME` and inspect both outputs.
   Check settings and reproducibility. Compare the historical starting profile,
   each batch, and the final untouched probe scores. Separate personal ranking
   from control ordering and observed deep reads from controlled expectations.
5. Inspect changed Event pairs and Island support by source ID. Check the
   duplicate, revision, replay and lifecycle assertions. Investigate meaningful
   movements using the associated Article titles in the local reports. Preserve
   failures even when other metrics improve.
6. Report timings and denominators. Describe the sampling and timing assumptions.
   Never describe simulated placement as a change in real engagement. Link private
   reports locally and keep their contents out of Git.
