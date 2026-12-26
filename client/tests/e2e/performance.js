import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { session } from './session.js';
import { check, eventually } from './counts.js';
import { action, row, search, select } from './controls.js';

const minutes = Number(process.env.E2E_MINUTES ?? 30);
assert.ok(Number.isFinite(minutes) && minutes > 0 && minutes <= 60, 'Use 0 < E2E_MINUTES <= 60');

test('mixed reading session reconciles every cycle without a page reload', async t => {
  const s = await session(t, { size: 120, scroll: false });
  const { page, peer } = s;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  let requests = 0;
  page.context().on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) requests++;
  });
  const started = performance.now();
  const end = started + minutes * 60000;
  let cycle = 0;
  const first = [s.articles[0].id];
  const sample = async (label, latency = 0) => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const { JSHeapUsedSize, Nodes, TaskDuration } = Object.fromEntries(metrics.map(m => [m.name, m.value]));
    t.diagnostic(JSON.stringify({ label, cycle, elapsedMs: Math.round(performance.now() - started),
      latencyMs: Math.round(latency), requests, JSHeapUsedSize, Nodes, TaskDuration,
      renderedRows: await page.locator('[data-index]').count() }));
  };
  await check(s);
  await sample('start');
  do {
    cycle++;
    await row(page, 15).scrollIntoViewIfNeeded();
    await page.locator('[data-loaded-count]').evaluate(el => { el.scrollTop = 0; });
    const before = performance.now();
    await action(page, 'Save article');
    await check(s, [], first);
    const latency = performance.now() - before;
    await action(page, 'Mark as read');
    await check(s, first, first);
    await action(page, 'Mark as unread');
    await check(s, [], first);
    await action(page, 'Remove from saved');
    await check(s);
    await select(page, cycle % 2 ? 'Windows 11' : 'Silksong');
    await row(page, 0).waitFor();
    await search(page, 'title:"report 0"');
    await eventually(async () => assert.equal(await page.locator('[data-loaded-count]').getAttribute('data-loaded-count'), '1'));
    await select(page, 'South');
    await eventually(async () => assert.equal(Number(await row(page, 0).getAttribute('data-article-id')), s.articles[1].id));
    await select(page, 'All categories');
    await eventually(async () => assert.equal(Number(await row(page, 0).getAttribute('data-article-id')), first[0]));
    await peer.bringToFront();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.bringToFront();
    await page.getByRole('navigation', { name: 'Mobile article toolbar' }).waitFor();
    await check(s);
    await page.setViewportSize({ width: 1366, height: 850 });
    await page.getByRole('navigation', { name: 'Article toolbar', exact: true }).waitFor();
    await check(s);
    await sample('cycle', latency);
    await sleep(Math.min(15000, Math.max(0, end - performance.now())));
  } while (performance.now() < end);
  await check(s);
  await sample('end');
});
