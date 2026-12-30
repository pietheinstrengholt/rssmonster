import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import db from '../../models/index.js';
import { evaluateArticleInterest, prepareIslandEvidence, loadIslandEvidence, IMPLICIT_EVIDENCE_LIMIT } from '../../services/islands/islandInterestConfidence.js';
import { buildInterestIslandProfilesForUser } from '../../services/islands/islandArticleProfiles.js';
import { scoreArticlesFromIslandsForUser } from '../../services/score/scoreArticlesFromIslands.js';

const now = Date.parse('2026-09-15T12:00:00Z');
const day = 86400000;
const target = { id: 99999, title: 'Database technical guide', embedding_model: 'test-model', articleVector: [1, 0] };
const source = overrides => ({ ...target, id: 1, openedOriginalCount: 1, lastOpenedOriginalAt: new Date(now), ...overrides });
const evaluate = (sources, candidate = target, islands = []) => evaluateArticleInterest(candidate, { ...prepareIslandEvidence(islands, sources), now });
afterEach(() => vi.useRealTimers());

describe('recent implicit evidence', () => {
  it('gives held-out candidates weaker click/read authority than explicit feedback without an Island', () => {
    const click = evaluate([source()]);
    const read = evaluate([source({ openedOriginalCount: 0, attentionBucket: 3, lastMeaningfulReadAt: new Date(now) })]);
    const repeat = evaluate([source({ openedOriginalCount: 2 })]);
    const saved = evaluate([source({ savedInd: 1, savedAt: new Date(now) })]);
    const explicit = evaluate([source({ positiveInd: 1, positiveFeedbackAt: new Date(now) })]);
    expect([saved.score, repeat.score, click.score, read.score]).toEqual([0.25, 0.2, 0.1, 0.05]);
    expect(evaluate([source({ attentionBucket: 4, lastMeaningfulReadAt: new Date(now) })]).score).toBe(click.score);
    expect(explicit.score).toBe(0.25);
    expect(read.paths).toHaveLength(1);
    expect(read.paths[0]).toMatchObject({ matchType: 'implicit-behavior', implicitType: 'deep-read', seedSelf: false });
    expect(read.seedSelf).toBe(false);
    expect(evaluate([source({ openedOriginalCount: 1000 })]).score).toBe(repeat.score);
    expect(evaluate(Array.from({ length: 100 }, (_, id) => source({ id }))).score).toBe(click.score);
    expect(evaluate([source(), source()])).toEqual(click);
  });

  it('decays rapidly using independent observed clocks and rejects unknown, future and expired interactions', () => {
    expect(evaluate([source({ lastOpenedOriginalAt: new Date(now - 3 * day) })]).score).toBe(0.05);
    expect(evaluate([source({ lastOpenedOriginalAt: new Date(now - 7 * day) })]).score).toBeGreaterThan(0);
    for (const lastOpenedOriginalAt of [null, undefined, 'invalid', new Date(now + 1), new Date(now - 7 * day - 1)]) {
      const result = evaluate([source({ lastOpenedOriginalAt, publishedAt: new Date(now) })]);
      expect(result).toMatchObject({ score: 0, paths: [], diagnostics: { zeroReason: 'no_recent_fallback_signal' } });
    }
    const mixed = evaluate([source({ lastOpenedOriginalAt: new Date(now + day), attentionBucket: 3, lastMeaningfulReadAt: new Date(now - 3 * day) })]);
    expect(mixed.score).toBe(0.025);
    expect(mixed.paths[0].implicitType).toBe('deep-read');
    expect(evaluate([source({ openedOriginalCount: 0, attentionBucket: 2 })]).score).toBe(0);
  });

  it('retains model and similarity gates and never infers negative or amplifies explicit evidence', () => {
    for (const embedding_model of [null, '', 'other-model']) {
      expect(evaluate([source({ embedding_model })]).score).toBe(0);
    }
    expect(evaluate([source({ articleVector: [1, 0, 0] })]).score).toBe(0);
    expect(evaluate([source()], { ...target, articleVector: [0, 1] }).score).toBe(0);
    expect(evaluateArticleInterest(target, { ...prepareIslandEvidence([], [source()]), now }, 1).score).toBe(0);
    const negative = evaluate([source({ negativeInd: 1, negativeFeedbackAt: new Date(now) })]);
    expect(negative.score).toBe(-0.25);
    expect(negative.paths.every(path => path.matchType !== 'implicit-behavior')).toBe(true);
    expect(evaluate([source({ negativeInd: 1, negativeFeedbackAt: new Date(now - 100 * day) })]).score).toBe(0);
    const island = { id: 2, weight: 1, embedding_model: 'test-model', islandVector: [1, 0] };
    expect(evaluate([source()], target, [island]).paths).toHaveLength(1);
  });

  it('retains intent on implicit paths and keeps mixed explicit preferences independent of the averaged Island', () => {
    const review = { ...target, title: 'Gaming laptop review and benchmarks' };
    const promotion = { ...target, title: 'Save €500 on this gaming laptop deal' };
    const read = source({ title: review.title, attentionBucket: 3, lastMeaningfulReadAt: new Date(now) });
    expect(evaluate([read], review).score).toBeGreaterThan(evaluate([read], promotion).score * 10);
    const support = [source({ title: review.title, positiveInd: 1, positiveFeedbackAt: new Date(now) }),
      source({ id: 2, title: promotion.title, negativeInd: 1, negativeFeedbackAt: new Date(now) })];
    for (const weight of [0, 0.1, -0.1]) {
      const islands = [{ id: 4, weight, embedding_model: 'test-model', islandVector: [1, 0] }];
      const context = { ...prepareIslandEvidence(islands, support), now };
      expect(context.fallbackEvidence).toHaveLength(2);
      expect(evaluateArticleInterest(review, context).score).toBeGreaterThan(0);
      expect(evaluateArticleInterest(promotion, context).score).toBeLessThan(0);
      expect(evaluateArticleInterest(review, context).paths).toHaveLength(2);
      expect(evaluateArticleInterest(review, context)).toEqual(evaluateArticleInterest(review, { ...prepareIslandEvidence(islands, [...support].reverse()), now }));
    }
  });

  it('provides interest after formation capacity rejects a recent click and records its own scoring counter', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now);
    const user = await db.User.create({ username: `implicit-capacity-${randomUUID()}` });
    const category = await db.Category.create({ userId: user.id, name: 'Implicit' });
    const feed = await db.Feed.create({ userId: user.id, categoryId: category.id, feedName: 'Implicit', url: `https://${user.id}.example/rss` });
    const values = { userId: user.id, feedId: feed.id, title: target.title, embedding_model: 'test-model', articleVector: [1, 0] };
    await db.Article.create({ ...values, articleVector: [0, 1], positiveInd: 1, positiveFeedbackAt: new Date(now) });
    const openedOriginal = await db.Article.create({ ...values, openedOriginalCount: 1, lastOpenedOriginalAt: new Date(now), status: 'read' });
    const candidate = await db.Article.create({ ...values, status: 'unread' });
    const profiles = await buildInterestIslandProfilesForUser(user.id, { maxIslands: 1 });
    expect(profiles.summary.unassignedBehavioralProfiles).toBe(1);
    expect(profiles.flatMap(profile => profile.articles.map(a => a.articleId))).not.toContain(openedOriginal.id);
    const result = await scoreArticlesFromIslandsForUser(user.id, { now });
    await candidate.reload();
    expect(Number(candidate.interestScore)).toBeCloseTo(0.1);
    expect(result.implicitScoredCount).toBe(1);
    expect(candidate.interestScoredAt).toEqual(new Date(now));
  });

  it('bounds recent sources independently of old evidence and excludes foreign, filtered, duplicate and explicit rows', async () => {
    const user = await db.User.create({ username: `implicit-sql-${randomUUID()}` });
    const foreign = await db.User.create({ username: `implicit-foreign-${randomUUID()}` });
    const foreignCategory = await db.Category.create({ userId: foreign.id, name: 'Other' });
    const foreignFeed = await db.Feed.create({ userId: foreign.id, categoryId: foreignCategory.id,
      feedName: 'Other', url: 'https://other.example/rss' });
    const category = await db.Category.create({ userId: user.id, name: 'Implicit' });
    const feed = await db.Feed.create({ userId: user.id, categoryId: category.id, feedName: 'Implicit', url: `https://${user.id}.example/rss` });
    const values = { userId: user.id, feedId: feed.id, title: target.title, embedding_model: 'test-model', articleVector: [1, 0],
      openedOriginalCount: 1, lastOpenedOriginalAt: new Date(now - day), publishedAt: new Date(now) };
    const older = await db.Article.bulkCreate(Array.from({ length: IMPLICIT_EVIDENCE_LIMIT + 1 }, () => values));
    const fresh = await db.Article.create({ ...values, attentionBucket: 3, lastMeaningfulReadAt: new Date(now), publishedAt: new Date('2020-01-01') });
    const excluded = await db.Article.bulkCreate([
      { ...values, userId: foreign.id, feedId: foreignFeed.id }, { ...values, filteredInd: true }, { ...values, duplicateOfArticleId: fresh.id },
      { ...values, negativeInd: 1 }, { ...values, savedInd: 1 }, { ...values, positiveInd: 1 },
      { ...values, lastOpenedOriginalAt: null }, { ...values, lastOpenedOriginalAt: new Date(now + day) },
      { ...values, lastOpenedOriginalAt: new Date(now - 8 * day) }
    ]);
    const context = await loadIslandEvidence(user.id, { now });
    const ids = context.implicitEvidence.map(a => a.id);
    expect(ids).toHaveLength(IMPLICIT_EVIDENCE_LIMIT);
    expect(ids).toEqual([fresh.id, ...older.slice(0, IMPLICIT_EVIDENCE_LIMIT - 1).map(a => a.id)]);
    expect(ids.filter(id => excluded.some(a => a.id === id))).toEqual([]);
  });
});

it('recognizes a pattern of recent reading below the signed match threshold without counting one burst', () => {
  const island = { id: 8, islandVector: [0.2, Math.sqrt(0.96)], weight: 1, embedding_model: 'test-model' };
  const observations = [0.55, 0.5, 0.45, 0.5].map((x, id) => source({
    id, articleVector: [x, -Math.sqrt(1 - x * x)], lastOpenedOriginalAt: new Date(now - id * day)
  }));
  const score = evidence => evaluate(evidence, target, [island]);
  expect(score(observations)).toMatchObject({
    score: 0, paths: [], semanticAffinityScore: 0.0625, diagnostics: { recentAffinity: 0.0625 }
  });
  const base = score([]).semanticAffinityScore;
  expect(score(observations.map(a => ({ ...a, lastOpenedOriginalAt: new Date(now) }))).semanticAffinityScore).toBe(base);
  expect(score([...observations.slice(1), observations[1]]).semanticAffinityScore).toBe(base);
  expect(score([...observations.slice(1), { ...observations[0], id: target.id }]).semanticAffinityScore).toBe(base);
  expect(score([...observations.slice(1), { ...observations[0], lastOpenedOriginalAt: new Date(now - 8 * day) }]).semanticAffinityScore).toBe(base);
  expect(evaluate(observations).semanticAffinityScore).toBe(0);
});

it('distinguishes repeated engagement from an isolated long read without increasing signed interest', () => {
  const island = { id: 8, islandVector: [0.2, Math.sqrt(0.96)], weight: 1, embedding_model: 'test-model' };
  const reads = Array.from({ length: 4 }, (_, id) => source({
    id, articleVector: [0.5, -Math.sqrt(0.75)], lastMeaningfulReadAt: new Date(now - id * day),
    attentionBucket: 3, openedOriginalCount: 0
  }));
  const score = (...changes) => evaluate(reads.map((row, i) => ({ ...row, ...changes[i] })), target, [island]);
  const long = { attentionBucket: 4 };
  const open = { openedOriginalCount: 1, attentionBucket: 0 };
  expect(score().semanticAffinityScore).toBe(0.0156);
  expect(score(long).semanticAffinityScore).toBe(0.0313);
  expect(score(long, long)).toMatchObject({ semanticAffinityScore: 0.0625, score: 0, paths: [] });
  expect(score({ ...long, lastMeaningfulReadAt: new Date(now - 8 * day), openedOriginalCount: 1 })
    .semanticAffinityScore).toBe(0.0313);
  expect(score(long, open).semanticAffinityScore).toBe(0.0625);
  expect(score(open).semanticAffinityScore).toBe(0.0313);
  expect(score(open, open).semanticAffinityScore).toBe(0.0625);
  expect(score({ ...open, openedOriginalCount: 2 }).semanticAffinityScore).toBe(0.0625);
  expect(score({ openedOriginalCount: 1 }).semanticAffinityScore).toBe(0.0625);
});

it('keeps negative evidence and stronger Island affinity intact when several recent reads match', () => {
  const sources = Array.from({ length: 4 }, (_, id) => source({ id, lastOpenedOriginalAt: new Date(now - id * day) }));
  const island = { id: 8, islandVector: [1, 0], weight: 1, embedding_model: 'test-model' };
  const strong = evaluate(sources, target, [island]);
  expect(strong.semanticAffinityScore).toBeGreaterThan(0.25);
  expect(strong.diagnostics.recentAffinityWon).toBe(false);
  const dislike = source({ id: 10, negativeInd: 1, negativeFeedbackAt: new Date(now) });
  const result = evaluate([...sources, dislike], target, [{ ...island, weight: 0.1 }]);
  expect(result.score).toBeLessThan(0);
  expect(result.diagnostics.recentAffinity).toBe(0);
});
