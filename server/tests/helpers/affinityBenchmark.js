import assert from 'node:assert/strict';
import { sortArticles } from '../../services/articleSearch/articleSort.service.js';

// Vary only the affinity input to the production sorter. Keep the signed interest penalty intact.
function variant(adjust) {
  return rows => sortArticles(rows.map(a => ({
    ...a, semanticAffinityScore: adjust(a.semanticAffinityScore ?? 0, Math.max(0, a.interestScore ?? 0))
  })), { sortRecommended: true });
}

export const affinityVariants = {
  NoAffinity: variant(() => 0),
  PositiveAffinity: variant((affinity, positive) => positive ? affinity : 0),
  CappedAffinity: variant((affinity, positive) => Math.min(affinity, positive)),
  SquaredAffinity: variant(affinity => affinity ** 2)
};

// Capture orders before feedback, then join labels only when building the report.
export function fixtureAffinityOrders(arrivals, sourceId, recommended) {
  const rows = arrivals.map(a => a.get({ plain: true }));
  assert.deepEqual(sortArticles(rows, { sortRecommended: true }).map(sourceId), recommended);
  const orders = { Recommended: recommended };
  for (const [name, order] of Object.entries(affinityVariants)) orders[name] = order(rows).map(sourceId);
  return orders;
}

export function fixtureAffinityReport(batches, targets) {
  const groups = {
    positive: targets.filter(a => a.expected === 'positive'),
    negative: targets.filter(a => a.expected === 'negative'),
    neutral: targets.filter(a => a.expected === 'neutral'),
    deep: targets.filter(a => a.outcome?.attentionBucket >= 3)
  };
  const report = {};
  for (const name of Object.keys(batches[0])) {
    const positions = new Map(batches.flatMap(batch => batch[name].map((id, i) => [id, i + 1])));
    report[name] = {};
    for (const [label, rows] of Object.entries(groups)) {
      const ranks = rows.map(a => positions.get(a.sourceId));
      if (ranks.includes(undefined)) throw new Error('Missing affinity benchmark target');
      report[name][label] = { count: ranks.length,
        meanRank: ranks.length ? ranks.reduce((sum, rank) => sum + rank, 0) / ranks.length : null,
        top10: ranks.filter(r => r <= 10).length, top50: ranks.filter(r => r <= 50).length };
    }
  }
  return report;
}
