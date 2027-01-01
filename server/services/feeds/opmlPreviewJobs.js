import { randomUUID } from 'node:crypto';
import {
  OPML_PREVIEW_TIMEOUT_MS,
  OPML_PREVIEW_JSON_MAX_BYTES,
  OpmlImportError,
  buildOpmlPreview,
  markOpmlConnectionStatus,
  prepareOpmlSubscriptions
} from './opmlImport.js';

export const OPML_PREVIEW_RESULT_TTL_MS = 10 * 60 * 1000;
export const OPML_PREVIEW_MAX_JOBS = 16;
export const OPML_PREVIEW_MAX_RETAINED_BYTES = 32 * 1024 * 1024;
const jobs = new Map();

const schedule = (callback, delayMs) => {
  const timer = setTimeout(callback, delayMs);
  timer.unref?.();
  return timer;
};

const connectionCandidates = subscriptions => subscriptions.filter(subscription =>
  !subscription.alreadySubscribed && !subscription.duplicateInFile
);

const jobSnapshot = job => ({
  previewId: job.id,
  status: job.status,
  checkedFeeds: job.checkedFeeds,
  totalFeeds: job.totalFeeds,
  ...(job.status === 'completed' ? { preview: job.preview } : {}),
  ...(job.status === 'failed' ? { error: job.error } : {})
});

const finishJob = (job, updates) => {
  if (jobs.get(job.id) !== job) return;
  if (updates.preview) {
    const previewBytes = Buffer.byteLength(JSON.stringify(updates.preview));
    const retainedBytes = [...jobs.values()].reduce((sum, item) => sum + (item.previewBytes || 0), 0);
    if (previewBytes > OPML_PREVIEW_JSON_MAX_BYTES ||
        retainedBytes + previewBytes > OPML_PREVIEW_MAX_RETAINED_BYTES) {
      updates = { status: 'failed', error: 'OPML preview storage limit reached. Try a smaller file later.' };
    } else {
      job.previewBytes = previewBytes;
    }
  }
  Object.assign(job, updates);
  clearTimeout(job.cleanupTimer);
  job.cleanupTimer = schedule(() => {
    jobs.delete(job.id);
  }, OPML_PREVIEW_RESULT_TTL_MS);
};

// This function starts one user-owned in-memory OPML validation job.
export const startOpmlPreviewJob = async ({ userId, content }, {
  idFactory = randomUUID,
  clock = Date.now,
  prepare = prepareOpmlSubscriptions,
  markConnections = markOpmlConnectionStatus,
  buildPreview = buildOpmlPreview
} = {}) => {
  const ownedJob = [...jobs.values()].find(job => job.userId === userId);
  if (ownedJob?.status === 'running') {
    throw new OpmlImportError('An OPML preview is already running for this account');
  }
  if (ownedJob) {
    clearTimeout(ownedJob.cleanupTimer);
    jobs.delete(ownedJob.id);
  }
  if (jobs.size >= OPML_PREVIEW_MAX_JOBS) {
    throw new OpmlImportError('OPML preview capacity reached. Try again later.');
  }
  const deadlineAt = clock() + OPML_PREVIEW_TIMEOUT_MS;
  const id = idFactory();
  const job = {
    id,
    userId,
    status: 'running',
    checkedFeeds: 0,
    totalFeeds: 0,
    preview: null,
    error: null,
    cleanupTimer: null
  };
  // Reserve admission before parsing or database work, including simultaneous requests.
  // Running slots are released only after work settles, never while requests still run.
  jobs.set(id, job);
  let prepared;
  try {
    prepared = await prepare({ userId, content });
  } catch (error) {
    jobs.delete(id);
    throw error;
  }
  const subscriptions = prepared.subscriptions;
  job.totalFeeds = connectionCandidates(subscriptions).length;

  void Promise.resolve()
    .then(async () => {
      const validatedSubscriptions = await markConnections({
        userId,
        subscriptions,
        deadlineAt
      }, {
        clock,
        onProgress: () => {
          job.checkedFeeds = Math.min(job.checkedFeeds + 1, job.totalFeeds);
        }
      });
      finishJob(job, {
        status: 'completed',
        preview: buildPreview({
          subscriptions: validatedSubscriptions,
          existingCategoryNames: prepared.existingCategoryNames
        })
      });
    })
    .catch(error => {
      console.error('Error validating OPML preview:', error);
      finishJob(job, {
        status: 'failed',
        error: 'OPML preview validation failed'
      });
    });

  return jobSnapshot(job);
};

// This function returns a job only to the user who created it.
export const getOpmlPreviewJob = ({ previewId, userId }) => {
  const job = jobs.get(previewId);
  if (!job || job.userId !== userId) return null;
  return jobSnapshot(job);
};

// This function clears in-memory job state for controlled shutdown and tests.
export const clearOpmlPreviewJobs = () => {
  for (const job of jobs.values()) clearTimeout(job.cleanupTimer);
  jobs.clear();
};

export default {
  startOpmlPreviewJob,
  getOpmlPreviewJob,
  clearOpmlPreviewJobs
};
