import { beforeEach, describe, expect, it } from 'vitest';
import db from '../../models/index.js';
import {
  claimProcessingJobs,
  completeProcessingJob,
  deadLetterProcessingJob,
  enqueueProcessingJob,
  recoverExpiredProcessingJobs,
  renewProcessingJobLease,
  retryProcessingJob
} from '../../services/jobs/processingJobQueue.js';

const { Article, Category, Feed, ProcessingJob, User, sequelize } = db;
const NOW = new Date('2026-08-28T12:00:00.000Z');

let user;

const uniqueName = prefix =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const createUser = () => User.create({
  username: uniqueName('processing-job-user'),
  password: 'secret',
  feverCredentialHash: uniqueName('processing-job-hash'),
  role: 'user'
});

const enqueue = (suffix, overrides = {}, options = {}) => enqueueProcessingJob({
  type: 'article_enrichment',
  userId: user.id,
  dedupeKey: uniqueName(suffix),
  payload: { suffix },
  availableAt: NOW,
  ...overrides
}, options);

describe('processing job queue', () => {
  beforeEach(async () => {
    user = await createUser();
  });

  it('enqueues transactionally and returns the owned duplicate', async () => {
    const dedupeKey = uniqueName('transactional-dedupe');

    await expect(sequelize.transaction(async transaction => {
      await enqueue('rolled-back', { dedupeKey }, { transaction });
      throw new Error('rollback requested');
    })).rejects.toThrow('rollback requested');
    expect(await ProcessingJob.count({ where: { userId: user.id, dedupeKey } })).toBe(0);

    const first = await enqueue('created', { dedupeKey });
    const duplicate = await enqueue('duplicate', {
      dedupeKey,
      payload: { ignored: true }
    });

    expect(first.created).toBe(true);
    expect(duplicate.created).toBe(false);
    expect(duplicate.job.id).toBe(first.job.id);
    expect(duplicate.job.userId).toBe(user.id);
    expect(duplicate.job.payload).toEqual({ suffix: 'created' });
  });

  it('reactivates a terminal duplicate for a repeated article revision occurrence', async () => {
    const dedupeKey = uniqueName('repeated-revision');
    const first = await enqueue('revision-a', { dedupeKey, maxAttempts: 2 });
    await first.job.update({
      status: 'succeeded',
      attempts: 2,
      lastErrorCode: 'OLD_ERROR',
      lastErrorMessage: 'old failure',
      startedAt: NOW,
      completedAt: NOW
    }, { hooks: false });

    const repeated = await enqueue('revision-a-again', {
      dedupeKey,
      payload: { revision: 'a-again' },
      maxAttempts: 4
    }, { reactivateTerminal: true });

    expect(repeated).toMatchObject({ created: false, reactivated: true });
    expect(repeated.job).toMatchObject({
      status: 'pending',
      attempts: 0,
      maxAttempts: 4,
      payload: { revision: 'a-again' },
      leaseOwner: null,
      leaseUntil: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      startedAt: null,
      completedAt: null
    });
  });

  const createArticle = async articleOwner => {
    const category = await Category.create({
      userId: articleOwner.id,
      name: uniqueName('processing-job-category'),
      categoryOrder: 0
    });
    const feed = await Feed.create({
      userId: articleOwner.id,
      categoryId: category.id,
      feedName: 'Processing job ownership feed',
      url: `https://example.com/${uniqueName('processing-job-feed')}.xml`
    });
    return Article.create({
      userId: articleOwner.id,
      feedId: feed.id,
      title: 'Article with a processing job',
      publishedAt: NOW
    });
  };

  it('rolls back a newly queued Article job with its transaction', async () => {
    const article = await createArticle(user);
    const dedupeKey = uniqueName('article-rollback');
    await expect(sequelize.transaction(async transaction => {
      const { created } = await enqueue('rollback', { articleId: article.id, dedupeKey }, { transaction });
      expect(created).toBe(true);
      throw new Error('rollback requested');
    })).rejects.toThrow('rollback requested');
    expect(await ProcessingJob.count({ where: { userId: user.id, dedupeKey } })).toBe(0);
  });

  it('inserts a transactional Article job without temporary functions and preserves the winning payload', async () => {
    const article = await createArticle(user);
    const key = { articleId: article.id, dedupeKey: uniqueName('article-job') };
    const statements = [];
    sequelize.addHook('afterQuery', 'captureJobInsert', (_, query) => statements.push(query.sql));
    try {
      const results = await Promise.all(['one', 'two'].map(suffix =>
        sequelize.transaction(transaction => enqueue(suffix, key, { transaction }))
      ));
      expect(results.filter(result => result.created)).toHaveLength(1);
      expect(results[0].job.id).toBe(results[1].job.id);
      expect(results[0].job.payload).toEqual(results[1].job.payload);
      expect(statements.join('\n')).not.toMatch(/CREATE OR REPLACE FUNCTION pg_temp/i);
      const winner = results.find(result => result.created).job;
      await winner.update({ status: 'succeeded' });
      const retry = await sequelize.transaction(transaction =>
        enqueue('retry', key, { transaction, reactivateTerminal: true })
      );
      expect(retry).toMatchObject({
        created: false, reactivated: true, job: { id: winner.id, status: 'pending', payload: { suffix: 'retry' } }
      });
    } finally {
      sequelize.removeHook('afterQuery', 'captureJobInsert');
    }
  });

  it('rejects an article-scoped job owned by another user', async () => {
    const article = await createArticle(await createUser());

    await expect(enqueue('foreign-article', {
      articleId: article.id
    })).rejects.toMatchObject({
      code: 'PROCESSING_JOB_ARTICLE_OWNERSHIP'
    });
    expect(await ProcessingJob.count({
      where: { userId: user.id, articleId: article.id }
    })).toBe(0);
  });

  it('leaves paused jobs unclaimed and admits only one matching recovery probe', async () => {
    const type = 'article_enrichment';
    const blocked = (await enqueue('blocked', { priority: 10 })).job;
    await enqueue('label', { type: 'semantic_label' });
    const options = { userId: user.id, now: NOW, limit: 1 };
    const [label] = await claimProcessingJobs({ ...options, excludeTypes: [type] });
    expect(label.type).toBe('semantic_label');
    expect((await blocked.reload()).attempts).toBe(0);
    await enqueue('other', { type: 'semantic_label', priority: 100 });
    const [probe] = await claimProcessingJobs({ ...options, probeType: type });
    expect(probe.id).toBe(blocked.id);
  });

  it('claims only available work in priority order and increments attempts', async () => {
    const low = (await enqueue('low', { priority: 1 })).job;
    const high = (await enqueue('high', { priority: 10 })).job;
    await enqueue('future', {
      priority: 100,
      availableAt: new Date(NOW.getTime() + 60_000)
    });

    const claimed = await claimProcessingJobs({
      userId: user.id,
      limit: 2,
      now: NOW,
      leaseMs: 60_000,
      leaseOwner: 'worker-a'
    });
    expect(claimed).toHaveLength(2);
    expect(claimed[0]).toMatchObject({
      id: high.id,
      status: 'running',
      attempts: 1,
      leaseOwner: 'worker-a'
    });
    expect(claimed[1].id).toBe(low.id);
  });

  it('claims newer jobs first within the same priority', async () => {
    const older = (await enqueue('older')).job;
    const newer = (await enqueue('newer')).job;
    await ProcessingJob.update({ createdAt: new Date(NOW.getTime() - 60_000) }, {
      where: { id: older.id },
      hooks: false,
      silent: true
    });
    await ProcessingJob.update({ createdAt: new Date(NOW.getTime() - 1_000) }, {
      where: { id: newer.id },
      hooks: false,
      silent: true
    });

    const claimed = await claimProcessingJobs({
      userId: user.id,
      limit: 2,
      now: NOW,
      leaseOwner: 'worker-newest-first'
    });

    expect(claimed[0].id).toBe(newer.id);
    expect(claimed[1].id).toBe(older.id);
  });

  it('gives concurrent PostgreSQL workers disjoint jobs', async () => {

    await Promise.all([
      enqueue('concurrent-one'),
      enqueue('concurrent-two'),
      enqueue('concurrent-three'),
      enqueue('concurrent-four')
    ]);

    const [workerA, workerB] = await Promise.all([
      claimProcessingJobs({
        userId: user.id,
        limit: 3,
        now: NOW,
        leaseOwner: 'worker-a'
      }),
      claimProcessingJobs({
        userId: user.id,
        limit: 3,
        now: NOW,
        leaseOwner: 'worker-b'
      })
    ]);
    const claimedIds = [...workerA, ...workerB].map(job => job.id);

    expect(claimedIds).toHaveLength(4);
    expect(new Set(claimedIds).size).toBe(4);
  });

  it('fences lease renewal and completion by user and worker ownership', async () => {
    const foreignUser = await createUser();
    await enqueue('owned');
    const [job] = await claimProcessingJobs({
      userId: user.id,
      now: NOW,
      leaseMs: 60_000,
      leaseOwner: 'worker-a'
    });

    await expect(renewProcessingJobLease({
      jobId: job.id,
      userId: foreignUser.id,
      leaseOwner: 'worker-a'
    }, { now: NOW, leaseMs: 120_000 })).resolves.toBe(false);
    await expect(completeProcessingJob({
      jobId: job.id,
      userId: user.id,
      leaseOwner: 'worker-b'
    }, { now: NOW })).resolves.toBe(false);
    await expect(renewProcessingJobLease({
      jobId: job.id,
      userId: user.id,
      leaseOwner: 'worker-a'
    }, { now: NOW, leaseMs: 120_000 })).resolves.toBe(true);
    await expect(renewProcessingJobLease({
      jobId: job.id,
      userId: user.id,
      leaseOwner: 'worker-a'
    }, { now: NOW, leaseMs: 120_000 })).resolves.toBe(true);
    await expect(completeProcessingJob({
      jobId: job.id,
      userId: user.id,
      leaseOwner: 'worker-a'
    }, { now: NOW })).resolves.toBe(true);

    await job.reload();
    expect(job).toMatchObject({
      status: 'succeeded',
      leaseOwner: null,
      leaseUntil: null,
      completedAt: NOW
    });
  });

  it('retries with bounded backoff and dead-letters the final attempt', async () => {
    await enqueue('retry', { maxAttempts: 2 });
    const [firstAttempt] = await claimProcessingJobs({
      userId: user.id,
      now: NOW,
      leaseOwner: 'worker-a'
    });

    const retry = await retryProcessingJob({
      jobId: firstAttempt.id,
      userId: user.id,
      leaseOwner: 'worker-a'
    }, Object.assign(new Error('Inference unavailable'), { code: 'INFERENCE_UNAVAILABLE' }), {
      now: NOW,
      baseDelayMs: 1000,
      maxDelayMs: 10_000,
      jitterRatio: 0.25,
      random: () => 0
    });

    expect(retry).toMatchObject({
      updated: true,
      status: 'pending',
      attempts: 1,
      availableAt: new Date(NOW.getTime() + 1000)
    });

    const retryAt = retry.availableAt;
    const [secondAttempt] = await claimProcessingJobs({
      userId: user.id,
      now: retryAt,
      leaseOwner: 'worker-b'
    });
    const terminal = await retryProcessingJob({
      jobId: secondAttempt.id,
      userId: user.id,
      leaseOwner: 'worker-b'
    }, new Error('Still unavailable'), { now: retryAt, random: () => 0 });

    expect(terminal).toMatchObject({
      updated: true,
      status: 'dead',
      availableAt: null,
      attempts: 2
    });
    await secondAttempt.reload();
    expect(secondAttempt).toMatchObject({
      status: 'dead',
      leaseOwner: null,
      leaseUntil: null,
      lastErrorMessage: 'Still unavailable',
      completedAt: retryAt
    });
  });

  it('supports immediate terminal handling for non-retryable failures', async () => {
    await enqueue('dead-letter');
    const [job] = await claimProcessingJobs({
      userId: user.id,
      now: NOW,
      leaseOwner: 'worker-a'
    });

    await expect(deadLetterProcessingJob({
      jobId: job.id,
      userId: user.id,
      leaseOwner: 'worker-a'
    }, Object.assign(new Error('Invalid payload'), { code: 'INVALID_JOB_PAYLOAD' }), {
      now: NOW
    })).resolves.toBe(true);

    await job.reload();
    expect(job).toMatchObject({
      status: 'dead',
      lastErrorCode: 'INVALID_JOB_PAYLOAD',
      lastErrorMessage: 'Invalid payload',
      completedAt: NOW
    });
  });

  it('recovers expired leases without accepting the stale worker completion', async () => {
    const expired = await ProcessingJob.create({
      type: 'article_enrichment',
      userId: user.id,
      dedupeKey: uniqueName('expired'),
      payload: {},
      status: 'running',
      attempts: 1,
      availableAt: NOW,
      leaseOwner: 'stale-worker',
      leaseUntil: new Date(NOW.getTime() - 1),
      startedAt: new Date(NOW.getTime() - 60_000)
    });

    const recovered = await recoverExpiredProcessingJobs({ now: NOW, limit: 10 });

    expect(recovered.map(job => job.id)).toContain(expired.id);
    await expect(completeProcessingJob({
      jobId: expired.id,
      userId: user.id,
      leaseOwner: 'stale-worker'
    }, { now: NOW })).resolves.toBe(false);

    const [reclaimed] = await claimProcessingJobs({
      userId: user.id,
      now: NOW,
      leaseOwner: 'recovery-worker'
    });
    expect(reclaimed).toMatchObject({
      id: expired.id,
      status: 'running',
      attempts: 2,
      leaseOwner: 'recovery-worker'
    });
  });

  it('dead-letters an expired final attempt instead of reclaiming it indefinitely', async () => {
    const expired = await ProcessingJob.create({
      type: 'article_enrichment',
      userId: user.id,
      dedupeKey: uniqueName('expired-final-attempt'),
      payload: {},
      status: 'running',
      attempts: 2,
      maxAttempts: 2,
      availableAt: NOW,
      leaseOwner: 'crashed-worker',
      leaseUntil: new Date(NOW.getTime() - 1),
      startedAt: new Date(NOW.getTime() - 60_000)
    });

    const recovered = await recoverExpiredProcessingJobs({ now: NOW, limit: 10 });

    expect(recovered.map(job => job.id)).toContain(expired.id);
    expect(await expired.reload()).toMatchObject({
      status: 'dead',
      attempts: 2,
      leaseOwner: null,
      leaseUntil: null,
      lastErrorCode: 'PROCESSING_JOB_LEASE_EXPIRED',
      completedAt: NOW
    });
    await expect(claimProcessingJobs({
      userId: user.id,
      now: NOW,
      leaseOwner: 'next-worker'
    })).resolves.toEqual([]);
  });
});
