import db from '../../models/index.js';
import { MAX_CACHED_ARTICLE_VECTORS, rememberArticleVector } from './articleVectorCache.js';
import { getInferenceEnvironment } from '../inference/runtimeConfiguration.js';
import { isInferenceConfigured } from '../inference/configuration.js';
// services/articles/embedArticle.js
import { embedTexts, getEmbeddingInfo } from '../embeddings/embeddingService.js';
import { LEGACY_EMBEDDING_MODEL } from '../embeddings/legacyEmbeddingMetadata.js';
import { shouldSkipArticleEmbeddings } from '../../config/intelligentFeatures.js';
import { recordProcessingFailure } from '../observability/processingFailures.js';
import { getSafeInferenceErrorMessage } from '../ai/errors.js';

/**
 * Core article embedding utility.
 *
 * Responsibilities:
 * 1) Build embedding input text from article fields.
 * 2) Request vectors from the embedding provider.
 * 3) Optionally persist `articleVector` + `embedding_model` on the Article row.
 *
 * This is the single source of truth for article-vector creation and storage.
 */

// Compatibility metadata for historical vectors; new embeddings use the model returned by inference.
export const EMBEDDING_MODEL = LEGACY_EMBEDDING_MODEL;

// Defines the min event length enforced by this service.
const MIN_EVENT_LENGTH = 60;
// Defines the max embedding input tokens enforced by this service.
const MAX_EMBEDDING_INPUT_TOKENS = 512;
const INFERENCE_REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
let lastLoggedCircuitOpenedAt;

const getSafeInferenceRequestId = error => (
  typeof error?.requestId === 'string' && INFERENCE_REQUEST_ID_PATTERN.test(error.requestId)
    ? error.requestId
    : null
);

const shouldLogEmbeddingFailure = error => {
  if (error?.code !== 'INFERENCE_CIRCUIT_OPEN' || error.openedAt === undefined) return true;
  if (error.openedAt === lastLoggedCircuitOpenedAt) return false;
  lastLoggedCircuitOpenedAt = error.openedAt;
  return true;
};

// Strip only explicit editorial prefixes. A pipe/dash elsewhere may introduce
// meaningful headline text; without source metadata it is not a publisher suffix.
function normalizeTitle(title = '') {
  return title
    .trim()
    .replace(/^(?:(?:breaking|update|live|exclusive|video|explainer)\s*(?:[:|–—]|\s-\s)\s*)+(?=\S)/i, '')
    .trim();
}

// This function detects content that still looks like raw HTML.
function isLikelyHtml(text = '') {
  return /<\/?(div|img|video|figure|span|a)[\s>]/i.test(text);
}

// This function removes URLs, boilerplate calls to action, and excess whitespace.
function cleanText(text = '') {
  return text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\b(read more|continue reading|sign up|subscribe|advertisement)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// This function extracts usable plain-text paragraphs from article body text.
function extractParagraphs(text = '') {
  // Maps source values into the result produced while extracting paragraphs.
  return text
    .split(/\n{2,}/)
    .map(p => cleanText(p))
    .filter(p => p.length >= 40);
}

// This function normalizes text for duplicate sentence comparisons.
function normalizeComparableText(text = '') {
  return cleanText(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// This function splits cleaned article text into sentence-sized embedding units.
function splitSentences(text = '') {
  // Normalizes the cleaned before performing split sentences.
  const cleaned = cleanText(text);
  // Returns an empty result when cleaned is unavailable.
  if (!cleaned) return [];

  // Maps source values into the result produced while performing split sentences.
  return cleaned.split(/(?<=[.!?])\s+/).map(sentence => sentence.trim()).filter(Boolean);
}

// This function detects exact and near-identical embedding text units.
function isEffectivelyDuplicate(candidate, acceptedTexts) {
  // Normalizes the candidate before checking effectively duplicate.
  const normalizedCandidate = normalizeComparableText(candidate);
  // Returns early when normalized candidate is unavailable.
  if (!normalizedCandidate) return true;

  // Tracks distinct candidate tokens while checking effectively duplicate.
  const candidateTokens = new Set(normalizedCandidate.split(' '));

  // Checks candidate values while checking effectively duplicate.
  return acceptedTexts.some(existing => {
    // Normalizes the existing before checking effectively duplicate.
    const normalizedExisting = normalizeComparableText(existing);
    // Returns early when normalized candidate is normalized existing.
    if (normalizedCandidate === normalizedExisting) return true;

    // Tracks distinct existing tokens while checking effectively duplicate.
    const existingTokens = new Set(normalizedExisting.split(' '));
    // Tracks distinct union while checking effectively duplicate.
    const union = new Set([...candidateTokens, ...existingTokens]);
    // Returns early when union size is unavailable.
    if (!union.size) return true;

    let intersection = 0;
    // Processes each candidate tokens entry in turn.
    for (const token of candidateTokens) {
      // Handles the case where existing tokens contains token.
      if (existingTokens.has(token)) intersection++;
    }

    return intersection / union.size >= 0.9;
  });
}

// This function keeps unique sentences and records them for later section comparisons.
function uniqueSentences(texts, acceptedTexts) {
  // Collects the unique while performing unique sentences.
  const unique = [];

  // Processes each texts entry in turn.
  for (const text of texts) {
    // Skips the current entry when text is effectively duplicate.
    if (isEffectivelyDuplicate(text, acceptedTexts)) continue;
    unique.push(text);
    acceptedTexts.push(text);
  }

  return unique;
}

// This function builds structured event text from unique title, summary, and body evidence.
function extractEventText({ title, description, contentText }) {
  // Collects the sections while extracting event text.
  const sections = [];
  // Collects the accepted texts while extracting event text.
  const acceptedTexts = [];

  // Normalizes the t before extracting event text.
  const t = normalizeTitle(title);
  // Handles the case where t is available.
  if (t) {
    sections.push(`Title: ${t}`);
    acceptedTexts.push(t);
  }

  // Handles the case where description is available and description is not likely html.
  if (description && !isLikelyHtml(description)) {
    // Derives the summary sentences through unique sentences while extracting event text.
    const summarySentences = uniqueSentences(splitSentences(description), acceptedTexts);
    // Handles the case where summary sentences is non-empty.
    if (summarySentences.length) {
      sections.push(`Summary: ${summarySentences.join(' ')}`);
    }
  }

  // Handles the case where content text is available and content text is not likely html.
  if (contentText && !isLikelyHtml(contentText)) {
    // Collects the body paragraphs while extracting event text.
    const bodyParagraphs = [];

    // Processes each extract paragraphs entry in turn.
    for (const paragraph of extractParagraphs(contentText)) {
      // Derives the sentences through unique sentences while extracting event text.
      const sentences = uniqueSentences(splitSentences(paragraph), acceptedTexts);
      // Skips the current entry when sentences is empty.
      if (!sentences.length) continue;

      bodyParagraphs.push(sentences.join(' '));
      // Stops collecting values when body paragraphs count is 2.
      if (bodyParagraphs.length === 2) break;
    }

    // Handles the case where body paragraphs is non-empty.
    if (bodyParagraphs.length) {
      sections.push(`Body: ${bodyParagraphs.join(' ')}`);
    }
  }

  return sections.join('\n').trim();
}

// This function clips text to the embedding token budget using the local token estimate.
function clipToEmbeddingTokenLimit(text = '') {
  // Normalizes the normalized before performing clip to embedding token limit.
  const normalized = String(text || '').trim();
  // Returns early when normalized is unavailable.
  if (!normalized) return '';

  // Derives the tokens through split while performing clip to embedding token limit.
  const tokens = normalized.split(/\s+/);
  // Returns early when tokens count is at most max embedding input tokens.
  if (tokens.length <= MAX_EMBEDDING_INPUT_TOKENS) return normalized;

  return tokens.slice(0, MAX_EMBEDDING_INPUT_TOKENS).join(' ');
}

// This function exposes the event embedding text builder for tests and callers.
export function buildArticleEventEmbeddingText(articleOrInput = {}) {
  const title = articleOrInput?.title;
  // Derives the description required while building article event embedding text.
  const description = articleOrInput?.description || '';
  // Derives the content text required while building article event embedding text.
  const contentText = articleOrInput?.contentText || '';

  return clipToEmbeddingTokenLimit(extractEventText({ title, description, contentText }));
}

// This function checks whether event embedding input is long enough to be useful.
export function isArticleEventEmbeddingTextUsable(text = '') {
  return String(text || '').length >= MIN_EVENT_LENGTH;
}

// This function checks whether an article already has a stored vector.
function hasArticleVector(article) {
  return Array.isArray(article?.articleVector) && article.articleVector.length > 0;
}

// This function detects Sequelize article instances that can persist updates.
function isArticleInstance(record) {
  return Boolean(record && typeof record.update === 'function');
}

// This function embeds one article or input object and optionally persists the event vector.
export async function embedArticle(articleOrInput, options = {}) {
  if (shouldSkipArticleEmbeddings(await getInferenceEnvironment()) || !await isInferenceConfigured()) return null;

  const { allowShortEventText = false } = options;
  // Selects the article based on whether article or input is article instance.
  const article = isArticleInstance(articleOrInput) ? articleOrInput : null;

  // Returns early when article is available and has article vector succeeds.
  if (article && hasArticleVector(article)) {
    // Fast-path: skip provider call when vector already exists.
    return {
      eventVector: article.articleVector,
      embedding_model: article.embedding_model || null,
      reused: true
    };
  }

  // Builds the article event embedding text while performing embed article.
  const eventText = buildArticleEventEmbeddingText(articleOrInput);

  // Returns no result when event text is unavailable or allow short event text is unavailable and event text count is below min event length.
  if (!eventText || (!allowShortEventText && eventText.length < MIN_EVENT_LENGTH)) {
    return null;
  }

  return embedPrepared(articleOrInput, eventText, options);
}

async function embedPrepared(articleOrInput, eventText, options, response, index = 0) {
  const article = isArticleInstance(articleOrInput) ? articleOrInput : null;
  // `persist=true` means this function owns writing vectors to the Article row.
  const { persist = true } = options;
  try {
    const result = response ?? await embedTexts([eventText]);
    const eventVector = result.embeddings[response ? index : 0] || null;
    const embeddingModel = result.model;

    // Handles the case where article is available and persist is available and event vector is available.
    if (article && persist && eventVector) {
      // Keep persistence logic centralized in this module.
      const values = { articleVector: eventVector, embedding_model: embeddingModel };
      const cache = options.vectorCache;
      if (cache && cache.size < MAX_CACHED_ARTICLE_VECTORS) {
        // Capture the exact PostgreSQL tuple written, without re-reading the vector.
        await article.update(values, { returning: ['xmin', 'ctid'] });
        rememberArticleVector(cache, article);
      } else {
        await article.update(values);
      }

      article.articleVector = eventVector;
      article.embedding_model = embeddingModel;
    }

    return {
      eventVector,
      embedding_model: embeddingModel,
      reused: false
    };
  } catch (err) {
    const processingContext = options.processingContext || {};
    const inferenceRequestId = getSafeInferenceRequestId(err);
    const userId = article?.userId ?? articleOrInput?.userId;
    if (userId) {
      await recordProcessingFailure({
        ...processingContext,
        userId,
        stage: 'embedding',
        error: err,
        subjectType: article?.id ? 'article' : null,
        subjectId: article?.id ?? null,
        feedId: article?.feedId ?? articleOrInput?.feedId ?? null,
        articleId: article?.id ?? null,
        context: {
          embeddingModel: article?.embedding_model || null,
          persist,
          ...(inferenceRequestId ? { requestId: inferenceRequestId } : {})
        }
      });
    }
    if (shouldLogEmbeddingFailure(err)) {
      const requestContext = inferenceRequestId ? ` requestId=${inferenceRequestId}` : '';
      console.warn(
        '[EMBED] failed:',
        `${getSafeInferenceErrorMessage(err, { capability: 'embeddings' })}${requestContext}`
      );
    }
    return null;
  }
}

// A provider batch is bounded to eight rows. Match by ID rather than relying
// on RETURNING order, and retain the same tuple versions as singleton writes.
async function persistEmbeddingBatch(articles, batch, response, userId) {
  const values = batch.map(({ index }, position) => ({
    id: articles[index].id, vector: response.embeddings[position]
  }));
  const rows = await db.sequelize.query(`
    UPDATE articles AS a
    SET "articleVector" = input.vector, embedding_model = $model, "updatedAt" = $now
    FROM jsonb_to_recordset($values::jsonb) AS input(id integer, vector jsonb)
    WHERE a.id = input.id AND a."userId" = $userId AND a."articleVector" IS NULL
    RETURNING a.id, a.xmin, a.ctid
  `, {
    bind: { values: JSON.stringify(values), model: response.model, userId, now: new Date() },
    type: db.Sequelize.QueryTypes.SELECT
  });
  return new Map(rows.map(row => [row.id, row]));
}

// Only use independent batches when the inference service guarantees singleton semantics.
export async function embedArticleBatch(articles, options = {}) {
  const results = Array(articles.length).fill(null);
  const pending = [];
  for (const [index, article] of articles.entries()) {
    if (hasArticleVector(article)) {
      results[index] = await embedArticle(article, options);
      continue;
    }
    const text = buildArticleEventEmbeddingText(article);
    if (isArticleEventEmbeddingTextUsable(text)) pending.push({ index, text });
  }

  const info = pending.length > 1 ? await getEmbeddingInfo().catch(() => null) : null;
  const size = info?.supportsIndependentInputs && Number.isSafeInteger(info.maxBatchSize) && info.maxBatchSize > 0
    ? Math.min(info.maxBatchSize, 8) : 1;
  // Failed requests fall back to individual calls when their turn arrives.
  const requestBatch = batch => batch.length > 1
    ? embedTexts(batch.map(item => item.text), { independent: true }).catch(() => null)
    : null;

  let nextRequest;
  for (let offset = 0; offset < pending.length; offset += size) {
    const batch = pending.slice(offset, offset + size);
    const response = await (nextRequest ?? requestBatch(batch));
    nextRequest = null;
    let written;
    if (response && options.userId && options.persist !== false) {
      // Overlap one inference request with one write. Never run two writes
      // or two model requests concurrently, even during individual retries.
      nextRequest = requestBatch(pending.slice(offset + size, offset + 2 * size));

      // A failed statement is atomic. Retry rows independently using the same
      // provider response so one bad write retains per-Article failure reporting.
      try {
        written = await persistEmbeddingBatch(articles, batch, response, options.userId);
      } catch {
        if (options.embeddingWrites) options.embeddingWrites.fallbacks++;
      }
      if (written && options.embeddingWrites) {
        options.embeddingWrites.batches++;
        options.embeddingWrites.rows += written.size;
      }
    }
    for (const [position, { index, text }] of batch.entries()) {
      const article = articles[index];
      if (!written) {
        results[index] = await embedPrepared(article, text, options, response, position);
        continue;
      }
      const row = written.get(article.id);
      if (!row) continue;
      const eventVector = response.embeddings[position];
      article.setDataValue('articleVector', eventVector);
      article.setDataValue('embedding_model', response.model);
      if (options.vectorCache) {
        article.setDataValue('xmin', row.xmin);
        article.setDataValue('ctid', row.ctid);
        rememberArticleVector(options.vectorCache, article);
      }
      results[index] = { eventVector, embedding_model: response.model, reused: false };
    }
  }
  return results;
}

export default embedArticle;
