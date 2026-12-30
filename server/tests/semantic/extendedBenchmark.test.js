import { expect, it, vi } from 'vitest';
import { writeFile } from 'node:fs/promises';
import { runExtendedBenchmark } from '../helpers/extendedReplay.js';

const { EXTENDED_RUN, EXTENDED_DATASET } = process.env;

// The private history is opt-in. The normal semantic trace needs only its existing public fixtures.
it.skipIf(!EXTENDED_RUN)('reports ten incremental batches and paired contamination checks', async () => {
  expect(EXTENDED_RUN).toMatch(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/);
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const report = await runExtendedBenchmark(EXTENDED_DATASET, date => vi.setSystemTime(date));
    expect(report.phases).toHaveLength(10);
    expect(report.held.probes).toHaveLength(160);
    for (const phase of report.phases) {
      expect(phase.metrics.Arrivals).toBe(1000);
      expect(phase.metrics['Finite scores']).toBe(1000);
    }
    const file = new URL('../.semantic-regression/benchmarks/' + EXTENDED_RUN + '/extended-results.json', import.meta.url);
    await writeFile(file, JSON.stringify(report), { flag: 'wx', mode: 0o600 });
  } finally {
    vi.useRealTimers();
  }
}, 1200000);
