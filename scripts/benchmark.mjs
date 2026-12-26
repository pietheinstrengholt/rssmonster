import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { availableParallelism, freemem, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const GiB = 1024 ** 3;
const root = fileURLToPath(new URL('../', import.meta.url));

export function benchmarkPlan(suite, workers, capacity = availableParallelism()) {
  if (suite === 'summaries') {
    if (workers !== undefined) throw new Error('Summaries run serially');
    return { workers: 1, reserve: 3 * GiB,
      cases: [['--import', './scripts/offline.js', 'scripts/benchmark-summaries.js']] };
  }
  if (suite === 'mixed') {
    const budgets = ['auto', ...[4, 6].filter(n => n <= capacity).map(String)];
    if (workers !== undefined && !budgets.includes(workers)) throw new Error('Unsupported mixed thread budget');
    return { workers: 1, reserve: 7 * GiB, cases: (workers ? [workers] : budgets)
      .map(n => ['--import', './scripts/offline.js', 'scripts/benchmark-mixed.js', n]) };
  }
  if (suite === 'inference') {
    if (workers !== undefined && workers !== 'worker') throw new Error('Inference measurements run serially');
    const flags = workers === 'worker' ? ['--worker'] : [];
    const budgets = ['auto', ...[4, 6, 8].filter(n => n <= capacity)];
    return { workers: 1, reserve: 3 * GiB, cases: ['embedding', 'scoring', 'generation']
      .flatMap(model => budgets.map(n => ['scripts/benchmark-local.js', model, String(n), ...flags])) };
  }
  if (suite !== 'browser') throw new Error('Choose browser, inference, mixed or summaries');
  const count = workers === undefined ? 2 : Number(workers);
  if (![1, 2].includes(count)) throw new Error('Use one or two browser workers');
  const cases = [[], ['--continuous'], ['--mobile-refresh']];
  for (const mode of ['expanded', 'headlines', 'reader', 'summarized', 'summaryBullets']) {
    for (const width of [1366, 390]) cases.push(['--scale', '1000', mode, String(width)]);
    if (['expanded', 'headlines', 'reader'].includes(mode)) cases.push(['--scale', '5000', mode, '1366']);
  }
  for (const width of [767, 768, 820, 879, 880, 1023, 1024]) {
    cases.push(['--scale', '200', 'reader', String(width)]);
  }
  return { workers: count, reserve: count * GiB, cases: cases.map(args => ['scripts/test-article-browser.js', ...args]) };
}

export function memorySnapshot() {
  const total = totalmem();
  // Linux free memory alone excludes reclaimable cache. Respect tighter container limits too.
  const available = process.platform === 'linux'
    ? Number(readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/)[1]) * 1024
    : freemem();
  const limit = process.constrainedMemory();
  const pressure = existsSync('/proc/pressure/memory')
    ? Number(readFileSync('/proc/pressure/memory', 'utf8').match(/full avg10=([0-9.]+)/)?.[1] ?? 0)
    : 0;
  return { pressure, total: limit ? Math.min(limit, total) : total, available: limit ? Math.min(available, process.availableMemory()) : available };
}

export function checkBudget({ total, available, pressure }, reserve = 0) {
  if (pressure >= 1) throw new Error('Benchmark stopped due to Linux memory pressure');
  if (!(total > 0 && available - reserve >= total * 0.2)) {
    throw new Error('Benchmark stopped to preserve 20% memory headroom');
  }
}

export async function runCases(plan, execute, snapshot = memorySnapshot) {
  checkBudget(snapshot(), plan.reserve);
  const controller = new AbortController();
  const pending = plan.cases.values();
  const monitor = setInterval(() => {
    try { checkBudget(snapshot()); } catch (error) { controller.abort(error); }
  }, 500);
  async function worker() {
    for (const args of pending) {
      controller.signal.throwIfAborted();
      checkBudget(snapshot());
      await execute(args, controller.signal);
      controller.signal.throwIfAborted();
    }
  }
  try {
    await Promise.all(Array.from({ length: plan.workers }, worker));
  } catch (error) {
    controller.abort(error);
    throw controller.signal.reason;
  } finally {
    clearInterval(monitor);
  }
}

function execute(cwd, args, signal) {
  console.log('Running', ...args);
  return new Promise((resolveCase, reject) => {
    const child = spawn(process.execPath, args, { cwd, stdio: 'inherit', signal });
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolveCase() : reject(new Error('Failed ' + args.join(' '))));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const plan = benchmarkPlan(process.argv[2], process.argv[3]);
  console.log({ workers: plan.workers, cases: plan.cases.length, ...memorySnapshot() });
  const cwd = resolve(root, process.argv[2] === 'browser' ? 'client' : 'inference');
  await runCases(plan, execute.bind(null, cwd));
}
