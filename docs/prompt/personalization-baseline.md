# Establish or compare a semantic fixture baseline

Run the existing two-batch simulation from `server/`. Investigate and report.
Leave the algorithms, fixtures, vector caches, expectations and production data unchanged.
Follow [the semantic workflow](../../server/tests/semantic/README.md) and [AGENTS.md](../../AGENTS.md).

1. Verify the isolated PostgreSQL 18 role, local host, port and database
   `rssmonstertest` through the server DB environment variables. This suite resets
   the test database. Run it alone. Record the revision, working tree, Node/npm,
   model, dimensions and non-secret configuration. Report missing caches.
2. Choose a new run name. Run `npm run benchmark:semantic -- NAME`. Inspect the
   exit status and the named directory in `tests/.semantic-regression/benchmarks/`.
   A failed run cannot serve as a baseline. Preserve its log and use a new name.
3. For an initial baseline run two further captures with distinct names.
   Compare each to the first with `npm run benchmark:compare -- FIRST REPEAT`.
   Confirm identical settings, memberships, scores, held-out results and both
   ranking orders. Investigate any difference before accepting the baseline.
   Report each processing and wall time separately.
4. For a candidate, compare against the original baseline and the latest accepted
   run if different. Check the input hashes and settings. Identify new and resolved
   Event disagreements by scenario, changes in Island support and confidence,
   and changes in pre-feedback ranks. Inspect Article titles and decision evidence
   in the archived trace for important movements. Report regressions even when
   aggregate scores improve. Do not select a winner from a single aggregate.
5. Link both runs and the Markdown and JSON comparisons. Separate initial and
   cumulative snapshots from the 160 pre-feedback probes. Include denominators,
   control ranks, failures and limitations. These fixtures do not measure actual
   reading behavior or run ingestion duplicate detection.
