import { expect, it } from 'vitest';
import { savedFolds, savedReport, compareSaved, savedMarkdown } from './savedBenchmark.js';

it('omits legacy format breakdowns when the saved replay has no format annotations', () => {
  const report = savedReport({}, [{ month: '2026-01', priorCount: 1, controls: [], score: 0, affinity: 0 }]);
  expect(savedMarkdown(report)).toContain('| Returning |');
  expect(savedMarkdown(report)).not.toMatch(/format labels|Reviews|Explainers/);
  const archived = { ...report, groups: { ...report.groups, Reviews: { saves: 0 } } };
  expect(savedMarkdown(compareSaved(report, archived))).not.toContain('Reviews');
});

const item = (id, day, saved = true) => ({
  sourceId: String(id), title: 'Story ' + id, publishedAt: day, savedAt: saved ? day : null, savedInd: +saved, feedId: 1
});

it('holds out the whole month before learning from its saves and excludes future or saved controls', () => {
  const folds = savedFolds([item(3, '2025-03-20'), item(1, '2016-01-03'), item(2, '2025-03-02'),
    item(4, '2025-04-04'), item(5, '2025-03-01', false), item(6, '2025-03-05', false)]);
  expect(folds.map(f => f.probes.map(p => p.target.sourceId))).toEqual([['1'], ['2', '3'], ['4']]);
  expect(folds.map(f => f.priorCount)).toEqual([0, 1, 3]);
  expect(folds[1].probes[0].controls.map(a => a.sourceId)).toEqual(['5']);
  expect(folds[2].probes[0].controls.map(a => a.sourceId)).toEqual(['6']);
});

it('separates recognition from ranking, credits ties halfway and compares identical controls only', () => {
  const cases = [
    { id: 'a', month: '2023-02', priorCount: 1, interest: 0, affinity: 0, score: 0, controls: [] },
    { id: 'b', month: '2024-01', priorCount: 2, interest: 0, affinity: 0.1, score: 1, returning: true,
      controls: Array.from({ length: 10 }, (_, id) => ({ id, score: id < 4 ? 1 : 0 })) }
  ];
  const before = savedReport({}, cases);
  expect(before.groups.All).toMatchObject({ saves: 2, ranked: 1, winRate: 0.8, positive: 0 });
  expect(before.groups.Returning.saves).toBe(1);
  const after = savedReport({}, [cases[0], { ...cases[1], score: 2 }]);
  expect(compareSaved(before, after).improved).toBe(1);
  expect(() => compareSaved(before, savedReport({}, [cases[0]]))).toThrow(/incompatible/i);
});

it('compares saved formats on the same probes when an older run has no format labels', () => {
  const cases = ['review', 'explainer'].map((format, id) => ({ id, format, month: '2025-11', priorCount: 2,
    interest: 0, affinity: 0, score: id, controls: Array.from({ length: 9 }, (_, i) => ({ id: i + 10, score: 0 })) }));
  const before = savedReport({}, cases.map(a => ({ ...a, format: undefined, score: 0 })));
  const after = savedReport({}, cases);
  expect(after.groups.Explainers).toMatchObject({ saves: 1, ranked: 1, winRate: 1 });
  const result = compareSaved(before, after);
  expect(result.before.Explainers.winRate).toBe(0.5);
  expect(result.after.Reviews.winRate).toBe(0.5);
});

it('separates prior subject matches by format and applies the same groups to archived orders', () => {
  const probes = ['guide', 'technical', 'review', null].map((format, id) => ({
    id, month: '2025-11', priorCount: 2, interest: 0, affinity: 0, format, score: 1,
    relatedFormats: id === 2 ? [] : ['guide'], controls: Array.from({ length: 9 }, (_, i) => ({ id: i + 10, score: 0 }))
  }));
  const before = savedReport({}, probes.map(a => ({ ...a, score: 0, format: undefined, relatedFormats: undefined })));
  const after = savedReport({}, probes);
  expect(after.groups['Same subject and format']).toMatchObject({ saves: 1, winRate: 1 });
  expect(after.groups['Same subject without matching format'].saves).toBe(1);
  expect(compareSaved(before, after).before['Same subject and format'].winRate).toBe(0.5);
});
