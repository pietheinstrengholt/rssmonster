import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({
  computeRecommended: vi.fn(),
  computeTopStories: vi.fn(),
  debugRecommendedScores: vi.fn()
}));

vi.mock('../../services/recommendations/recommendedScore.js', async importOriginal => ({
  ...await importOriginal(),
  computeRecommended: mocked.computeRecommended
}));

vi.mock('../../services/recommendations/topStoriesScore.js', () => ({
  computeTopStories: mocked.computeTopStories
}));

vi.mock('../../services/articleSearch/articleDebug.service.js', () => ({
  debugRecommendedScores: mocked.debugRecommendedScores
}));

import { sortArticles, balanceRecommendedFeeds } from '../../services/articleSearch/articleSort.service.js';

describe('articleSort.service', () => {
  it('interleaves the highest-ranked alternative after two articles without changing scores or feed order', () => {
    mocked.computeRecommended.mockImplementation(article => article.rank);
    const articles = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, feedId: i < 6 ? 1 : i - 4, rank: 1 - i / 10 }));
    const original = structuredClone(articles);
    const result = sortArticles(articles, { sortRecommended: true });
    expect(result.map(article => article.id)).toEqual([1, 2, 7, 3, 4, 8, 5, 6]);
    expect(result.filter(article => article.feedId === 1).map(article => article.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(articles).toEqual(original);
    expect(result.every(article => articles.includes(article))).toBe(true);
  });

  it('skips follow-ups, recent Feeds and negative interest during discovery', () => {
    mocked.computeRecommended.mockImplementation(article => article.rank);
    const articles = Array.from({ length: 14 }, (_, i) => ({
      id: i + 1, feedId: i % 2, rank: 1 - i / 100, semanticAffinityScore: 0.01, interestScore: 0
    }));
    articles[0].eventId = 7;
    Object.assign(articles[6], { semanticAffinityScore: 0.9 }); // already represented Feed
    Object.assign(articles[7], { feedId: 3, semanticAffinityScore: 0.6 });
    Object.assign(articles[11], { feedId: 4, semanticAffinityScore: 0.95, interestScore: -0.1 });
    Object.assign(articles[12], { feedId: 5, semanticAffinityScore: 0.8, eventId: 7 });
    Object.assign(articles[13], { feedId: 6, semanticAffinityScore: 0.4 });
    const order = () => sortArticles(articles, { sortRecommended: true }).map(a => a.id);
    expect(order()).toEqual([1, 2, 3, 4, 8, 5, 6, 7, 9, 14, 10, 11, 12, 13]);
    articles[4].interestScore = 0.2;
    expect(order()[4]).toBe(5);
  });

  it('uses writing quality only among close affinity leaders eligible for promotion', () => {
    mocked.computeRecommended.mockImplementation(article => article.rank);
    const articles = [0, 0, 0, 0, 0.01, 0.08, 0.095, 0.10, 0.089].map((semanticAffinityScore, i) => ({
      id: i + 1, feedId: i + 1, rank: 1 - i / 100, semanticAffinityScore, qualityScore: 60
    }));
    articles[5].qualityScore = 100;
    articles[6].qualityScore = 80;
    articles[8].qualityScore = 90;
    const order = () => sortArticles(articles, { sortRecommended: true }).map(a => a.id);
    // Compare with the strongest eligible affinity, never a chain of near matches.
    expect(order()).toEqual([1, 2, 3, 4, 7, 5, 6, 8, 9]);
    articles[6].qualityScore = 60;
    expect(order()[4]).toBe(8);
    articles[6].qualityScore = 80;
    articles[4].semanticAffinityScore = 0.095;
    expect(order()[4]).toBe(8);
    articles[4].semanticAffinityScore = 0.01;
    articles[6].interestScore = -0.01;
    expect(order()[4]).toBe(8);
  });

  it('protects a clear personal match within its Feed from a marginal promotion', () => {
    mocked.computeRecommended.mockImplementation(article => article.rank);
    const articles = [0.04, 0, 0, 0, 0.1, 0.105].map((semanticAffinityScore, i) => ({
      id: i + 1, feedId: i === 4 ? 1 : i + 1, rank: 1 - i / 40, semanticAffinityScore
    }));
    const fifth = () => sortArticles(articles, { sortRecommended: true })[4].id;
    expect(fifth()).toBe(5);
    articles[5].semanticAffinityScore = 0.12;
    expect(fifth()).toBe(6);
    articles[5].semanticAffinityScore = 0.105;
    articles[5].interestScore = 0.01;
    expect(fifth()).toBe(6);
    articles[5].interestScore = 0;
    articles[0].semanticAffinityScore = 0;
    expect(fifth()).toBe(6);
  });

  it('keeps the strongest eligible personal match ahead of a close quality-only alternative', () => {
    mocked.computeRecommended.mockImplementation(article => article.rank);
    const articles = [0, 0, 0, 0, 0, 0.1, 0.095, 0.06, 0.05].map((semanticAffinityScore, i) => ({
      id: i + 1, feedId: i === 7 ? 6 : i + 1, rank: 1 - i / 40, semanticAffinityScore
    }));
    articles[6].qualityScore = 90;
    const fifth = () => sortArticles(articles, { sortRecommended: true })[4].id;
    expect(fifth()).toBe(6);
    articles[8].feedId = 7; // Both lead their own Feed by a clear margin.
    expect(fifth()).toBe(7);
    articles[5].interestScore = 0.01;
    expect(fifth()).toBe(6);
    articles[6].interestScore = 0.01;
    expect(fifth()).toBe(7);
  });

  it('starts Recommended with up to five distinct stories and keeps remaining coverage in order', () => {
    mocked.computeRecommended.mockImplementation(article => article.rank);
    const articles = [7, 7, null, 8, 8, null, 7, 9, 10].map((eventId, i) => ({
      id: i + 1, feedId: i + 1, rank: 10 - i, eventId
    }));
    const order = rows => sortArticles(rows, { sortRecommended: true }).map(a => a.id);
    expect(order(articles)).toEqual([1, 3, 4, 6, 8, 2, 5, 7, 9]);
    expect(order(articles.slice(0, 5))).toEqual([1, 3, 4, 2, 5]);
  });

  it('leaves a single-feed or missing-source list unchanged', () => {
    for (const feedId of [1, undefined]) {
      const articles = Array.from({ length: 6 }, (_, id) => ({ id, feedId }));
      expect(balanceRecommendedFeeds(articles)).toBe(articles);
    }
    expect(balanceRecommendedFeeds([])).toEqual([]);
  });

  it('matches the greedy rule for every short three-feed sequence', () => {
    for (let seed = 0; seed < 2187; seed++) {
      let value = seed;
      const input = Array.from({ length: 7 }, (_, id) => {
        const feedId = value % 3;
        value = Math.floor(value / 3);
        return { id, feedId };
      });
      const remaining = [...input];
      const expected = [];
      while (remaining.length) {
        const previous = expected.at(-1)?.feedId;
        const blocked = expected.length >= 2 && expected.at(-2).feedId === previous;
        const alternate = blocked ? remaining.findIndex(article => article.feedId !== previous) : 0;
        expected.push(remaining.splice(Math.max(0, alternate), 1)[0]);
      }
      expect(balanceRecommendedFeeds(input)).toEqual(expected);
    }
  });

  it('handles a long dominant-feed tail after alternatives are exhausted', () => {
    const articles = Array.from({ length: 10000 }, (_, id) => ({ id, feedId: id === 9999 ? 2 : 1 }));
    const result = balanceRecommendedFeeds(articles);
    expect(result.slice(0, 4).map(article => article.id)).toEqual([0, 1, 9999, 2]);
    expect(result).toHaveLength(10000);
    expect(new Set(result.map(article => article.id)).size).toBe(10000);
  });

  it('does not use a filtered-out article as a source separator', () => {
    mocked.computeRecommended.mockImplementation(article => article.id);
    const result = sortArticles([
      { id: 4, feedId: 1, freshness: 1 },
      { id: 3, feedId: 1, freshness: 1 },
      { id: 2, feedId: 1, freshness: 1 },
      { id: 1, feedId: 2, freshness: 0 }
    ], { sortRecommended: true, freshnessFilter: { operator: '>', value: 0 } });
    expect(result.map(article => article.id)).toEqual([4, 3, 2]);
  });

  it.each([{}, { sortTopStories: true }, { sortQuality: true }])('does not balance other sorting modes: %j', options => {
    mocked.computeTopStories.mockImplementation(article => article.id);
    const articles = [4, 3, 2, 1].map(id => ({
      id, feedId: id === 1 ? 2 : 1, qualityScore: id * 20
    }));
    expect(sortArticles(articles, options).map(article => article.id)).toEqual([4, 3, 2, 1]);
  });

  // Resets ranking collaborators and suppresses filter diagnostics between scenarios.
  beforeEach(() => {
    mocked.computeRecommended.mockReset();
    mocked.computeTopStories.mockReset();
    mocked.debugRecommendedScores.mockReset();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  // Applies all supported comparison operators to runtime quality gates.
  it.each([
    ['=', [2]],
    ['>', [3]],
    ['<', [1]],
    ['>=', [2, 3]],
    ['<=', [1, 2]],
    ['unsupported', [1, 2, 3]]
  ])('applies the %s quality comparison', (operator, expectedIds) => {
    const articles = [
      { id: 1, quality: 1 },
      { id: 2, quality: 2 },
      { id: 3, quality: 3 }
    ];

    const result = sortArticles(articles, {
      qualityFilter: { operator, value: 2 }
    });

    expect(result.map(article => article.id)).toEqual(expectedIds);
  });

  // Composes quality and freshness gates before ranking.
  it('applies quality and freshness filters cumulatively', () => {
    const result = sortArticles([
      { id: 1, quality: 3, freshness: 1 },
      { id: 2, quality: 3, freshness: 4 },
      { id: 3, quality: 1, freshness: 4 }
    ], {
      qualityFilter: { operator: '>=', value: 2 },
      freshnessFilter: { operator: '>', value: 2 }
    });

    expect(result.map(article => article.id)).toEqual([2]);
  });

  it.each(['pending', 'processing', 'failed'])(
    'requires a usable score for explicit quality comparisons during %s analysis',
    aiAnalysisStatus => {
      const result = sortArticles([
        { id: 1, quality: 0, aiAnalysisStatus, qualityScoreActionOverrideInd: false },
        { id: 2, quality: 0, aiAnalysisStatus, qualityScoreActionOverrideInd: true },
        { id: 3, quality: 0.75, aiAnalysisStatus, qualityScoreActionOverrideInd: true },
        { id: 4, quality: 0.75, aiAnalysisStatus },
        { id: 5, quality: 0.75, aiAnalysisStatus, advertisementScoreActionOverrideInd: true }
      ], {
        qualityFilter: { operator: '>=', value: 0.75 }
      });

      expect(result.map(article => article.id)).toEqual([3, 5]);
    }
  );

  afterEach(() => vi.unstubAllEnvs());

  it('skips development diagnostics for ordinary Recommended results', () => {
    mocked.computeRecommended.mockImplementation(article => article.rank);
    const articles = [{ id: 1, rank: 0.1 }, { id: 2, rank: 0.9 }];
    expect(sortArticles(articles, { sortRecommended: true })).toEqual([articles[1], articles[0]]);
    expect(mocked.debugRecommendedScores).not.toHaveBeenCalled();
  });

  // Sorts recommended articles and sends the same scores to development diagnostics.
  it('sorts by recommended score and reports the breakdown input', () => {
    vi.stubEnv('NODE_ENV', 'development');
    // Simulate a changing freshness signal. Diagnostics must use the ranking scores.
    mocked.computeRecommended.mockReturnValueOnce(0.2).mockReturnValueOnce(0.9).mockReturnValue(0);
    const articles = [{ id: 1, rank: 0.2 }, { id: 2, rank: 0.9 }];

    const result = sortArticles(articles, { sortRecommended: true });

    expect(result.map(article => article.id)).toEqual([2, 1]);
    expect(mocked.computeRecommended).toHaveBeenCalledWith(expect.any(Object));
    expect(mocked.debugRecommendedScores).toHaveBeenCalledWith([
      { article: articles[1], recommended: 0.9 },
      { article: articles[0], recommended: 0.2 }
    ]);
  });

  it('sorts Top Stories without using the Recommended scorer', () => {
    mocked.computeTopStories.mockImplementation(article => article.rank);
    const articles = [{ id: 1, rank: 0.8 }, { id: 2, rank: 0.3 }];

    const result = sortArticles(articles, { sortTopStories: true });

    expect(result.map(article => article.id)).toEqual([1, 2]);
    expect(mocked.computeTopStories).toHaveBeenCalledTimes(2);
    expect(mocked.computeRecommended).not.toHaveBeenCalled();
  });

  it('breaks equal intelligent scores by publication date and article id descending', () => {
    mocked.computeTopStories.mockReturnValue(0.5);
    const result = sortArticles([
      { id: 3, publishedAt: '2026-01-01T00:00:00Z' },
      { id: 1, publishedAt: '2026-01-02T00:00:00Z' },
      { id: 2, publishedAt: '2026-01-02T00:00:00Z' }
    ], { sortTopStories: true });

    expect(result.map(article => article.id)).toEqual([2, 1, 3]);
  });

  // Sorts by virtual quality values from highest to lowest.
  it('sorts by quality score', () => {
    const result = sortArticles([
      { id: 1, qualityScore: 30, toneScore: 30, advertisementScore: 30 },
      { id: 2, qualityScore: 80, toneScore: 80, advertisementScore: 80 }
    ], { sortQuality: true });

    expect(result.map(article => article.id)).toEqual([2, 1]);
  });

  // Applies the fixed 70/30 Quality formula without an additional preference boost.
  it('combines article quality and feed trust with fixed weights', () => {
    const result = sortArticles([
      { id: 1, qualityScore: 60, toneScore: 60, advertisementScore: 60, Feed: { feedTrust: 0.1 } },
      { id: 2, qualityScore: 30, toneScore: 30, advertisementScore: 30, Feed: { feedTrust: 1 } }
    ], { sortQuality: true, prioritizeHighTrust: true });

    expect(result.map(article => article.id)).toEqual([2, 1]);
  });

  it('bounds feed trust and uses the neutral fallback when it is missing', () => {
    const result = sortArticles([
      { id: 1, qualityScore: 50, toneScore: 50, advertisementScore: 50, Feed: { feedTrust: -1 } },
      { id: 2, qualityScore: 30, toneScore: 30, advertisementScore: 30 },
      { id: 3, qualityScore: 10, toneScore: 10, advertisementScore: 10, Feed: { feedTrust: 4 } }
    ], { sortQuality: true });

    expect(result.map(article => article.id)).toEqual([2, 3, 1]);
  });

  // Adds feed trust to both chronological directions using freshness as the base score.
  it.each([
    ['desc', [{ id: 1, freshness: 0.9, Feed: { feedTrust: 0.1 } }, { id: 2, freshness: 0.4, Feed: { feedTrust: 0.9 } }]],
    ['asc', [{ id: 1, freshness: 0.1, Feed: { feedTrust: 0.1 } }, { id: 2, freshness: 0.8, Feed: { feedTrust: 0.9 } }]]
  ])('boosts %s chronological sorting with feed trust', (sortDirection, articles) => {
    const result = sortArticles(articles, { sortDirection, prioritizeHighTrust: true });

    expect(result.map(article => article.id)).toEqual([2, 1]);
  });

});
