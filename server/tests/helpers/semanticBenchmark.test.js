import { fixtureAffinityReport } from './affinityBenchmark.js';
import { describe, expect, it } from 'vitest';
import { benchmarkSnapshot, benchmarkProbes, compareBenchmarks } from './semanticBenchmark.js';

const row = (sourceId, eventId, recommended) => ({
  sourceId, id: sourceId, eventId, recommended, interestScore: 0, semanticAffinityScore: 0
});
const phase = {
  metrics: { phase: 'BATCH002', articles: 4 },
  rows: [row('a', 1, 0.6), row('b', 1, 0.5), row('c', 1, 0.4), row('d', null, 0.3)],
  islands: { islands: [] }, events: [], islandPersistence: {}
};
const cases = [{ id: 'pairs', groups: [['a', 'b'], ['c', 'd']] }];

describe('semantic benchmark', () => {
  it('distinguishes a split from false joins and keeps Eventless Articles separate', () => {
    const result = benchmarkSnapshot(phase, cases);
    expect(result.metrics).toMatchObject({
      'Correct joins': 1, 'False joins': 2, 'Missed joins': 1, 'Correct separations': 2
    });
    expect(result.errors.map(pair => pair.sources)).toEqual([['a', 'c'], ['b', 'c'], ['c', 'd']]);
  });
});

it('scores only explicit signs and gives ties half credit in positive versus neutral ranking', () => {
  const probe = (sourceId, expected, interestScore, recommended) =>
    ({ sourceId, expected, scenario: 'test', interestScore, recommended });
  const result = benchmarkProbes([
    probe('a', 'positive', 0.1, 0.3), probe('b', 'neutral', 0, 0.3),
    probe('c', 'negative', 0, 0.1), probe('d', 'emerging', 0, 0.5),
    probe('e', 'attenuated', -0.01, 0.6), probe('f', undefined, 0, 0.9)
  ]);
  expect(result.metrics).toMatchObject({
    'Correct signs': 2, 'Explicit signs': 3, 'Positive over neutral (%)': 50, 'Neutral over negative (%)': 100
  });
  expect(result.scenarios.test).toMatchObject({ total: 6, correct: 2, explicit: 3 });
  expect(result.probes.find(p => p.sourceId === 'e').correct).toBeNull();
});

it('compares by fixture identity, detects changed peers at equal counts and rejects incompatible runs', () => {
  const run = (rows, vectors = 'frozen') => ({
    inputs: { vectors }, settings: {}, phases: [benchmarkSnapshot({ ...phase, rows }, cases)],
    held: benchmarkProbes([]), name: 'sample'
  });
  const before = run(phase.rows);
  const renumbered = phase.rows.map(r => ({ ...r, eventId: r.eventId ? 7 : null })).reverse();
  expect(compareBenchmarks(before, run(renumbered)).reproducible).toBe(true);
  const moved = renumbered.map(r => ({ ...r, eventId: r.sourceId === 'c' ? null : 7 }));
  const result = compareBenchmarks(before, run(moved));
  expect(result.reproducible).toBe(false);
  expect(result.phases[0].changes.map(c => c.sourceId)).toEqual(['a', 'b', 'c', 'd']);
  expect(() => compareBenchmarks(before, run(moved, 'other'))).toThrow(/incompatible/i);
});

it('measures placement among all candidates without counting unlabelled Articles as misses', () => {
  const { metrics } = benchmarkProbes([
    { sourceId: 'target', expected: 'positive', interestScore: 0.1, recommended: 0.5, rank: 10, neutralRank: 21 },
    { sourceId: 'other', interestScore: 0, recommended: 0.6, rank: 2, neutralRank: 3 }
  ]);
  expect(metrics).toMatchObject({ 'Positive probes in top 10': 1, 'Without personalization in top 10': 0 });
});

it('reports new and resolved pair disagreements even when totals stay unchanged', () => {
  const snapshot = rows => ({ inputs: {}, phases: [benchmarkSnapshot({ ...phase, rows }, cases)], held: benchmarkProbes([]) });
  const result = compareBenchmarks(snapshot(phase.rows), snapshot(phase.rows.map(r => ({
    ...r, eventId: r.sourceId === 'c' ? null : 1
  }))));
  expect(result.phases[0].newErrors.map(e => e.sources)).toEqual([['a', 'd'], ['b', 'd']]);
  expect(result.phases[0].resolved.map(e => e.sources)).toEqual([['a', 'c'], ['b', 'c']]);
});

it('compares extended snapshots including late arrivals and milestones without timing noise', () => {
  const first = benchmarkSnapshot(phase, cases);
  const extended = rank => ({
    inputs: { version: 'extended-1' }, phases: [first, { ...first, name: 'Batch010',
      articles: first.articles.map(a => ({ ...a, rank })) }], held: benchmarkProbes([])
  });
  const result = compareBenchmarks(extended(2), extended(4));
  expect(result.phases[1].changes[0].after.rank).toBe(4);
  expect(result.reproducible).toBe(false);
  expect(() => compareBenchmarks(extended(2), { ...extended(2), phases: [first] })).toThrow(/incompatible/i);
});

it('reports observed deep reads separately from controlled probes across all batches', async () => {
  const { extendedMetrics } = await import('./extendedBenchmark.js');
  const metrics = extendedMetrics([
    { sourceId: 'db-1', rank: 6, neutralRank: 14, outcome: { attentionBucket: 3 } },
    { sourceId: 'db-2', rank: 25, neutralRank: 4, outcome: { savedInd: 1 } },
    { sourceId: 'db-3', rank: 1, neutralRank: 2 },
    { sourceId: 'probe', rank: 3, neutralRank: 1, expected: 'positive' }
  ]);
  expect(metrics).toMatchObject({ 'Deep reads': 1, 'Deep reads in top 10': 1, 'Control deep reads in top 10': 0,
    'Saved in top 20': 0, 'Control Saved in top 20': 1, 'Positive probes in top 10': 1 });
});

it('separates arrival metadata from timed outcomes and withholds undated deep reads', async () => {
  const { availableBehavior } = await import('./extendedFixtures.js');
  const save = { savedInd: 1, savedAt: '2026-09-16T12:00Z' };
  const outcome = { ...save, attentionBucket: 4, openedOriginalCount: 2, lastOpenedOriginalAt: '2026-09-20T00:00Z' };
  expect(availableBehavior(outcome, new Date('2026-09-15'))).toEqual({});
  expect(availableBehavior(outcome, new Date('2026-09-17'))).toEqual(save);
});

it('renders all ten extended windows, with control outcomes and paired checks', async () => {
  const { renderExtended } = await import('./semanticBenchmarkMarkdown.js');
  const phases = Array.from({ length: 10 }, (_, i) => ({ name: 'Window ' + (i + 1), metrics: { 'Deep reads': 3 } }));
  const output = renderExtended({ name: 'replay', phases, held: benchmarkProbes([]), checks: { replay: 'pass' },
    inputs: { history: 10 }, totalMilliseconds: 1200 });
  expect(output).toContain('Window 10');
  expect(output).toContain('Deep reads');
  expect(output).toContain('replay');
});

it('flags different lifecycle outcomes even if the latest scores match', () => {
  const run = { phases: [], held: benchmarkProbes([]), checks: { initial: 5 } };
  expect(compareBenchmarks(run, { ...run, checks: { initial: 4 } }).reproducible).toBe(false);
});

it('counts probe and historical placements within each arrival batch separately', () => {
  const batches = [
    { Recommended: ['a', 'b', 'c'], NoAffinity: ['b', 'c', 'a'] },
    { Recommended: ['d', 'e'], NoAffinity: ['e', 'd'] }
  ];
  const result = fixtureAffinityReport(batches, [
    { sourceId: 'a', expected: 'positive' }, { sourceId: 'd', outcome: { attentionBucket: 3 } }
  ]);
  expect(result.Recommended.positive.meanRank).toBe(1);
  expect(result.NoAffinity.positive.meanRank).toBe(3);
  expect(result.NoAffinity.deep.meanRank).toBe(2);
  expect(result.NoAffinity.negative.meanRank).toBeNull();
});

it('flags changed affinity placements separately from the production order', () => {
  const run = { inputs: {}, phases: [], held: benchmarkProbes([]), affinity: { NoAffinity: { positive: { top10: 4 } } } };
  const changed = { ...run, affinity: { NoAffinity: { positive: { top10: 3 } } } };
  expect(compareBenchmarks(run, changed)).toMatchObject({
    reproducible: false, rankingChanged: false, affinityChanged: true
  });
});

it('records formation weights separately from the fixed Island scale for replay comparisons', async () => {
  const { semanticSettings } = await import('./semanticSettings.js');
  const { SIGNAL_WEIGHTS } = await import('../../services/islands/islandVectorUtils.js');
  expect(semanticSettings).toMatchObject({ SIGNAL_WEIGHTS, ISLAND_SIGNAL_NORMALIZATION: 7 });
});
