import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { benchmarkPlan, checkBudget, runCases } from './benchmark.mjs';

const healthy = () => ({ total: 100, available: 70, pressure: 0 });
const plan = { cases: [1, 2, 3, 4], workers: 2, reserve: 10 };

test('browser probes cover unique layouts with bounded concurrency', async () => {
  const browser = benchmarkPlan('browser');
  assert.equal(browser.workers, 2);
  assert.equal(benchmarkPlan('browser', '1').workers, 1);
  assert.equal(new Set(browser.cases.map(args => args.join(' '))).size, 23);
  assert.throws(() => benchmarkPlan('browser', '3'));
  assert.throws(() => benchmarkPlan('all'));
  let active = 0;
  let peak = 0;
  const seen = [];
  await runCases(plan, async value => {
    seen.push(value);
    peak = Math.max(peak, ++active);
    await setImmediate();
    active--;
  }, healthy);
  assert.deepEqual(seen, plan.cases);
  assert.equal(peak, 2);
});

test('native cases run serially and skip unsupported thread counts', () => {
  const native = benchmarkPlan('inference', undefined, 5);
  assert.equal(native.workers, 1);
  assert.deepEqual(native.cases.map(args => args.at(-1)), ['auto', '4', 'auto', '4', 'auto', '4']);
  const isolated = benchmarkPlan('inference', 'worker', 5);
  assert.equal(isolated.workers, 1);
  assert.deepEqual(isolated.cases, native.cases.map(args => [...args, '--worker']));
  assert.throws(() => benchmarkPlan('inference', '2'));
});

test('preflight accounts for reserve and rejects high pressure', async () => {
  checkBudget(healthy(), 50);
  assert.throws(() => checkBudget({ ...healthy(), pressure: 1 }), /pressure/);
  await assert.rejects(runCases({ ...plan, reserve: 51 }, assert.fail, healthy), /headroom/);
});

test('a failed case cancels the other worker and pending cases', async () => {
  const started = [];
  await assert.rejects(runCases(plan, async (value, signal) => {
    started.push(value);
    if (value === 1) throw new Error('probe failed');
    await new Promise(resolve => signal.addEventListener('abort', resolve));
    assert.ok(signal.aborted);
  }, healthy), /probe failed/);
  assert.deepEqual(started, [1, 2]);
});

test('memory loss during a case cancels active work and stops further launches', async () => {
  let started = 0;
  await assert.rejects(runCases(plan, async (_, signal) => {
    started++;
    await new Promise(resolve => signal.addEventListener('abort', resolve));
  }, () => started === 2 ? { total: 100, available: 19 } : healthy()), /headroom/);
  assert.equal(started, 2);
});

test('mixed HTTP benchmark isolates each thread budget and reserves memory for all models', () => {
  const mixed = benchmarkPlan('mixed', undefined, 6);
  assert.equal(mixed.workers, 1);
  assert.deepEqual(mixed.cases.map(args => args.at(-1)), ['auto', '4', '6']);
  assert.ok(mixed.reserve >= 6 * 1024 ** 3);
  assert.throws(() => benchmarkPlan('mixed', '2'));
  assert.deepEqual(benchmarkPlan('mixed', '4', 4).cases, [mixed.cases[1]]);
});

test('summary quality runs once without competing model sessions', () => {
  const quality = benchmarkPlan('summaries');
  assert.equal(quality.workers, 1);
  assert.deepEqual(quality.cases, [['--import', './scripts/offline.js', 'scripts/benchmark-summaries.js']]);
  assert.throws(() => benchmarkPlan('summaries', '2'));
});
