import test from 'node:test';
import assert from 'node:assert/strict';
import { session } from './session.js';
import { check, eventually, pendingCount } from './counts.js';

import { row, select, action } from './controls.js';

async function jump(page, i) {
  const target = await row(page, i).boundingBox();
  await page.mouse.move(900, 600);
  await page.mouse.wheel(0, Math.ceil(target.y - 60));
  await page.waitForTimeout(300);
  const destination = await row(page, i).boundingBox();
  assert.ok(destination && destination.y < page.viewportSize().height && destination.y + destination.height > 0,
    'The destination Article stays in view after the initial scroll');
}
const ids = list => list.map(a => a.id);

for (const grouped of [false, true]) {
  const pair = grouped ? 'Recommended / Events' : 'Newest / None';
  test('Event scope ' + pair, async t => {
    const s = await session(t, { grouped, event: true });
    await check(s);
    await action(s.page, 'Mark as read');
    await check(s, ids(s.articles.slice(0, grouped ? 2 : 1)));
  });
}

test('independent browser storage receives Article and bulk changes before polling', async t => {
  const s = await session(t, { event: true, size: 2, scroll: false });
  const context = await s.page.context().browser().newContext({ serviceWorkers: 'block' });
  t.after(() => context.close());
  await context.addCookies(await s.page.context().cookies());
  const remote = await context.newPage();
  await remote.goto(s.page.url());
  const badge = (label, count) => remote.locator('.sidebar-scroll button')
    .filter({ has: remote.getByText(label, { exact: true }) })
    .getByText(String(count), { exact: true });
  await badge('Unread', 2).waitFor({ timeout: 7000 });
  await action(s.page, 'Mark as read');
  await badge('Unread', 1).waitFor({ timeout: 2000 });
  await badge('Daily briefing', 0).waitFor({ timeout: 2000 });
  await s.page.getByText('Mark selection read', { exact: true }).click();
  await badge('Unread', 0).waitFor({ timeout: 2000 });
  await select(remote, 'Daily briefing');
  await remote.getByText('Your briefing is clear', { exact: true }).waitFor({ timeout: 7000 });
});

test('saved startup loads counts and Articles while sidebar definitions are in flight', async t => {
  const s = await session(t, { size: 12, scroll: false });
  const { page } = s;
  await check(s);
  const gate = Promise.withResolvers();
  let capabilitiesRequested = false;
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/setting/capabilities') capabilitiesRequested = true;
  });
  await page.route(/\/api\/(manager\/overview-lite|smartfolders\?withCounts=false)$/, async route => {
    await gate.promise;
    await route.continue();
  });
  const counts = ['/api/manager/overview-counts', '/api/smartfolders/counts'].map(path =>
    page.waitForResponse(response => new URL(response.url()).pathname === path, { timeout: 3000 }));
  try {
    await Promise.all([page.reload(), ...counts]);
    await row(page, 0).waitFor();
    assert.equal(await page.locator('.sidebar-count-value').count(), 0);
    assert.equal(capabilitiesRequested, false);
  } finally {
    gate.resolve();
  }
  await check(s);
  await eventually(() => assert.equal(capabilitiesRequested, true));
});

test('last unread, saved and restored', async t => {
  const s = await session(t, { size: 2 });
  const both = ids(s.articles);
  await action(s.page, 'Save article');
  await check(s, [], both.slice(0, 1));
  await action(s.page, 'Mark as read');
  await action(s.page, 'Mark as read', 1);
  await check(s, both, both.slice(0, 1));
  await action(s.page, 'Mark as unread');
  await action(s.page, 'Remove from saved');
  await check(s, both.slice(1));
  await s.page.reload();
  await check(s, both.slice(1));
});

for (const mode of ['headlines', 'reader', 'summarized', 'summaryBullets', 'expanded']) {
  test(`layout response and reading content in ${mode}`, async t => {
    const s = await session(t, { mode, size: 6 });
    const { page } = await (await s.openingRequest.response()).json();
    assert.deepEqual(page.itemIds, ids(s.articles));
    const article = s.articles[3];
    if (mode === 'expanded') assert.equal(page.articles[3].contentHtml, article.contentHtml);
    else assert.equal(page.articles[3].contentHtml, undefined);
    const card = row(s.page, 3);
    if (mode === 'headlines') await card.locator('.article-list-feed').click();
    if (mode === 'reader') await card.locator('.article-reader__selection').click();
    const body = (mode === 'reader' ? s.page.getByRole('region', { name: 'Reader', exact: true }) : card)
      .locator('.article-full-content').first();
    await body.waitFor();
    const expected = mode === 'summaryBullets' ? 'No summary available.'
      : mode === 'summarized' ? article.contentText.trim().split(/\s+/).slice(0, 100).join(' ')
        : article.contentText.trim();
    await eventually(async () => assert.equal((await body.textContent()).trim(), expected));
  });
}

test('Reader batches adjacent bodies when jumping and then reading forward', async t => {
  const s = await session(t, { mode: 'reader', size: 12 });
  const requests = [];
  s.page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/articles/details') requests.push(request.postDataJSON());
  });
  const body = s.page.getByRole('region', { name: 'Reader', exact: true }).locator('.article-full-content').first();
  for (const index of [6, 7, 8]) {
    await row(s.page, index).locator('.article-reader__selection').click();
    await eventually(async () => assert.equal((await body.textContent()).trim(), s.articles[index].contentText.trim()));
  }
  assert.equal(requests.length, 1);
});

test('a failed Headlines body request can be retried without reopening the list', async t => {
  const s = await session(t, { mode: 'headlines', size: 6 });
  const card = row(s.page, 3);
  await s.page.route('**/api/articles/details', route => route.fulfill({ json: [] }), { times: 1 });
  await card.locator('.article-list-feed').click();
  await card.getByRole('button', { name: 'Retry loading article' }).click();
  await eventually(async () => assert.equal((await card.locator('.article-full-content').textContent()).trim(),
    s.articles[3].contentText.trim()));
});

test('rapid scroll', async t => {
  const s = await session(t, { size: 80 });
  await check(s);
  await jump(s.page, 6);
  await check(s, ids(s.articles.slice(0, 6)));
  const skipped = (await s.rows()).slice(3, 6);
  for (const article of skipped) {
    assert.equal(article.firstSeen, null);
    assert.equal(article.attentionBucket, 0);
  }
  await s.page.mouse.wheel(0, -2000);
  await row(s.page, 0).scrollIntoViewIfNeeded();
  await check(s, ids(s.articles.slice(0, 6)));
});

test('Daily briefing scroll marking independent of Unread', async t => {
  const s = await session(t, { scroll: false, briefing: true });
  await select(s.page, 'Daily briefing');
  await s.page.getByTitle('Tune your briefing').waitFor();
  await check(s);
  await jump(s.page, 5);
  await check(s, ids(s.articles.slice(0, 5)));
});

test('bulk Category', async t => {
  const s = await session(t, { size: 60 });
  await select(s.page, 'North');
  await s.page.getByText('North news', { exact: true }).first().waitFor();
  await s.page.getByText('Mark selection read', { exact: true }).click();
  await check(s, ids(s.articles.filter(a => a.feedId === s.feeds[0].id)));
});

for (const label of ['Mark all visible as read', 'Save all visible articles', 'Mark all visible originals as opened', 'sidebar']) {
  test('visible ' + label, async t => {
    const s = await session(t, { scroll: false, visibleOnly: label === 'sidebar' });
    const visible = await s.page.locator('[data-index]').evaluateAll(nodes => nodes.filter(el =>
      el.getBoundingClientRect().top < innerHeight && el.getBoundingClientRect().bottom > 0
    ).map(el => Number(el.dataset.articleId)));
    assert.ok(visible.length && visible.length < s.articles.length);
    if (label === 'sidebar') await s.page.getByText('Mark all visible as read', { exact: true }).click();
    else {
      await s.page.getByRole('button', { name: 'More actions', exact: true }).first().click();
      await s.page.getByRole('menuitem', { name: label }).click();
    }
    if (label.includes('Save')) await check(s, [], visible);
    else if (label.includes('opened')) await check(s, [], [], visible);
    else await check(s, visible);
  });
}

for (const grouped of [false, true]) {
  for (const [mode, width, height] of [
    ['expanded', 1366, 850], ['summarized', 1366, 850], ['headlines', 1366, 850],
    ['summaryBullets', 1366, 850], ['reader', 1366, 850],
    ['expanded', 820, 1024], ['expanded', 390, 844], ['expanded', 844, 390]
  ]) {
    test(['traversal', mode, width, grouped ? 'Events' : 'None'].join(' '), async t => {
      const passes = process.env.E2E_LONG === 'true' ? 200 : 21;
      const s = await session(t, { grouped, mode, width, height, size: passes + 29 });
      const order = ids(s.articles).filter((id, i) => !grouped || i !== 1);
      const reader = mode === 'reader';
      await check(s);
      for (let i = 0; i <= passes; i++) {
        const card = row(s.page, i);
        assert.equal(Number(await card.getAttribute('data-article-id')), order[i]);
        if (reader) await card.locator('.article-reader__selection').click();
        else {
          if (height === 390) {
            await card.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
            await s.page.waitForTimeout(70);
          }
          await card.evaluate(el => {
            el.scrollIntoView({ block: 'start', behavior: 'instant' });
            // Move past the shared edge between adjacent Headlines rows.
            el.closest('[data-loaded-count]').scrollTop += 3;
          });
        }
        // Pace visible visits separately from the wheel-jump regression.
        await s.page.waitForTimeout(85);
        if (i > 0 && i % 25 === 0) await check(s, ids(s.articles.slice(0, i + Number(grouped))));
      }
      await check(s, ids(s.articles.slice(0, passes + Number(grouped))));
    });
  }
}

for (const grouped of [false, true]) {
  for (const name of ['Windows 11', 'Silksong']) {
    test('folder ' + name + (grouped ? ' Events' : ' None'), async t => {
      const s = await session(t, { grouped, size: grouped ? 53 : 52 });
      await check(s);
      const load = s.page.waitForResponse(response => {
        const params = new URL(response.url()).searchParams;
        return params.get('search')?.includes(name) && params.get('search').includes('limit:50');
      });
      await select(s.page, name);
      const response = await load;
      assert.equal(response.status(), 200);
      const params = new URL(response.url()).searchParams;
      assert.equal(params.get('sort'), s.sort);
      assert.equal(params.get('grouping'), s.grouping);
      await action(s.page, 'Mark as read');
      const read = ids(s.articles.slice(0, grouped ? 2 : 1));
      await check(s, read);
      await action(s.page, 'Mark as read', 1);
      await select(s.page, name === 'Windows 11' ? 'Silksong' : 'Windows 11');
      await check(s, [...read, s.articles[read.length].id]);
    });
  }
}

test('replay after lost acknowledgement', async t => {
  const s = await session(t);
  const sent = [];
  await s.page.context().route('**/api/articles/sync-actions', async route => {
    sent.push(route.request().postDataJSON().actions[0].actionId);
    if (sent.length > 1) return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.abort('failed');
  });
  const failed = s.page.waitForEvent('requestfailed', { predicate: r => r.url().endsWith('/sync-actions') });
  await action(s.page, 'Mark as read');
  await failed;
  await s.page.close();
  await s.peer.bringToFront();
  await s.peer.reload();
  await check(s, [s.articles[0].id]);
  await eventually(() => assert.equal(sent.length, 2));
  assert.ok(sent[0]);
  assert.equal(sent[0], sent[1]);
  assert.equal(await s.receipts(), 1);
});

for (const grouped of [false, true]) {
  test('overflow ' + (grouped ? 'Events' : 'None'), async t => {
    const s = await session(t, { grouped, size: 90 });
    const ready = s.page.waitForResponse(r => r.url().includes('smartFolderId='));
    await select(s.page, 'Windows 11');
    await ready;
    const displayed = s.articles.filter((a, i) => !grouped || i !== 1);
    for (let i = 0; i < 50; i++) {
      const card = row(s.page, i);
      assert.equal(Number(await card.getAttribute('data-article-id')), displayed[i].id);
      await card.evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
      await s.page.waitForTimeout(85);
      if (i === 25) await check(s, ids(s.articles.slice(0, i + Number(grouped))));
    }
    // Scrolling to the footer can finish the last unread Article automatically.
    await s.page.locator('[data-loaded-count]').evaluate(el => { el.scrollTop = el.scrollHeight; });
    const finish = s.page.getByRole('button', { name: /^Mark \d+ as read$/ });
    const next = s.page.getByRole('button', { name: 'Load more unread articles' });
    await finish.or(next).waitFor();
    // The footer is replaced as scroll reads settle. Wait for the final batch before clicking.
    await s.page.waitForTimeout(500);
    await eventually(async () => assert.equal(await pendingCount(s.page), 0));
    await finish.or(next).waitFor();
    if (await finish.isVisible()) await finish.click();
    await next.waitFor();
    await check(s, ids(s.articles.slice(0, grouped ? 51 : 50)));
    await next.click();
    await eventually(async () => assert.equal(await row(s.page, 0).getAttribute('data-article-id'), String(displayed[50].id)));
  });
}

for (const label of ['Mark articles above as read', 'Mark articles below as read', 'Mark older than current article as read']) {
  test('relative ' + label, async t => {
    const s = await session(t, { scroll: false, size: 12, mode: 'reader' });
    await row(s.page, 4).locator('.article-reader__selection').click();
    // The initial Reader selection was completed before the menu opened.
    await check(s, [s.articles[0].id]);
    await s.page.getByRole('button', { name: 'More actions', exact: true }).first().click();
    await s.page.getByRole('menuitem', { name: label }).click();
    const targets = label.includes('above') ? s.articles.slice(1, 4) : s.articles.slice(5);
    await check(s, [s.articles[0].id, ...ids(targets)]);
  });
}

test('disabled Briefing scroll marking', async t => {
  const s = await session(t);
  await select(s.page, 'Daily briefing');
  await s.page.getByTitle('Tune your briefing').waitFor();
  await jump(s.page, 5);
  await s.page.waitForTimeout(1500);
  await check(s);
});

test('peer restores unread after writer closes', async t => {
  const s = await session(t);
  await action(s.page, 'Mark as read');
  await check(s, [s.articles[0].id]);
  await s.page.close();
  await s.peer.bringToFront();
  await select(s.peer, 'Read');
  await action(s.peer, 'Mark as unread');
  await select(s.peer, 'Unread');
  await check(s);
});

test('search bulk keeps excluded matches unread', async t => {
  const s = await session(t, { size: 60 });
  const input = s.page.getByLabel('Search articles', { exact: true });
  const ready = s.page.waitForResponse(r => r.url().includes('/api/articles?') && r.url().includes('Silksong'));
  await input.fill('title:Silksong');
  await input.press('Enter');
  await ready;
  await s.page.getByText('Mark selection read', { exact: true }).click();
  await check(s, ids(s.articles.filter(a => a.title.includes('Silksong'))));
});

test('bulk Feed stays scoped while changing Category', async t => {
  const s = await session(t, { size: 60 });
  await select(s.page, 'North');
  await select(s.page, 'North news');
  const pending = Promise.withResolvers();
  await s.page.route('**/api/articles/markasread', async route => {
    await pending.promise;
    await route.continue();
  });
  const started = s.page.waitForRequest('**/api/articles/markasread');
  await s.page.getByText('Mark selection read', { exact: true }).click();
  await started;
  try { await select(s.page, 'South'); } finally { pending.resolve(); }
  await check(s, ids(s.articles.filter(a => a.feedId === s.feeds[0].id)));
  assert.equal(Number(await row(s.page, 0).getAttribute('data-article-id')), s.articles[1].id);
});

test('global bulk includes unloaded matches', async t => {
  const s = await session(t, { size: 72 });
  await check(s);
  await jump(s.page, 5);
  await s.page.getByText('Mark selection read', { exact: true }).click();
  await check(s, ids(s.articles));
  await s.page.reload();
  await check(s, ids(s.articles));
});

test('disabled rapid scroll preserves unread state', async t => {
  const s = await session(t, { scroll: false });
  await jump(s.page, 6);
  await s.page.waitForTimeout(1500);
  await check(s);
});

test('bulk Tag preserves other Articles', async t => {
  const s = await session(t, { tagged: true });
  await select(s.page, 'Local');
  await s.page.getByText('Mark selection read', { exact: true }).click();
  await check(s, [s.articles[0].id]);
});

test('bulk age cutoff restricts publication time', async t => {
  const s = await session(t, { size: 80 });
  await s.page.getByRole('button', { name: '1h', exact: true }).click();
  await s.page.getByText('Mark selection read', { exact: true }).click();
  await check(s, ids(s.articles.slice(0, 60)));
});

test('mobile Daily briefing selection and automatic reads', async t => {
  const s = await session(t, { width: 390, height: 844, scroll: false, briefing: true });
  await s.page.locator('.mobile-filter-button').first().click();
  await s.page.getByRole('menuitem', { name: /^Daily briefing/ }).first().click();
  await s.page.getByText('Global briefing across your subscriptions').waitFor();
  for (let i = 0; i <= 5; i++) {
    await row(s.page, i).evaluate(el => el.scrollIntoView({ block: 'start' }));
    await s.page.waitForTimeout(100);
  }
  await check({ ...s, mobileStatus: 'Daily briefing' }, ids(s.articles.slice(0, 5)));
});

test('manual unread survives a forward pass', async t => {
  const s = await session(t);
  await action(s.page, 'Mark as read');
  await check(s, [s.articles[0].id]);
  await action(s.page, 'Mark as unread');
  await check(s);
  await jump(s.page, 5);
  await check(s, ids(s.articles.slice(1, 5)));
});

test('bulk retry after transport failure', async t => {
  const s = await session(t);
  const mark = s.page.getByText('Mark selection read', { exact: true });
  await s.page.route('**/api/articles/markasread', route => route.abort('failed'), { times: 1 });
  const failed = s.page.waitForEvent('requestfailed', { predicate: r => r.url().endsWith('/markasread') });
  await mark.click();
  await failed;
  await check(s);
  await mark.click();
  await check(s, ids(s.articles));
});

test('bulk Smart Folder excludes unrelated matches', async t => {
  const s = await session(t);
  const ready = s.page.waitForResponse(r => r.url().includes('smartFolderId='));
  await select(s.page, 'Silksong');
  await ready;
  await s.page.getByText('Mark selection read', { exact: true }).click();
  await check(s, ids(s.articles.filter(a => a.title.includes('Silksong'))));
});

test('Briefing completion and reload', async t => {
  const s = await session(t, { size: 12, scroll: false, briefing: true });
  await select(s.page, 'Daily briefing');
  await s.page.getByTitle('Tune your briefing').waitFor();
  await jump(s.page, 5);
  await check(s, ids(s.articles.slice(0, 5)));
  await row(s.page, 11).scrollIntoViewIfNeeded();
  await s.page.getByRole('button', { name: /^Mark \d+ as read$/ }).click();
  await check(s, ids(s.articles));
  await s.page.reload();
  await check(s, ids(s.articles));
});

test('peer recovers queued read when writer closes before delivery', async t => {
  const s = await session(t);
  const started = s.page.waitForRequest('**/api/articles/sync-actions');
  await s.page.route('**/api/articles/sync-actions', route => route.abort('failed'));
  await action(s.page, 'Mark as read');
  await started;
  await s.page.close();
  await s.peer.bringToFront();
  await check(s, [s.articles[0].id]);
  assert.equal(await s.receipts(), 1);
});

test('peer updates Saved while the writer is still refreshing counts', { timeout: 20000 }, async t => {
  const s = await session(t, { scroll: false });
  // A missed server event must not prevent same-account tabs from reconciling.
  await s.peer.route('**/api/manager/overview-events', route => route.fulfill({ status: 404 }));
  await s.peer.reload();
  await row(s.peer, 0).waitFor();
  await check(s);
  const captured = Promise.withResolvers();
  const release = Promise.withResolvers();
  await s.page.route('**/api/manager/overview-counts', async route => {
    const response = await route.fetch();
    captured.resolve(await response.json());
    await release.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await action(s.page, 'Save article');
    assert.equal((await captured.promise).savedCount, 1);
    await check(s, [], [s.articles[0].id]);
  } finally {
    release.resolve();
  }
  await action(s.page, 'Remove from saved');
  await check(s);
});

test('delayed peer overview cannot restore a previous count', { timeout: 20000 }, async t => {
  const s = await session(t);
  await check(s);
  const captured = Promise.withResolvers();
  const release = Promise.withResolvers();
  await s.peer.route('**/api/manager/overview-counts', async route => {
    const response = await route.fetch();
    captured.resolve(await response.json());
    await release.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  await action(s.page, 'Mark as read');
  try {
    assert.equal((await captured.promise).unreadCount, 23);
    await action(s.page, 'Mark as read', 1);
    await eventually(async () => assert.equal((await s.rows()).filter(a => a.status === 'read').length, 2));
  } finally {
    release.resolve();
  }
  await check(s, ids(s.articles.slice(0, 2)));
});

test('Event excludes filtered and duplicate siblings', async t => {
  const s = await session(t, { grouped: true, hidden: true });
  await check(s);
  await action(s.page, 'Mark as read');
  await check(s, ids(s.articles.slice(0, 2)));
});

test('hidden zero Category reappears after restoring unread', async t => {
  const s = await session(t, { hideZero: true, size: 2 });
  const north = s.peer.locator('.sidebar-scroll').getByText('North', { exact: true });
  await north.waitFor();
  await action(s.page, 'Mark as read');
  await north.waitFor({ state: 'hidden' });
  assert.equal((await s.rows())[0].status, 'read');
  await action(s.page, 'Mark as unread');
  await north.waitFor();
  assert.equal((await s.rows())[0].status, 'unread');
});

test('compact counts retain exact API totals', async t => {
  const s = await session(t, { size: 1001 });
  const unread = s.peer.locator('.sidebar-scroll button').filter({ hasText: 'Unread' });
  await eventually(async () => assert.equal(await unread.locator('.sidebar-count-value').innerText(), '1K'));
  assert.equal((await s.api('manager/overview-counts', { grouping: 'none' })).unreadCount, 1001);
  await action(s.page, 'Mark as read');
  await eventually(async () => assert.equal((await s.rows()).filter(a => a.status === 'unread').length, 1000));
  assert.equal((await s.api('manager/overview-counts', { grouping: 'none' })).unreadCount, 1000);
  assert.equal(await unread.locator('.sidebar-count-value').innerText(), '1K');
});

test('Briefing preferences persist independently of Unread', async t => {
  const s = await session(t, { scroll: false });
  await select(s.page, 'Daily briefing');
  const tune = s.page.getByTitle('Tune your briefing');
  await tune.click();
  const dialog = s.page.getByRole('dialog');
  const toggle = dialog.getByRole('switch', { name: /Mark as read while scrolling/ });
  await toggle.waitFor({ state: 'attached' });
  assert.equal(await toggle.isChecked(), false);
  await dialog.getByText('Only unread articles', { exact: true }).click();
  assert.equal(await toggle.count(), 0);
  await dialog.getByText('Only unread articles', { exact: true }).click();
  await dialog.getByText('Mark as read while scrolling', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await s.page.reload();
  await select(s.page, 'Daily briefing');
  await tune.click();
  await eventually(async () => assert.equal(await toggle.isChecked(), true));
  assert.equal((await s.api('manager/overview-counts', { grouping: 'none' })).briefingMarkAsReadOnScroll, true);
});

test('Briefing overview failure leaves the list readable', async t => {
  const s = await session(t, { briefing: true });
  await s.page.route('**/api/articles/briefing?*', route => route.abort('failed'));
  const failed = s.page.waitForEvent('requestfailed', { predicate: r => r.url().includes('/articles/briefing?') });
  await select(s.page, 'Daily briefing');
  await failed;
  await s.page.getByTitle('Tune your briefing').waitFor();
  await action(s.page, 'Mark as read');
  await check(s, [s.articles[0].id]);
});

test('reload while a read is pending', async t => {
  const s = await session(t);
  const started = s.page.waitForRequest('**/api/articles/sync-actions');
  await s.page.route('**/api/articles/sync-actions', route => route.abort('failed'), { times: 1 });
  await action(s.page, 'Mark as read');
  await started;
  await s.page.reload();
  await check(s, [s.articles[0].id]);
  assert.equal(await s.receipts(), 1);
});

test('folder marking disabled independently of Unread', async t => {
  const s = await session(t, { folderScroll: false });
  const ready = s.page.waitForResponse(r => r.url().includes('smartFolderId='));
  await select(s.page, 'Windows 11');
  await ready;
  await jump(s.page, 5);
  await s.page.waitForTimeout(1500);
  await check(s);
});

test('folder count retry after a failed request', async t => {
  const s = await session(t);
  await check(s);
  await s.page.route('**/api/smartfolders/counts*', route => route.abort('failed'));
  await action(s.page, 'Mark as read');
  await s.page.getByText('Smart Folder counts may be outdated.').waitFor();
  await s.page.unroute('**/api/smartfolders/counts*');
  await s.page.getByRole('button', { name: 'Retry', exact: true }).click();
  await check(s, [s.articles[0].id]);
});

test('empty visible bulk cannot broaden to the account', async t => {
  const s = await session(t, { visibleOnly: true });
  const input = s.page.getByLabel('Search articles', { exact: true });
  await input.fill('title:nomatches');
  await input.press('Enter');
  await row(s.page, 0).waitFor({ state: 'detached' });
  await s.page.getByText('Mark all visible as read', { exact: true }).click();
  await check(s);
});

test('position restoration skips unexposed rows without marking them', async t => {
  const s = await session(t);
  await check(s);
  await row(s.page, 7).evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await s.page.waitForTimeout(1500);
  const skipped = (await s.rows()).slice(3, 7);
  for (const article of skipped) {
    assert.equal(article.status, 'unread');
    assert.equal(article.firstSeen, null);
  }
});
