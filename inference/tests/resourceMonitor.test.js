import { expect, it, vi } from 'vitest';
import { startResourceMonitor } from '../src/resourceMonitor.js';
import { LOCAL_INFERENCE_PRIORITIES, runLocalInference } from '../src/queue/localInferencePriorityGate.js';

it('reports bounded intervals without request data and stops with the listener', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const logger = { log: vi.fn() };
  const stop = startResourceMonitor(logger);
  try {
    await runLocalInference(() => 'private output', {
      priority: LOCAL_INFERENCE_PRIORITIES.generation, operation: 'private operation', requestId: 'private id'
    });
    vi.advanceTimersByTime(60000);
    expect(logger.log.mock.calls[0][1]).toMatchObject({
      rss: expect.any(Number), heapUsed: expect.any(Number), external: expect.any(Number),
      cpuCores: expect.any(Number), loopUtilization: expect.any(Number), loopDelayP95Ms: expect.any(Number),
      local: { generation: { executions: 1, waitMs: expect.any(Number), executionMs: expect.any(Number) } }
    });
    expect(JSON.stringify(logger.log.mock.calls)).not.toContain('private');
    vi.advanceTimersByTime(60000);
    expect(logger.log.mock.calls[1][1].local).toEqual({});
    stop();
    vi.advanceTimersByTime(60000);
    expect(logger.log).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    vi.useRealTimers();
  }
});
