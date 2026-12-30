import assert from 'node:assert/strict';
import db from '../../models/index.js';
import processArticle from '../../services/crawl/orchestration/processArticle.js';
import { markDuplicateArticlesForUser, unfilteredCanonicalArticleWhere } from '../../services/duplicates/articleDuplicates.js';
import { runIncrementalEventsForUser } from '../../services/reconcile/semanticPipelineScopes.js';
import { runIslandCalibrationForUser } from '../../services/islands/runIslandCalibration.js';
import { loadIslandEvidence } from '../../services/islands/islandInterestConfidence.js';
import { computeRecommended } from '../../services/recommendations/recommendedScore.js';
import { sortArticles } from '../../services/articleSearch/articleSort.service.js';

const { Article, Category, Feed, User, Event } = db;
const calibrate = userId => runIslandCalibrationForUser(userId, { generateLabels: false });

// Compare separate owners at identical times. Only one receives repeated entries and additional copies.
async function branch({ source, cache }, inject, setClock) {
  const start = Date.parse('2026-09-14T12:00Z');
  setClock(start);
  const { id: userId } = await User.create({ username: inject ? 'with-copies' : 'without-copies' });
  const { id: categoryId } = await Category.create({ userId, name: 'Controlled coverage' });
  const feeds = await Feed.bulkCreate(['a', 'b'].map(feedName => ({
    userId, categoryId, feedName, url: 'https://' + feedName + '.example/rss', generateEmbeddings: false, applyAiAnalysis: false
  })));
  const entry = key => {
    const a = source.find(row => row.sourceId === key);
    const url = 'https://news.example/story/' + key;
    return { url, contentBaseUrl: url, externalId: key, externalIdType: 'guid', title: a.title,
      content: a.contentOriginal, contentKind: 'html', description: a.description ?? '', descriptionKind: 'text',
      publishedAt: new Date(start) };
  };
  const submit = (feed, data) => processArticle(feed, data, [], null, { count: () => 0 }, null, null, feed.feedName, 'rss');
  const originals = [];
  for (const [i, key] of ['771', 'long-continuity-01-baseline-001', 'long-continuity-01-baseline-002'].entries()) {
    const data = entry(key);
    const result = await submit(feeds[i % 2], data);
    assert.equal(result.newArticles, 1, 'Expected accepted entry ' + key + ' ' + JSON.stringify(result));
    const a = await Article.findOne({ where: { userId, url: data.url } });
    const vector = cache.get(key);
    await a.update({ articleVector: vector.articleVector, embedding_model: vector.embeddingModel,
      ...(i < 2 ? { savedInd: 1, savedAt: new Date(start) } : {}) });
    originals.push(a);
  }
  await runIncrementalEventsForUser(userId, { createdAtFrom: new Date(start) });
  await calibrate(userId);
  const [original, anchor, sibling] = originals;
  const initial = await loadIslandEvidence(userId);
  const supported = initial.islands.find(i => i.seedArticleIds.includes(anchor.id));
  assert(supported);
  await anchor.reload();
  await sibling.reload();
  assert(anchor.eventId && anchor.eventId === sibling.eventId);
  const representative = (await Event.findByPk(anchor.eventId)).representativeArticleId;
  setClock(start + 86400000);
  const revised = { ...entry('771'), title: entry('771').title + ' (correctie)' };
  const revision = await submit(feeds[0], revised);
  assert.equal(revision.updatedArticles, 1);
  assert.equal(revision.article.id, original.id);
  assert.equal((await original.reload()).savedInd, 1);
  if (inject) {
    for (let n = 0; n < 3; n++) assert.equal((await submit(feeds[0], revised)).unchangedArticles, 1);
    const copy = { ...revised, url: 'https://other.example/syndicated', externalId: 'copy' };
    assert.equal((await submit(feeds[1], copy)).duplicateArticles, 1);
    const tracking = { ...revised, url: revised.url + '?utm_source=replay' };
    const tracked = await submit(feeds[0], tracking);
    assert.equal(tracked.errors, 0);
    assert.equal(tracked.newArticles, 0);
    assert.equal((await original.reload()).externalId, '771');
    // Retained vector duplicates enter after extraction. Reuse an actual near-identical report and an exact Event copy.
    const copies = Array.from({ length: 100 }, (_, i) => {
      const key = i % 2 === 0 ? '772' : 'long-continuity-01-baseline-001';
      const data = entry(key), vector = cache.get(key);
      return { userId, feedId: feeds[0].id, url: data.url + '/copy/' + i, title: data.title,
        publishedAt: data.publishedAt, savedInd: 1, savedAt: new Date(),
        articleVector: vector.articleVector, embedding_model: vector.embeddingModel };
    });
    await Article.bulkCreate(copies);
    const result = await markDuplicateArticlesForUser(userId, { createdAtFrom: new Date() });
    assert.deepEqual(result.duplicates.map(d => d.duplicateOfArticleId), copies.map((_, i) => i % 2 ? anchor.id : original.id));
    assert.equal(await Article.count({ where: { userId, status: 'duplicate', eventId: null } }), 100);
    assert.equal((await markDuplicateArticlesForUser(userId, { createdAtFrom: new Date() })).duplicateCount, 0);
  }
  await runIncrementalEventsForUser(userId, { createdAtFrom: new Date() });
  await calibrate(userId);
  const event = await Event.findByPk(anchor.eventId);
  assert.equal(event.representativeArticleId, representative);
  const candidates = await Article.findAll({ where: { userId, ...unfilteredCanonicalArticleWhere() },
    include: [{ model: Event, as: 'event' }] });
  assert.equal(candidates.length, 3);
  const evidence = await loadIslandEvidence(userId);
  assert(evidence.islands.length > 0);
  const state = {
    event: [event.articleCount, event.sourceCount],
    scores: sortArticles(candidates, { sortRecommended: true }).map(a =>
      [a.externalId, a.interestScore, a.semanticAffinityScore, computeRecommended(a)]),
    islands: evidence.islands.map(i => [i.preferenceStrength, i.islandConfidence,
      i.seedArticleIds.map(id => originals.find(a => a.id === id)?.externalId).sort()])
  };
  setClock(start + 100 * 86400000);
  await calibrate(userId);
  assert.equal((await loadIslandEvidence(userId)).islands.length, 0);
  setClock(start + 101 * 86400000);
  await anchor.update({ positiveInd: 1, positiveFeedbackAt: new Date() });
  await calibrate(userId);
  const renewed = await loadIslandEvidence(userId);
  assert(renewed.islands.some(i => i.id === supported.id && i.seedArticleIds.includes(anchor.id)));
  return state;
}

export async function contaminationChecks(corpus, setClock) {
  const reference = await branch(corpus, false, setClock);
  const injected = await branch(corpus, true, setClock);
  assert.deepEqual(injected, reference);
  return { 'Repeated entries, tracking URL and syndicated copy': 'No extra canonical Article',
    'Publisher correction': 'Original ID and save preserved',
    '50 near-duplicates and 50 exact Event copies': 'All excluded, zero additional conversions on replay',
    'Event counts, Island support, confidence and ranking': 'Identical in both branches',
    'Inactivity and renewed feedback': 'Inactive at day 100, renewed support at day 101' };
}
