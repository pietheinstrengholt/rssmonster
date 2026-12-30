import { fixtureAffinityOrders, fixtureAffinityReport } from './affinityBenchmark.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import db from '../../models/index.js';
import { resolveSemanticVectorFixturePath } from '../../utils/semanticVectorFixtures.js';
import { sortArticles } from '../../services/articleSearch/articleSort.service.js';
import { computeRecommendedBreakdown } from '../../services/recommendations/recommendedScore.js';
import { runIncrementalEventsForUser } from '../../services/reconcile/semanticPipelineScopes.js';
import { calibrateIslandsFromBehaviorForUser } from '../../services/islands/runIslandCalibration.js';
import { loadIslandEvidence } from '../../services/islands/islandInterestConfidence.js';
import scoreArticlesFromIslandsForUser, { explainArticleInterests } from '../../services/score/scoreArticlesFromIslands.js';
import { loadSemanticBatch } from './semanticBatchFixtures.js';
import { buildVectorMap } from './semanticRegressionIncremental.js';
import { benchmarkProbes, benchmarkSnapshot, occurrenceCases } from './semanticBenchmark.js';
import { semanticSettings } from './semanticSettings.js';
import { contaminationChecks } from './extendedContamination.js';
import { DUPLICATE_SIMILARITY_THRESHOLD } from '../../services/duplicates/articleDuplicates.js';
import { extendedMetrics } from './extendedBenchmark.js';
import { availableBehavior, controlInput, distributeControls, openDataset, windows } from './extendedFixtures.js';

const { Article, Category, Feed, IslandTaxonomy, User } = db;
const hash = data => createHash('sha256').update(data).digest('hex');

async function loadCorpus(dataset) {
  const historical = await openDataset(dataset);
  const vectors = {};
  async function frozen(name) {
    const data = await readFile(await resolveSemanticVectorFixturePath(name));
    vectors[name] = hash(data);
    return JSON.parse(data);
  }
  const taxonomy = await frozen('island-taxonomy');
  const model = taxonomy.embeddingModel;
  await IslandTaxonomy.bulkCreate(taxonomy.taxonomy.map(({ identity, categoryName, displayName, description, vector }) =>
    ({ identity, categoryName, displayName, description, vector, status: 'active', embedding_model: model })),
  { updateOnDuplicate: ['vector', 'embedding_model'] });
  const batches = await Promise.all([loadSemanticBatch(1), loadSemanticBatch(2)]);
  const source = batches.flatMap(batch => batch.articles);
  const cache = new Map();
  for (const n of [1, 2]) {
    const payload = await frozen('semantic-regression-batch00' + n);
    assert.equal(payload.embeddingModel, model);
    for (const [id, vector] of buildVectorMap(payload)) cache.set(id, vector);
  }
  const inputs = { version: 'extended-1', fixtureDigest: hash(JSON.stringify(batches)), model,
    dimensions: cache.values().next().value.articleVector.length, vectors, windows, history: historical.manifest.counts[0],
    schedule: [], historical: historical.manifest };
  return { inputs, load: historical.load, cache, source, controls: distributeControls(source), cases: occurrenceCases(batches) };
}

export async function insert(userId, feeds, fields, inputs, history) {
  const values = [];
  for (const { feed, clusteringBehavior, sourceId, ...a } of fields) {
    if (!feeds.has(feed)) {
      const [category] = await Category.findOrCreate({ where: { userId, name: 'Group-' + (clusteringBehavior ?? 'default') },
        defaults: clusteringBehavior ? { clusteringBehavior } : {} });
      const row = await Feed.create({ userId, categoryId: category.id, feedName: feed, applyAiAnalysis: false,
        generateEmbeddings: false, url: 'https://extended.example/' + feed });
      feeds.set(feed, row.id);
    }
    if (a.articleVector) {
      assert.equal(a.embedding_model, inputs.model);
      assert.equal(a.articleVector.length, inputs.dimensions);
      assert(a.articleVector.every(Number.isFinite));
    }
    values.push({ ...a, userId, feedId: feeds.get(feed), url: 'https://extended.example/item/' + sourceId,
      status: history ? 'read' : 'unread' });
  }
  const ids = [];
  for (let i = 0; i < values.length; i += 100) {
    const rows = await Article.bulkCreate(values.slice(i, i + 100), { returning: ['id', 'url'] });
    for (const row of rows) ids.push([row.id, row.url.split('/').at(-1)]);
  }
  return ids;
}

async function rank(userId, ids, sources, targets) {
  const arrivals = await Article.findAll({ where: { userId, id: ids, status: 'unread', filteredInd: false, duplicateOfArticleId: null },
    attributes: { exclude: ['contentOriginal', 'contentText', 'contentHtml', 'articleVector'] },
    include: [{ model: db.Event, as: 'event', attributes: ['articleCount', 'sourceCount'], required: false }] });
  const order = rows => sortArticles(rows, { sortRecommended: true }).map(a => sources.get(a.id));
  const recommended = order(arrivals);
  const neutral = order(arrivals.map(a => ({ ...a.get({ plain: true }), interestScore: 0, semanticAffinityScore: 0 })));
  const targetIds = ids.filter(id => targets.has(sources.get(id)));
  const targetsOnly = targetIds.length ? await Article.findAll({ where: { userId, id: targetIds } }) : [];
  const { results } = targetsOnly.length ? await explainArticleInterests(userId, targetsOnly) : { results: new Map() };
  const positions = order => new Map(order.map((id, i) => [id, i + 1]));
  const personalRanks = positions(recommended), controlRanks = positions(neutral);
  const ranks = new Map(arrivals.map(a => {
    const key = sources.get(a.id);
    const score = computeRecommendedBreakdown(a);
    assert(a.interestScoredAt && Number.isFinite(score.recommended));
    assert(!a.savedInd && !a.negativeInd && !a.positiveInd && !a.openedOriginalCount && !a.attentionBucket);
    return [key, { rank: personalRanks.get(key), neutralRank: controlRanks.get(key),
      recommended: score.recommended, corroboration: score.corroboration }];
  }));
  const diagnostics = new Map(targetsOnly.map(a => [sources.get(a.id), results.get(String(a.id))]));
  return { recommended, neutral, ranks, diagnostics,
    affinity: fixtureAffinityOrders(arrivals, a => sources.get(a.id), recommended) };
}

export async function reveal(userId, pending, cutoff) {
  for (const [id, outcome] of pending) {
    const values = availableBehavior(outcome, cutoff);
    if (!Object.keys(values).length) continue;
    await Article.update(values, { where: { userId, id } });
    for (const key of Object.keys(values)) delete outcome[key];
  }
}

async function snapshot(userId, sources, name, cases, persistence) {
  const rows = await Article.findAll({ where: { userId }, raw: true, order: [['id', 'ASC']],
    attributes: ['id', 'title', 'eventId', 'interestScore', 'semanticAffinityScore'] });
  for (const row of rows) row.sourceId = sources.get(row.id);
  const { islands } = await loadIslandEvidence(userId);
  return benchmarkSnapshot({ metrics: { phase: name, Articles: rows.length, Islands: islands.length,
    Events: new Set(rows.map(a => a.eventId).filter(Boolean)).size },
  rows, islandPersistence: persistence, islands: { islands: islands.map(i => ({
    label: i.label, supportIds: i.seedArticleIds, islandConfidence: i.islandConfidence,
    preferenceStrength: i.preferenceStrength, ...i.diagnostics
  })) } }, cases);
}

export async function runExtendedBenchmark(dataset, setClock) {
  const started = performance.now();
  const { inputs, source, cache, controls, cases, load } = await loadCorpus(dataset);
  const checks = await contaminationChecks({ source, cache }, setClock);
  const { id: userId } = await User.create({ username: 'extended-replay' });
  const sources = new Map(), feeds = new Map(), pending = new Map();
  let initial;
  const phases = [], ranking = [], probes = [], orders = [], targetsByBatch = [];
  const targets = new Set(source.filter(a => a.regression.role === 'held-out').map(a => a.sourceId));
  const controlsById = new Map(source.map(a => [a.sourceId, a.regression]));
  for (const [index, { start, end }] of windows.entries()) {
    const timer = performance.now();
    setClock(end);
    const arrivals = await load(index + '.articles.json');
    const controlled = controls[index].map((a, i) => controlInput(a, cache.get(a.sourceId), windows[index], i));
    inputs.schedule.push(hash(JSON.stringify(controlled.map(({ fields, outcome }) =>
      [fields.sourceId, fields.publishedAt, outcome]))));
    for (const a of arrivals) {
      assert(new Date(a.createdAt) < end && (!start || new Date(a.createdAt) >= start));
    }
    assert.equal(arrivals.length, inputs.historical.counts[index]);
    const pairs = await insert(userId, feeds, [...arrivals, ...controlled.map(c => c.fields)], inputs, !index);
    const ids = pairs.map(([id]) => id);
    for (const [id, key] of pairs) sources.set(id, key);
    assert.equal(new Set(sources.values()).size, sources.size);
    let order, eventResult;
    if (index) {
      eventResult = await runIncrementalEventsForUser(userId, { createdAtFrom: start });
      await scoreArticlesFromIslandsForUser(userId, { createdAtFrom: start });
      order = await rank(userId, ids, sources, targets);
      ranking.push({ recommended: order.recommended, neutral: order.neutral });
    }
    // Historical outcomes are loaded only after all candidate orders are fixed.
    const outcomes = await load(index + '.outcomes.json');
    for (const c of controlled) outcomes[c.fields.sourceId] = c.outcome;
    for (const [id, key] of pairs) {
      const outcome = outcomes[key];
      if (outcome.savedInd || outcome.negativeInd || outcome.positiveInd || outcome.openedOriginalCount || outcome.attentionBucket >= 3) {
        pending.set(id, { ...outcome });
      }
    }
    await reveal(userId, pending, end);
    const calibration = await calibrateIslandsFromBehaviorForUser(userId, { generateLabels: false });
    if (!index) {
      initial = await snapshot(userId, sources, 'Historical saves', [], calibration.persistenceSummary);
      checks['Initial active Islands'] = initial.metrics.Islands;
      continue;
    }
    const phase = await snapshot(userId, sources, 'Batch ' + index, cases, calibration.persistenceSummary);
    const current = phase.articles.filter(a => order.ranks.has(a.sourceId));
    for (const a of current) {
      Object.assign(a, order.ranks.get(a.sourceId));
      if (a.sourceId.startsWith('db-')) a.outcome = availableBehavior(outcomes[a.sourceId], windows.at(-1).end);
      if (targets.has(a.sourceId)) {
        const { expectedInterest, scenario } = controlsById.get(a.sourceId);
        a.expected = expectedInterest;
        const diagnostics = order.diagnostics.get(a.sourceId);
        assert.equal(diagnostics.seedSelf, false);
        probes.push({ ...a, scenario, diagnostics });
      }
    }
    orders.push(order.affinity);
    targetsByBatch.push(...current.filter(a => a.expected || a.outcome?.attentionBucket >= 3));
    Object.assign(phase.metrics, extendedMetrics(current), {
      Arrivals: ids.length, 'Positive interest': current.filter(a => a.interestScore > 0).length,
      'Negative interest': current.filter(a => a.interestScore < 0).length,
      'Neutral interest': current.filter(a => a.interestScore === 0).length,
      'New Events': eventResult.newEventsCreatedCount, 'Joined existing Events': eventResult.linkedToExistingEventCount, 'Finite scores': order.ranks.size,
      'Without vectors': arrivals.filter(a => !a.articleVector).length, milliseconds: performance.now() - timer });
    phases.push(phase);
    console.log('Completed', phase.name, phase.metrics.Events, phase.metrics.Islands);
  }
  assert.equal(sources.size, inputs.history + 10000);
  // Inspect transfer to untouched siblings after feedback without giving self-matches credit.
  const untouched = probes.filter(p => !controlsById.get(p.sourceId).feedbackAfterScoring);
  const bySource = new Map([...sources].map(([id, sourceId]) => [sourceId, id]));
  const rows = await Article.findAll({ where: { userId, id: untouched.map(a => bySource.get(a.sourceId)) } });
  const { results } = await explainArticleInterests(userId, rows);
  const held = benchmarkProbes(probes);
  for (const p of held.probes) {
    const evaluated = results.get(String(bySource.get(p.sourceId)));
    if (!evaluated) continue;
    assert.equal(evaluated.seedSelf, false);
    p.laterInterest = evaluated.score;
  }
  assert.equal(rows.length, 148);
  held.metrics['Untouched probes rescored after Batch 10'] = rows.length;
  held.metrics['Untouched probes gaining interest'] = held.probes.filter(p => p.laterInterest > p.interestScore).length;
  held.metrics['Untouched probes losing interest'] = held.probes.filter(p => p.laterInterest < p.interestScore).length;
  return { inputs, settings: { ...semanticSettings, DUPLICATE_SIMILARITY_THRESHOLD }, initial, phases, ranking, held, checks,
    affinity: fixtureAffinityReport(orders, targetsByBatch), totalMilliseconds: performance.now() - started };
}
