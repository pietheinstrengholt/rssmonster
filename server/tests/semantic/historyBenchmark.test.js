import { expect, it, vi } from 'vitest';
import { writeFile } from 'node:fs/promises';
import { replayHistory } from '../helpers/historyReplay.js';

const { HISTORY_RUN, HISTORY_DATASET, HISTORY_GAP } = process.env;

it.skipIf(!HISTORY_RUN)('replays every eligible arrival and ranks each exposure once', async () => {
  expect(HISTORY_RUN).toMatch(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/);
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const replay = await replayHistory(HISTORY_DATASET, Number(HISTORY_GAP || 30), date => vi.setSystemTime(date));
    expect(replay.population.arrivals).toBe(replay.population.eligible);
    const ids = replay.sessions.flatMap(s => s.articles.map(a => a.id));
    expect(ids.length).toBe(replay.population.exposed);
    expect(new Set(ids).size).toBe(ids.length);
    const file = new URL('../.semantic-regression/benchmarks/' + HISTORY_RUN + '/features.json', import.meta.url);
    await writeFile(file, JSON.stringify(replay), { flag: 'wx', mode: 0o600 });
  } finally {
    vi.useRealTimers();
  }
}, 3600000);
