import { rememberArticleVector, vectorProjection, vectorVersions } from '../articles/articleVectorCache.js';
import db from '../../models/index.js';
import { prepareArticleEventRemoval } from '../events/eventReconciliation.js';
import { Op } from 'sequelize';
import { RECENCY_WINDOW_DAYS } from '../config/semanticConfig.js';
import { embeddingSimilarity, hasEmbeddingModel } from '../vectors/embeddingModel.js';

// Provides the shared dependencies used by this service.
const { Article, sequelize } = db;

// Defines the duplicate article status enforced by this service.
export const DUPLICATE_ARTICLE_STATUS = 'duplicate';
// Defines the duplicate similarity threshold enforced by this service.
export const DUPLICATE_SIMILARITY_THRESHOLD = Number.parseFloat(
  process.env.DUPLICATE_SIMILARITY_THRESHOLD || '0.99'
);

// Selects unfiltered Articles without a duplicate pointer; callers add ownership and other eligibility rules.
export function unfilteredCanonicalArticleWhere() {
  return {
    duplicateOfArticleId: { [Op.is]: null },
    filteredInd: false
  };
}

// This function builds a publishedAt-date candidate window around one article.
function duplicateCandidateWindow(article) {
  // Selects the center based on whether published at is available.
  const center = article?.publishedAt ? new Date(article.publishedAt) : new Date();
  // Resolves the window ms that governs performing duplicate candidate window.
  const windowMs = RECENCY_WINDOW_DAYS * 24 * 60 * 60 * 1000;

  return {
    [Op.between]: [
      new Date(center.getTime() - windowMs),
      new Date(center.getTime() + windowMs)
    ]
  };
}

const DUPLICATE_BATCH_SIZE = 32;

function canCompare(article) {
  return article?.id && hasEmbeddingModel(article.embedding_model) &&
    Array.isArray(article.articleVector) && article.articleVector.length > 0;
}

// Fetch each overlapping vector once. Earlier rows in this batch may become
// duplicates, so reserve enough candidates to refill each ordered window.
async function loadDuplicateCandidates(articles, limit, cache) {
  const targets = articles.filter(canCompare).map(article => {
    const [start, end] = duplicateCandidateWindow(article)[Op.between];
    return { id: article.id, model: article.embedding_model, start_at: start, end_at: end };
  });
  const byArticle = new Map(targets.map(({ id }) => [id, []]));
  if (!targets.length) return byArticle;

  const candidates = await sequelize.query(`
    SELECT a.id, a.xmin, a.ctid, ${vectorProjection('a.')} AS "articleVector", a.embedding_model, matches.targets
    FROM (
      SELECT candidate.id, array_agg(t.id) AS targets
      FROM jsonb_to_recordset($targets::jsonb)
        AS t(id integer, model text, start_at timestamptz, end_at timestamptz)
      CROSS JOIN LATERAL (
        SELECT id FROM articles
        WHERE "userId" = $userId AND embedding_model = t.model AND id < t.id
          AND "duplicateOfArticleId" IS NULL AND "filteredInd" = false
          AND "articleVector" IS NOT NULL AND "publishedAt" BETWEEN t.start_at AND t.end_at
        ORDER BY "publishedAt" DESC, id DESC
        LIMIT $candidateLimit
      ) candidate
      GROUP BY candidate.id
    ) matches JOIN articles a ON a.id = matches.id
    ORDER BY a."publishedAt" DESC, a.id DESC
  `, {
    model: Article,
    bind: {
      versions: vectorVersions(cache),
      targets: JSON.stringify(targets),
      userId: articles[0].userId,
      candidateLimit: limit + targets.length - 1
    }
  });
  for (const candidate of candidates) {
    rememberArticleVector(cache, candidate);
    for (const id of candidate.get('targets')) byArticle.get(id).push(candidate);
  }
  return byArticle;
}

// This function finds the strongest canonical article matching a candidate duplicate.
export async function findCanonicalDuplicateForArticle(article, options = {}) {
  if (!canCompare(article)) return null;
  const candidates = await Article.findAll({
    where: {
      userId: article.userId,
      embedding_model: article.embedding_model,
      id: { [Op.lt]: article.id },
      ...unfilteredCanonicalArticleWhere(),
      articleVector: { [Op.ne]: null },
      publishedAt: duplicateCandidateWindow(article)
    },
    attributes: ['id', 'articleVector', 'embedding_model'],
    order: [['publishedAt', 'DESC'], ['id', 'DESC']],
    limit: options.limit || 300
  });
  return strongestDuplicate(article, candidates, options);
}

function strongestDuplicate(article, candidates, options) {
  const threshold = options.threshold ?? DUPLICATE_SIMILARITY_THRESHOLD;
  let best = null;

  // Processes each candidates entry in turn.
  for (const candidate of candidates) {
    // Derives the similarity through cosine similarity while finding canonical duplicate for article.
    const similarity = embeddingSimilarity(article.articleVector, candidate.articleVector, article.embedding_model, candidate.embedding_model, {
      parseStrings: true,
      coerceNumbers: true
    });

    // Skips the current entry when similarity is below threshold.
    if (!Number.isFinite(similarity) || similarity < threshold) continue;
    // Handles the case where best is unavailable or similarity exceeds best similarity.
    if (!best || similarity > best.similarity) {
      best = { article: candidate, similarity };
    }
  }

  return best;
}

// This function resolves a canonical article instance for duplicate counter updates.
async function resolveCanonicalArticle(canonicalArticleOrId, options = {}) {
  // Returns early when canonical article or id is available and canonical article or id is function.
  if (canonicalArticleOrId && typeof canonicalArticleOrId.increment === 'function') {
    return canonicalArticleOrId;
  }

  return Article.findByPk(canonicalArticleOrId, {
    attributes: ['id', 'duplicateCount'],
    transaction: options.transaction
  });
}

// This function marks one article as a duplicate of its canonical article.
export async function markArticleAsDuplicate(article, canonicalArticleOrId, options = {}) {
  // Selects the write options based on whether options transaction is available.
  const writeOptions = {
    ...(options.transaction ? { transaction: options.transaction } : {})
  };
  // Selects the canonical article id based on whether canonical article or id is object.
  const canonicalArticleId = typeof canonicalArticleOrId === 'object'
    ? canonicalArticleOrId?.id
    : canonicalArticleOrId;

  // Returns no result when id is unavailable or canonical article id is unavailable or number is number.
  if (!article?.id || !canonicalArticleId || Number(article.id) === Number(canonicalArticleId)) {
    return null;
  }

  // Returns early when number is number and article status is duplicate article status.
  if (
    Number(article.duplicateOfArticleId) === Number(canonicalArticleId) &&
    article.status === DUPLICATE_ARTICLE_STATUS
  ) {
    return article;
  }

  if (!options.transaction) return sequelize.transaction(transaction =>
    markArticleAsDuplicate(article, canonicalArticleOrId, { ...options, transaction }));

  // Resolves the canonical article while performing mark article as duplicate.
  const canonicalArticle = await resolveCanonicalArticle(canonicalArticleOrId, writeOptions);
  // Returns no result when canonical article is unavailable.
  if (!canonicalArticle) return null;

  if (article.userId != null) await prepareArticleEventRemoval(article.userId, { id: article.id }, options.transaction);

  // Builds the payload assembled while performing mark article as duplicate.
  const payload = {
    duplicateOfArticleId: canonicalArticleId,
    status: DUPLICATE_ARTICLE_STATUS,
    eventId: null,
    interestScore: 0,
    semanticAffinityScore: null
  };

  // Handles the case where article is function.
  if (typeof article.update === 'function') {
    await article.update(payload, writeOptions);
    await canonicalArticle.increment('duplicateCount', {
      by: 1,
      transaction: writeOptions.transaction
    });
    return article;
  }

  await Article.update(payload, {
    where: { id: article.id },
    ...writeOptions
  });
  await canonicalArticle.increment('duplicateCount', {
    by: 1,
    transaction: writeOptions.transaction
  });

  return { ...article, ...payload };
}

// This function detects and marks duplicate articles for one user after vectors exist.
export async function markDuplicateArticlesForUser(userId, options = {}) {
  // Builds the where assembled while performing mark duplicate articles for user.
  const where = {
    userId,
    ...unfilteredCanonicalArticleWhere(),
    filteredInd: false,
    articleVector: { [Op.ne]: null }
  };

  if (options.afterId) {
    where.id = { [Op.gt]: options.afterId };
  }

  // Handles the case where options created at from is available.
  if (options.createdAtFrom) {
    where.createdAt = { [Op.gte]: options.createdAtFrom };
  }

  const cache = options.vectorCache || new Map();
  // Loads the articles needed while performing mark duplicate articles for user.
  const articles = await Article.findAll({
    where,
    ...(cache.size ? { bind: { versions: vectorVersions(cache) } } : {}),
    attributes: [
      'id',
      'userId',
      'publishedAt',
      'xmin', 'ctid',
      cache.size ? [sequelize.literal(vectorProjection()), 'articleVector'] : 'articleVector',
      'embedding_model',
      'duplicateOfArticleId',
      'status'
    ],
    order: [['id', 'ASC']],
    limit: options.limit || 1000
  });

  for (const article of articles) rememberArticleVector(cache, article);

  let duplicateCount = 0;
  // Collects the duplicates while performing mark duplicate articles for user.
  const duplicates = [];

  const limit = options.limit || 300;
  for (let offset = 0; offset < articles.length; offset += DUPLICATE_BATCH_SIZE) {
    const batch = articles.slice(offset, offset + DUPLICATE_BATCH_SIZE);
    const candidates = await loadDuplicateCandidates(batch, limit, cache);
    const removed = new Set();
    for (const article of batch) {
      const eligible = candidates.get(article.id)?.filter(row => !removed.has(row.id));
      if (!eligible?.length) continue;
      const match = strongestDuplicate(article, eligible.slice(0, limit), options);
      if (!match) continue;

      await markArticleAsDuplicate(article, match.article, options);
      removed.add(article.id);
      duplicateCount++;
      duplicates.push({
        articleId: article.id,
        duplicateOfArticleId: match.article.id,
        similarity: Number(match.similarity.toFixed(6))
      });
    }
  }

  return {
    userId,
    scannedCount: articles.length,
    duplicateCount,
    duplicates,
    lastArticleId: articles.at(-1)?.id ?? null
  };
}

// This function repairs cached duplicate counters from duplicateOfArticleId source-of-truth links.
export async function repairDuplicateCounts(options = {}) {
  const { transaction = null } = options;
  // Performs the query operation while performing repair duplicate counts.
  const [result, metadata] = await sequelize.query(
    `
    UPDATE articles a
    SET "duplicateCount" = (
      SELECT COUNT(*) FROM articles d WHERE d."duplicateOfArticleId" = a.id
    )
    WHERE a."duplicateOfArticleId" IS NULL
    `,
    {
      type: db.Sequelize.QueryTypes.UPDATE,
      transaction
    }
  );

  // Tracks row count source for the processing summary.
  const rowCountSource = metadata || result;
  return Number(
    rowCountSource?.affectedRows ??
    rowCountSource?.changedRows ??
    rowCountSource?.rowCount ??
    rowCountSource ??
    0
  );
}
