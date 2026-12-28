import test from 'node:test';
import assert from 'node:assert/strict';
import { timeSidebar } from './sidebar.js';
import { session } from './session.js';
import { check, eventually, pendingCount } from './counts.js';
import { action, button, row, search, select, settings } from './controls.js';

const articleId = async (page, index) => Number(await row(page, index).getAttribute('data-article-id'));

test('retry a failed continuation without skipping or duplicating Articles', async t => {
  const s = await session(t, { size: 45, scroll: false });
  const { page } = s;
  const cursors = [];
  await page.route('**/api/articles?*cursor=*', route => {
    cursors.push(new URL(route.request().url()).searchParams.get('cursor'));
    return cursors.length === 1 ? route.abort('failed') : route.continue();
  });
  for (let i = 0; i < s.articles.length; i++) {
    if (i === 20) {
      await button(page.getByRole('alert'), 'Try again').waitFor();
      assert.equal(cursors.length, 1);
      await button(page.getByRole('alert'), 'Try again').click();
    }
    await row(page, i).scrollIntoViewIfNeeded();
    assert.equal(await articleId(page, i), s.articles[i].id);
  }
  assert.equal(cursors[0], cursors[1]);
  await check(s);
});

test('retry initial list load after a connection failure', async t => {
  const s = await session(t);
  await s.page.route('**/api/articles?*', route => route.abort('failed'), { times: 1 });
  await s.page.reload();
  await button(s.page.getByRole('alert'), 'Try again').click();
  assert.equal(await articleId(s.page, 0), s.articles[0].id);
  await check(s);
});

for (const dismiss of [false, true]) {
  test(dismiss ? 'dismiss arrivals without changing the open snapshot' : 'new-only marking preserves older unread Articles', async t => {
    const s = await session(t, { clock: true, scroll: false });
    await check(s);
    const id = await s.arrive('Windows 11 Silksong update');
    await s.page.clock.fastForward(301000);
    await s.page.getByText('1 new article', { exact: true }).waitFor();
    assert.equal(await articleId(s.page, 0), s.articles[0].id);
    if (dismiss) {
      await button(s.page, 'Dismiss new articles banner').click();
      assert.equal(await button(s.page, 'Show new only').count(), 0);
      assert.equal(await articleId(s.page, 0), s.articles[0].id);
    } else {
      await button(s.page, 'Show new only').click();
      await eventually(async () => assert.equal(await articleId(s.page, 0), id));
      await button(s.page, 'Mark 1 as read').click();
    }
    await s.peer.reload();
    await check(s, dismiss ? [] : [id]);
  });
}

test('offline download survives reload and reconciles saved state', async t => {
  const s = await session(t, { offline: true, size: 8 });
  const { page } = s;
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  // Let the controlling worker cache optional Article modules during an online visit.
  await page.reload();
  await page.getByRole('button', { name: /Show quality breakdown/ }).first().waitFor();
  await settings(page, 'Offline reading');
  await page.getByRole('switch', { name: 'Enable offline reading' }).check();
  await page.getByText(/8 of 100 articles available offline/).waitFor();
  await button(page, 'Close settings').click();
  await page.context().setOffline(true);
  await page.reload();
  const banner = page.getByText(/Downloaded articles · Offline reading/);
  await banner.waitFor();
  const saved = await articleId(page, 0);
  await action(page, 'Save article');
  await eventually(async () => assert.equal(await pendingCount(page), 1));
  await action(page, 'Mark as read');
  await eventually(async () => assert.equal(await pendingCount(page), 2));
  await page.reload();
  await banner.waitFor();
  const current = (await s.rows()).find(article => article.id === saved);
  assert.equal(current.savedInd, 0);
  assert.equal(current.status, 'unread');
  assert.equal(await pendingCount(page), 2);
  await page.context().setOffline(false);
  await banner.waitFor({ state: 'hidden' });
  await check(s, [saved], [saved]);
});

test('search replaces an obsolete query and recovers from empty results', async t => {
  const s = await session(t, { scroll: false });
  const { page } = s;
  const gate = Promise.withResolvers();
  await page.route('**/api/articles?*Silksong*', async route => {
    await gate.promise;
    await route.continue();
  }, { times: 1 });
  const stale = page.waitForRequest('**/api/articles?*Silksong*');
  await search(page, 'title:Silksong');
  await stale;
  try {
    await search(page, 'title:nomatches');
    await row(page, 0).waitFor({ state: 'detached' });
  } finally { gate.resolve(); }
  await search(page, 'title:"Windows 11" unread:true');
  await row(page, 0).waitFor();
  await eventually(async () => assert.equal(await page.locator('[data-loaded-count]').getAttribute('data-loaded-count'), '20'));
  await row(page, 19).scrollIntoViewIfNeeded();
  assert.equal(await articleId(page, 22), s.articles[22].id);
  await check(s);
});

for (const scroll of [true, false]) {
  test('Reader navigation ignores typing with scroll marking ' + scroll, async t => {
    const s = await session(t, { mode: 'reader', scroll });
    await row(s.page, 0).locator('.article-reader__selection').click();
    await row(s.page, 0).locator('.article-reader__selection').blur();
    await s.page.keyboard.press('j');
    await check(s, [s.articles[0].id]);
    const input = s.page.getByLabel('Search articles', { exact: true });
    await input.focus();
    await input.press('k');
    assert.equal(await input.inputValue(), 'k');
    await input.fill('');
    await input.blur();
    await s.page.keyboard.press('ArrowUp');
    await check(s, s.articles.slice(0, 2).map(a => a.id));
  });
}

test('Save and Mark original as opened close adjacent menus without reading an Event', async t => {
  const s = await session(t, { grouped: true, mode: 'summarized' });
  const { page, articles } = s;
  const trigger = i => button(row(page, i), 'Article actions');
  await action(page, 'Save article');
  assert.equal(await trigger(0).getAttribute('aria-expanded'), 'false');
  await trigger(1).click();
  await page.getByRole('menuitem', { name: 'Mark original as opened', exact: true }).click();
  assert.equal(await trigger(1).getAttribute('aria-expanded'), 'false');
  await check(s, [], [articles[0].id], [articles[2].id]);
});

test('saved and opened states survive a change of layout width and reload', async t => {
  const s = await session(t);
  const target = [s.articles[0].id];
  await action(s.page, 'Save article');
  await check(s, [], target);
  await action(s.page, 'Mark original as opened');
  await check(s, [], target, target);
  await s.page.setViewportSize({ width: 390, height: 844 });
  await s.page.reload();
  await check(s, [], target, target);
  await action(s.page, 'Remove from saved');
  await check(s, [], [], target);
});

test('restart after a continuation no longer matches the original sort', async t => {
  const s = await session(t, { size: 45, scroll: false });
  const { page } = s;
  await page.route('**/api/articles?*cursor=*', async route => {
    const url = new URL(route.request().url());
    url.searchParams.set('sort', 'asc');
    await route.continue({ url: url.href });
  }, { times: 1 });
  const original = await row(page, 0).elementHandle();
  const rejected = page.waitForResponse(r => r.url().includes('cursor=') && r.status() >= 400);
  const restarted = page.waitForRequest(r => {
    const url = new URL(r.url());
    return url.pathname === '/api/articles' && url.searchParams.get('pagination') === 'cursor' && !url.searchParams.has('cursor');
  });
  await row(page, 19).scrollIntoViewIfNeeded();
  assert.equal((await (await rejected).json()).error.restartRequired, true);
  await (await restarted).response();
  await page.waitForFunction(el => !el.isConnected, original);
  for (let i = 0; i < 20; i++) {
    await row(page, i).scrollIntoViewIfNeeded();
    assert.equal(await articleId(page, i), s.articles[i].id);
  }
  assert.equal(await articleId(page, 20), s.articles[20].id);
  await check(s);
});

test('obsolete continuation cannot replace a different Category', async t => {
  const s = await session(t, { size: 50, scroll: false });
  const { page } = s;
  const gate = Promise.withResolvers();
  await page.route('**/api/articles?*cursor=*', async route => {
    const response = await route.fetch();
    await gate.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  const request = page.waitForRequest('**/api/articles?*cursor=*');
  await row(page, 19).scrollIntoViewIfNeeded();
  await request;
  try {
    await select(page, 'South');
    await eventually(async () => assert.equal(await articleId(page, 0), s.articles[1].id));
  } finally { gate.resolve(); }
  await row(page, 19).scrollIntoViewIfNeeded();
  assert.equal(await articleId(page, 20), s.articles[41].id);
  await check(s);
});

test('an empty search recovers from malformed syntax without writes', async t => {
  const s = await session(t);
  await search(s.page, 'title:absent');
  await row(s.page, 0).waitFor({ state: 'detached' });
  await search(s.page, 'quality:>bogus');
  await eventually(async () => assert.ok(await s.page.getByLabel('Search articles', { exact: true }).getAttribute('title')));
  await search(s.page, 'title:Silksong');
  assert.equal(await articleId(s.page, 0), s.articles[0].id);
  await check(s);
});

test('time sidebar navigation from Daily briefing through the first Feed', async t => {
  const s = await session(t, { size: 6, tagged: true, scroll: false, mode: 'summarized', grouped: true });
  // The first two fixture Articles share an Event represented by the first.
  const ids = s.articles.filter((_, index) => index !== 1).map(article => article.id);
  await action(s.page, 'Save article', 1);
  await action(s.page, 'Mark original as opened');
  await action(s.page, 'Mark as read', 2);
  await check(s, [ids[2]], [ids[1]], [ids[0]]);

  const statuses = async () => (await s.rows()).map(({ id, status }) => [id, status]);
  const before = await statuses();
  const steps = await timeSidebar(s.page, t);
  const unread = ids.filter(id => id !== ids[2]);
  // Recommended can reorder the remaining Articles after reads and saves.
  assert.deepEqual(steps.map(list => list.toSorted((a, b) => a - b)), [
    unread, unread, [ids[2]], [ids[1]], ids,
    [ids[0]], [ids[0]], [ids[0]], [ids[0]]
  ]);
  const counts = s.page.locator('.sidebar-category-list .sidebar-count-value');
  assert.deepEqual(await counts.allTextContents(), ['1/3', '1/3', '0/2']);
  assert.deepEqual(await statuses(), before);
});
