import { expect, it, vi } from 'vitest';
import { writeFile } from 'node:fs/promises';
import db from '../../models/index.js';
import { DEFAULT_ARTICLE_AFFINITY_THRESHOLD } from '../../services/islands/islandVectorUtils.js';
import { embeddingSimilarity } from '../../services/vectors/embeddingModel.js';
import { loadIslandEvidence, evaluateArticleInterest } from '../../services/islands/islandInterestConfidence.js';
import { persistIslandProfilesForUser } from '../../services/islands/runIslandCalibration.js';
import { resolveIslandArticleScoreThreshold } from '../../services/score/scoreArticlesFromIslands.js';
import { computeRecommended } from '../../services/recommendations/recommendedScore.js';
import { openDataset } from '../helpers/extendedFixtures.js';
import { insert } from '../helpers/extendedReplay.js';
import { installReplayTaxonomy } from '../helpers/historyReplay.js';
import { savedFolds, savedReport } from '../helpers/savedBenchmark.js';

const { SAVED_RUN, SAVED_DATASET } = process.env;
const day = 86400000;

it.skipIf(!SAVED_RUN)('predicts future saves before revealing each month of feedback', async () => {
  expect(SAVED_RUN).toMatch(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/);
  const { manifest, load } = await openDataset(SAVED_DATASET, 'history-1');
  const inputs = await installReplayTaxonomy(manifest, 'saved-1');
  const articles = [];
  for (const i of manifest.counts.keys()) {
    const outcomes = await load(i + '.outcomes.json');
    for (const a of await load(i + '.articles.json')) {
      const { savedInd, savedAt, feedId } = outcomes[a.sourceId];
      if (savedInd) expect(savedAt && a.articleVector).toBeTruthy();
      if (a.articleVector) articles.push({ sourceId: a.sourceId, title: a.title, publishedAt: a.publishedAt, savedAt, savedInd, feedId });
    }
  }
  const folds = savedFolds(articles);
  const needed = new Set(folds.flatMap(f => f.probes.flatMap(p => [p.target, ...p.controls].map(a => a.sourceId))));
  const rows = new Map();
  for (const i of manifest.counts.keys()) {
    for (const a of await load(i + '.articles.json')) if (needed.has(a.sourceId)) rows.set(a.sourceId, a);
  }
  const { id } = await db.User.create({ username: 'saved-replay' });
  const feeds = new Map(), prior = [], cases = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    for (const { month, probes, priorCount } of folds) {
      vi.setSystemTime(new Date(month + '-01T00:00:00Z'));
      expect(prior).toHaveLength(priorCount);
      await persistIslandProfilesForUser(id, null, { generateLabels: false });
      const context = await loadIslandEvidence(id);
      const score = item => {
        // Candidates never receive outcome flags. Equal non-personal inputs isolate preference.
        const article = rows.get(item.sourceId);
        const result = evaluateArticleInterest(article, context, resolveIslandArticleScoreThreshold());
        const interest = result.score, affinity = result.semanticAffinityScore;
        return { id: item.sourceId, interest, affinity, score: computeRecommended({ interestScore: interest, semanticAffinityScore: affinity }) };
      };
      for (const { target, controls } of probes) {
        const a = rows.get(target.sourceId);
        const related = prior.filter(b => embeddingSimilarity(a.articleVector, b.articleVector, a.embedding_model, b.embedding_model)
          >= DEFAULT_ARTICLE_AFFINITY_THRESHOLD);
        const ages = related.map(b => (Date.now() - Date.parse(b.savedAt)) / day);
        cases.push({ ...score(target), month, priorCount, title: a.title,
          returning: ages.some(age => age >= 365) && !ages.some(age => age <= 90),
          controls: controls.map(c => ({ ...score(c), sameFeed: c.feedId === target.feedId })) });
      }
      const learned = probes.map(({ target }) => ({ ...rows.get(target.sourceId),
        createdAt: target.savedAt, savedAt: target.savedAt, savedInd: 1 }));
      await insert(id, feeds, learned, inputs, true);
      prior.push(...learned);
    }
    expect(cases).toHaveLength(articles.filter(a => a.savedInd).length);
    const file = new URL('../.semantic-regression/benchmarks/' + SAVED_RUN + '/saved-results.json', import.meta.url);
    await writeFile(file, JSON.stringify(savedReport(inputs, cases)), { flag: 'wx', mode: 0o600 });
  } finally {
    vi.useRealTimers();
  }
}, 3600000);
