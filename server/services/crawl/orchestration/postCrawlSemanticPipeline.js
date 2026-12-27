import db from '../../../models/index.js';
import { Op } from 'sequelize';
import { embedArticles } from '../../articles/embedArticles.js';
import { markDuplicateArticlesForUser, unfilteredCanonicalArticleWhere } from '../../duplicates/articleDuplicates.js';
import { runIncrementalEventsForUser } from '../../reconcile/semanticPipelineScopes.js';
import scoreArticlesFromIslandsForUser from '../../score/scoreArticlesFromIslands.js';
import { randomUUID } from 'node:crypto';
import { recordProcessingFailure } from '../../observability/processingFailures.js';
import { formatDuration } from '../../feeds/crawlResult.js';
import { tryReconcileSemanticLabelJobsForUser } from '../../semanticLabels/semanticLabelJobs.js';
import { hotArticleCutoffDate } from '../hot/reconcileHotArticles.js';
import runHotArticleReconciliation from '../hot/runHotArticleReconciliation.js';

// This function returns the users whose articles should be processed after a crawl.
function getPostCrawlUserIds(result, userId = null) {
  // Returns an empty result when user id is available.
  if (userId) {
    return [userId];
  }

  return [...new Set((result?.processedUserIds || []).filter(Boolean))];
}

// Runs one semantic stage and persists only abnormal terminal outcomes.
async function runSemanticStage(stage, processingContext, operation) {
  try {
    return await operation();
  } catch (error) {
    await recordProcessingFailure({
      ...processingContext,
      stage,
      error,
      severity: 'FATAL',
      subjectType: 'user',
      subjectId: processingContext.userId
    });
    throw error;
  }
}

// Measure complete service calls, including candidate loading and persistence.
// Keep timing out of API results and failure records.
function postCrawlTimings(context) {
  const started = performance.now();
  const durationsMs = {};
  const report = (outcome, counts = {}) => console.log('[POST-CRAWL]', JSON.stringify({
    ...context, outcome, durationsMs, totalMs: Math.round(performance.now() - started), ...counts
  }));
  const measure = async (stage, operation) => {
    const start = performance.now();
    try {
      const value = await operation();
      durationsMs[stage] = Math.round(performance.now() - start);
      return value;
    } catch (error) {
      durationsMs[stage] = Math.round(performance.now() - start);
      report('failed', { failedStage: stage });
      throw error;
    }
  };
  return {
    measure,
    run: (stage, operation, timingKey = stage) => measure(timingKey, () => runSemanticStage(stage, context, operation)),
    finish: async (outcome, counts) => {
      const labels = await measure('labels', () => tryReconcileSemanticLabelJobsForUser(context.userId));
      report(outcome, {
        ...counts,
        labelsScanned: labels.scannedCount ?? 0,
        labelsQueued: (labels.eventCount ?? 0) + (labels.islandCount ?? 0),
        labelRecoveryFailed: Boolean(labels.reconciliationFailed)
      });
    }
  };
}

// This function runs the incremental semantic hierarchy for users touched by a crawl.
export async function runPostCrawlSemanticPipeline(result, options = {}) {
  // Derives the user id through get post crawl user id while performing run post crawl semantic pipeline.
  const userIds = getPostCrawlUserIds(result, options.userId);
  // Selects the on progress based on whether options is function.
  const onProgress = typeof options.onProgress === 'function'
    ? options.onProgress
    : null;

  // Returns early when user id is empty.
  if (!userIds.length) {
    return {
      users: 0,
      embedded: 0,
      skipped: 0,
      results: []
    };
  }

  let embedded = 0;
  let skipped = 0;
  // Collects the results while performing run post crawl semantic pipeline.
  const results = [];

  onProgress?.({
    type: 'semantic_started',
    stage: 'semantic_pipeline',
    users: userIds.length
  });

  // Processes each user id entry in turn.
  for (const userId of userIds) {
    const crawlRunId = options.crawlRunId ?? result?.crawlRunId ??
      result?.crawlRunIdsByUserId?.[userId] ?? null;
    const executionId = options.executionId ?? result?.executionId ??
      result?.executionIdsByUserId?.[userId] ?? randomUUID();
    const processingContext = { crawlRunId, executionId, userId };
    const timings = postCrawlTimings(processingContext);
    // Callers that discard stage summaries can skip a verified empty creation
    // window. Crawl counters alone can miss concurrent or partially persisted work.
    if (options.skipEmpty && result?.totalNewArticles === 0 && result.crawlStartedAt) {
      const eligible = await timings.run('embedding', () => db.Article.findOne({
        attributes: ['id'],
        where: {
          userId,
          ...unfilteredCanonicalArticleWhere(),
          createdAt: { [Op.gte]: result.crawlStartedAt }
        },
        raw: true
      }), 'eligibility');
      if (!eligible) {
        await timings.finish('empty');
        continue;
      }
    }

    const vectorCache = new Map();
    const embeddingWrites = { batches: 0, rows: 0, fallbacks: 0 };
    // Derives the embed summary through embed articles while performing run post crawl semantic pipeline.
    const embeddingStartedAt = Date.now();
    const embedSummary = await timings.run(
      'embedding',
      () => embedArticles(userId, {
        embeddingWrites,
        vectorCache,
        createdAtFrom: result?.crawlStartedAt || null,
        processingContext
      })
    );
    embedded += embedSummary.embeddedCount || 0;
    skipped += embedSummary.skippedCount || 0;

    if (Number(embedSummary.scannedCount || 0) > 0) {
      console.log(
        `[EMBEDDING] processed=${embedSummary.scannedCount || 0} ` +
        `embedded=${embedSummary.embeddedCount || 0} ` +
        `skipped=${embedSummary.skippedCount || 0} ` +
        `user=${userId} ` +
        `duration=${formatDuration(Date.now() - embeddingStartedAt)}`
      );
    }

    // Derives the duplicate result through mark duplicate articles for user while performing run post crawl semantic pipeline.
    const duplicateResult = await timings.run(
      'semantic_duplicates',
      () => markDuplicateArticlesForUser(userId, {
        vectorCache,
        createdAtFrom: result?.crawlStartedAt || null
      })
    );

    // Semantic duplicate marking changes source eligibility after the normal
    // end-of-crawl reconciliation. Reconcile again only when that state changed.
    vectorCache.clear();
    if (Number(duplicateResult.duplicateCount || 0) > 0) {
      await timings.measure('hot_reconciliation', () => runHotArticleReconciliation({
        processedUserIds: [userId],
        cutoffDate: hotArticleCutoffDate(),
        crawlRunId,
        executionId,
        source: 'semantic_duplicates'
      }));
    }

    // Derives the event result through run incremental events for user while performing run post crawl semantic pipeline.
    const eventResult = await timings.run(
      'event_assignment',
      () => runIncrementalEventsForUser(userId, {
        createdAtFrom: result?.crawlStartedAt || null,
        processingContext
      })
    );

    if (Number(eventResult.articleCount || 0) > 0) {
      console.log(
        `[EVENTS] processed=${eventResult.articleCount || 0} ` +
        `assigned=${Math.max(
          Number(eventResult.articleCount || 0) - Number(eventResult.unassignedCount || 0),
          0
        )} ` +
        `standalone=${eventResult.unassignedCount || 0} ` +
        `newEvents=${eventResult.newEventsCreatedCount || 0} ` +
        `existingEvents=${eventResult.linkedToExistingEventCount || 0} ` +
        `touched=${eventResult.touchedEventIds?.length || 0} ` +
        `user=${userId} ` +
        `duration=${formatDuration(eventResult.durations?.eventsMs || 0)}`
      );
    }

    // Derives the scoring result through score articles from islands for user while performing run post crawl semantic pipeline.
    const scoringStartedAt = Date.now();
    const scoringResult = await timings.run(
      'interest_scoring',
      () => scoreArticlesFromIslandsForUser(userId, {
        createdAtFrom: result?.crawlStartedAt || null
      })
    );

    if (Number(eventResult.articleCount || 0) > 0 || Number(scoringResult.updatedCount || 0) > 0) {
      console.log(
        `[ISLANDS] evaluated=${scoringResult.candidatesRescored || 0} ` +
        `nonzeroInterest=${scoringResult.updatedCount || 0} changed=${scoringResult.interestScoresChanged || 0} ` +
        `fallbackScored=${scoringResult.fallbackScoredCount || 0} ` +
        `user=${userId} ` +
        `duration=${formatDuration(Date.now() - scoringStartedAt)}`
      );
    }

    await timings.finish('completed', {
      embedded: embedSummary.embeddedCount ?? 0,
      embeddingWrites,
      articlesChecked: duplicateResult.scannedCount ?? 0,
      duplicates: duplicateResult.duplicateCount ?? 0
    });

    results.push({
      userId,
      embedding: embedSummary,
      duplicates: duplicateResult,
      events: eventResult,
      interestScores: scoringResult
    });
  }

  onProgress?.({
    type: 'semantic_completed',
    stage: 'semantic_pipeline',
    users: userIds.length,
    embedded,
    skipped
  });

  return {
    users: userIds.length,
    embedded,
    skipped,
    results
  };
}

export default runPostCrawlSemanticPipeline;
