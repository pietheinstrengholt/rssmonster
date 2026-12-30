import { expect, it } from 'vitest';
import { historySessions, historyReport, compareHistory } from './historyBenchmark.js';

const time = minute => new Date(Date.UTC(2026, 8, 15, 0, minute)).toISOString();
const rows = Array.from({ length: 12 }, (_, i) => ({
  id: i + 1, feedId: 1, publishedAt: time(i), interestScore: 0, semanticAffinityScore: 0,
  labels: i === 0 ? ['deep'] : []
}));
const run = articles => historyReport({ inputs: { digest: 'abc' }, sessions: [{ at: time(20), articles }] });

it('keeps new arrivals out of an earlier ranking and separates long exposure gaps', () => {
  const exposed = (seen, created = 0) => ({ firstSeen: time(seen), createdAt: time(created) });
  const result = historySessions({ a: exposed(1), b: exposed(4), c: exposed(6, 5), d: exposed(37), e: {} });
  expect(result.map(s => s.ids)).toEqual([['a', 'b'], ['c'], ['d']]);
});

it('measures placement against exposed competitors and isolates personal lift', () => {
  const report = run(rows.map(a => ({ ...a, interestScore: a.id === 1 ? 1 : 0 })));
  expect(report.metrics.Recommended).toMatchObject({ deep: 1, recall10: 1, ndcg10: 1, sameFeedAuc: 1 });
  expect(report.metrics.Neutral).toMatchObject({ recall10: 0, medianRank: 12, sameFeedAuc: 0 });
  expect(report.metrics.Recommended.savedRecall10).toBeNull();
});

it('pairs identical exposures, reports regressions and rejects changed inputs', () => {
  const before = run(rows.map(a => ({ ...a, interestScore: a.id === 1 ? 1 : 0 })));
  const after = run(rows);
  expect(compareHistory(before, after).ndcg10).toMatchObject({ delta: -1 });
  expect(() => compareHistory(before, run(rows.slice(1)))).toThrow(/incompatible/i);
  expect(() => compareHistory(before, { ...after, inputs: {} })).toThrow(/incompatible/i);
});

it('withholds feedback until its timestamp and keeps shorter sessions out of top-ten comparisons', () => {
  const prior = { ...rows[0], feedId: 2, deepAt: time(35) };
  const candidates = rows.map(a => ({ ...a, id: a.id + 20, feedId: a.id === 1 ? 2 : 1 }));
  const report = historyReport({ sessions: [
    { at: time(10), articles: [prior] },
    { at: time(20), articles: candidates.map(a => ({ ...a, deepAt: time(50) })) },
    { at: time(40), articles: candidates.map(a => ({ ...a, id: a.id + 20, deepAt: time(51) })) }
  ] });
  expect(report.metrics.FeedPrior.sessions).toBe(2);
  expect(report.exposedDeep).toBe(3);
  expect(report.targets.map(a => a.ranks.FeedPrior)).toEqual([12, 1]);
  expect(report.competitive.Recommended.ndcg10).toBeNull();
});

it('detects changed order even when no dated target moves', () => {
  const before = run(rows);
  const after = run(rows.map(a => a.id === 2 ? { ...a, interestScore: 1 } : a));
  expect(compareHistory(before, after)).toMatchObject({ changedSessions: 1, changes: [], ndcg10: { delta: 0 } });
});

it('separates affinity on unmatched Articles from affinity reinforcing positive interest', () => {
  const articles = rows.map(a => ({ ...a, publishedAt: time(0) }));
  Object.assign(articles[0], { interestScore: 0.02, semanticAffinityScore: 0.6 });
  Object.assign(articles[1], { interestScore: 0.05, semanticAffinityScore: 0.05 });
  Object.assign(articles[2], { semanticAffinityScore: 0.9 });
  const original = structuredClone(articles);
  expect(run(articles).targets[0].ranks).toMatchObject({
    Recommended: 2, PositiveAffinity: 1, CappedAffinity: 2, NoAffinity: 2
  });
  expect(articles).toEqual(original);
});

it('reports who gained and lost top-ten placement when broad affinity is removed', () => {
  const articles = rows.map(a => ({ ...a, publishedAt: time(0) }));
  articles[0].semanticAffinityScore = 0.4;
  const report = run(articles);
  expect(report.affinity.PositiveAffinity).toMatchObject({
    entered: 1, left: 1, deepEntered: 0, deepLeft: 1, unmatchedLeft: 1
  });
});

it('separates deep-read gains on the two most-read Feeds from the remaining Feeds', () => {
  const articles = rows.map(a => ({ ...a, feedId: a.id <= 3 ? 1 : a.id <= 5 ? 2 : 3,
    labels: a.id <= 5 || a.id === 12 ? ['deep'] : [] }));
  const report = run(articles);
  expect(report.feedGroups.leading).toMatchObject({ deep: 5, top10: { Recommended: 3 } });
  expect(report.feedGroups.other).toMatchObject({ deep: 1, top10: { Recommended: 1 } });
});

it('measures discovery at the original session ranks and separates original opens', () => {
  const articles = rows.map(a => ({ ...a, feedId: a.id <= 5 ? a.id % 2 + 1 : a.id,
    labels: a.id <= 5 || a.id === 12 ? ['deep'] : a.id === 11 ? ['opened'] : [] }));
  const report = run(articles);
  expect(report.metrics.Recommended).toMatchObject({
    outsideDeep: 1, outsideRecall10: 1, outsideOpenedRecall10: 1
  });
  const earlier = run(articles.map(a => a.id === 4 ? { ...a, interestScore: 1 } : a));
  expect(earlier.metrics.Recommended.outsideNdcg10).toBeCloseTo(1 / Math.log2(3));
  expect(report.metrics.Recommended.outsideNdcg10).toBe(1);
  expect(run(rows).metrics.Recommended.outsideRecall10).toBeNull();
});

it('flags a discovery regression and skips paired discovery for older reports', () => {
  const articles = rows.map(a => ({ ...a, feedId: a.id <= 5 ? a.id % 2 + 1 : a.id,
    labels: a.id <= 5 || a.id === 12 ? ['deep'] : [] }));
  const before = run(articles);
  const after = run(articles.map(a => a.id === 4 ? { ...a, interestScore: 1 } : a));
  const result = compareHistory(before, after);
  expect(result.outsideNdcg10.delta).toBeCloseTo(1 / Math.log2(3) - 1);
  expect(result.outsideNdcg10.days).toBe(1);
  expect(compareHistory({ ...before, leadingFeeds: undefined }, after).outsideNdcg10).toBeNull();
  expect(() => compareHistory({ ...before, leadingFeeds: [7, 8] }, after)).toThrow(/incompatible/i);
});

it('counts dated outcomes entering and leaving the first page even when net gains cancel', () => {
  const articles = rows.map(a => ({ ...a, labels: a.id === 1 || a.id === 3 ? ['deep'] : [] }));
  const before = run(articles);
  const after = run(articles.map(a => a.id === 1 ? { ...a, interestScore: 1 } : a));
  expect(compareHistory(before, after).top10.deep).toEqual({ before: 1, after: 1, entered: 1, left: 1 });
});

it('measures distinct stories separately from finding the exact Article that was read', () => {
  const articles = rows.map(a => ({ ...a, eventId: [1, 11, 12].includes(a.id) ? 7 : null }));
  const m = run(articles).metrics.Recommended;
  expect(m.recall10).toBe(0);
  expect(m.storyRecall10).toBe(1);
  expect(m.stories10).toBe(9);
  expect(m.repeats10).toBe(1);
  expect(m.stories20).toBe(10);
});

it('compares dated deep reads by the same interest evidence at original session ranks', () => {
  const articles = rows.map(a => ({ ...a, affinitySupport: a.id === 1 ? 'recent returns' : 'explicit' }));
  const after = run(articles.map(a => a.id === 1 ? { ...a, interestScore: 1 } : a));
  expect(after.supportGroups).toEqual({ 'recent returns': { deep: 1, top10: 1 } });
  expect(compareHistory(run(rows), after).top10['deep (recent returns)'])
    .toEqual({ before: 0, after: 1, entered: 1, left: 0 });
  expect(run(rows).supportGroups).toEqual({});
});

it('shows which established interests were buried by the score and recovered by selection', () => {
  const articles = rows.map(a => ({ ...a, feedId: a.id, affinitySupport: 'explicit',
    semanticAffinityScore: a.id === 1 ? 0.1 : 0, hasRuleTag: a.id !== 1 }));
  const report = run(articles);
  expect(report.placement).toEqual({ '11–20': {
    deep: 1, established: 1, positive: 0, affinityTop10: 1, selectedTop10: 1, selectedTop20: 1
  } });
  expect(report.targets[0].ranks).toMatchObject({ NoBalancing: 12, WithoutPromotion: 12, Recommended: 5 });
});

it('compares movement of established interests beyond the first ten in both directions', () => {
  const articles = Array.from({ length: 60 }, (_, i) => ({
    ...rows[0], id: i + 1, affinitySupport: i < 2 ? 'sustained' : 'single day', labels: i < 3 ? ['deep'] : []
  }));
  const before = run(articles);
  const after = run(articles.map(a => a.id === 1 ? { ...a, interestScore: 1 } : a));
  expect(compareHistory(before, after).established[50]).toEqual({ before: 0, after: 1, entered: 1, left: 0 });
  expect(compareHistory(after, before).established[20].left).toBe(1);
  expect(compareHistory(run(rows), run(rows)).established).toBeNull();
});

it('compares both top tens for the latest eligible session including unlabeled Articles and their prior ranks', () => {
  const articles = rows.map(a => ({ ...a, title: 'Article ' + a.id }));
  const before = run(articles);
  const after = run(articles.map(a => a.id === 1 ? { ...a, interestScore: 1 } : a));
  const result = compareHistory(before, after);
  expect(result.latest.at).toBe(time(20));
  expect(result.latest.rows).toHaveLength(10);
  expect(result.latest.rows[0]).toEqual({ before: 'Article 12', after: 'Article 1', previousRank: 12 });
  expect(result.latest.rows[1].previousRank).toBe(1);
});

it('separates weak signed matches from missing evidence and counts recent affinity among dated deep reads', () => {
  const report = run(rows.map(a => ({
    ...a, labels: a.id <= 2 ? ['deep'] : [], zeroReason: a.id === 1 ? 'below_similarity_threshold' : 'no_compatible_vector',
    recentAffinityWon: a.id === 1
  })));
  expect(report.evidence).toEqual({
    below_similarity_threshold: { articles: 1, deep: 1, recentDeep: 1, top10: 0 },
    no_compatible_vector: { articles: 11, deep: 1, recentDeep: 0, top10: 0 }
  });
  expect(run(rows).evidence).toEqual({});
});

it('separates explicit choices from attention without double counting or changing the ranking', () => {
  const labels = [['saved', 'positive', 'deep'], ['opened'], ['deep', 'opened'], ['deep'], ['deep'], ['negative', 'opened']];
  const articles = rows.map((a, i) => ({ ...a, labels: labels[i] || [], highAttention: i === 2 || i === 3 }));
  const report = run(articles);
  expect(report.sessions[0].order).toEqual(run(rows).sessions[0].order);
  expect(report.outcomeGroups).toEqual({
    'Saved or positive': { count: 1, top10: 0, top20: 1 },
    'Open only': { count: 1, top10: 0, top20: 1 },
    'Deep read and open': { count: 1, top10: 1, top20: 1 },
    'High attention': { count: 1, top10: 1, top20: 1 },
    'Other deep read': { count: 1, top10: 1, top20: 1 },
    Negative: { count: 1, top10: 1, top20: 1 }
  });
});

it('compares one set of attention outcomes against archived orders without duration labels', () => {
  const before = run(rows);
  const after = run(rows.map(a => ({ ...a, highAttention: true, interestScore: a.id === 1 ? 1 : 0 })));
  expect(compareHistory(before, after).outcomeGroups['High attention']).toEqual({
    count: 1, top10: { before: 0, after: 1, entered: 1, left: 0 },
    top20: { before: 1, after: 1, entered: 0, left: 0 }
  });
});

it('compares both orders against the same related alternatives even for archived rankings', () => {
  const before = run(rows);
  const articles = rows.map(a => ({ ...a, interestScore: a.id === 1 ? 1 : 0 }));
  const after = historyReport({ inputs: { digest: 'abc' },
    sessions: [{ at: time(20), articles, related: [{ id: 1, alternatives: [2, 3] }] }] });
  expect(after.related).toMatchObject({ reads: 1, pairs: 2, winRate: 1 });
  expect(compareHistory(before, after).related).toMatchObject({ before: 0, after: 1, improved: 1, declined: 0 });
});
