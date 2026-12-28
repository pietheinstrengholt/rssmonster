import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({
  getInferenceStatus: vi.fn(),
  analyzeArticleContent: vi.fn()
}));

vi.mock('../../services/inference/status.js', () => ({ getInferenceStatus: mocked.getInferenceStatus }));

vi.mock('../../services/crawl/enrichment/analyzeArticleContent.js', () => ({
  default: mocked.analyzeArticleContent,
  isInferenceQueueFullError: error =>
    error?.code === 'INFERENCE_UNAVAILABLE' &&
    error?.inferenceErrorCode === 'inference_queue_full'
}));

import db from '../../models/index.js';
import { hashVisibleText } from '../../utils/articleContentHashes.js';
import {
  buildArticleAnalysisInputHash
} from '../../services/crawl/enrichment/articleEnrichmentJobs.js';
import {
  handleArticleEnrichmentJob
} from '../../services/jobs/handlers/articleEnrichmentJobHandler.js';
import {
  executeClaimedProcessingJob,
  getProcessingJobHandler,
  recordRecoveredProcessingJobLease
} from '../../services/jobs/processingJobHandlers.js';
import { requeueDeadProcessingJobs } from '../../services/jobs/processingJobOperator.js';
import { recoverExpiredProcessingJobs } from '../../services/jobs/processingJobQueue.js';

const { Article, Category, Feed, ProcessingFailure, ProcessingJob, Tag, User } = db;

const uniqueName = prefix => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const leaseOwner = 'article-enrichment-test-worker';

const successfulAnalysis = {
  contentSummaryBullets: ['First fact', 'Second fact'],
  tags: ['Inferred Topic', 'Provider Topic'],
  advertisementScore: 81,
  toneScore: 72,
  qualityScore: 83
};

describe('article_enrichment processing-job handler', () => {
  let feed;
  let otherUser;

  beforeAll(async () => {
    const username = uniqueName('article-enrichment-handler-user');
    const user = await User.create({
      username,
      password: 'secret',
      feverCredentialHash: `${username}-hash`,
      role: 'user'
    });
    const category = await Category.create({
      userId: user.id,
      name: uniqueName('article-enrichment-handler-category')
    });
    feed = await Feed.create({
      userId: user.id,
      categoryId: category.id,
      feedName: 'Article enrichment handler feed',
      url: `https://example.com/${uniqueName('article-enrichment-handler-feed')}.xml`,
      feedTags: [],
      applyAiAnalysis: true
    });

    const otherUsername = uniqueName('article-enrichment-other-user');
    otherUser = await User.create({
      username: otherUsername,
      password: 'secret',
      feverCredentialHash: `${otherUsername}-hash`,
      role: 'user'
    });
  });

  beforeEach(() => {
    mocked.analyzeArticleContent.mockReset();
    mocked.analyzeArticleContent.mockResolvedValue(successfulAnalysis);
    vi.stubEnv('INFERENCE_AI_ENABLED', 'true');
    vi.stubEnv('SKIP_ARTICLE_CLASSIFICATION_ANALYSIS', 'false');
  });

  afterEach(() => vi.unstubAllEnvs());

  const createTarget = async ({
    providerTags = ['Provider Topic'],
    articleOverrides = {},
    jobOverrides = {},
    payloadOverrides = {}
  } = {}) => {
    const suffix = uniqueName('target');
    const article = await Article.create({
      userId: feed.userId,
      feedId: feed.id,
      title: `Handler article ${suffix}`,
      description: 'Handler article description',
      contentText: `Handler article body ${suffix}`,
      contentTextHash: `handler-content-hash-${suffix}`,
      language: 'nl-NL',
      aiAnalysisStatus: 'pending',
      ...articleOverrides
    });
    await Promise.all(providerTags.map(name => Tag.create({
      articleId: article.id,
      userId: feed.userId,
      name: name.toLowerCase(),
      tagType: 'provider'
    })));
    const expectedAnalysisInputHash = buildArticleAnalysisInputHash({ article, providerTags });
    const userId = jobOverrides.userId ?? feed.userId;
    const job = await ProcessingJob.create({
      type: 'article_enrichment',
      userId,
      articleId: article.id,
      dedupeKey: uniqueName(`article-enrichment-${article.id}`),
      payload: {
        articleId: article.id,
        userId,
        expectedContentTextHash: article.contentTextHash,
        expectedAnalysisInputHash,
        analysisContractVersion: 1,
        scoreOverrides: {
          advertisementScore: null,
          qualityScore: null
        },
        ...payloadOverrides
      },
      status: 'running',
      attempts: 1,
      maxAttempts: 5,
      leaseOwner,
      leaseUntil: new Date(Date.now() + 5 * 60 * 1000),
      availableAt: new Date(),
      ...jobOverrides
    });
    return { article, job, providerTags };
  };

  it('reads the Article body only for inference and excludes vectors from locked version checks', async () => {
    const { article, job } = await createTarget({ articleOverrides: { articleVector: [1, 0] } });
    const reads = vi.spyOn(Article, 'findByPk');
    try {
      await expect(handleArticleEnrichmentJob(job)).resolves.toMatchObject({ status: 'completed' });
      const fields = reads.mock.calls.filter(([id]) => id === article.id).map(([, options]) => options.attributes);
      expect(fields).toHaveLength(2);
      expect(fields[0]).toContain('contentText');
      expect(fields[1]).not.toContain('contentText');
      for (const projection of fields) {
        expect(projection).not.toContain('articleVector');
        expect(projection).not.toContain('contentOriginal');
      }
    } finally {
      reads.mockRestore();
    }
  });

  it('retries failed article analysis with a fresh attempt budget and persists inference', async () => {
    const { article, job } = await createTarget({
      articleOverrides: { aiAnalysisStatus: 'failed' },
      jobOverrides: { status: 'dead', attempts: 5, completedAt: new Date() }
    });
    await requeueDeadProcessingJobs({ userId: feed.userId, jobIds: [job.id] });
    await article.reload();
    await job.reload();
    expect(article.aiAnalysisStatus).toBe('pending');
    expect(job).toMatchObject({ status: 'pending', attempts: 0, leaseOwner: null, completedAt: null });
    await expect(handleArticleEnrichmentJob(job)).resolves.toMatchObject({ status: 'completed' });
    await article.reload();
    expect(article.aiAnalysisStatus).toBe('complete');
    expect(article.qualityScore).toBe(successfulAnalysis.qualityScore);
  });

  it('rolls back the article retry when the job cannot be requeued', async () => {
    const { article, job } = await createTarget({
      articleOverrides: { aiAnalysisStatus: 'failed' },
      jobOverrides: { status: 'dead', attempts: 5 }
    });
    const update = vi.spyOn(ProcessingJob.prototype, 'update')
      .mockRejectedValue(new Error('Queue update failed'));
    try {
      await expect(requeueDeadProcessingJobs({ userId: feed.userId, jobIds: [job.id] }))
        .rejects.toThrow('Queue update failed');
    } finally {
      update.mockRestore();
    }
    expect((await article.reload()).aiAnalysisStatus).toBe('failed');
    expect((await job.reload()).status).toBe('dead');
  });

  it.each([
    ['title', { title: 'A newer version' }],
    ['description', { description: 'Updated publisher description' }],
    ['language', { language: 'nl' }],
    ['text', { contentText: 'Revised text', contentTextHash: hashVisibleText('Revised text') }]
  ])('does not reopen failed analysis after the Article %s changes', async (_, revision) => {
    const { article, job } = await createTarget({
      articleOverrides: { aiAnalysisStatus: 'failed' },
      jobOverrides: { status: 'dead', attempts: 5 }
    });
    await article.update(revision);
    await requeueDeadProcessingJobs({ userId: feed.userId, jobIds: [job.id] });
    expect((await article.reload()).aiAnalysisStatus).toBe('failed');
    await expect(handleArticleEnrichmentJob(await job.reload())).resolves.toEqual({
      status: 'obsolete', reason: 'stale_version'
    });
    expect(mocked.analyzeArticleContent).not.toHaveBeenCalled();
  });

  it('registers and transactionally persists the combined analysis contract', async () => {
    const logger = { log: vi.fn() };
    expect(getProcessingJobHandler('article_enrichment')).toBe(handleArticleEnrichmentJob);
    const { article, job } = await createTarget({
      payloadOverrides: {
        scoreOverrides: { advertisementScore: 4, qualityScore: 97 }
      }
    });
    await Promise.all([
      Tag.create({ articleId: article.id, userId: feed.userId, name: 'feed-tag', tagType: 'feed' }),
      Tag.create({ articleId: article.id, userId: feed.userId, name: 'rule-tag', tagType: 'rule' }),
      Tag.create({ articleId: article.id, userId: feed.userId, name: 'manual-tag', tagType: 'manual' }),
      Tag.create({ articleId: article.id, userId: feed.userId, name: 'legacy-tag', tagType: null }),
      Tag.create({ articleId: article.id, userId: feed.userId, name: 'old-inferred', tagType: 'inferred' })
    ]);

    await expect(executeClaimedProcessingJob(job, { logger })).resolves.toMatchObject({
      status: 'succeeded'
    });

    const persisted = await Article.findByPk(article.id);
    expect(persisted).toMatchObject({
      contentSummaryBullets: ['First fact', 'Second fact'],
      advertisementScore: 4,
      toneScore: 72,
      qualityScore: 97,
      aiAnalysisStatus: 'complete',
      aiAnalysisProvenance: { inputHash: job.payload.expectedAnalysisInputHash,
        contentTextHash: job.payload.expectedContentTextHash, contractVersion: 1 }
    });
    expect(persisted.aiAnalysisCompletedAt).toBeInstanceOf(Date);
    expect(await job.reload()).toMatchObject({ status: 'succeeded', leaseOwner: null });
    expect(mocked.analyzeArticleContent).toHaveBeenCalledWith({
      text: article.contentText,
      title: article.title,
      language: article.language || null,
      categories: ['provider topic'],
      feedName: feed.feedName,
      rateLimitDelayMs: 3000
    }, expect.objectContaining({ useQueueFullFallback: false }));

    const tags = await Tag.findAll({ where: { articleId: article.id }, order: [['name', 'ASC']] });
    expect(tags.map(tag => [tag.name, tag.tagType])).toEqual([
      ['feed-tag', 'feed'],
      ['inferred topic', 'inferred'],
      ['legacy-tag', null],
      ['manual-tag', 'manual'],
      ['provider topic', 'provider'],
      ['rule-tag', 'rule']
    ]);
    expect(logger.log).toHaveBeenCalledTimes(2);
    expect(logger.log.mock.calls[0][0]).toBe(
      `[AiWorker] processing_job.started jobId=${JSON.stringify(job.id)} ` +
      `type="article_enrichment" attempt=1 userId=${feed.userId} ` +
      `target={"articleId":${article.id}}`
    );
    expect(logger.log.mock.calls[1][0]).toMatch(
      new RegExp(
        `^\\[AiWorker\\] processing_job\\.completed jobId="${job.id}" ` +
        `type="article_enrichment" attempt=1 userId=${feed.userId} ` +
        `target=\\{"articleId":${article.id}\\} status="succeeded" ` +
        'processingLatencyMs=\\d+$'
      )
    );
    expect(JSON.stringify(logger.log.mock.calls)).not.toContain(article.contentText);
  });

  it('treats duplicate execution of a completed version as successful and idempotent', async () => {
    const { article, job } = await createTarget();
    await executeClaimedProcessingJob(job);
    mocked.analyzeArticleContent.mockClear();
    const duplicate = await ProcessingJob.create({
      ...job.get({ plain: true }),
      id: undefined,
      dedupeKey: uniqueName('duplicate-enrichment'),
      status: 'running',
      attempts: 1,
      leaseOwner,
      leaseUntil: new Date(Date.now() + 5 * 60 * 1000),
      completedAt: null
    });

    await expect(executeClaimedProcessingJob(duplicate)).resolves.toMatchObject({
      status: 'succeeded',
      result: { status: 'obsolete', reason: 'already_complete' }
    });
    expect(mocked.analyzeArticleContent).not.toHaveBeenCalled();
    expect((await Article.findByPk(article.id)).aiAnalysisStatus).toBe('complete');
  });

  it('accepts pre-language jobs and sends the current language to analysis', async () => {
    const { article, job } = await createTarget();
    await job.update({ payload: {
      ...job.payload,
      expectedAnalysisInputHash: buildArticleAnalysisInputHash({
        article, providerTags: ['provider topic'], includeLanguage: false
      })
    } });
    await handleArticleEnrichmentJob(job);
    expect(mocked.analyzeArticleContent).toHaveBeenCalledWith(
      expect.objectContaining({ language: 'nl-NL' }), expect.anything()
    );
    expect((await article.reload()).aiAnalysisStatus).toBe('complete');
  });

  it('rejects analysis queued for a previous language', async () => {
    const { article, job } = await createTarget();
    await article.update({ language: 'en' });
    await expect(handleArticleEnrichmentJob(job)).resolves.toEqual({ status: 'obsolete', reason: 'stale_version' });
    expect(mocked.analyzeArticleContent).not.toHaveBeenCalled();
  });

  it('completes a stale content-version job without overwriting the revision', async () => {
    const { article, job } = await createTarget();
    await article.update({
      title: 'Newer revised title',
      contentText: 'Newer revised body',
      contentTextHash: uniqueName('newer-content-hash'),
      aiAnalysisStatus: 'pending'
    });

    await expect(executeClaimedProcessingJob(job)).resolves.toMatchObject({
      status: 'succeeded',
      result: { status: 'obsolete', reason: 'stale_version' }
    });
    expect(mocked.analyzeArticleContent).not.toHaveBeenCalled();
    const persisted = await Article.findByPk(article.id);
    expect(persisted.title).toBe('Newer revised title');
    expect(persisted.aiAnalysisStatus).toBe('pending');
  });

  it('rechecks the guarded version after inference before writing results', async () => {
    const { article, job } = await createTarget();
    let finishInference;
    mocked.analyzeArticleContent.mockImplementation(() => new Promise(resolve => {
      finishInference = resolve;
    }));

    const handling = handleArticleEnrichmentJob(job);
    await vi.waitFor(() => expect(finishInference).toBeTypeOf('function'));
    await Article.update({
      title: 'Revision committed during inference',
      contentTextHash: uniqueName('inference-race-hash'),
      aiAnalysisStatus: 'pending'
    }, { where: { id: article.id } });
    finishInference(successfulAnalysis);

    await expect(handling).resolves.toEqual({ status: 'obsolete', reason: 'stale_version' });
    const persisted = await Article.findByPk(article.id);
    expect(persisted.title).toBe('Revision committed during inference');
    expect(persisted.aiAnalysisStatus).toBe('pending');
    expect(persisted.contentSummaryBullets).toBeNull();
  });

  it('completes filtered, disabled, and deleted targets as obsolete without inference', async () => {
    const filtered = await createTarget({ articleOverrides: { filteredInd: true } });
    await expect(executeClaimedProcessingJob(filtered.job)).resolves.toMatchObject({
      status: 'succeeded',
      result: { status: 'obsolete', reason: 'article_filtered' }
    });
    expect((await filtered.article.reload()).aiAnalysisStatus).toBe('skipped');

    const disabled = await createTarget();
    await feed.update({ applyAiAnalysis: false });
    try {
      await expect(executeClaimedProcessingJob(disabled.job)).resolves.toMatchObject({
        status: 'succeeded',
        result: { status: 'obsolete', reason: 'analysis_disabled' }
      });
      expect((await disabled.article.reload()).aiAnalysisStatus).toBe('skipped');
    } finally {
      await feed.update({ applyAiAnalysis: true });
    }

    const deleted = await createTarget();
    await deleted.article.destroy();
    await deleted.job.reload();
    expect(deleted.job.articleId).toBeNull();
    await expect(executeClaimedProcessingJob(deleted.job)).resolves.toMatchObject({
      status: 'succeeded',
      result: { status: 'obsolete', reason: 'article_deleted' }
    });
    expect(mocked.analyzeArticleContent).not.toHaveBeenCalled();
  });

  it('rejects a target article owned by another user', async () => {
    const { job } = await createTarget({
      jobOverrides: { userId: otherUser.id },
      payloadOverrides: { userId: otherUser.id }
    });

    await expect(handleArticleEnrichmentJob(job)).rejects.toMatchObject({
      code: 'PROCESSING_JOB_ARTICLE_OWNERSHIP',
      retryable: false
    });
    expect(mocked.analyzeArticleContent).not.toHaveBeenCalled();
  });

  it.each([{ bullets: [] }, { bullets: ['   '] }])('rejects a missing summary for eligible content %#', async ({ bullets }) => {
    const { article, job } = await createTarget({ articleOverrides: { contentText: 'x'.repeat(500) } });
    mocked.getInferenceStatus.mockResolvedValue({ capabilities: { generation: { configured: true } } });
    mocked.analyzeArticleContent.mockResolvedValue({ ...successfulAnalysis, contentSummaryBullets: bullets });
    await expect(executeClaimedProcessingJob(job)).resolves.toMatchObject({ status: 'dead' });
    expect((await article.reload()).aiAnalysisStatus).toBe('failed');
    expect(article.aiAnalysisCompletedAt).toBeNull();
  });

  it.each([499, 500])('allows scoring without generation for %i characters', async length => {
    const { article, job } = await createTarget({ articleOverrides: { contentText: 'x'.repeat(length) } });
    mocked.getInferenceStatus.mockClear().mockResolvedValue({ capabilities: { generation: { configured: false } } });
    mocked.analyzeArticleContent.mockResolvedValue({ ...successfulAnalysis, contentSummaryBullets: [], tags: [] });
    await expect(handleArticleEnrichmentJob(job)).resolves.toMatchObject({ status: 'completed' });
    expect(mocked.getInferenceStatus).toHaveBeenCalledTimes(length === 500 ? 1 : 0);
    expect((await article.reload()).aiAnalysisStatus).toBe('complete');
  });

  it.each(['capability', 'persistence'])('rejects malformed classification at the %s boundary without retrying', async boundary => {
    const { article, job } = await createTarget();
    if (boundary === 'capability') {
      mocked.analyzeArticleContent.mockRejectedValue(Object.assign(new Error('Classification response is malformed'), {
        code: 'AI_INVALID_RESPONSE'
      }));
    } else {
      mocked.analyzeArticleContent.mockResolvedValue({ qualityScore: 80 });
    }
    await expect(handleArticleEnrichmentJob(job)).rejects.toMatchObject({
      code: 'ARTICLE_ENRICHMENT_INVALID_RESULT', retryable: false
    });
    expect((await article.reload()).contentSummaryBullets).toBeNull();
  });

  it('requeues inference queue saturation without writing default analysis', async () => {
    const logger = { log: vi.fn() };
    const { article, job } = await createTarget();
    mocked.analyzeArticleContent.mockRejectedValue(Object.assign(
      new Error('private article body must not be recorded'),
      {
        code: 'INFERENCE_UNAVAILABLE',
        inferenceErrorCode: 'inference_queue_full',
        requestId: 'queue-full-request'
      }
    ));

    await expect(executeClaimedProcessingJob(job, { logger })).resolves.toMatchObject({
      status: 'pending'
    });

    const persisted = await Article.findByPk(article.id);
    expect(persisted.aiAnalysisStatus).toBe('processing');
    expect(persisted.contentSummaryBullets).toBeNull();
    expect(persisted.qualityScore).not.toBe(83);
    const persistedJob = await job.reload();
    expect(persistedJob).toMatchObject({
      status: 'pending',
      lastErrorCode: 'INFERENCE_QUEUE_FULL',
      lastErrorMessage: 'Article enrichment inference queue is full'
    });
    const failure = await ProcessingFailure.findOne({
      where: { executionId: job.id },
      order: [['id', 'DESC']]
    });
    expect(JSON.stringify(failure?.context || {})).not.toContain('private article body');
    expect(failure?.message).toBe('Article enrichment inference queue is full');
    expect(logger.log).toHaveBeenCalledTimes(2);
    expect(logger.log.mock.calls[0][0]).toContain('[AiWorker] processing_job.started');
    expect(logger.log.mock.calls[1][0]).toMatch(
      new RegExp(
        `^\\[AiWorker\\] processing_job\\.failed jobId="${job.id}" ` +
        `type="article_enrichment" attempt=1 userId=${feed.userId} ` +
        `target=\\{"articleId":${article.id}\\} status="pending" ` +
        'errorCode="INFERENCE_QUEUE_FULL" retryable=true processingLatencyMs=\\d+ ' +
        'availableAt="[^"]+"$'
      )
    );
    expect(JSON.stringify(logger.log.mock.calls)).not.toContain('private article body');
  });

  it.each(['INFERENCE_UNAVAILABLE', 'INFERENCE_CIRCUIT_OPEN'])(
    'preserves the final attempt while %s blocks inference', async code => {
      const { article, job } = await createTarget({ jobOverrides: { attempts: 3, maxAttempts: 3 } });
      mocked.analyzeArticleContent.mockRejectedValue(Object.assign(new Error('offline'), {
        code, retryAfterMs: 90000
      }));
      const start = Date.now();
      const result = await executeClaimedProcessingJob(job);
      expect(result.status).toBe('pending');
      expect(result.lifecycle.deferred).toBe(true);
      expect((await job.reload()).attempts).toBe(2);
      expect(job.availableAt.getTime()).toBeGreaterThanOrEqual(start + 89000);
      expect(job.leaseOwner).toBeNull();
      expect((await article.reload()).aiAnalysisStatus).not.toBe('failed');
    }
  );

  it('dead-letters an exhausted attempt and marks only the guarded article version failed', async () => {
    const { article, job } = await createTarget({
      jobOverrides: { attempts: 3, maxAttempts: 3 }
    });
    mocked.analyzeArticleContent.mockRejectedValue(Object.assign(new Error('execution timed out'), {
      code: 'INFERENCE_TIMEOUT'
    }));

    await expect(executeClaimedProcessingJob(job)).resolves.toMatchObject({ status: 'dead' });

    expect((await job.reload()).status).toBe('dead');
    const persisted = await Article.findByPk(article.id);
    expect(persisted.aiAnalysisStatus).toBe('failed');
    expect(persisted.filteredInd).toBe(false);
    expect(persisted.status).toBe('unread');
  });

  it('marks the guarded article failed when its final attempt expires after a worker crash', async () => {
    const { article, job } = await createTarget({
      jobOverrides: {
        attempts: 3,
        maxAttempts: 3,
        leaseUntil: new Date(Date.now() - 1000)
      }
    });

    const recovered = await recoverExpiredProcessingJobs({ now: new Date(), limit: 10 });
    const recoveredJob = recovered.find(candidate => candidate.id === job.id);
    expect(recoveredJob).toMatchObject({ status: 'dead' });
    await recordRecoveredProcessingJobLease(recoveredJob);

    expect((await article.reload()).aiAnalysisStatus).toBe('failed');
    expect((await job.reload()).status).toBe('dead');
  });

  it('renews the claimed lease while inference is still running', async () => {
    const { job } = await createTarget({
      jobOverrides: { leaseUntil: new Date(Date.now() + 2000) }
    });
    let finishInference;
    mocked.analyzeArticleContent.mockImplementation(() => new Promise(resolve => {
      finishInference = resolve;
    }));
    const originalLeaseUntil = job.leaseUntil;

    const execution = executeClaimedProcessingJob(job, {
      leaseMs: 60_000,
      heartbeatIntervalMs: 10
    });
    await vi.waitFor(() => expect(finishInference).toBeTypeOf('function'));
    await vi.waitFor(async () => {
      const runningJob = await ProcessingJob.findByPk(job.id);
      expect(runningJob.leaseUntil.getTime()).toBeGreaterThan(originalLeaseUntil.getTime());
    });
    finishInference(successfulAnalysis);

    await expect(execution).resolves.toMatchObject({ status: 'succeeded' });
  });
});
