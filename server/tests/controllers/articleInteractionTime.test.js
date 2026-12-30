import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import db from '../../models/index.js';
import { getJwtSecret } from '../../config/auth.js';
import { createFeverApiKey, createFeverCredentialHash, createGreaderAuthToken, createGreaderActionToken } from '../../utils/apiCredentials.js';
import { computeArticleSignals, buildInterestIslandProfilesForUser } from '../../services/islands/islandArticleProfiles.js';

let app;
let currentUserId;
const old = new Date('2022-01-01T00:00:00Z');
async function fixture() {
  const username = `clock-${randomUUID()}`;
  const key = createFeverApiKey(username, 'password');
  const user = await db.User.create({ username, password: 'unused', feverCredentialHash: createFeverCredentialHash(key) });
  currentUserId = user.id;
  const category = await db.Category.create({ userId: user.id, name: 'Time' });
  const feed = await db.Feed.create({ userId: user.id, categoryId: category.id, feedName: 'Time', url: `https://${username}.example/feed` });
  const article = await db.Article.create({ userId: user.id, feedId: feed.id, title: 'Old article', publishedAt: old, contentHtml: 'Short article body' });
  const authorization = `Bearer ${jwt.sign({ userId: user.id, accountKey: user.accountKey, username }, getJwtSecret())}`;
  const post = (action, body = {}, id = article.id) => request(app).post(`/api/articles/${action}${id ? `/${id}` : ''}`).set('Authorization', authorization).send(body);
  return { user, article, key, post };
}
const fresh = time => {
  expect(time).toBeInstanceOf(Date);
  expect(Math.abs(Date.now() - time.getTime())).toBeLessThan(10000);
};
beforeAll(async () => { process.env.DISABLE_LISTENER = 'true'; app = (await import('../../app.js')).default; }, 50000);

describe('Article interaction clocks across APIs', () => {
  afterEach(async () => {
    const jobs = await db.ProcessingJob.findAll({ where: { userId: currentUserId, type: 'personalization_refresh' } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].status).toBe('pending');
  });

  it('timestamps today’s saved of a 2022 article, clears unsaved, and supports bulk writes', async () => {
    const { article, post } = await fixture();
    expect((await post('mark-saved', { update: 'mark' })).status).toBe(200);
    await article.reload(); fresh(article.savedAt);
    expect(article.publishedAt).toEqual(old);
    expect(article.savedInd).toBe(1);
    expect((await post('mark-saved', { update: 'unmark', articleIds: [article.id] }, null)).status).toBe(200);
    await article.reload(); expect(article.savedAt).toBeNull(); expect(article.savedInd).toBe(0);
    expect((await post('mark-saved', { update: 'mark', articleIds: [article.id] }, null)).status).toBe(200);
    await article.reload(); fresh(article.savedAt);
  });

  it('refreshes atomic repeated openedOriginals, bulk clicks and mark/unmark state without resetting the counter', async () => {
    const { article, post } = await fixture();
    await article.update({ openedOriginalCount: 2, lastOpenedOriginalAt: old });
    const responses = await Promise.all([post('mark-opened-original'), post('mark-opened-original')]);
    expect(responses.map(r => r.status)).toEqual([200, 200]);
    await article.reload(); expect(article.openedOriginalCount).toBe(4); fresh(article.lastOpenedOriginalAt);
    await article.update({ lastOpenedOriginalAt: old });
    expect((await post('mark-opened-original', { articleIds: [article.id] }, null)).status).toBe(200);
    await article.reload(); expect(article.openedOriginalCount).toBe(5); fresh(article.lastOpenedOriginalAt);
    await article.update({ lastOpenedOriginalAt: old });
    expect((await post('mark-opened-original', { update: 'mark' })).status).toBe(200);
    await article.reload(); expect(article.openedOriginalCount).toBe(5); fresh(article.lastOpenedOriginalAt);
    expect((await post('mark-opened-original', { update: 'unmark' })).status).toBe(200);
    await article.reload(); expect(article.openedOriginalCount).toBe(0); expect(article.lastOpenedOriginalAt).toBeNull();
  });

  it('uses independent explicit feedback clocks and clears the opposite state', async () => {
    const { article, post } = await fixture();
    expect((await post('markmorelikethis')).status).toBe(200);
    await article.reload(); fresh(article.positiveFeedbackAt); expect(article.negativeFeedbackAt).toBeNull();
    expect((await post('marknotinterested')).status).toBe(200);
    await article.reload(); fresh(article.negativeFeedbackAt); expect(article.positiveFeedbackAt).toBeNull();
    expect(article.negativeInd).toBe(1); expect(article.positiveInd).toBe(0);
  });

  it('refreshes deep reads on already-seen articles without attributing the interaction to Event siblings', async () => {
    const { user, article, post } = await fixture();
    await article.update({ firstSeen: old, attentionBucket: 3, lastMeaningfulReadAt: old });
    const event = await db.Event.create({ userId: user.id, name: 'Occurrence', representativeArticleId: article.id });
    await article.update({ eventId: event.id });
    const sibling = await db.Article.create({ userId: user.id, feedId: article.feedId, title: 'Sibling', publishedAt: old, eventId: event.id });
    expect((await post('markasseen', { visibleSeconds: 30, engagedSeconds: 30, grouping: 'event', selectedStatus: 'read' })).status).toBe(200);
    await article.reload(); fresh(article.lastMeaningfulReadAt); expect(article.firstSeen).toEqual(old);
    await sibling.reload(); expect(sibling.lastMeaningfulReadAt).toBeNull();
    await article.update({ lastMeaningfulReadAt: old });
    expect((await post('markasseen', { visibleSeconds: 1, selectedStatus: 'read' })).status).toBe(200);
    await article.reload(); expect(article.lastMeaningfulReadAt).toEqual(old);
  });

  it('timestamps Fever saved/unsaved mutations', async () => {
    const { article, key } = await fixture();
    for (const state of ['saved', 'unsaved']) {
      const response = await request(app).post('/api/fever').type('form').send({ api_key: key, mark: 'item', as: state, id: article.id });
      expect(response.status).toBe(200); expect(response.body.auth).toBe(1);
      await article.reload();
      if (state === 'saved') fresh(article.savedAt);
      else expect(article.savedAt).toBeNull();
    }
  });

  it('timestamps GReader starring and clearing with existing remove-wins semantics', async () => {
    const { user, article } = await fixture();
    const token = createGreaderAuthToken(user);
    const star = 'user/-/state/com.google/starred';
    for (const removing of [false, true]) {
      const response = await request(app).post('/api/greader/reader/api/0/edit-tag')
        .set('Authorization', `GoogleLogin auth=${user.username}/${token}`)
        .send({ i: article.id, a: star, ...(removing ? { r: star } : {}), T: createGreaderActionToken(user, token) });
      expect(response.status).toBe(200);
      await article.reload();
      if (removing) expect(article.savedAt).toBeNull();
      else fresh(article.savedAt);
    }
  });
});

describe('observed Article attention evidence', () => {
  it('bulk mark-read preserves prior attention and creates none for unobserved articles', async () => {
    const { user, article, post } = await fixture();
    await article.update({ firstSeen: old, attentionBucket: 3, lastMeaningfulReadAt: old, lastOpenedOriginalAt: old, savedAt: old });
    const unseen = await db.Article.create({ userId: user.id, feedId: article.feedId, title: 'Unopened' });
    expect((await post('markallasread', {}, null)).status).toBe(200);
    await article.reload();
    await unseen.reload();
    for (const row of [article, unseen]) {
      expect(row.status).toBe('read');
      fresh(row.readAt);
    }
    expect(article.firstSeen).toEqual(old);
    expect(article.attentionBucket).toBe(3);
    expect(article.lastMeaningfulReadAt).toEqual(old);
    expect(article.lastOpenedOriginalAt).toEqual(old);
    expect(article.savedAt).toEqual(old);
    expect(unseen.firstSeen).toBeNull();
    expect(unseen.attentionBucket).toBe(0);
    expect(unseen.lastMeaningfulReadAt).toBeNull();
    expect(unseen.lastOpenedOriginalAt).toBeNull();
    expect(unseen.savedAt).toBeNull();
  });

  it.each([[0, 0], [2, 0], [3, 1], [15, 2], [45, 3], [75, 4]])(
    'classifies %i seconds of 200 displayed words as bucket %i without unrelated state changes', async (seconds, bucket) => {
      const { article, post } = await fixture();
      await article.update({ firstSeen: old, lastOpenedOriginalAt: old, savedAt: old });
      expect((await post('markasseen', {
        visibleSeconds: seconds, engagedSeconds: seconds, readingWordCount: 200, recordObservation: true, markRead: false
      })).status).toBe(200);
      await article.reload();
      expect(article.attentionBucket).toBe(bucket);
      expect(article.firstSeen).toEqual(old);
      expect(article.lastOpenedOriginalAt).toEqual(old);
      expect(article.savedAt).toEqual(old);
      expect(article.readAt).toBeNull();
      expect(article.status).toBe('unread');
      if (bucket >= 3) fresh(article.lastMeaningfulReadAt);
      else expect(article.lastMeaningfulReadAt).toBeNull();
    }
  );

  it('limits passive time on both observation routes without refreshing deep reads', async () => {
    const { article, post } = await fixture();
    const sample = { visibleSeconds: 120, readingWordCount: 20 };
    const response = await post('markasseen', { ...sample, markRead: false });
    expect(response.body.attentionBucket).toBe(2);
    expect((await article.reload()).lastMeaningfulReadAt).toBeNull();
    const send = engagedSeconds => post('observations', {
      observations: [{ articleId: article.id, ...sample, engagedSeconds }]
    }, null);
    expect((await send(5)).body.articles[0].attentionBucket).toBe(2);
    expect((await send(15)).body.articles[0].attentionBucket).toBe(3);
    await article.update({ lastMeaningfulReadAt: old });
    expect((await send(0)).body.articles[0].attentionBucket).toBe(3);
    expect((await article.reload()).lastMeaningfulReadAt).toEqual(old);
    for (const engagedSeconds of [-1, 121, '30', null]) {
      expect((await send(engagedSeconds)).status).toBe(400);
      expect((await post('markasseen', { ...sample, engagedSeconds })).status).toBe(400);
    }
  });

  it('counts normalized body words rather than adjacent HTML tags', async () => {
    const { article, post } = await fixture();
    await article.update({ contentHtml: '<p>word</p>'.repeat(200), contentText: null });
    const response = await post('markasseen', { visibleSeconds: 30, recordObservation: true, markRead: false });
    expect(response.status).toBe(200);
    expect(response.body.attentionBucket).toBe(2);
    expect(response.body.status).toBe('unread');
  });

  it('uses the measured displayed summary length instead of the full body length', async () => {
    const { article, post } = await fixture();
    await article.update({ contentText: 'word '.repeat(200) });
    const response = await post('markasseen', { visibleSeconds: 15, engagedSeconds: 15, readingWordCount: 10, recordObservation: true, markRead: false });
    expect(response.status).toBe(200);
    expect(response.body.attentionBucket).toBe(3);
  });

  it('separates exposure from state even when the selected view is unread', async () => {
    const { article, post } = await fixture();
    const response = await post('markasseen', { visibleSeconds: 0, recordObservation: true, markRead: false, selectedStatus: 'unread' });
    expect(response.status).toBe(200);
    await article.reload();
    fresh(article.firstSeen);
    expect(article.status).toBe('unread');
    expect(article.readAt).toBeNull();
    expect(article.attentionBucket).toBe(0);
    expect(article.lastMeaningfulReadAt).toBeNull();
  });

  it('marks Event siblings read without creating exposure or attention for any state-only target', async () => {
    const { user, article, post } = await fixture();
    const event = await db.Event.create({ userId: user.id, name: 'State only', representativeArticleId: article.id });
    await article.update({ eventId: event.id });
    const sibling = await db.Article.create({ userId: user.id, feedId: article.feedId, title: 'Sibling', eventId: event.id });
    const response = await post('markasseen', { visibleSeconds: 30, readingWordCount: 3, recordObservation: false, markRead: true, grouping: 'event' });
    expect(response.status).toBe(200);
    for (const row of [article, sibling]) {
      await row.reload();
      expect(row.status).toBe('read');
      fresh(row.readAt);
      expect(row.firstSeen).toBeNull();
      expect(row.attentionBucket).toBe(0);
      expect(row.lastMeaningfulReadAt).toBeNull();
    }
  });

  it('keeps legitimate attention when a later explicit read action reports zero seconds', async () => {
    const { article, post } = await fixture();
    await article.update({ firstSeen: old, attentionBucket: 3, lastMeaningfulReadAt: old });
    expect((await post('markasseen', { visibleSeconds: 0, recordObservation: false, markRead: true })).status).toBe(200);
    await article.reload();
    expect(article.firstSeen).toEqual(old);
    expect(article.attentionBucket).toBe(3);
    expect(article.lastMeaningfulReadAt).toEqual(old);
    expect(article.status).toBe('read');
  });

  it('does not infer attention from empty displayed text', async () => {
    const { article, post } = await fixture();
    expect((await post('markasseen', { visibleSeconds: 30, readingWordCount: 0, recordObservation: true })).status).toBe(200);
    await article.reload();
    expect(article.attentionBucket).toBe(0);
    expect(article.lastMeaningfulReadAt).toBeNull();
  });

  it.each([{ readingWordCount: -1 }, { readingWordCount: 1.5 }, { markRead: 'true' }, { recordObservation: 1 }, { visibleSeconds: -1 }])('rejects invalid measurement %j', async body => {
    const { article, post } = await fixture();
    expect((await post('markasseen', body)).status).toBe(400);
    await article.reload();
    expect(article.firstSeen).toBeNull();
  });

  it('upgrades a skim to a deep read, preserves firstSeen, and queues fresh Island evidence', async () => {
    const { user, article, post } = await fixture();
    await article.update({ embedding_model: 'test-model', articleVector: [1, 0] });
    expect((await post('markasseen', { visibleSeconds: 1 })).status).toBe(200);
    await article.reload();
    expect(article.attentionBucket).toBe(1);
    expect(article.lastMeaningfulReadAt).toBeNull();
    expect(await db.ProcessingJob.count({ where: { userId: user.id } })).toBe(0);
    expect(await buildInterestIslandProfilesForUser(user.id)).toHaveLength(0);
    const firstSeen = article.firstSeen;

    const response = await post('markasseen', { visibleSeconds: 15, engagedSeconds: 15 });
    expect(response.status).toBe(200);
    expect(response.body.attentionBucket).toBe(3);
    await article.reload();
    expect(article.attentionBucket).toBe(3);
    expect(article.firstSeen).toEqual(firstSeen);
    fresh(article.lastMeaningfulReadAt);
    expect(article.publishedAt).toEqual(old);
    const signals = computeArticleSignals(article);
    expect(signals.positiveSignals.deepReads).toBe(1);
    expect(signals.positiveScore).toBeCloseTo(0.5);
    const profiles = await buildInterestIslandProfilesForUser(user.id);
    expect(profiles.flatMap(profile => profile.articles).map(row => row.articleId)).toEqual([article.id]);
    expect(profiles[0].articles[0].score).toBeCloseTo(0.5);
    const jobs = await db.ProcessingJob.findAll({ where: { userId: user.id } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].type).toBe('personalization_refresh');
    expect(jobs[0].status).toBe('pending');
    expect(jobs[0].payload.triggerReasons).toEqual(['deep-read']);
  });

  it.each([[4, 5], [2, 5], [4, 1]])('preserves bucket %i after a weaker or equal %i-second observation', async (bucket, seconds) => {
    const { user, article, post } = await fixture();
    const clock = bucket >= 3 ? old : null;
    await article.update({ firstSeen: old, attentionBucket: bucket, lastMeaningfulReadAt: clock });
    const response = await post('markasseen', { visibleSeconds: seconds });
    expect(response.status).toBe(200);
    expect(response.body.attentionBucket).toBe(bucket);
    await article.reload();
    expect(article.attentionBucket).toBe(bucket);
    expect(article.firstSeen).toEqual(old);
    expect(article.lastMeaningfulReadAt).toEqual(clock);
    expect(await db.ProcessingJob.count({ where: { userId: user.id } })).toBe(0);
  });

  it.each(['read', 'unread'])('keeps Event attention local while preserving navigation from the %s view', async selectedStatus => {
    const { user, article, post } = await fixture();
    const event = await db.Event.create({ userId: user.id, name: 'Occurrence', articleCount: 3, representativeArticleId: article.id });
    await article.update({ eventId: event.id, embedding_model: 'test-model', articleVector: [1, 0] });
    const siblings = await db.Article.bulkCreate(['B', 'C'].map(title => ({
      userId: user.id, feedId: article.feedId, title, eventId: event.id, embedding_model: 'test-model', articleVector: [1, 0], publishedAt: old
    })));
    const response = await post('markasseen', { visibleSeconds: 30, engagedSeconds: 30, grouping: 'event', selectedStatus });
    expect(response.status).toBe(200);
    await article.reload();
    expect(article.attentionBucket).toBe(4);
    fresh(article.firstSeen);
    fresh(article.lastMeaningfulReadAt);
    for (const sibling of siblings) {
      await sibling.reload();
      expect(sibling.eventId).toBe(event.id);
      expect(sibling.firstSeen).toBeNull();
      expect(sibling.attentionBucket).toBe(0);
      expect(sibling.lastMeaningfulReadAt).toBeNull();
      expect(computeArticleSignals(sibling).positiveSignals.deepReads).toBe(0);
      expect(computeArticleSignals(sibling).positiveScore).toBe(0);
      expect(sibling.status).toBe(selectedStatus === 'unread' ? 'read' : 'unread');
      if (selectedStatus === 'unread') expect(sibling.readAt).toEqual(article.readAt);
      else expect(sibling.readAt).toBeNull();
    }
    const profiles = await buildInterestIslandProfilesForUser(user.id);
    expect(profiles.flatMap(profile => profile.articles).map(row => row.articleId)).toEqual([article.id]);
    if (selectedStatus === 'unread') {
      expect(response.body.readArticleIds.sort()).toEqual([article.id, ...siblings.map(row => row.id)].sort());
      expect(response.body.eventArticleCount).toBe(3);
    } else expect(response.body).not.toHaveProperty('readArticleIds');
    await event.reload();
    expect(event.articleCount).toBe(3);
    expect(event.representativeArticleId).toBe(article.id);
  });
});

it('batches owned observations without changing read state, weakening attention or exposing another account', async () => {
  const { article: foreign } = await fixture();
  const { article, user, post } = await fixture();
  await article.update({ firstSeen: old });
  const other = await db.Article.create({ userId: user.id, feedId: article.feedId, title: 'Second', publishedAt: old });
  const send = observations => post('observations', { observations }, null);
  const exposure = { articleId: other.id, visibleSeconds: 0 };
  for (const observations of [[], Array(26).fill(exposure), [{ ...exposure, visibleSeconds: -1 }], [{ ...exposure, markRead: true }]]) {
    expect((await send(observations)).status).toBe(400);
  }
  expect((await other.reload()).firstSeen).toBeNull();
  const result = await send([exposure, { articleId: foreign.id, visibleSeconds: 12 },
    { articleId: article.id, visibleSeconds: 30, engagedSeconds: 30, readingWordCount: 20 }]);
  expect(result.status).toBe(200);
  expect(result.body.articles.map(row => row.id).sort()).toEqual([article.id, other.id].sort());
  expect((await foreign.reload()).firstSeen).toBeNull();
  fresh((await other.reload()).firstSeen);
  await article.reload();
  fresh(article.lastMeaningfulReadAt);
  expect(article.status).toBe('unread');
  const bucket = article.attentionBucket;
  expect(bucket).toBeGreaterThanOrEqual(3);
  await send([{ articleId: article.id, visibleSeconds: 0 }]);
  await article.reload();
  expect(article.firstSeen).toEqual(old);
  expect(article.attentionBucket).toBe(bucket);
  expect(await db.ProcessingJob.count({ where: { userId: user.id, type: 'personalization_refresh' } })).toBe(1);
});

it('returns only owned exposure fields on first delivery and mixed retries, once per eligible Article', async () => {
  const { article: foreign } = await fixture();
  const { article, user, post } = await fixture();
  const extra = values => db.Article.create({
    userId: user.id, feedId: article.feedId, title: 'Exposure', publishedAt: old, ...values
  });
  const seen = await extra({ firstSeen: old, attentionBucket: 4 });
  const filtered = await extra({ filteredInd: true });
  const duplicate = await extra({ duplicateOfArticleId: article.id });
  const send = (...rows) => post('observations', {
    observations: rows.map(row => ({ articleId: row.id, visibleSeconds: 0 }))
  }, null);

  const first = await send(article, article).expect(200);
  expect(first.body.articles).toEqual([{ id: article.id, firstSeen: expect.any(String), attentionBucket: 0 }]);
  const next = await extra({});
  const retry = await send(article, seen, next, filtered, duplicate, foreign).expect(200);
  expect(retry.body.articles.sort((a, b) => a.id - b.id)).toEqual([
    first.body.articles[0],
    { id: seen.id, firstSeen: old.toISOString(), attentionBucket: 4 },
    { id: next.id, firstSeen: expect.any(String), attentionBucket: 0 }
  ]);
});
