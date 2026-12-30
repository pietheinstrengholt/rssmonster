import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import db from '../../models/index.js';
import { resolveSemanticVectorFixturePath } from '../../utils/semanticVectorFixtures.js';
import { runIncrementalEventsForUser } from '../../services/reconcile/semanticPipelineScopes.js';
import { buildIslandProfilesForUser } from '../../services/islands/runIslandCalibration.js';
import { persistInterestIslandProfiles } from '../../services/islands/islandPersistence.js';
import { embeddingSimilarity } from '../../services/vectors/embeddingModel.js';
import { DEFAULT_ARTICLE_AFFINITY_THRESHOLD } from '../../services/islands/islandVectorUtils.js';
import { loadIslandEvidence } from '../../services/islands/islandInterestConfidence.js';
import { explainArticleInterests } from '../../services/score/scoreArticlesFromIslands.js';
import { insert, reveal } from './extendedReplay.js';
import { openDataset } from './extendedFixtures.js';
import { historySessions, labelsFor } from './historyBenchmark.js';
import { semanticSettings } from './semanticSettings.js';

const hash = data => createHash('sha256').update(data).digest('hex');

export async function installReplayTaxonomy(manifest, version) {
  const data = await readFile(await resolveSemanticVectorFixturePath('island-taxonomy'));
  const taxonomy = JSON.parse(data);
  const inputs = { version, digest: hash(JSON.stringify(manifest)), taxonomy: hash(data),
    model: taxonomy.embeddingModel, dimensions: taxonomy.taxonomy[0].vector.length };
  await db.IslandTaxonomy.bulkCreate(taxonomy.taxonomy.map(({ identity, categoryName, displayName, description, vector }) =>
    ({ identity, categoryName, displayName, description, vector, status: 'active', embedding_model: inputs.model })),
  { updateOnDuplicate: ['vector', 'embedding_model'] });
  return inputs;
}

export async function replayHistory(dataset, minutes, setClock) {
  assert([15, 30, 60].includes(minutes));
  const { manifest, load } = await openDataset(dataset, 'history-1');
  const inputs = { ...await installReplayTaxonomy(manifest, 'history-1'), minutes };
  const outcomes = {};
  for (const i of manifest.counts.keys()) Object.assign(outcomes, await load(i + '.outcomes.json'));
  const all = Object.values(outcomes);
  assert.equal(all.length, manifest.population.eligible);
  const population = { ...manifest.population, exposed: all.filter(o => o.firstSeen).length,
    undatedDeep: all.filter(o => o.firstSeen && o.attentionBucket >= 3 && !o.lastMeaningfulReadAt).length,
    withoutVector: 0, arrivals: 0, events: 0 };
  const { id: userId } = await db.User.create({ username: 'history-replay' });
  const feeds = new Map(), pending = new Map(), ids = new Map();
  let chunk = [], index = 0;
  async function advance(at) {
    let start;
    while (true) {
      if (!chunk.length && index < manifest.counts.length) chunk = await load(index++ + '.articles.json');
      if (!chunk.length || chunk[0].createdAt > at) break;
      const end = chunk.findIndex(a => a.createdAt > at);
      const arrivals = chunk.splice(0, end < 0 ? chunk.length : end);
      start ??= arrivals[0].createdAt;
      population.withoutVector += arrivals.filter(a => !a.articleVector).length;
      for (const [id, key] of await insert(userId, feeds, arrivals, inputs, false)) {
        ids.set(key, id);
        const o = outcomes[key];
        if (o.savedInd || o.positiveInd || o.negativeInd || o.openedOriginalCount || o.attentionBucket >= 3) {
          pending.set(id, { ...o });
        }
      }
      population.arrivals += arrivals.length;
    }
    if (start) {
      const result = await runIncrementalEventsForUser(userId, { createdAtFrom: new Date(start) });
      assert.equal(result.articleCount, population.arrivals - population.processed);
      population.processed = population.arrivals;
      population.events += result.newEventsCreatedCount;
    }
  }

  population.processed = 0;
  const sessions = [], profiles = [];
  let context;
  for (const { at, ids: keys } of historySessions(outcomes, minutes)) {
    setClock(new Date(at));
    await advance(at);
    const day = at.slice(0, 10);
    if (profiles.at(-1)?.day !== day) {
      // A Saved Article can predate its first recorded exposure. Never train on a future candidate.
      const prior = [...pending].filter(([, o]) => !o.firstSeen || o.firstSeen < at);
      await reveal(userId, prior, Date.parse(at) - 1);
      const options = { generateLabels: false };
      await db.sequelize.transaction(async transaction => {
        const islands = await buildIslandProfilesForUser(userId, { ...options, transaction });
        await persistInterestIslandProfiles(userId, islands, transaction, options);
      });
      context = await loadIslandEvidence(userId);
      profiles.push({ day, at, arrivals: population.arrivals, islands: context.islands.length, events: population.events });
      console.log(day, population.arrivals, context.islands.length);
    }
    const fields = {
      attributes: ['id', 'title', 'description', 'publishedAt', 'qualityScore', 'toneScore', 'advertisementScore',
        'hotInd', 'articleVector', 'embedding_model', 'eventId', 'savedInd', 'attentionBucket', 'openedOriginalCount', 'positiveInd', 'negativeInd'],
      include: [{ model: db.Event, as: 'event', attributes: ['articleCount', 'sourceCount'], required: false }] };
    const rows = await db.Article.findAll({ ...fields, where: { userId, id: keys.map(k => ids.get(k)) } });
    const { results } = await explainArticleInterests(userId, rows, { context });
    const byId = new Map(rows.map(a => [a.id, a]));
    const feature = (key, a, result) => {
      const o = outcomes[key];
      assert(!result.seedSelf && Number.isFinite(result.score) && Number.isFinite(result.semanticAffinityScore));
      return { id: Number(key.slice(3)), feedId: o.feedId, title: a.title, publishedAt: a.publishedAt,
        qualityScore: a.qualityScore, toneScore: a.toneScore, advertisementScore: a.advertisementScore,
        eventId: a.eventId, event: a.event, hotInd: a.hotInd, hasRuleTag: Boolean(o.ruleAt && o.ruleAt <= at),
        interestScore: result.score, semanticAffinityScore: result.semanticAffinityScore,
        zeroReason: result.diagnostics.zeroReason, recentAffinityWon: result.diagnostics.recentAffinityWon,
        affinitySupport: result.diagnostics.affinitySupport, labels: labelsFor(o), highAttention: o.attentionBucket === 4, deepAt: o.lastMeaningfulReadAt };
    };
    const articles = keys.map(key => feature(key, byId.get(ids.get(key)), results.get(String(ids.get(key)))));
    // Keep comparisons out of ranking inputs. Only the local report needs peer IDs.
    const related = [];
    if (articles.length >= 10) {
      const alternatives = articles.filter(a => !a.labels.length);
      const source = a => byId.get(ids.get('db-' + a.id));
      for (const article of articles.filter(a => a.labels.includes('deep'))) {
        const a = source(article);
        const peers = alternatives.filter(other => {
          const b = source(other);
          return embeddingSimilarity(a.articleVector, b.articleVector, a.embedding_model, b.embedding_model,
            { parseStrings: true, coerceNumbers: true }) >= DEFAULT_ARTICLE_AFFINITY_THRESHOLD;
        });
        if (peers.length) related.push({ id: article.id, alternatives: peers.map(b => b.id) });
      }
    }
    sessions.push({ at, articles, related });
  }
  const last = all.at(-1).createdAt;
  if (last > sessions.at(-1).at) {
    setClock(new Date(last));
    await advance(last);
  }
  return { inputs, population, profiles, sessions, settings: semanticSettings };
}
