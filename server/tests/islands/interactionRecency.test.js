import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import db from '../../models/index.js';
import { computeArticleSignals, buildInterestIslandProfilesForUser } from '../../services/islands/islandArticleProfiles.js';
import { behaviorRecencyWeight, SIGNAL_HALF_LIFE_DAYS } from '../../services/islands/islandVectorUtils.js';
import { evaluateArticleInterest, prepareIslandEvidence, loadIslandEvidence, islandCohesion } from '../../services/islands/islandInterestConfidence.js';
import { signalTimestamp, latestBehaviorTimestamp } from '../../services/articles/articleBehaviorTime.js';
import { summarizeIslandLifecycle, islandArchiveState } from '../../services/islands/islandLifecycle.js';

const now = Date.parse('2026-09-14T12:00:00Z');
const today = new Date(now);
const old = new Date('2022-01-01T00:00:00Z');
const candidate = { id: 9999, title: 'Database release', embedding_model: 'test-model', articleVector: [1, 0] };
const source = overrides => ({ id: 1, title: 'Database release', publishedAt: old, embedding_model: 'test-model', articleVector: [1, 0], ...overrides });
const evaluate = article => evaluateArticleInterest(candidate, { ...prepareIslandEvidence([], [article]), now });

describe('interaction-based Island recency', () => {
  beforeAll(async () => { if (db.sequelize.getDialect() === 'sqlite') await db.sequelize.sync(); });
  afterEach(() => vi.restoreAllMocks());

  it.each([null, undefined, '', 'invalid', new Date('invalid'), new Date(now + 86400000)])('uses only usable publication fallback for clock %s', clock => {
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const article = source({ positiveInd: 1, positiveFeedbackAt: clock, publishedAt: old });
    expect(signalTimestamp(article, 'positiveFeedbackAt')).toEqual(old);
    expect(computeArticleSignals(article).positiveScore).toBeCloseTo(8 * behaviorRecencyWeight(old, SIGNAL_HALF_LIFE_DAYS.positiveFeedbackAt));
    expect(evaluate(article).score).toBe(0);
    for (const publishedAt of [null, 'invalid', new Date(now + 86400000)]) {
      const undated = { ...article, publishedAt };
      expect(signalTimestamp(undated, 'positiveFeedbackAt')).toBeNull();
      expect(latestBehaviorTimestamp(undated)).toBeNull();
      expect(computeArticleSignals(undated).positiveScore).toBe(0);
      expect(evaluate(undated).score).toBe(0);
      const support = summarizeIslandLifecycle([undated], [1, 0], 'test-model');
      expect(support).toMatchObject({ confidence: 0, lastBehaviorAt: null });
      expect(islandArchiveState(null, support).archivedInd).toBe(true);
      expect(islandArchiveState({ archivedInd: true, archivedAt: today }, support).archivedInd).toBe(true);
    }
  });

  it('treats a saved made today on a 2022 article as fresh and decays old interaction on a new article', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now);
    expect(computeArticleSignals(source({ savedInd: 1, savedAt: today })).positiveScore).toBe(4);
    expect(computeArticleSignals(source({ publishedAt: today, savedInd: 1, savedAt: old })).positiveScore)
      .toBeCloseTo(4 * behaviorRecencyWeight(old, SIGNAL_HALF_LIFE_DAYS.savedAt));
    expect(computeArticleSignals(source({ savedInd: 1, savedAt: today })).positiveScore)
      .toBeGreaterThan(computeArticleSignals(source({ publishedAt: today, savedInd: 1, savedAt: old })).positiveScore);
  });

  it('halves the capped two-point click contribution after one click half-life', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const lastOpenedOriginalAt = new Date(now - SIGNAL_HALF_LIFE_DAYS.lastOpenedOriginalAt * 86400000);
    expect(computeArticleSignals(source({ openedOriginalCount: 20, lastOpenedOriginalAt })).positiveScore).toBeCloseTo(1);
  });

  it('decays each positive signal independently, preserving all weights and the click cap', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const article = source({ positiveInd: 1, positiveFeedbackAt: old, savedInd: 1, savedAt: today,
      openedOriginalCount: 8, lastOpenedOriginalAt: old, attentionBucket: 3, lastMeaningfulReadAt: today });
    expect(computeArticleSignals(article).positiveScore).toBeCloseTo(8 * behaviorRecencyWeight(old, SIGNAL_HALF_LIFE_DAYS.positiveFeedbackAt)
      + 4 + 2 * behaviorRecencyWeight(old, SIGNAL_HALF_LIFE_DAYS.lastOpenedOriginalAt) + 1);
    expect(computeArticleSignals({ ...article, savedAt: old }).positiveScore).toBeLessThan(computeArticleSignals(article).positiveScore);
  });

  it('keeps publication as the null-clock legacy fallback, without overriding known clocks', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now);
    expect(computeArticleSignals(source({ savedInd: 1, savedAt: null })).positiveScore)
      .toBeCloseTo(4 * behaviorRecencyWeight(old, SIGNAL_HALF_LIFE_DAYS.savedAt));
    expect(evaluate(source({ positiveInd: 1, publishedAt: today, positiveFeedbackAt: old })).score).toBe(0);
    expect(evaluate(source({ positiveInd: 1, publishedAt: today, positiveFeedbackAt: null })).score).toBeGreaterThan(0);
  });

  it('uses the sign-specific clock and lets recent saved survive old positive feedback', () => {
    expect(evaluate(source({ positiveInd: 1, positiveFeedbackAt: today })).score).toBeGreaterThan(0);
    expect(evaluate(source({ negativeInd: 1, negativeFeedbackAt: today, positiveFeedbackAt: old })).score).toBeLessThan(0);
    expect(evaluate(source({ negativeInd: 1, negativeFeedbackAt: old, positiveFeedbackAt: today, publishedAt: today })).score).toBe(0);
    const both = evaluate(source({ positiveInd: 1, positiveFeedbackAt: old, savedInd: 1, savedAt: today }));
    expect(both.score).toBe(evaluate(source({ savedInd: 1, savedAt: today })).score);
    const monthAgo = new Date(now - 30 * 86400000);
    expect(evaluate(source({ negativeInd: 1, negativeFeedbackAt: monthAgo })).score)
      .toBeCloseTo(evaluate(source({ negativeInd: 1, negativeFeedbackAt: today })).score / 2, 3);
  });

  it('uses interaction days for current support breadth', () => {
    const rows = [source({ id: 1, savedInd: 1, savedAt: today }), source({ id: 2, savedInd: 1, savedAt: new Date(now - 86400000) })];
    expect(islandCohesion(rows, [1, 0], 'test-model').distinctInteractionDays).toBe(2);
  });

  it('excludes unknown and future-only evidence before limits and falls back to usable publication in SQL', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const user = await db.User.create({ username: `unknown-recency-${randomUUID()}` });
    const category = await db.Category.create({ userId: user.id, name: 'Unknown recency' });
    const feed = await db.Feed.create({ userId: user.id, categoryId: category.id, feedName: 'Unknown recency', url: `https://${user.id}.example/rss` });
    const values = { userId: user.id, feedId: feed.id, title: 'Database release', embedding_model: 'test-model', articleVector: [1, 0], positiveInd: 1, publishedAt: new Date(now + 86400000) };
    await db.Article.bulkCreate(Array.from({ length: 501 }, (_, index) => ({ ...values,
      positiveFeedbackAt: index % 2 ? null : new Date(now + 86400000) })));
    expect(await buildInterestIslandProfilesForUser(user.id)).toHaveLength(0);
    expect((await loadIslandEvidence(user.id, { now })).fallbackEvidence).toHaveLength(0);
    const legacy = await db.Article.create({ ...values, publishedAt: today, positiveFeedbackAt: new Date(now + 86400000) });
    const island = await db.Island.create({ userId: user.id, label: 'Database', weight: 0.5,
      embedding_model: 'test-model', islandVector: [1, 0], lastBehaviorAt: today });
    const loaded = await loadIslandEvidence(user.id, { now });
    expect(loaded.islands.find(row => row.id === island.id).seedArticleIds).toEqual([legacy.id]);
    await island.update({ archivedInd: true });
    const fallback = await loadIslandEvidence(user.id, { now });
    expect(fallback.fallbackEvidence.map(row => row.id)).toEqual([legacy.id]);
    expect(evaluateArticleInterest(candidate, fallback).score).toBeGreaterThan(0);
  });

  it('ranks overlapping signals once, breaks ties by id and hydrates only the bounded union', async () => {
    const user = await db.User.create({ username: `overlap-${randomUUID()}` });
    const category = await db.Category.create({ userId: user.id, name: 'Overlap' });
    const feed = await db.Feed.create({ userId: user.id, categoryId: category.id, feedName: 'Overlap', url: `https://${user.id}.example/rss` });
    const base = { userId: user.id, feedId: feed.id, title: 'Release', publishedAt: old,
      embedding_model: 'test-model', articleVector: [1, 0] };
    const opened = { openedOriginalCount: 1, lastOpenedOriginalAt: today };
    const saved = { savedInd: 1, savedAt: today };
    const rows = await db.Article.bulkCreate(Array.from({ length: 502 }, (_, index) =>
      ({ ...base, ...(index % 2 ? opened : saved) })));
    const both = await db.Article.create({ ...base, ...saved, ...opened, lastOpenedOriginalAt: old });
    await db.Island.create({ userId: user.id, label: 'Overlap', weight: 0.6, lastBehaviorAt: today,
      islandVector: [1, 0], embedding_model: 'test-model', supportArticleIds: [both.id] });
    const reads = vi.spyOn(db.Article, 'findAll');
    const result = await loadIslandEvidence(user.id, { now });
    expect(result.islands[0].seedArticleIds).toEqual([...rows.slice(0, 500).map(row => row.id), both.id]);
    expect(result.implicitEvidence.map(row => row.id)).toEqual(rows.filter((_, i) => i % 2).slice(0, 100).map(row => row.id));
    const vectorReads = reads.mock.calls.filter(([options]) => options.attributes.includes('articleVector'));
    expect(vectorReads).toHaveLength(1);
    expect(vectorReads[0][0].where.id).toHaveLength(501);
  });

  it('selects recent interaction on an old article before bounded evidence limits and honors signed windows in SQL', async () => {
    const user = await db.User.create({ username: `recency-${randomUUID()}` });
    const category = await db.Category.create({ userId: user.id, name: 'Recency' });
    const feed = await db.Feed.create({ userId: user.id, categoryId: category.id, feedName: 'Recency', url: `https://${user.id}.example/rss` });
    const values = { userId: user.id, feedId: feed.id, title: 'Database release', embedding_model: 'test-model', articleVector: [1, 0] };
    await db.Article.bulkCreate(Array.from({ length: 501 }, () => ({ ...values, publishedAt: today, openedOriginalCount: 1, lastOpenedOriginalAt: old })));
    const fresh = await db.Article.create({ ...values, publishedAt: old, savedInd: 1, savedAt: today });
    const negative = await db.Article.create({ ...values, publishedAt: old, negativeInd: 1, negativeFeedbackAt: today });
    const stale = await db.Article.create({ ...values, publishedAt: today, positiveInd: 1, positiveFeedbackAt: old });
    const evidence = await loadIslandEvidence(user.id, { now });
    expect(evidence.fallbackEvidence.map(a => a.id)).toEqual(expect.arrayContaining([fresh.id, negative.id]));
    expect(evidence.fallbackEvidence.map(a => a.id)).not.toContain(stale.id);
    const island = await db.Island.create({ lastBehaviorAt: today, userId: user.id, label: 'Database', weight: 0.5, embedding_model: 'test-model', islandVector: [1, 0] });
    const supported = await loadIslandEvidence(user.id, { now });
    expect(supported.islands.find(i => i.id === island.id).seedArticleIds).toContain(fresh.id);
    expect(supported.islands[0].diagnostics.distinctBehavioralArticles).toBe(500);
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const profiles = await buildInterestIslandProfilesForUser(user.id);
    expect(profiles.flatMap(profile => profile.articles).find(a => a.articleId === fresh.id).score).toBe(4);
  });
});
