import { withInferenceRuntimeSettings } from '../inference/runtimeConfiguration.js';
import {
  EXPIRED_INTEREST_REFRESH_TYPE, handleExpiredInterestRefresh,
  EXPLICIT_FEEDBACK_REFRESH_TYPE, handleExplicitFeedbackRefresh,
  PERSONALIZATION_REFRESH_TYPE, handlePersonalizationRefresh,
  isPersonalizationRefreshType, completePersonalizationRefresh
} from './personalizationRefresh.js';
import {
  completeProcessingJob,
  deadLetterProcessingJob,
  DEFAULT_PROCESSING_JOB_LEASE_MS,
  renewProcessingJobLease,
  retryProcessingJob
} from './processingJobQueue.js';
import { recordProcessingFailure } from '../observability/processingFailures.js';
import {
  handleArticleEnrichmentJob,
  markArticleEnrichmentFailed
} from './handlers/articleEnrichmentJobHandler.js';
import { handleSemanticLabelJob } from './handlers/semanticLabelJobHandler.js';
import { getModelValue as rowValue } from '../../utils/modelValue.js';

const safeJobTarget = job => {
  const type = rowValue(job, 'type');
  const payload = rowValue(job, 'payload') || {};
  if (type === PERSONALIZATION_REFRESH_TYPE || type === EXPIRED_INTEREST_REFRESH_TYPE) return { userId: rowValue(job, 'userId') };
  return type === 'semantic_label'
    ? { targetType: payload.targetType || null, targetId: payload.targetId || null }
    : { articleId: rowValue(job, 'articleId') || payload.articleId || null };
};

export const processingJobLogContext = job => ({
  jobId: rowValue(job, 'id'),
  type: rowValue(job, 'type'),
  attempt: Number(rowValue(job, 'attempts') || 0),
  userId: Number(rowValue(job, 'userId')),
  target: safeJobTarget(job)
});

const compactLogField = ([key, value]) => value === undefined
  ? null
  : `${key}=${JSON.stringify(value)}`;

// Formats job lifecycle data as one safe, grep-friendly worker log line.
export const formatProcessingJobLogLine = (job, event, details = {}) => {
  const fields = Object.entries({
    ...processingJobLogContext(job),
    ...details
  }).map(compactLogField).filter(Boolean);
  return `[AiWorker] ${event} ${fields.join(' ')}`;
};

const logJobEvent = (logger, job, event, details = {}) => {
  logger?.log?.(formatProcessingJobLogLine(job, event, details));
};

export const processingJobHandlerRegistry = new Map([
  ['article_enrichment', handleArticleEnrichmentJob],
  ['semantic_label', handleSemanticLabelJob],
  [PERSONALIZATION_REFRESH_TYPE, handlePersonalizationRefresh],
  [EXPIRED_INTEREST_REFRESH_TYPE, handleExpiredInterestRefresh],
  [EXPLICIT_FEEDBACK_REFRESH_TYPE, handleExplicitFeedbackRefresh]
]);

export const getProcessingJobHandler = type => processingJobHandlerRegistry.get(type) || null;

const lifecycleIdentity = (job, leaseOwner) => ({
  jobId: rowValue(job, 'id'),
  userId: Number(rowValue(job, 'userId')),
  leaseOwner
});

const leaseLostError = cause => {
  const error = new Error('Processing job lease was lost', cause ? { cause } : undefined);
  error.name = 'ProcessingJobLeaseLostError';
  error.code = 'PROCESSING_JOB_LEASE_LOST';
  error.retryable = true;
  return error;
};

const unknownHandlerError = type => {
  const error = new Error(`No processing-job handler is registered for ${type}`);
  error.code = 'PROCESSING_JOB_HANDLER_MISSING';
  error.retryable = false;
  return error;
};

const recordJobFailure = async ({ job, error, status }) => {
  const jobType = rowValue(job, 'type');
  const payload = rowValue(job, 'payload') || {};
  const semanticLabelJob = jobType === 'semantic_label';
  const personalizationJob = jobType === PERSONALIZATION_REFRESH_TYPE || jobType === EXPIRED_INTEREST_REFRESH_TYPE;
  return recordProcessingFailure({
    executionId: rowValue(job, 'id'),
    userId: rowValue(job, 'userId'),
    stage: jobType,
    failureType: error.code === 'INFERENCE_QUEUE_FULL' ? 'UNAVAILABLE' : null,
    severity: status === 'dead' ? 'ERROR' : 'WARNING',
    code: error.code,
    error,
    message: error.message,
    subjectType: personalizationJob ? 'user' : semanticLabelJob ? payload.targetType : 'article',
    subjectId: personalizationJob ? rowValue(job, 'userId') : semanticLabelJob ? payload.targetId : rowValue(job, 'articleId'),
    feedId: error.processingFeedId,
    articleId: semanticLabelJob ? null : rowValue(job, 'articleId'),
    retryable: error.retryable !== false,
    attemptNumber: Number(rowValue(job, 'attempts')),
    context: {
      jobId: rowValue(job, 'id'),
      jobType: rowValue(job, 'type'),
      jobStatus: status,
      ...(error.requestId ? { requestId: error.requestId } : {})
    }
  });
};

// Records an abandoned lease as a recoverable abnormal outcome without retaining job payloads.
export const recordRecoveredProcessingJobLease = async job => {
  const status = rowValue(job, 'status') === 'dead' ? 'dead' : 'pending';
  const error = Object.assign(new Error('Processing job lease expired before completion'), {
    name: 'ProcessingJobLeaseExpiredError',
    code: 'PROCESSING_JOB_LEASE_EXPIRED',
    retryable: status !== 'dead'
  });
  if (status === 'dead' && rowValue(job, 'type') === 'article_enrichment') {
    try {
      await markArticleEnrichmentFailed(job);
    } catch (markError) {
      const guardedError = Object.assign(
        new Error('Failed to mark expired article enrichment as exhausted'),
        {
          code: 'ARTICLE_ENRICHMENT_FAILURE_STATE_WRITE_FAILED',
          retryable: true,
          cause: markError
        }
      );
      await recordJobFailure({ job, error: guardedError, status: 'dead' });
    }
  }
  await recordJobFailure({ job, error, status });
};

// Executes one already-claimed job; worker polling remains a separate concern.
export const executeClaimedProcessingJob = async (job, {
  leaseOwner = rowValue(job, 'leaseOwner'),
  leaseMs = DEFAULT_PROCESSING_JOB_LEASE_MS,
  heartbeatIntervalMs = Math.max(1000, Math.floor(leaseMs / 3)),
  signal = null,
  logger = null
} = {}) => {
  const executionStartedAt = Date.now();
  const identity = lifecycleIdentity(job, leaseOwner);
  const handler = getProcessingJobHandler(rowValue(job, 'type'));
  const leaseAbortController = new AbortController();
  const inferenceSignal = signal
    ? AbortSignal.any([signal, leaseAbortController.signal])
    : leaseAbortController.signal;
  let leaseLost = false;
  let renewalInFlight = null;

  const renewLease = async () => {
    if (leaseLost) throw leaseLostError();
    if (!renewalInFlight) {
      renewalInFlight = renewProcessingJobLease(identity, { leaseMs })
        .then(renewed => {
          if (!renewed) {
            leaseLost = true;
            leaseAbortController.abort(leaseLostError());
          }
          return renewed;
        })
        .catch(error => {
          leaseLost = true;
          leaseAbortController.abort(leaseLostError(error));
          throw error;
        })
        .finally(() => {
          renewalInFlight = null;
        });
    }
    let renewed;
    try {
      renewed = await renewalInFlight;
    } catch (error) {
      throw leaseLostError(error);
    }
    if (!renewed) throw leaseLostError();
  };

  const heartbeat = setInterval(() => {
    renewLease().catch(() => {});
  }, heartbeatIntervalMs);
  heartbeat.unref?.();

  try {
    logJobEvent(logger, job, 'processing_job.started');
    if (!handler) throw unknownHandlerError(rowValue(job, 'type'));
    await renewLease();
    const result = await withInferenceRuntimeSettings(() => handler(job, {
      assertLease: renewLease,
      signal: inferenceSignal
    }));
    await renewLease();
    const refreshStatus = isPersonalizationRefreshType(rowValue(job, 'type'))
      ? await completePersonalizationRefresh(job, leaseOwner, result) : null;
    const completed = isPersonalizationRefreshType(rowValue(job, 'type'))
      ? Boolean(refreshStatus) : await completeProcessingJob(identity);
    const status = refreshStatus || 'succeeded';
    if (!completed) throw leaseLostError();
    logJobEvent(logger, job, 'processing_job.completed', {
      status,
      processingLatencyMs: Date.now() - executionStartedAt
    });
    // A requested follow-up is successful work, not a retry/worker health failure.
    return { status: 'succeeded', ...(refreshStatus === 'pending' ? { refreshPending: true } : {}), result };
  } catch (caughtError) {
    const error = caughtError?.code
      ? caughtError
      : Object.assign(new Error('Processing job execution failed'), {
          code: 'PROCESSING_JOB_FAILED',
          retryable: true,
          cause: caughtError
        });
    const retryable = error.retryable !== false;
    const dependencyError = ['article_enrichment', 'semantic_label'].includes(rowValue(job, 'type'))
      && ['INFERENCE_CIRCUIT_OPEN', 'INFERENCE_UNAVAILABLE'].includes(error.cause?.code);
    const deferMs = dependencyError ? Math.max(30_000, error.cause.retryAfterMs || 0) : 0;
    const lifecycle = retryable
      ? await retryProcessingJob(identity, error, { deferMs })
      : {
          updated: await deadLetterProcessingJob(identity, error),
          status: 'dead'
        };
    const status = lifecycle.updated ? lifecycle.status : 'lease_lost';
    if (status === 'dead' && rowValue(job, 'type') === 'article_enrichment') {
      try {
        await markArticleEnrichmentFailed(job);
      } catch (markError) {
        const guardedError = markError?.code
          ? markError
          : Object.assign(new Error('Failed to mark exhausted article enrichment'), {
              code: 'ARTICLE_ENRICHMENT_FAILURE_STATE_WRITE_FAILED',
              retryable: true,
              cause: markError
        });
        await recordJobFailure({ job, error: guardedError, status: 'dead' });
      }
    }
    await recordJobFailure({ job, error, status });
    logJobEvent(logger, job, 'processing_job.failed', {
      status,
      errorCode: error.code,
      retryable,
      processingLatencyMs: Date.now() - executionStartedAt,
      ...(lifecycle.availableAt ? { availableAt: lifecycle.availableAt.toISOString() } : {})
    });
    return { status, error, lifecycle };
  } finally {
    clearInterval(heartbeat);
  }
};

export default processingJobHandlerRegistry;
