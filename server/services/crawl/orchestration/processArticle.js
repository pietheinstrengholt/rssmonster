import updateArticle from '../persistence/updateArticle.js';
import buildArticleCandidate from './buildArticleCandidate.js';
import processNewArticle from './processNewArticle.js';
import processArticleRevision from './processArticleRevision.js';
import {
  isFeedTimeoutError,
  throwIfExecutionExpired
} from '../../feeds/executionDeadline.js';
import { recordProcessingFailure } from '../../observability/processingFailures.js';
import { getSafeInferenceErrorMessage } from '../../ai/errors.js';

// Builds the empty article result assembled for this service.
const emptyArticleResult = {
  newArticles: 0,
  updatedArticles: 0,
  errors: 0
};

let lastLoggedCircuitOpenedAt;

const shouldLogInferenceAvailabilityError = error => {
  if (error?.code !== 'INFERENCE_CIRCUIT_OPEN' || error.openedAt === undefined) return true;
  if (error.openedAt === lastLoggedCircuitOpenedAt) return false;
  lastLoggedCircuitOpenedAt = error.openedAt;
  return true;
};

// This function coordinates publisher identity resolution with new and revision workflows.
const processArticle = async (
  feed,
  entry,
  preloadedActions = null,
  duplicateCache = null,
  hotlinkCountCache = null,
  hotlinkBatcher = null,
  feedPublishedFallback = null,
  rssFeedTitle = null,
  feedFormat = null,
  execution = {},
  compiledItemFilter = null
) => {
  try {
    const hasExecution = Boolean(execution.signal || execution.deadlineAt);
    throwIfExecutionExpired(execution);
    // Builds the article candidate while processing article.
    const candidate = await buildArticleCandidate({
      feed,
      entry,
      feedPublishedFallback,
      rssFeedTitle,
      feedFormat,
      compiledItemFilter,
      execution
    });
    throwIfExecutionExpired(execution);
    // Returns early when candidate is unavailable.
    if (!candidate) return emptyArticleResult;
    if (candidate.filtered) {
      return { ...emptyArticleResult, filteredArticles: 1 };
    }

    // Publisher identity matching happens before duplicate suppression because
    // identity determines revisions while duplicate matching detects equivalent content.
    const updatePlan = hasExecution
      ? await updateArticle(feed, candidate.articleData, { execution })
      : await updateArticle(feed, candidate.articleData);
    throwIfExecutionExpired(execution);
    if (updatePlan.matched && !updatePlan.changed) {
      return { ...emptyArticleResult, unchangedArticles: 1 };
    }

    // Resolve existing identities first so retention never blocks their revisions.
    // Undated entries receive the ingestion timestamp when persisted.
    if (!updatePlan.matched && execution.articleRetentionCutoff && candidate.articleData.publishedAt &&
      new Date(candidate.articleData.publishedAt) < execution.articleRetentionCutoff) {
      return { ...emptyArticleResult, filteredArticles: 1 };
    }

    let caches = { duplicateCache, hotlinkCountCache };
    if (execution.loadArticleCaches) {
      try {
        caches = await execution.loadArticleCaches();
      } catch (error) {
        error.crawlSetupError = true;
        throw error;
      }
      throwIfExecutionExpired(execution);
    }
    const input = {
      feed,
      candidate,
      preloadedActions,
      ...caches,
      hotlinkBatcher,
      ...(hasExecution ? { execution } : {})
    };
    return updatePlan.matched
      ? await processArticleRevision({ ...input, updatePlan })
      : await processNewArticle(input);
  } catch (err) {
    if (err?.crawlSetupError) throw err;
    if (isFeedTimeoutError(err) || err?.code === 'FEED_LEASE_LOST') throw err;
    await recordProcessingFailure({
      crawlRunId: execution.crawlRunId,
      executionId: execution.executionId,
      userId: feed?.userId,
      stage: 'article_processing',
      error: err,
      subjectType: 'feed_entry',
      subjectId: entry?.id ?? entry?.guid ?? entry?.link ?? null,
      feedId: feed?.id,
      context: { feedName: feed?.feedName }
    });
    if (['INFERENCE_TIMEOUT', 'INFERENCE_UNAVAILABLE', 'INFERENCE_CIRCUIT_OPEN']
      .includes(err?.code)) {
      if (shouldLogInferenceAvailabilityError(err)) {
        const requestContext = err.requestId ? ` requestId=${err.requestId}` : '';
        console.error(`[CRAWL] ${getSafeInferenceErrorMessage(err)}${requestContext}`);
      }
    } else {
      console.error('Error processing article:', err);
    }
    return {
      newArticles: 0,
      updatedArticles: 0,
      errors: 1
    };
  }
};

export default processArticle;
