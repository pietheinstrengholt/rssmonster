import { expect, it } from 'vitest';
import { sortArticles } from '../../services/articleSearch/articleSort.service.js';
import { computeRecommended } from '../../services/recommendations/recommendedScore.js';

const order = articles => sortArticles(articles, { sortRecommended: true }).map(a => a.id);
const stories = () => Array.from({ length: 11 }, (_, i) => ({
  id: i + 1, feedId: i + 1, freshness: 1 - i / 100, interestScore: 0, semanticAffinityScore: 0.04
}));

it('lets a stronger personal story lead ahead of a rule match without changing either score', () => {
  const rows = stories();
  rows[0].hasRuleTag = true;
  Object.assign(rows[1], { interestScore: 0.03, semanticAffinityScore: 0.06 });
  Object.assign(rows[2], { interestScore: 0.04, semanticAffinityScore: 0.08, freshness: 0.9 });
  const scores = rows.map(computeRecommended);
  expect(scores[0]).toBeGreaterThan(scores[1]);
  expect(scores[1]).toBeGreaterThan(scores[2]);
  expect(order(rows).slice(0, 3)).toEqual([3, 1, 2]);
  expect(rows.map(computeRecommended)).toEqual(scores);
  expect(order(rows.map(row => ({ ...row, feedId: 1 })))[0]).toBe(1);
});

it('requires a clear lead on both personal signals and keeps an overwhelming contextual lead', () => {
  const rows = stories();
  Object.assign(rows[0], { interestScore: 0.02, hasRuleTag: true });
  Object.assign(rows[1], { interestScore: 0.025, semanticAffinityScore: 0.10 });
  Object.assign(rows[2], { interestScore: 0.06, semanticAffinityScore: 0.05 });
  Object.assign(rows[3], { interestScore: 0, semanticAffinityScore: 0.3 });
  expect(order(rows)[0]).toBe(1);
  rows[2].semanticAffinityScore = 0.06;
  expect(order(rows)[0]).toBe(3);
  rows[0].event = { id: 8, articleCount: 64, sourceCount: 8 };
  expect(order(rows)[0]).toBe(1);
  delete rows[0].event;
  rows[2].freshness = 0.6;
  expect(order(rows)[0]).toBe(1);
});

it('does not promote a follow-up over its Event leader', () => {
  const rows = stories();
  rows[0].eventId = 7;
  Object.assign(rows[1], { eventId: 7, interestScore: 0.01, semanticAffinityScore: 0.1, freshness: 0.9 });
  expect(order(rows).slice(0, 6)).toEqual([1, 3, 4, 5, 6, 2]);
  delete rows[1].eventId;
  expect(order(rows)[0]).toBe(2);
});

it('can advance the tenth Article but leaves the eleventh in place in a single Feed', () => {
  const rows = stories().map(row => ({ ...row, feedId: 1, eventId: row.id <= 9 ? 7 : null }));
  expect(order(rows)).toEqual([1, 10, 2, 3, 4, 5, 6, 7, 8, 9, 11]);
});

it('limits the lookahead to ten positions and repeats the opportunity further down the feed', () => {
  const rows = stories();
  // Already represented among the first four, so the discovery pass skips this Feed.
  rows[10].feedId = rows[0].feedId;
  Object.assign(rows[10], { interestScore: 0.02, semanticAffinityScore: 0.08, freshness: 0.75 });
  const result = order(rows);
  expect(result[0]).toBe(1);
  expect(result[5]).toBe(11);
  expect(result.toSorted((a, b) => a - b)).toEqual(rows.map(a => a.id));
});

it('reserves the longer top-five lookahead for a clear personal match within the score budget', () => {
  const rows = Array.from({ length: 80 }, (_, i) => ({
    id: i + 1, feedId: i + 1, freshness: 1, interestScore: 0, semanticAffinityScore: 0.04
  }));
  const older = rows.at(-1);
  Object.assign(older, { freshness: 0.6, interestScore: 0.06, semanticAffinityScore: 0.1 });
  const result = order(rows);
  expect(result.slice(0, 5)).toEqual([79, 78, 77, 76, 80]);
  expect(result.toSorted((a, b) => a - b)).toEqual(rows.map(a => a.id));
  const reachesFive = () => order(rows).slice(0, 5).includes(older.id);
  older.interestScore = 0.001;
  expect(reachesFive()).toBe(false);
  older.interestScore = 0;
  expect(reachesFive()).toBe(false);
  older.interestScore = 0.06;
  older.freshness = 0.1;
  expect(reachesFive()).toBe(false);
  older.freshness = 0.6;
  older.eventId = rows[0].eventId = 1;
  expect(reachesFive()).toBe(false);
});

it('keeps a personal top-five story when the same Feed offers only marginally higher affinity', () => {
  const rows = stories();
  rows[0].semanticAffinityScore = 0.1;
  for (const article of rows.slice(6)) article.freshness = 0.5;
  Object.assign(rows[4], { interestScore: 0.02, semanticAffinityScore: 0.08, freshness: 0.87 });
  Object.assign(rows[5], { feedId: 5, interestScore: 0.03, semanticAffinityScore: 0.085, freshness: 0.8 });
  expect(order(rows)[4]).toBe(5);
  rows[5].semanticAffinityScore = 0.10;
  expect(order(rows)[4]).toBe(6);
});

it('limits discovery to one rule boost even for a nearby challenger', () => {
  const rows = stories().slice(0, 6);
  Object.assign(rows[5], { freshness: 0, semanticAffinityScore: 0.0401 });
  expect(order(rows)).toEqual([1, 2, 3, 4, 5, 6]);
  rows[5].freshness = 0.8;
  expect(order(rows)).toEqual([1, 2, 3, 4, 6, 5]);
});
