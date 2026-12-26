import assert from 'node:assert/strict';

// Jump a cursor page at a time, independently of how many rows Vue mounts.
export async function measureArticleWindow({ browser, url, respond, total, viewMode, width }) {
  const context = await browser.newContext({
    viewport: { width, height: width < 768 ? 844 : 850 }, hasTouch: width < 1024, serviceWorkers: 'block'
  });
  await context.addCookies([{ name: 'rssmonster-v3-token', value: 'test', url }]);
  await context.route('**/api/**', respond);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const session = await context.newCDPSession(page);
  await session.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await session.send('Performance.getMetrics'))
    .metrics.map(({ name, value }) => [name, value]));
  await page.goto(url);
  const list = page.locator('[data-loaded-count]');
  await list.locator('[data-index]').first().waitFor();
  // The navigation reset also runs on a 250 ms timer for iOS.
  await page.waitForTimeout(300);
  const start = await metrics();
  const result = await list.evaluate(async (list, total) => {
    let root = list;
    while (root && !/auto|scroll|overlay/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    root ||= document.scrollingElement;
    const frame = () => new Promise(requestAnimationFrame);
    let peakElements = 0;
    for (let count = 20; count <= total; count += 20) {
      const deadline = performance.now() + 5000;
      while (Number(list.dataset.loadedCount) < count) {
        if (performance.now() > deadline) throw Error('Pagination stopped before Article ' + count);
        await frame();
      }
      root.scrollTo({ top: root.scrollHeight, behavior: 'instant' });
      await frame();
      peakElements = Math.max(peakElements, document.getElementsByTagName('*').length);
    }
    await frame();
    const lastId = list.querySelector('[data-index="' + (total - 1) + '"]')?.dataset.articleId;
    return { peakElements, lastId };
  }, total);
  await session.send('HeapProfiler.collectGarbage');
  const end = await metrics();
  const backP95 = await list.evaluate(async list => {
    let root = list;
    while (root && !/auto|scroll|overlay/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    root ||= document.scrollingElement;
    const times = [];
    for (let i = 79; i >= 0; i--) {
      const start = performance.now();
      root.scrollTo({ top: (root.scrollHeight - root.clientHeight) * i / 79, behavior: 'instant' });
      await new Promise(requestAnimationFrame);
      times.push(performance.now() - start);
    }
    return Math.round(times.sort((a, b) => a - b)[75]);
  });
  await list.locator('[data-index="0"]').waitFor({ state: 'attached' });
  // Simulate content arriving above the reading line and subsequently collapsing.
  const drift = await list.evaluate(async list => {
    const settle = () => new Promise(resolve => setTimeout(resolve, 200));
    const anchor = list.querySelector('[data-index="2"]');
    anchor.scrollIntoView({ block: 'start', behavior: 'instant' });
    await settle();
    const before = list.querySelector('[data-index="1"]');
    const top = () => anchor.getBoundingClientRect().top;
    const start = top();
    const lateContent = document.createElement('div');
    lateContent.style.height = '175px';
    (before.querySelector('.article-body') || before).append(lateContent);
    await settle();
    const growth = Math.abs(top() - start);
    lateContent.remove();
    await settle();
    if (!anchor.isConnected) throw Error('Lost the reading position');
    return Math.max(growth, Math.abs(top() - start));
  });
  console.log(JSON.stringify({ total, viewMode, width, ...result, backP95, drift,
    heapMiB: Math.round(end.JSHeapUsedSize / 1048576),
    taskMs: Math.round((end.TaskDuration - start.TaskDuration) * 1000) }));
  assert.equal(result.lastId, '1');
  assert.ok(result.peakElements <= 4000);
  assert.ok(drift <= 8, 'Reading position moved by ' + drift + ' pixels');
  assert.deepEqual(errors, []);
}
