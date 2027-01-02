import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { session } from './session.js';
import { check, eventually } from './counts.js';
import { action, button, row, search, select, settings } from './controls.js';

test('portrait Settings keeps installation guidance out of the way until close', async t => {
  const { page } = await session(t, { width: 390, height: 844 });
  await page.evaluate(() => window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true })));
  const prompt = page.getByLabel('Install RSSMonster');
  await prompt.waitFor();
  await settings(page, 'Account');
  await page.locator('#account-digest-time').waitFor();
  assert.equal(await prompt.isVisible(), false);
  assert.ok(await page.locator('.account-settings__schedule').evaluate(grid => grid.scrollWidth <= grid.clientWidth));
  await button(page, 'Back to Settings').click();
  assert.equal(await prompt.isVisible(), false);
  await button(page, 'Close settings').click();
  await prompt.waitFor();
});

test('saved startup requests login options only when returning to sign in', async t => {
  const { page } = await session(t);
  const requests = [];
  page.on('request', request => requests.push(new URL(request.url()).pathname));
  await page.reload();
  await row(page, 0).waitFor();
  assert.equal(requests.filter(path => path === '/api/auth/validate').length, 1);
  assert.equal(requests.includes('/api/auth/configuration'), false);
  await button(page, 'Logout').click();
  await page.getByPlaceholder('Enter your password').waitFor();
  assert.equal(requests.filter(path => path === '/api/auth/configuration').length, 1);
});

test('logout removes access after navigation and reload', async t => {
  const { page } = await session(t);
  await button(page, 'Logout').click();
  await page.getByPlaceholder('Enter your password').waitFor();
  await page.reload();
  await page.getByPlaceholder('Enter your password').waitFor();
  assert.equal(await row(page, 0).count(), 0);
  assert.equal((await page.context().cookies()).some(c => c.name === 'rssmonster-v3-token'), false);
});

test('create, rename and delete an empty Category', async t => {
  const s = await session(t);
  const { page } = s;
  const dialog = page.getByRole('dialog');
  await button(page, 'Add category').click();
  await dialog.getByLabel('Category name').fill('Testing');
  await button(dialog, 'Add category').click();
  await select(page, 'Testing');
  await button(page, 'Edit category').click();
  await dialog.getByLabel('Category name').fill('Temporary');
  await button(dialog, 'Update category').click();
  await select(page, 'Temporary');
  await button(page, 'Delete category').click();
  await button(dialog, 'Delete category').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.reload();
  await check(s);
  assert.equal(await page.getByText('Temporary', { exact: true }).count(), 0);
});

test('move and disable a Feed through Settings', async t => {
  const { page } = await session(t);
  await settings(page, 'Feeds');
  await button(page.getByRole('row').filter({ hasText: 'North news' }), 'Edit').click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Update feed' }).last();
  await dialog.getByLabel('Feed name').fill('Moved news');
  await dialog.getByLabel('Category', { exact: true }).selectOption({ label: 'South' });
  await dialog.getByLabel('Feed state').selectOption({ label: 'Disabled' });
  const saved = page.waitForResponse(r => r.url().includes('/api/feeds/') && r.request().method() === 'PUT');
  await button(dialog, 'Update feed').click();
  assert.equal((await saved).status(), 200);
  await page.reload();
  await settings(page, 'Feeds');
  await button(page.getByRole('row').filter({ hasText: 'Moved news' }), 'Edit').click();
  assert.equal(await dialog.getByLabel('Feed state').inputValue(), 'disabled');
  assert.equal(await dialog.locator('option:checked').filter({ hasText: 'South' }).count(), 1);
});

test('OPML export previews existing subscriptions without duplicates', async t => {
  const s = await session(t);
  const { page } = s;
  await settings(page, 'Feeds');
  const download = page.waitForEvent('download');
  await button(page, 'Export OPML').click();
  const buffer = await readFile(await (await download).path());
  for (const feed of s.feeds) assert.ok(buffer.toString().includes(feed.url));
  const choose = page.waitForEvent('filechooser');
  await button(page, 'Import OPML').click();
  await (await choose).setFiles({ name: 'subscriptions.opml', mimeType: 'text/xml', buffer });
  await page.getByText('Preview OPML import', { exact: true }).waitFor();
  await page.getByLabel('Already subscribed').first().waitFor();
  assert.equal(await page.getByLabel('Already subscribed').count(), 2);
  await button(page, 'Discard').click();
  await button(page, 'Close settings').click();
  await check(s);
});

test('preview an Action without mutating existing Articles and persist its rule', async t => {
  const s = await session(t);
  const { page } = s;
  await settings(page, 'Actions');
  await button(page, 'Add Action').click();
  await page.getByLabel('Name (optional)').fill('Save local news');
  await page.getByLabel('When an article contains').fill('Silksong');
  await button(page, 'Preview matches').click();
  await page.getByText('23 matches', { exact: true }).waitFor();
  await button(page, 'Save Changes').click();
  await button(page, 'Close settings').click();
  await page.reload();
  await check(s);
  await settings(page, 'Actions');
  await eventually(async () => assert.equal(await page.getByLabel('Name (optional)').inputValue(), 'Save local news'));
});

test('Generated Feed delivers only matching Articles for this account', async t => {
  const { page, articles } = await session(t);
  await settings(page, 'Generated Feeds');
  await button(page, 'Create Generated Feed').click();
  await page.getByPlaceholder('e.g. High Quality AI').fill('Local headlines');
  await page.locator('textarea:visible').fill('title:Silksong unread:true');
  await button(page, 'Create Feed').click();
  const rss = await page.getByRole('row').filter({ hasText: 'Local headlines' }).locator('[data-label="RSS URL"] span[title]').getAttribute('title');
  const url = new URL(rss);
  assert.equal(url.origin, new URL(page.url()).origin);
  const response = await page.request.get(url.href);
  assert.equal(response.status(), 200);
  const xml = await response.text();
  assert.equal((xml.match(/<item>/g) || []).length, 23);
  for (const article of articles) assert.equal(xml.includes(article.title + '<'), article.title.includes('Silksong'));
});

test('saving the current view creates a Smart Folder in the peer tab', async t => {
  const { page, peer } = await session(t);
  await search(page, 'title:"report 17"');
  await page.locator('[data-loaded-count="1"]').waitFor();
  await row(page, 0).getByText(/report 17$/).first().waitFor();
  await button(page, 'More actions').first().click();
  await page.getByText('Save as smart folder', { exact: true }).first().click();
  await page.getByLabel('Folder name').fill('My unread');
  await button(page, 'Save smart folder').click();
  await select(peer, 'My unread');
  await peer.locator('[data-loaded-count="1"]').waitFor();
  await row(peer, 0).getByText(/report 17$/).first().waitFor();
});

test('Smart Folder validation, editing and deletion propagate to the peer', async t => {
  const { page, peer } = await session(t);
  await settings(page, 'Smart Folders');
  const panel = page.getByRole('article').filter({ hasText: 'Silksong' }).first();
  await panel.getByText('Silksong', { exact: true }).click();
  const name = page.getByPlaceholder('e.g. Hot AI Articles');
  await name.fill('');
  await page.getByText('Enter a folder name before saving.').waitFor();
  await name.fill('Game coverage');
  await button(page, 'Save and close').click();
  const renamed = peer.locator('.sidebar-scroll').getByText('Game coverage', { exact: true });
  await renamed.waitFor();
  await page.reload();
  await settings(page, 'Smart Folders');
  await button(page.getByRole('article').filter({ hasText: 'Game coverage' }), 'Remove smart folder').click();
  await button(page, 'Save Changes').click();
  await renamed.waitFor({ state: 'detached' });
  assert.equal(await peer.locator('.sidebar-scroll').getByText('Windows 11', { exact: true }).count(), 1);
});

test('Official Sources stays editable after validation and server errors', async t => {
  const { page } = await session(t);
  await settings(page, 'Official Sources');
  const organization = page.getByLabel('Organization 1');
  const domain = page.getByLabel('Domain 1');
  await button(page, 'Add Source').click();
  await domain.fill('example.org');
  await button(page, 'Save Changes').click();
  await page.getByText('Enter an organization and domain for each official source.').waitFor();
  assert.equal(await domain.inputValue(), 'example.org');
  await organization.fill('Example');
  await button(page, 'Save Changes').click();
  await page.getByText('Official sources saved.').waitFor();

  await organization.fill('Edited');
  await page.route('**/api/setting/official-sources', route => route.fulfill({ status: 503 }), { times: 1 });
  await button(page, 'Save Changes').click();
  await page.getByText('Could not save official sources. Please try again.').waitFor();
  assert.equal(await organization.inputValue(), 'Edited');
  await button(page, 'Add Source').click();
  await page.getByLabel('Organization 2').fill('Second');
  await page.getByLabel('Domain 2').fill('second.example');
  await button(page, 'Retry').click();
  await page.getByText('Official sources saved.').waitFor();
  await page.reload();
  await settings(page, 'Official Sources');
  assert.equal(await organization.inputValue(), 'Edited');
  assert.equal(await page.getByLabel('Domain 2').inputValue(), 'second.example');
});

for (const rotate of [false, true]) {
  test(`cancelling a new Smart Folder discards it ${rotate ? 'after rotation' : 'on desktop'}`, async t => {
    const { page, peer } = await session(t, rotate ? { width: 390, height: 844 } : {});
    await settings(page, 'Smart Folders');
    await button(page, 'Add Smart Folder').click();
    await page.getByPlaceholder('e.g. Hot AI Articles').fill('Cancelled draft');
    if (rotate) {
      await page.setViewportSize({ width: 844, height: 390 });
      await button(page, 'Save and close').waitFor();
    }
    await button(page, 'Cancel').click();
    await button(page, 'Save Changes').click();
    await page.getByText('Smart Folders saved.', { exact: true }).first().waitFor();
    await peer.reload();
    await settings(peer, 'Smart Folders');
    const folders = peer.getByRole('article');
    await folders.getByText('Silksong', { exact: true }).waitFor();
    assert.equal(await folders.getByText('Windows 11', { exact: true }).count(), 1);
    assert.equal(await button(peer, 'Remove smart folder').count(), 2);
  });
}

test('consecutive Smart Folder edits save without closing Settings', async t => {
  const { page, peer } = await session(t);
  await settings(page, 'Smart Folders');
  const rename = async (original, updated) => {
    await page.getByRole('article').getByText(original, { exact: true }).click();
    await page.getByPlaceholder('e.g. Hot AI Articles').fill(updated);
    await button(page, 'Save and close').click();
    await peer.locator('.sidebar-scroll').getByText(updated, { exact: true }).waitFor();
  };

  await rename('Silksong', 'Game coverage');
  await button(page.getByLabel('Settings navigation'), 'Smart Folders').click();
  await rename('Windows 11', 'Windows news');
  assert.equal(await peer.locator('.sidebar-scroll').getByText('Game coverage', { exact: true }).count(), 1);
});

test('concurrent Smart Folder updates preserve the stale editor draft', async t => {
  const { page, peer } = await session(t);
  for (const tab of [page, peer]) {
    await settings(tab, 'Smart Folders');
    await tab.getByRole('article').getByText('Silksong', { exact: true }).click();
    await tab.getByPlaceholder('e.g. Hot AI Articles').fill(tab === page ? 'First edit' : 'Second edit');
  }
  await button(page, 'Save and close').click();
  await page.getByText('Smart Folders saved.', { exact: true }).first().waitFor();
  await button(peer, 'Save and close').click();
  await button(peer, 'Discard draft and reload').waitFor();
  await peer.getByText('Second edit', { exact: true }).first().waitFor();
  await button(peer, 'Discard draft and reload').click();
  await peer.getByRole('article').getByText('First edit', { exact: true }).waitFor();
});

test('theme changes persist across reloads', async t => {
  const { page } = await session(t);
  for (const name of ['Dark', 'Light']) {
    await button(page, 'Choose theme').click();
    const option = page.getByRole('menuitemradio', { name });
    const saved = page.waitForResponse('**/api/setting/theme');
    await option.click();
    assert.equal((await saved).status(), 200);
    await page.reload();
    await button(page, 'Choose theme').click();
    assert.equal(await option.getAttribute('aria-checked'), 'true');
    await page.keyboard.press('Escape');
  }
});

test('add and remove a Tag without changing read counts', async t => {
  const s = await session(t);
  const { page } = s;
  const dialog = page.getByRole('dialog');
  await action(page, 'Add tags');
  await dialog.getByRole('searchbox', { name: 'Search tags' }).fill('Research');
  await button(dialog, 'Create new tag').click();
  await button(dialog, 'Create').click();
  await button(dialog, 'Add tags').click();
  const badge = button(page, 'Filter articles by tag Research');
  await badge.waitFor();
  await page.reload();
  await badge.waitFor();
  await action(page, 'Manage tags');
  await button(dialog, 'Remove tag Research').click();
  await button(dialog, 'Save changes').click();
  await badge.waitFor({ state: 'detached' });
  await check(s);
});

test('deleting a Feed removes only its own Articles', async t => {
  const { page, feeds, articles, rows } = await session(t);
  await select(page, 'North');
  await select(page, 'North news');
  await button(page, 'Delete feed').click();
  await button(page.getByRole('dialog'), 'Delete feed').click();
  const retained = articles.filter(a => a.feedId === feeds[1].id).map(a => a.id);
  await eventually(async () => assert.deepEqual((await rows()).map(a => a.id), retained));
  await page.reload();
  await eventually(async () => assert.equal(await page.locator('.sidebar-scroll button').filter({ hasText: 'Unread' }).locator('.sidebar-count-value').innerText(), '12'));
});

test('denied notification permission disables mobile opt-in', async t => {
  const { page } = await session(t, { offline: true, width: 390, height: 844 });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Browser.setPermission', {
    permission: { name: 'notifications' }, setting: 'denied', origin: new URL(page.url()).origin,
    browserContextId: (await cdp.send('Target.getTargetInfo')).targetInfo.browserContextId
  });
  await button(page, 'Open settings').click();
  assert.equal(await button(page, 'Notifications blocked in browser').isDisabled(), true);
  assert.equal(await page.evaluate(() => Notification.permission), 'denied');
});

test('signing into another account cannot expose the first collection', async t => {
  const { page } = await session(t);
  const username = 'second-' + crypto.randomUUID();
  const password = crypto.randomUUID();
  const registration = await page.request.post(new URL('/api/auth/register', page.url()).href, {
    data: { username, password, password_repeat: password }
  });
  assert.ok(registration.ok(), String(registration.status()));
  await button(page, 'Logout').click();
  await page.getByPlaceholder('Enter your username').fill(username);
  await page.getByPlaceholder('Enter your password').fill(password);
  const overview = page.waitForResponse('**/api/manager/overview-counts');
  await button(page, 'Sign in').click();
  assert.equal((await (await overview).json()).unreadCount, 0);
  assert.equal(await row(page, 0).count(), 0);
  assert.equal(await page.getByText('Windows 11', { exact: true }).count(), 0);
});

test('explicit interest feedback persists separately from read state', async t => {
  const s = await session(t);
  for (const [label, expected] of [['More like this', [1, 0]], ['Not Interested', [0, 1]]]) {
    await action(s.page, label);
    await eventually(async () => {
      const [article] = await s.rows();
      assert.deepEqual([article.positiveInd, article.negativeInd], expected);
    });
    await check(s);
  }
});
