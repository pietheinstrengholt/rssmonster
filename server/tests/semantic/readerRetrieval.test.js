import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import db from '../../models/index.js';
import { getArticleRecommendations } from '../../services/recommendations/articleRecommendations.js';
import { embeddingSimilarity } from '../../services/vectors/embeddingModel.js';
import { resolveSemanticVectorFixturePath } from '../../utils/semanticVectorFixtures.js';
import { loadSemanticBatch } from '../helpers/semanticBatchFixtures.js';
import { buildVectorMap, insertMissingFixtureArticles } from '../helpers/semanticRegressionIncremental.js';

// The two-batch trace does not call Reader recommendations.
const { User, Article, sequelize } = db;
const elapsed = async run => {
  const start = performance.now();
  const result = await run();
  return { ms: performance.now() - start, result };
};
const p95 = times => times.sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1];

// This fixed corpus has a single model and one owner, without Event assignments.
const databaseScores = (source, transaction) => sequelize.query(`
  WITH recent AS MATERIALIZED (
    SELECT a.id, a."publishedAt", v.embedding
    FROM articles a
    JOIN reader_vectors v ON v.id = a.id
    WHERE a."userId" = $1 AND a.id <> $2 AND NOT a."filteredInd"
      AND a."duplicateOfArticleId" IS NULL AND a.embedding_model = $3
      AND cardinality(v.embedding) = cardinality($4::float8[])
    ORDER BY a."publishedAt" DESC, a.id DESC LIMIT 600
  )
  SELECT r.id, coalesce(score.similarity, 0) AS similarity
  FROM recent r CROSS JOIN LATERAL (
    SELECT sum(x*y) / nullif(sqrt(sum(x*x)) * sqrt(sum(y*y)), 0) AS similarity
    FROM unnest(r.embedding, $4::float8[]) AS pairs(x,y)
  ) score
  ORDER BY similarity DESC, r."publishedAt" DESC, r.id DESC
`, {
  type: 'SELECT', transaction,
  bind: [source.userId, source.id, source.embedding_model, source.articleVector]
});

it('compares bounded Reader recommendations with exact PostgreSQL cosine', async () => {
  const { id: userId } = await User.create({ username: 'reader-retrieval' });
  const fixture = await loadSemanticBatch(1);
  const vectors = JSON.parse(await readFile(await resolveSemanticVectorFixturePath('semantic-regression-batch001'), 'utf8'));
  const ingestion = await elapsed(() => insertMissingFixtureArticles(userId, fixture, buildVectorMap(vectors),
    'https://fixtures.rssmonster.test/batch', { preservePublishedAt: true }));
  expect(ingestion.result).toBe(1000);
  const corpus = await Article.findAll({
    where: { userId }, raw: true, order: [['publishedAt', 'DESC'], ['id', 'DESC']],
    attributes: ['userId', 'id', 'embedding_model', 'articleVector']
  });
  const clientTimes = [], databaseTimes = [];
  let candidates = 0, selected = 0;
  await sequelize.transaction(async transaction => {
    const rebuild = await elapsed(() => sequelize.query(`CREATE TEMP TABLE reader_vectors ON COMMIT DROP AS
      SELECT id, ARRAY(SELECT jsonb_array_elements_text("articleVector")::float8) AS embedding
      FROM articles WHERE "userId" = $1`, { transaction, bind: [userId] }));
    await sequelize.query('ANALYZE reader_vectors', { transaction });
    const [storage] = await sequelize.query(`SELECT pg_total_relation_size('reader_vectors') AS bytes,
      pg_indexes_size('reader_vectors') AS "indexBytes"`, { transaction, type: 'SELECT' });
    const memory = process.memoryUsage().rss;
    for (let i = 0; i < 20; i++) {
      const source = corpus[i * 49];
      const reference = corpus.filter(row => row.id !== source.id).slice(0, 600).map(row => ({
        id: row.id, similarity: embeddingSimilarity(source.articleVector, row.articleVector,
          source.embedding_model, row.embedding_model)
      })).sort((a, b) => b.similarity - a.similarity);
      const project = rows => rows.filter(row => row.similarity >= 0.64).slice(0, 4)
        .map(row => [row.id, Number(row.similarity.toFixed(4))]);
      const client = await elapsed(() => getArticleRecommendations({
        userId, articleId: source.id, minSimilarity: 0.64, maxCandidates: 600
      }));
      const database = await elapsed(() => databaseScores(source, transaction));
      clientTimes.push(client.ms);
      databaseTimes.push(database.ms);
      expect(client.result.diagnostics.candidateCount).toBe(reference.length);
      expect(client.result.diagnostics.scoredCandidateCount).toBe(reference.length);
      expect(client.result.articles.map(row => [row.id, row.recommendationSimilarity])).toEqual(project(reference));
      expect(database.result.map(row => row.id)).toEqual(reference.map(row => row.id));
      expect(database.result.map(row => row.similarity >= 0.64)).toEqual(reference.map(row => row.similarity >= 0.64));
      expect(project(database.result)).toEqual(project(reference));
      candidates += reference.length;
      selected += client.result.articles.length;
    }
    console.log('Reader retrieval', { model: vectors.embeddingModel, dimensions: vectors.embeddingDimensions,
      candidates, selected, clientP95: p95(clientTimes), databaseP95: p95(databaseTimes),
      ingestionMs: ingestion.ms, rebuildMs: rebuild.ms, ...storage, rssBefore: memory, rssAfter: process.memoryUsage().rss });
  });
}, 120000);
