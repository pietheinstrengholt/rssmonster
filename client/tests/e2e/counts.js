import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

export async function eventually(check) {
  const end = Date.now() + 10000;
  for (;;) {
    try { return await check(); } catch (error) {
      if (!(error instanceof assert.AssertionError) || Date.now() >= end) throw error;
      await sleep(120);
    }
  }
}

export const pendingCount = page => page.evaluate(async () => {
  const request = indexedDB.open('rssmonster-v3-offline');
  const database = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const count = database.transaction('pendingActions').objectStore('pendingActions').count();
  database.close();
  return new Promise((resolve, reject) => {
    count.onsuccess = () => resolve(count.result);
    count.onerror = () => reject(count.error);
  });
});

async function sidebar(page) {
  return page.locator('.sidebar-scroll button').evaluateAll(buttons => Object.fromEntries(
    buttons.map(button => [button.querySelector('.sidebar-item-title-text')?.textContent.trim(),
      button.querySelector('.sidebar-count-value')?.textContent.trim() || '0'])
  ));
}

// Expected state comes from the test's actions, never from a count response.
export async function check(s, read = [], saved = [], opened = []) {
  const { articles, grouping, feeds, folders, api } = s;
  const displayed = articles.filter((a, i) => !a.filteredInd && !a.duplicateOfArticleId &&
    (grouping !== 'event' || i !== 1));
  function totals(list) {
    return {
      unreadCount: list.filter(a => !read.includes(a.id)).length,
      readCount: list.filter(a => read.includes(a.id)).length,
      savedCount: list.filter(a => saved.includes(a.id)).length,
      hotCount: list.length,
      openedOriginalCount: list.filter(a => opened.includes(a.id)).length
    };
  }
  const expected = totals(displayed);
  // The second fixture Article shares the first Article's Event even in ungrouped Unread.
  const briefingCount = totals(displayed.filter(a => !s.event || a !== articles[1])).unreadCount;
  const badges = { 'Daily briefing': briefingCount, Unread: expected.unreadCount, Read: expected.readCount, Saved: expected.savedCount,
    Hot: expected.hotCount, 'Opened originals': expected.openedOriginalCount };
  const folderCounts = folders.map(folder => {
    const n = displayed.filter(a => !read.includes(a.id) && a.title.includes(folder.name)).length;
    badges[folder.name] = n >= 50 ? '50+' : n;
    return { id: folder.id, ArticleCount: Math.min(n, 50) };
  });
  const expectedRows = articles.map(({ id }) => [id, read.includes(id) ? 'read' : 'unread',
    Number(saved.includes(id)), Number(opened.includes(id))]);
  const feedCounts = feeds.map(feed => totals(displayed.filter(a => a.feedId === feed.id)));
  await eventually(async () => {
    assert.deepEqual((await s.rows()).map(a => [a.id, a.status, a.savedInd, a.openedOriginalCount]), expectedRows);
    const pending = await pendingCount(s.peer);
    assert.equal(pending, 0, 'pending synchronization');
    for (const page of [s.peer, s.page]) {
      if (page.isClosed()) continue;
      const actual = await sidebar(page);
      if (await page.locator('.mobile-filter-button').first().isVisible()) {
        assert.equal((await page.locator('.mobile-filter-button').first().textContent()).trim(), (s.mobileStatus || 'Unread') + ' ' + expected.unreadCount);
        continue;
      }
      for (const [label, count] of Object.entries(badges)) assert.equal(actual[label], String(count), label + JSON.stringify(actual));
      for (const [i, name] of ['North', 'South'].entries()) {
        const { unreadCount, readCount } = feedCounts[i];
        assert.equal(actual[name], readCount ? unreadCount + '/' + (unreadCount + readCount) : String(unreadCount), name);
      }
    }
  });
  const snapshot = await api('manager/overview-counts', { grouping });
  const verify = (actual, counts) => {
    for (const key of Object.keys(counts)) assert.equal(actual[key], counts[key], key);
  };
  verify(snapshot, expected);
  assert.equal(snapshot.briefingCount, briefingCount);
  for (const [i, feed] of feeds.entries()) {
    const category = snapshot.categories.find(c => c.id === feed.categoryId);
    verify(category, feedCounts[i]);
    verify(category.feeds.find(f => f.id === feed.id), feedCounts[i]);
  }
  const counts = await api('smartfolders/counts');
  assert.deepEqual(counts.smartFolders.sort((a, b) => a.id - b.id), folderCounts);
}
