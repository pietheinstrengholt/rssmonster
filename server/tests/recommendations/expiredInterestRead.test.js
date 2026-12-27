import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import db from '../../models/index.js';
import { getJwtSecret } from '../../config/auth.js';
import { refreshExpiredArticleInterests } from '../../services/recommendations/refreshExpiredArticleInterests.js';
import { searchArticles } from '../../services/articleSearch/articleSearch.service.js';
import { ISLAND_INACTIVITY_DAYS } from '../../services/islands/islandDeadline.js';
import { createRequestPersonalization } from '../../services/recommendations/requestPersonalization.js';
import { loadInterestIslandAttributions } from '../../services/recommendations/recommendationAttribution.js';

const now = new Date('2026-09-17T12:00:00Z');
const ago = days => new Date(now.getTime() - days * 86400000);
let app;
async function fixture(score = 0.8, islandValues = {}) {
  const user = await db.User.create({ username: `expiry-read-${randomUUID()}`, role: 'user' });
  const category = await db.Category.create({ userId: user.id, name: 'Expiry' });
  const feed = await db.Feed.create({ userId: user.id, categoryId: category.id, feedName: 'Expiry', url: `https://${user.id}.example/rss` });
  const values = { userId: user.id, feedId: feed.id, title: 'Kubernetes deployment',
    articleVector: [1, 0], embedding_model: 'test-model', publishedAt: ago(3), status: 'unread',
    advertisementScore: 80, toneScore: 80, qualityScore: 80 };
  const candidate = await db.Article.create({ ...values, interestScore: score, interestScoredAt: ago(1) });
  const island = await db.Island.create({ userId: user.id, label: 'Kubernetes', islandVector: [1, 0],
    embedding_model: 'test-model', weight: Math.sign(score), archivedInd: false,
    lastBehaviorAt: ago(ISLAND_INACTIVITY_DAYS), ...islandValues }, { silent: Boolean(islandValues.updatedAt) });
  return { user, candidate, island, values };
}

describe('expired cached interest at read time', () => {
  beforeAll(async () => { app = (await import('../../app.js')).default; });
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it.each([0.8, -0.8])('records corrected %s interest at the exact deadline without changing archival', async score => {
    const { user, candidate, island } = await fixture(score);
    await refreshExpiredArticleInterests(user.id, [candidate]);
    expect(candidate.interestScore).toBe(0);
    expect(candidate.interestScoredAt).toEqual(now);
    await candidate.reload(); await island.reload();
    expect(Number(candidate.interestScore)).toBe(0);
    expect(candidate.interestScoredAt).toEqual(now);
    expect(island.archivedInd).toBe(false);
  });

  it.each([
    { archivedInd: true, archivedAt: ago(0.5), lastBehaviorAt: ago(2) },
    { lastBehaviorAt: null },
    { lastBehaviorAt: new Date(now.getTime() + 86400000) }
  ])('rejects inactive cached influence for %j', async state => {
    const { user, candidate } = await fixture(0.8, state);
    await refreshExpiredArticleInterests(user.id, [candidate]);
    expect(candidate.interestScore).toBe(0);
  });

  it('leaves stored evaluations untouched for an empty selection', async () => {
    const { user, candidate } = await fixture();
    await refreshExpiredArticleInterests(user.id, []);
    expect((await candidate.reload()).interestScoredAt).toEqual(ago(1));
  });

  it('ranks Read by stored interest while refreshing the displayed Article', async () => {
    const { user, candidate, values } = await fixture();
    await candidate.update({ status: 'read' });
    const newer = await db.Article.create({ ...values, status: 'read', publishedAt: now, interestScore: 0 });
    const authorization = `Bearer ${jwt.sign({ userId: user.id, accountKey: user.accountKey, username: user.username }, getJwtSecret())}`;
    const response = await request(app).get('/api/articles').set('Authorization', authorization)
      .query({ sort: 'recommended', status: 'read', persistSettings: false, includeFirstPage: true });

    expect(response.status).toBe(200);
    expect(response.body.itemIds).toEqual([candidate.id, newer.id]);
    expect(response.body.firstPage[0]).toMatchObject({ id: candidate.id, interestScore: 0 });
  });

  it('refreshes Recommended results when a search overrides Read with unread Articles', async () => {
    const { user, candidate, values } = await fixture();
    const newer = await db.Article.create({ ...values, publishedAt: now, interestScore: 0 });
    const result = await searchArticles({
      userId: user.id, status: 'read', search: 'unread:true', sort: 'recommended', persistSettings: false
    });
    expect(result.itemIds).toEqual([newer.id, candidate.id]);
  });

  it('reuses singleton and grouped corrections on repeated Recommended searches', async () => {
    const { user, candidate, values } = await fixture(0.8, { lastBehaviorAt: ago(ISLAND_INACTIVITY_DAYS + 0.5) });
    await db.Island.create({ userId: user.id, label: 'Active', islandVector: [1, 0],
      embedding_model: 'test-model', weight: 1, lastBehaviorAt: ago(1) });
    const neutral = await db.Article.bulkCreate(['A', 'B'].map(title => ({
      ...values, title, articleVector: null, interestScore: 0.8, interestScoredAt: ago(1)
    })));
    const search = () => searchArticles({ userId: user.id, sort: 'recommended', status: 'unread', persistSettings: false });
    const first = await search();
    expect(first.itemIds[0]).toBe(candidate.id);
    expect(first.itemIds).toHaveLength(3);
    vi.setSystemTime(new Date(now.getTime() + 1000));
    expect((await search()).itemIds).toEqual(first.itemIds);
    const rows = await db.Article.findAll({ where: { userId: user.id } });
    expect(rows.every(row => row.interestScoredAt.getTime() === now.getTime())).toBe(true);
    expect((await candidate.reload()).interestScore).toBeGreaterThan(0);
    for (const article of neutral) expect((await article.reload()).interestScore).toBe(0);
  });

  it('preserves valid active evidence and never takes evidence from another user', async () => {
    const expired = await fixture();
    const other = await fixture(0.8, { lastBehaviorAt: ago(1) });
    await refreshExpiredArticleInterests(expired.user.id, [expired.candidate, other.candidate]);
    expect(expired.candidate.interestScore).toBe(0);
    await other.candidate.reload();
    expect(Number(other.candidate.interestScore)).toBeCloseTo(0.8);
    await db.Island.create({ userId: expired.user.id, label: 'Current preference', islandVector: [1, 0],
      embedding_model: 'test-model', weight: 1, lastBehaviorAt: ago(1) });
    // Reload cached metadata so this request crosses the old boundary again.
    await expired.candidate.reload();
    await refreshExpiredArticleInterests(expired.user.id, [expired.candidate]);
    expect(expired.candidate.interestScore).toBeGreaterThan(0);
  });

  it.each([0.8, -0.8])('corrects %s Recommended ordering before limiting results', async score => {
    const { user, candidate, values } = await fixture(score);
    const neutral = await db.Article.create({ ...values, title: 'Neutral article', publishedAt: score > 0 ? now : ago(6), interestScore: 0 });
    const search = () => searchArticles({ userId: user.id, sort: 'recommended', status: 'unread', grouping: 'none',
      search: 'limit:1', persistSettings: false });
    vi.setSystemTime(new Date(now.getTime() - 1));
    expect((await search()).itemIds).toEqual([score > 0 ? candidate.id : neutral.id]);
    vi.setSystemTime(now);
    expect((await search()).itemIds).toEqual([score > 0 ? neutral.id : candidate.id]);
    expect(Number((await candidate.reload()).interestScore)).toBe(0);
  });

  it('serializes current interest in detail APIs while keeping stored diagnostics identifiable', async () => {
    const { user, candidate } = await fixture();
    const authorization = `Bearer ${jwt.sign({ userId: user.id, accountKey: user.accountKey, username: user.username }, getJwtSecret())}`;
    const single = await request(app).get(`/api/articles/${candidate.id}?diagnostics=true`).set('Authorization', authorization);
    expect(single.status).toBe(200);
    expect(single.body.article.interestScore).toBe(0);
    expect(single.body.article.interestDiagnostics.storedScore).toBeCloseTo(0.8);
    const detail = await request(app).post('/api/articles/details').set('Authorization', authorization)
      .send({ articleIds: String(candidate.id) });
    expect(detail.status).toBe(200);
    expect(detail.body[0].interestScore).toBe(0);
    expect(detail.body[0].recommendation.reasons.some(reason => reason.code === 'interest_match')).toBe(false);
    expect(Number((await candidate.reload()).interestScore)).toBe(0);
  });

  it.each([1, -1])('keeps ranking and reloaded details on the same request evidence for sign %s', async sign => {
    const { user, candidate } = await fixture();
    const active = await db.Island.create({ userId: user.id, label: 'Current preference', islandVector: [1, 0],
      embedding_model: 'test-model', weight: sign, lastBehaviorAt: ago(1) });
    const personalization = createRequestPersonalization(user.id);
    const search = await searchArticles({ userId: user.id, sort: 'recommended', personalization });
    expect(search.itemIds).toContain(candidate.id);
    await refreshExpiredArticleInterests(user.id, [candidate], personalization.now, personalization);
    const score = candidate.interestScore;
    expect(score * sign).toBeGreaterThan(0);

    // A later stage reuses the request's evaluation even if evidence changes in the meantime.
    await active.update({ archivedInd: true, archivedAt: now });
    await candidate.reload();
    await refreshExpiredArticleInterests(user.id, [candidate], personalization.now, personalization);
    expect(candidate.interestScore).toBe(score);
    expect(candidate.interestScoredAt).toEqual(now);

    // A separate request records the new evidence; an older context cannot overwrite it.
    vi.setSystemTime(new Date(now.getTime() + 1000));
    await candidate.reload();
    await refreshExpiredArticleInterests(user.id, [candidate]);
    expect(candidate.interestScore).toBe(0);
    expect(Number((await candidate.reload()).interestScore)).toBe(0);
    await refreshExpiredArticleInterests(user.id, [candidate], personalization.now, personalization);
    expect(candidate.interestScore).toBe(score);
    expect(Number((await candidate.reload()).interestScore)).toBe(0);
  });

  it('reuses evaluations for attribution while retaining the stored-score match requirement', async () => {
    const { user, candidate } = await fixture();
    const active = await db.Island.create({ userId: user.id, label: 'Current preference', islandVector: [1, 0],
      embedding_model: 'test-model', weight: 1, lastBehaviorAt: ago(1) });
    const personalization = createRequestPersonalization(user.id);
    await refreshExpiredArticleInterests(user.id, [candidate], personalization.now, personalization);
    expect(candidate.interestScore).toBeGreaterThan(0);
    const score = candidate.interestScore;
    await db.Article.update({ interestScore: 0.8 }, { where: { id: candidate.id } });
    expect((await loadInterestIslandAttributions(user.id, [candidate], personalization)).size).toBe(0);
    await db.Article.update({ interestScore: score }, { where: { id: candidate.id } });
    const shared = await loadInterestIslandAttributions(user.id, [candidate], personalization);
    const independent = await loadInterestIslandAttributions(user.id, [candidate]);
    expect(shared).toEqual(independent);
    expect(shared.get(String(candidate.id))).toMatchObject({ id: active.id, label: 'Current preference' });
  });

  it.each([
    { archivedInd: true, archivedAt: ago(3), lastBehaviorAt: null },
    { archivedInd: false, lastBehaviorAt: null },
    { archivedInd: false, lastBehaviorAt: new Date(now.getTime() + 86400000) },
    { archivedInd: true, archivedAt: null, lastBehaviorAt: ago(2) }
  ])('reuses evaluations after unchanged historical lifecycle state %j', async state => {
    // Malformed lifecycle state was already present when these scores were evaluated.
    const { user, candidate } = await fixture(0, { ...state, updatedAt: ago(2) });
    for (const clock of [now, new Date(now.getTime() + 1000)]) {
      vi.setSystemTime(clock);
      await candidate.reload();
      await refreshExpiredArticleInterests(user.id, [candidate]);
      expect(candidate.interestScore).toBe(0);
      expect(candidate.interestScoredAt).toEqual(ago(1));
    }
  });

  it('refreshes only scores predating expiry and reuses the correction on later requests', async () => {
    const { user, candidate, values } = await fixture(0.8, { lastBehaviorAt: ago(ISLAND_INACTIVITY_DAYS + 0.5) });
    const fresh = await db.Article.create({ ...values, title: 'Already evaluated', interestScore: 0, interestScoredAt: ago(0.25) });
    const originalUpdatedAt = candidate.updatedAt;
    vi.setSystemTime(new Date(now.getTime() + 1000));
    await refreshExpiredArticleInterests(user.id, [candidate, fresh]);
    const correctedAt = candidate.interestScoredAt;
    expect(candidate.interestScore).toBe(0);
    expect(correctedAt).toEqual(new Date(now.getTime() + 1000));
    expect(fresh.interestScoredAt).toEqual(ago(0.25));
    await candidate.reload();
    expect(candidate.interestScore).toBe(0);
    expect(candidate.interestScoredAt).toEqual(correctedAt);
    expect(candidate.updatedAt).toEqual(originalUpdatedAt);

    vi.setSystemTime(new Date(now.getTime() + 2000));
    await refreshExpiredArticleInterests(user.id, [candidate, fresh]);
    expect(candidate.interestScoredAt).toEqual(correctedAt);
    expect(fresh.interestScoredAt).toEqual(ago(0.25));
  });

  it('uses early archival rather than a later expiry to invalidate scores', async () => {
    const { user, candidate } = await fixture(0, {
      lastBehaviorAt: ago(ISLAND_INACTIVITY_DAYS + 0.5), archivedInd: true, archivedAt: ago(2)
    });
    await refreshExpiredArticleInterests(user.id, [candidate]);
    expect(candidate.interestScoredAt).toEqual(ago(1));
  });

  it('does not overwrite an evaluation newer than the request evidence', async () => {
    const { user, candidate } = await fixture();
    const personalization = createRequestPersonalization(user.id);
    const newerAt = new Date(now.getTime() + 1000);
    await db.Article.update({ interestScore: -0.25, interestScoredAt: newerAt }, { where: { userId: user.id, id: candidate.id } });
    await refreshExpiredArticleInterests(user.id, [candidate], personalization.now, personalization);
    expect(candidate.interestScore).toBe(0);
    await candidate.reload();
    expect(candidate.interestScore).toBe(-0.25);
    expect(candidate.interestScoredAt).toEqual(newerAt);
  });

  it.each([0, 1])('reuses a worker correction and fetches vectors for only the %i remaining stale Articles', async remaining => {
    const { user, candidate, values } = await fixture(0.8, { lastBehaviorAt: ago(ISLAND_INACTIVITY_DAYS + 0.5) });
    const stale = remaining ? [await db.Article.create({ ...values, title: 'Still stale', interestScore: 0.8 })] : [];
    const correctedAt = ago(0.25);
    await db.Article.update({ interestScore: 0.25, semanticAffinityScore: 0.5, interestScoredAt: correctedAt },
      { where: { userId: user.id, id: candidate.id } });
    const personalization = createRequestPersonalization(user.id);
    // Load the shared Island evidence before observing candidate queries.
    await personalization.explain([]);
    const findAll = vi.spyOn(db.Article, 'findAll');
    await refreshExpiredArticleInterests(user.id, [candidate, ...stale], now.getTime(), personalization);
    const queries = findAll.mock.calls.map(([options]) => options);
    const locked = queries.find(query => query.lock);
    expect(locked.attributes).not.toContain('articleVector');
    const vectorQueries = queries.filter(query => query.attributes.includes('articleVector'));
    expect(vectorQueries).toHaveLength(remaining);
    if (remaining) {
      expect(vectorQueries[0].transaction).toBe(locked.transaction);
      expect(vectorQueries[0].where.id).toEqual([stale[0].id]);
      expect(stale[0].interestScoredAt).toEqual(now);
    }
    expect(candidate.interestScore).toBe(0.25);
    expect(candidate.semanticAffinityScore).toBe(0.5);
    expect(candidate.interestScoredAt).toEqual(correctedAt);
    await candidate.reload();
    expect(candidate.interestScoredAt).toEqual(correctedAt);
  });

  it('writes distinct scores in one update per batch and keeps each pair with its Article', async () => {
    const { user, values } = await fixture();
    const articles = await db.Article.bulkCreate(Array.from({ length: 201 }, (_, i) => ({
      ...values, title: `Candidate ${i}`
    })));
    const results = new Map(articles.map(({ id }, i) => [String(id), {
      score: (i - 100) / 100, semanticAffinityScore: i / 200
    }]));
    const personalization = createRequestPersonalization(user.id);
    vi.spyOn(personalization, 'explain').mockResolvedValue({ results });
    const query = vi.spyOn(db.sequelize, 'query');
    await refreshExpiredArticleInterests(user.id, articles, now.getTime(), personalization);
    expect(query.mock.calls.filter(([sql]) => /^UPDATE "articles"/i.test(sql.query ?? sql))).toHaveLength(2);
    const rows = await db.Article.findAll({ where: { userId: user.id, id: articles.map(a => a.id) } });
    expect(rows).toHaveLength(articles.length);
    for (const row of rows) {
      const expected = results.get(String(row.id));
      expect(row.interestScore).toBe(expected.score);
      expect(row.semanticAffinityScore).toBe(expected.semanticAffinityScore);
      expect(row.interestScoredAt).toEqual(now);
    }
  });

  it('records neutral legacy evaluations across batches without touching invisible articles', async () => {
    const { user, candidate, values } = await fixture();
    const eligible = await db.Article.bulkCreate(Array.from({ length: 201 }, (_, index) => ({
      ...values, title: `Legacy ${index}`, interestScore: 0.8, interestScoredAt: null
    })));
    const filtered = await db.Article.create({ ...values, title: 'Filtered', filteredInd: true, interestScore: 0.8 });
    const duplicate = await db.Article.create({ ...values, title: 'Duplicate', duplicateOfArticleId: candidate.id, interestScore: 0.8 });
    await refreshExpiredArticleInterests(user.id, [...eligible, filtered, duplicate]);
    const rows = await db.Article.findAll({ where: { userId: user.id, id: eligible.map(article => article.id) } });
    expect(rows).toHaveLength(201);
    expect(rows.every(article => article.interestScore === 0 && article.interestScoredAt.getTime() === now.getTime())).toBe(true);
    for (const article of [filtered, duplicate]) {
      await article.reload();
      expect(article.interestScore).toBeCloseTo(0.8);
      expect(article.interestScoredAt).toBeNull();
    }
  });

  it('rejects sharing personalization across users', async () => {
    const first = await fixture();
    const second = await fixture();
    const personalization = createRequestPersonalization(first.user.id);
    await expect(refreshExpiredArticleInterests(second.user.id, [second.candidate], personalization.now, personalization))
      .rejects.toThrow('another user');
    await expect(loadInterestIslandAttributions(second.user.id, [second.candidate], personalization))
      .rejects.toThrow('another user');
  });

  it.each(['recommended', 'desc'])('preserves %s first-page scores and explanations across collection and detail APIs', async sort => {
    const { user, candidate } = await fixture();
    await db.Island.create({ userId: user.id, label: 'Current preference', islandVector: [1, 0],
      embedding_model: 'test-model', weight: 1, lastBehaviorAt: ago(1) });
    const authorization = `Bearer ${jwt.sign({ userId: user.id, accountKey: user.accountKey, username: user.username }, getJwtSecret())}`;
    const collection = await request(app).get('/api/articles').set('Authorization', authorization)
      .query({ sort, status: 'unread', persistSettings: false, includeFirstPage: true,
        ...(sort === 'desc' ? { pagination: 'cursor', pageSize: 20 } : {}) });
    const details = await request(app).post('/api/articles/details').set('Authorization', authorization)
      .send({ articleIds: String(candidate.id) });
    expect(collection.status).toBe(200);
    expect(details.status).toBe(200);
    const delivered = sort === 'desc' ? collection.body.page.articles : collection.body.firstPage;
    expect(delivered).toHaveLength(1);
    expect(delivered[0].interestScore).toBeGreaterThan(0);
    expect(delivered[0].interestScore).toBe(details.body[0].interestScore);
    expect(delivered[0].recommendation).toEqual(details.body[0].recommendation);
    expect(collection.body).not.toHaveProperty('personalization');
  });
});
