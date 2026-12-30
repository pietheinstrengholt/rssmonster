import { describe, expect, it, vi } from 'vitest';
import { evaluateArticleInterest, prepareIslandEvidence } from '../../services/islands/islandInterestConfidence.js';

const model = 'affinity-test';
const article = { id: 100, articleVector: [1, 0, 0], embedding_model: model };
const island = (id, cosine, weight = 1) => ({ id, weight, embedding_model: model,
  islandVector: [cosine, Math.sqrt(1 - cosine ** 2), 0] });
const context = islands => ({ ...prepareIslandEvidence(islands, []), now: Date.parse('2026-10-18T09:00:00Z') });

describe('strongest threshold-free semantic affinity', () => {
  it('gives single-Island users quadratic affinity below the interest threshold without inference', () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected inference'));
    try {
      const result = evaluateArticleInterest(article, context([island(1, 0.5)]));
      expect(result.semanticAffinityScore).toBe(0.025);
      expect(result.score).toBe(0);
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });

  it('uses the strongest weighted confidence even with overlapping Islands and deterministic ties', () => {
    const evidence = context([island(10, 0.8), island(2, 0.8), island(3, 0.6)]);
    Object.assign(evidence.islands[0], { preferenceStrength: 0.5, islandConfidence: 0.8 });
    Object.assign(evidence.islands[1], { preferenceStrength: 0.5, islandConfidence: 0.8 });
    Object.assign(evidence.islands[2], { preferenceStrength: 1, islandConfidence: 0.5 });
    const result = evaluateArticleInterest(article, evidence);
    expect(result.semanticAffinityScore).toBe(0.256);
    expect(evaluateArticleInterest(article, { ...evidence, islands: evidence.islands.toReversed() })).toEqual(result);
    expect(evaluateArticleInterest(article, evidence, 1).semanticAffinityScore).toBe(0.256);
    expect(result.score).toBe(0.1895);
  });

  it.each([[0.1, 0.001], [0.01, 0], [0, 0], [-0.5, 0], [1, 0.1]])('rounds cosine %s to affinity %s', (cosine, expected) => {
    const result = evaluateArticleInterest(article, context([island(1, cosine)]));
    expect(result.semanticAffinityScore).toBe(expected);
    expect(result.semanticAffinityScore).toBeGreaterThanOrEqual(0);
    expect(result.semanticAffinityScore).toBeLessThanOrEqual(1);
  });

  it('keeps negative preference and behavioral fallback out of affinity', () => {
    const evidence = context([island(1, 1, -1), island(2, 1, 0)]);
    evidence.fallbackEvidence = [{ ...article, savedInd: 1, savedAt: new Date(evidence.now) }];
    const result = evaluateArticleInterest(article, evidence);
    expect(result.semanticAffinityScore).toBe(0);
    expect(result.score).toBe(0.075);
  });

  it.each([null, [], [1, 0], [NaN, 0, 0]])('returns finite zero for unsupported vector %j', articleVector => {
    expect(evaluateArticleInterest({ ...article, articleVector }, context([island(1, 1)])).semanticAffinityScore).toBe(0);
  });

  it('handles empty profiles and incompatible embeddings without artificial affinity', () => {
    for (const embedding_model of [null, 'incompatible']) {
      expect(evaluateArticleInterest({ ...article, embedding_model }, context([island(1, 1)])).semanticAffinityScore).toBe(0);
    }
    expect(evaluateArticleInterest(article, context([])).semanticAffinityScore).toBe(0);
    const evidence = context([island(1, 0.5)]);
    evidence.islands[0].islandConfidence = NaN;
    expect(evaluateArticleInterest(article, evidence).semanticAffinityScore).toBe(0);
  });
});

it('discounts repeated Feed evidence for affinity while preserving signed interest', () => {
  const score = feeds => {
    const evidence = feeds.map((feedId, id) => ({
      ...article, id, feedId, savedInd: 1, savedAt: new Date(Date.UTC(2026, 8, id + 1))
    }));
    const prepared = prepareIslandEvidence([island(1, 1)], evidence);
    return evaluateArticleInterest(article, { ...prepared, now: Date.UTC(2026, 9, 18) });
  };
  // Both profiles already saturate the confidence terms for source and day breadth.
  const repeated = score([1, 1, 1, 1, 2, 3]);
  const independent = score([1, 2, 3, 4, 5, 6]);
  expect(repeated.score).toBe(independent.score);
  expect(repeated.paths).toEqual(independent.paths);
  expect(repeated.semanticAffinityScore).toBeGreaterThan(0);
  expect(repeated.semanticAffinityScore).toBeLessThan(independent.semanticAffinityScore);
  expect(independent.semanticAffinityScore).toBe(1);
});

it('uses observed returns to generalize implicit interest and protects explicit preferences', () => {
  const now = Date.UTC(2026, 9, 18);
  const score = (days, extra = {}) => {
    const evidence = days.map((day, id) => ({ ...article, id, feedId: id, openedOriginalCount: 10,
      lastOpenedOriginalAt: day == null ? null : new Date(now - day * 86400000),
      publishedAt: new Date(now - id * 86400000), ...extra }));
    const prepared = prepareIslandEvidence([island(1, 1)], evidence, [], [], now);
    const result = evaluateArticleInterest(article, { ...prepared, now });
    expect(result.score).toBeGreaterThan(0);
    return [result.diagnostics.affinitySupport, Number((result.semanticAffinityScore / result.score).toFixed(3))];
  };
  expect(score([1, 1])).toEqual(['single day', 0.5]);
  expect(score([1, null, -1])).toEqual(['single day', 0.5]);
  expect(score([1, 3])).toEqual(['recent returns', 1]);
  expect(score([1, 2, 8])).toEqual(['sustained', 1]);
  expect(score([1, 2, 7.5])).toEqual(['recent returns', 1]);
  expect(score([8, 10])).toEqual(['earlier returns', 0.5]);
  expect(score([1, 12])).toEqual(['sustained', 1]);
  expect(score([1], { savedInd: 1 })).toEqual(['explicit', 1]);
});

it('allows a sustained interest to win while attributing the original strongest match', () => {
  const now = Date.UTC(2026, 9, 18);
  const a = island(1, 0.8);
  const b = { ...island(2, 0.7), islandVector: [0.7, -Math.sqrt(0.51), 0] };
  const observations = [a, a, b, b].map((source, id) => ({
    ...article, id, feedId: id, articleVector: source.islandVector, attentionBucket: 3,
    lastMeaningfulReadAt: new Date(now - (id === 3 ? 10 : 1) * 86400000)
  }));
  const score = islands => evaluateArticleInterest(article, {
    ...prepareIslandEvidence(islands, observations, [], [], now), now
  });
  const result = score([a, b]);
  expect(result.diagnostics.affinitySupport).toBe('single day');
  expect(result.semanticAffinityScore).toBeGreaterThan(score([a]).semanticAffinityScore);
  expect(result.semanticAffinityScore).toBe(score([b]).semanticAffinityScore);
});

it('recognizes returning subjects across years of saves without creating signed interest', () => {
  const now = Date.UTC(2026, 11, 1);
  const target = { ...article, title: 'Linux networking improvements' };
  const save = (id, year) => ({ ...article, title: 'Linux kernel ' + id, id,
    savedInd: 1, savedAt: new Date(Date.UTC(year, 1, 1)) });
  const first = save(1, 2016), later = save(2, 2022);
  const check = (sources, candidate = target) =>
    evaluateArticleInterest(candidate, { ...prepareIslandEvidence([], sources, [], [], now, sources), now });
  expect(check([later, first])).toMatchObject({ semanticAffinityScore: 0.25, score: 0, paths: [] });
  for (const other of [save(3, 2016), { ...later, savedAt: null }, save(4, 2027), { ...later, savedInd: 0 },
    { ...later, negativeInd: 1 }, { ...later, title: 'Networking hardware' }, { ...later, articleVector: [0, 1, 0] },
    { ...later, embedding_model: 'other' }, { ...later, id: article.id }]) {
    expect(check([first, other]).semanticAffinityScore).toBe(0);
  }
  expect(check([first, later], { ...target, title: 'Linux laptop discount deal' }).semanticAffinityScore).toBe(0);
});

it('recognizes a returning favorite among four close saves spanning a year with a direct subject match', () => {
  const now = Date.UTC(2026, 11, 1);
  const support = { ...context([island(1, 0.5)]).islands[0], affinitySupport: 'explicit' };
  const save = (id, cosine, year) => ({ ...article, id, articleVector: island(id, cosine).islandVector,
    savedInd: 1, savedAt: new Date(Date.UTC(year, 1)) });
  const saves = [save(1, 0.8, 2019), save(2, 0.6, 2024), save(3, 0.6, 2024), save(4, 0.4, 2024)];
  const score = items => evaluateArticleInterest(article, {
    ...prepareIslandEvidence([], [], [], [], now, items), islands: [support], now
  });
  expect(score(saves)).toMatchObject({ semanticAffinityScore: 0.09, score: 0 });
  expect(score(saves.toReversed()).semanticAffinityScore).toBe(0.09);
  expect(score([save(1, 0.6, 2019), ...saves.slice(1)]).diagnostics.savedAffinity).toBe(0);
  expect(score([save(1, 0.8, 2024), ...saves.slice(1), save(5, 0.3, 2019)]).diagnostics.savedAffinity).toBe(0);
  expect(score([...saves.slice(0, 3), { ...saves[3], embedding_model: 'other' }]).diagnostics.savedAffinity).toBe(0);
});

it('uses repeated favorite subjects across languages without inferring preferences from format words', () => {
  const now = Date.UTC(2026, 11, 1);
  const a = { ...context([island(1, 0.5)]).islands[0], affinitySupport: 'explicit', preferenceStrength: 1, islandConfidence: 0.2 };
  const save = (id, year, title) => ({ ...article, id, title, articleVector: [0.8, 0.6, 0],
    savedInd: 1, savedAt: new Date(Date.UTC(year, 1)) });
  const first = save(1, 2019, 'カメラの詳しいテスト');
  const second = save(2, 2023, 'Comparativa de cámaras');
  const score = (title, saves = [first, second], islands = [a], target = article) =>
    evaluateArticleInterest({ ...target, title }, { ...prepareIslandEvidence([], [], [], [], now, saves), islands, now });
  for (const title of ['Camera review', 'Camera getest', 'اختبار الكاميرا', 'カメラの新機能']) {
    expect(score(title)).toMatchObject({ semanticAffinityScore: 0.16, score: 0 });
  }
  expect(score('Camera review', [second, first]).semanticAffinityScore).toBe(0.16);
  for (const other of [{ ...second, articleVector: [0, 1, 0] }, { ...second, id: article.id },
    { ...second, embedding_model: 'other' }, { ...second, savedAt: first.savedAt }]) {
    expect(score('Camera review', [first, other]).semanticAffinityScore).toBe(0.05);
  }
  expect(score('Camera review', undefined, []).semanticAffinityScore).toBe(0);
  expect(score('Camera review', undefined, [{ ...a, affinitySupport: 'single day' }]).semanticAffinityScore).toBe(0.05);
  expect(score('Camera review', undefined, [a], { ...article, negativeInd: 1 }).semanticAffinityScore).toBe(0.05);
  expect(score('Camera review discount deal').semanticAffinityScore).toBe(0.05);
  for (const title of ['Camera review', 'Video - Explainer: CPU design', 'How to install Linux', 'Security patch for Linux']) {
    const unrelated = [first, second].map(x => ({ ...x, title, articleVector: [0, 1, 0] }));
    expect(score(title, unrelated).semanticAffinityScore).toBe(0.05);
  }
});

it('recognizes a returning subject from three direct Favorites beyond the active Island center', () => {
  const now = Date.UTC(2026, 11, 1);
  const saves = [2019, 2021, 2025].map((year, i) => ({
    ...article, id: i + 1, savedInd: 1, savedAt: new Date(Date.UTC(year, 1, 1)),
    title: ['写真機', 'Fotografie', 'Fotografía'][i], articleVector: island(i + 1, [0.9, 0.85, 0.82][i]).islandVector
  }));
  const score = (items, threshold = 0.62, islands = [island(9, 0.3)]) => evaluateArticleInterest(
    { ...article, title: 'Camera' }, { ...prepareIslandEvidence(islands, [], [], [], now, items), now }, threshold);
  const result = score(saves);
  expect(result.score).toBeCloseTo(0.125);
  expect(result.paths).toMatchObject([{ matchType: 'saved-favorites', sourceArticleIds: [1, 2, 3] }]);
  expect(result.diagnostics.zeroReason).toBeNull();
  expect(score(saves.toReversed(), 0.62, []).score).toBe(result.score);
  expect(score(saves, 0.9).score).toBe(0);
  expect(score(saves.map((save, i) => ({ ...save, savedAt: new Date(Date.UTC(2025, i)) }))).score).toBe(0);
  for (const weight of [-1, 1]) {
    const active = [island(9, 0.75, weight)];
    const direct = score([], 0.62, active);
    expect(score(saves, 0.62, active).paths).toEqual(direct.paths);
    expect(score(saves, 0.62, active).score).toBe(direct.score);
  }
  for (const change of [{ id: article.id }, { id: 2 }, { savedAt: saves[0].savedAt }, { negativeInd: 1 },
    { embedding_model: 'other' }, { articleVector: island(3, 0.63).islandVector }, { title: 'Camera discount deal' }]) {
    expect(score([saves[0], saves[1], { ...saves[2], ...change }]).score).toBe(0);
  }
});

it('recognizes a returning Favorite subject when a later save matches the earlier group', () => {
  const now = Date.UTC(2026, 11, 1);
  const saves = [0.85, 0.8, 0.75, 0.55].map((cosine, i) => ({
    ...article, id: i + 1, title: 'Photography', savedInd: 1,
    savedAt: new Date(Date.UTC(i === 3 ? 2025 : 2021, i)),
    articleVector: island(i + 1, cosine).islandVector
  }));
  const score = items => evaluateArticleInterest(article, prepareIslandEvidence([], [], [], [], now, items));
  const result = score(saves);
  expect(result.paths).toMatchObject([{ matchType: 'saved-favorites', sourceArticleIds: [1, 2, 3, 4] }]);
  expect(result.score).toBeCloseTo(0.25 * (0.75 - 0.64) / 0.36, 4);
  expect(score(saves.toReversed()).score).toBe(result.score);
  const changed = (index, fields) => score(saves.map((save, i) => i === index ? { ...save, ...fields } : save));
  expect(changed(3, { articleVector: [0.55, -0.835, 0] }).score).toBe(0);
  expect(changed(3, { savedAt: saves[0].savedAt }).score).toBe(0);
  expect(changed(3, { id: article.id }).score).toBe(0);
  expect(changed(3, { embedding_model: 'other' }).score).toBe(0);
  expect(changed(3, { negativeInd: 1 }).score).toBe(0);
  expect(changed(3, { title: 'Photography discount deal' }).score).toBe(0);
  expect(score([...saves.slice(0, 3), { ...saves[1], id: 5 }, saves[3]]).score).toBe(result.score);
  const negative = prepareIslandEvidence([island(9, 0.9, -1)], [], [], [], now, saves);
  expect(evaluateArticleInterest(article, negative).score).toBeLessThan(0);
  expect(changed(2, { savedAt: saves[1].savedAt }).score).toBe(0);
  expect(changed(2, { articleVector: saves[1].articleVector }).score).toBe(0);
  expect(changed(2, { articleVector: island(3, 0.63).islandVector }).score).toBe(0);
});
