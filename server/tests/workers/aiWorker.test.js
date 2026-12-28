import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAiWorker,
  getAiWorkerConfig,
  isAiWorkerEntryPoint
} from '../../src/workers/aiWorker.js';

const originalExitCode = process.exitCode;

const dependenciesFor = overrides => ({
  claimProcessingJobs: vi.fn().mockResolvedValue([]),
  closeDatabase: vi.fn().mockResolvedValue(undefined),
  executeProcessingJob: vi.fn().mockResolvedValue({ status: 'succeeded' }),
  isCrawlPriorityLeaseActive: vi.fn().mockResolvedValue(false),
  loadProcessingJobOperationalSnapshot: vi.fn().mockResolvedValue({
    event: 'processing_jobs.snapshot'
  }),
  recordRecoveredProcessingJobLease: vi.fn().mockResolvedValue(undefined),
  recoverExpiredProcessingJobs: vi.fn().mockResolvedValue([]),
  ...overrides
});

const config = overrides => ({
  pollIntervalMs: 1,
  concurrency: 1,
  shutdownTimeoutMs: 100,
  reportIntervalMs: 60_000,
  ...overrides
});

afterEach(() => {
  process.exitCode = originalExitCode;
  vi.restoreAllMocks();
});

describe('AI worker', () => {
  it('recognizes direct and PM2 entry points and validates configuration', () => {
    const workerPath = new URL('../../src/workers/aiWorker.js', import.meta.url).pathname;
    expect(isAiWorkerEntryPoint({ argv: ['node', workerPath], env: {} })).toBe(true);
    expect(isAiWorkerEntryPoint({
      argv: ['node', '/pm2/ProcessContainerFork.js'],
      env: { pm_exec_path: workerPath }
    })).toBe(true);
    expect(getAiWorkerConfig({})).toEqual({
      pollIntervalMs: 1000,
      concurrency: 1,
      shutdownTimeoutMs: 30_000,
      reportIntervalMs: 60_000,
      personalizationCheckIntervalMs: 3_600_000,
      personalizationMaxAgeMs: 86_400_000,
      personalizationBatchSize: 25
    });
  });

  it('blocks enrichment for a 30-minute outage, keeps unrelated jobs eligible and probes one job', async () => {
    const type = 'article_enrichment';
    let now = 0;
    const snapshots = [];
    const claims = [];
    const dependencies = dependenciesFor({
      inferenceReady: vi.fn(async () => now >= 1_800_000),
      claimProcessingJobs: async options => {
        claims.push(options);
        if (claims.length === 1) return [{ type }];
        if (now < 1_800_000) {
          now += 30000;
          return [];
        }
        if (claims.length > 62) void worker.shutdown();
        return claims.length === 62 ? [{ type }] : [];
      },
      executeProcessingJob: vi.fn()
        .mockResolvedValueOnce({ status: 'pending', lifecycle: { deferred: true, availableAt: new Date(30000) } })
        .mockResolvedValue({ status: 'succeeded' })
    });
    const worker = createAiWorker({
      now: () => now, config: config({ concurrency: 1 }), loadDependencies: async () => dependencies,
      logger: { error: vi.fn(), log: vi.fn() }, registerProcessHandlers: false,
      healthReporter: state => snapshots.push(state)
    });
    await worker.start();
    expect(claims.slice(1, 61).every(o => o.excludeTypes?.includes(type))).toBe(true);
    expect(dependencies.inferenceReady).toHaveBeenCalledTimes(60);
    expect(claims[61]).toEqual({ limit: 1, probeType: type });
    expect(snapshots.some(state => state.inferencePausedUntil?.[type])).toBe(true);
    expect(snapshots.filter(state => state.status === 'paused').every(state => state.lastSuccessAt === null)).toBe(true);
    expect(dependencies.executeProcessingJob).toHaveBeenCalledTimes(2);
    expect(snapshots.at(-1)).toMatchObject({ inferencePausedUntil: {}, lastSuccessAt: expect.any(String) });
  });

  it('pauses claims during the database-visible crawl lease and resumes afterward', async () => {
    const job = { id: 'job-after-crawl' };
    const dependencies = dependenciesFor({
      isCrawlPriorityLeaseActive: vi.fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValue(false),
      claimProcessingJobs: vi.fn().mockResolvedValueOnce([job]),
      executeProcessingJob: vi.fn(async () => {
        void worker.shutdown('test complete');
        return { status: 'succeeded' };
      })
    });
    const healthReporter = vi.fn().mockResolvedValue(undefined);
    const worker = createAiWorker({
      config: config(),
      loadDependencies: async () => dependencies,
      logger: { error: vi.fn(), log: vi.fn() },
      registerProcessHandlers: false,
      healthReporter
    });

    await worker.start();

    expect(healthReporter.mock.calls[0][0].status).toBe('starting');
    expect(dependencies.isCrawlPriorityLeaseActive).toHaveBeenCalledTimes(2);
    expect(dependencies.claimProcessingJobs).toHaveBeenCalledOnce();
    expect(dependencies.executeProcessingJob).toHaveBeenCalledOnce();
    expect(healthReporter.mock.calls.some(([state]) => state.status === 'paused')).toBe(true);
    expect(dependencies.closeDatabase).toHaveBeenCalledOnce();
  });

  it('uses configured concurrency for claim and recovery', async () => {
    const dependencies = dependenciesFor({
      claimProcessingJobs: vi.fn(async () => {
        void worker.shutdown('test complete');
        return [];
      })
    });
    const healthReporter = vi.fn().mockResolvedValue(undefined);
    const worker = createAiWorker({
      config: config({ concurrency: 4 }),
      loadDependencies: async () => dependencies,
      logger: { error: vi.fn(), log: vi.fn() },
      registerProcessHandlers: false,
      healthReporter
    });

    await worker.start();

    expect(dependencies.recoverExpiredProcessingJobs).toHaveBeenCalledWith({ limit: 4 });
    expect(dependencies.claimProcessingJobs).toHaveBeenCalledWith({ limit: 4 });
    expect(healthReporter.mock.calls.some(([state]) => state.concurrency === 4)).toBe(true);
  });

  it('retains operational snapshots in health reporting without logging them', async () => {
    const snapshot = {
      event: 'processing_jobs.snapshot',
      pendingByType: {},
      runningCount: 0
    };
    const dependencies = dependenciesFor({
      loadProcessingJobOperationalSnapshot: vi.fn().mockResolvedValue(snapshot)
    });
    const logger = { error: vi.fn(), log: vi.fn() };
    const healthReporter = vi.fn().mockResolvedValue(undefined);
    const worker = createAiWorker({
      config: config(),
      loadDependencies: async () => dependencies,
      logger,
      registerProcessHandlers: false,
      healthReporter
    });
    dependencies.claimProcessingJobs.mockImplementation(async () => {
      void worker.shutdown('test complete');
      return [];
    });

    await worker.start();

    expect(dependencies.loadProcessingJobOperationalSnapshot).toHaveBeenCalledOnce();
    expect(healthReporter.mock.calls.some(
      ([state]) => state.operationalSnapshot === snapshot
    )).toBe(true);
    expect(logger.log.mock.calls.some(([value]) => typeof value === 'object')).toBe(false);
    expect(JSON.stringify(logger.log.mock.calls)).not.toContain('processing_jobs.snapshot');
  });

  it('periodically recovers leases that expire after worker startup', async () => {
    const expiredJob = { id: 'expired-after-startup', status: 'dead' };
    let recoveryCalls = 0;
    const dependencies = dependenciesFor({
      recoverExpiredProcessingJobs: vi.fn(async () => {
        recoveryCalls += 1;
        if (recoveryCalls < 2) return [];
        void worker.shutdown('recovery observed');
        return [expiredJob];
      })
    });
    const worker = createAiWorker({
      config: config({ reportIntervalMs: 1 }),
      loadDependencies: async () => dependencies,
      logger: { error: vi.fn(), log: vi.fn() },
      registerProcessHandlers: false
    });

    await worker.start();

    expect(dependencies.recoverExpiredProcessingJobs.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(dependencies.recordRecoveredProcessingJobLease).toHaveBeenCalledWith(expiredJob);
  });

  it('waits for bounded in-flight work before closing the database', async () => {
    let finishJob;
    const jobExecution = new Promise(resolve => {
      finishJob = resolve;
    });
    const dependencies = dependenciesFor({
      claimProcessingJobs: vi.fn().mockResolvedValueOnce([{ id: 'slow-job' }]),
      executeProcessingJob: vi.fn(() => jobExecution)
    });
    const worker = createAiWorker({
      config: config(),
      loadDependencies: async () => dependencies,
      logger: { error: vi.fn(), log: vi.fn() },
      registerProcessHandlers: false
    });

    const workerPromise = worker.start();
    await vi.waitFor(() => expect(dependencies.executeProcessingJob).toHaveBeenCalledOnce());
    const shutdownPromise = worker.shutdown('SIGTERM');
    expect(dependencies.closeDatabase).not.toHaveBeenCalled();
    finishJob({ status: 'succeeded' });
    await shutdownPromise;
    await workerPromise;

    expect(dependencies.closeDatabase).toHaveBeenCalledOnce();
  });

  it('checks elapsed refreshes after crawl pauses and only once per configured interval', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-15T12:00:00Z'));
    const scheduledAt = [];
    let polls = 0;
    const dependencies = dependenciesFor({
      isCrawlPriorityLeaseActive: async () => {
        polls++;
        if (polls === 1) return true;
        if (polls === 4) vi.setSystemTime(new Date(Date.now() + 3600000));
        if (polls === 5) void worker.shutdown('schedule verified');
        return false;
      },
      enqueueDuePersonalizationRefreshes: async ({ now }) => {
        scheduledAt.push({ time: now.getTime(), poll: polls });
        return { queuedUserIds: [] };
      }
    });
    const worker = createAiWorker({ config: config({ personalizationCheckIntervalMs: 3600000 }),
      loadDependencies: async () => dependencies, logger: { error: vi.fn(), log: vi.fn() }, registerProcessHandlers: false });
    try {
      await worker.start();
      expect(scheduledAt.map(value => value.poll)).toEqual([2, 4]);
      expect(scheduledAt[1].time - scheduledAt[0].time).toBe(3600000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('continues consuming jobs when the elapsed refresh check fails', async () => {
    const completed = [];
    const dependencies = dependenciesFor({
      enqueueDuePersonalizationRefreshes: async () => { throw new Error('scheduler unavailable'); },
      claimProcessingJobs: vi.fn().mockResolvedValueOnce([{ id: 'existing-job' }]),
      executeProcessingJob: async job => {
        completed.push(job.id); void worker.shutdown('consumed existing work'); return { status: 'succeeded' };
      }
    });
    const errors = [];
    const worker = createAiWorker({ config: config(), loadDependencies: async () => dependencies,
      logger: { error: (...values) => errors.push(values), log: vi.fn() }, registerProcessHandlers: false });
    await worker.start();
    expect(completed).toEqual(['existing-job']);
    expect(errors.some(([message]) => message.includes('Personalization scheduling failed'))).toBe(true);
  });
});
