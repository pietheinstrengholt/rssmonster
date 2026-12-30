# Compare personalization against retained history

Follow the [historical replay instructions](../../server/tests/semantic/README.md#complete-retained-history)
from `server/`. Investigate without changing algorithms, data or thresholds.

1. Identify the candidate revision and whether it changes upstream evidence.
   Reuse the frozen private dataset and the full `history-v1` reference run.
   Report missing local inputs. Never export private data to Git.
2. For final ranking only, run `npm run benchmark:rank -- NAME history-v1`.
   For upstream changes, use the isolated PostgreSQL 18 test database and
   `npm run benchmark:history -- NAME history-v1`. Run resetting suites
   sequentially. Preserve the separate required fixture before/after runs.
3. Run `npm run benchmark:compare -- history-v1 NAME`. Inspect the compatible
   leaderboard and paired day interval. Report coverage, runtime, NDCG@10,
   recall, same-Feed AUC and Feed and Event diversity. Check large sessions,
   monthly stability, saves, original opens and negative feedback separately.
4. Compare Recommended against Neutral, Newest, Top Stories and FeedPrior.
   Use component removals to identify what drives the difference. Inspect
   improved and demoted deep reads locally. Flag sparse outcomes and tradeoffs.
5. Link local reports. Distinguish exposure-conditioned evidence from live
   engagement and identify what would require new observations to confirm.
