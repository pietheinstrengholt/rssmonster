import assert from 'node:assert/strict';

export async function timeSidebar(page, t) {
  const sidebar = page.locator('.sidebar-scroll');
  const status = label => sidebar.locator('.sidebar-status-filters').getByRole('button', { name: new RegExp('^' + label + '\\b') });
  const category = sidebar.locator('.sidebar-category-list .sidebar-category').first();
  const results = [];

  async function visit(button, filter, step, scope = {}) {
    const label = await button.locator('.sidebar-item-title-text').innerText();
    // Exclude Playwright's scrolling and actionability checks from the click time.
    await button.evaluate(el => el.addEventListener('click', () => performance.mark('sidebar-click'), { once: true }));
    const [response] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/articles'),
      button.click()
    ]);
    assert.ok(response.ok(), label);
    const params = new URL(response.url()).searchParams;
    assert.equal(params.get('status'), filter, label);
    assert.equal(params.get('sort'), 'recommended', label);
    assert.equal(params.get('viewMode'), 'summarized', label);
    assert.equal(params.get('categoryId'), scope.categoryId ?? '%', label);
    assert.equal(params.get('feedId'), scope.feedId ?? '%', label);
    assert.equal(params.has('tag'), step === 'First Tag', label);
    const data = await response.json();
    const articles = data.page?.articles ?? data.firstPage ?? [];
    const first = articles[0];
    const total = data.totalCount ?? data.itemIds.length;
    assert.equal(Boolean(first), total > 0, label);
    const wait = await page.waitForFunction(id => {
      const result = id
        ? document.querySelector(`[data-index="0"][data-article-id="${id}"]`)
        : document.querySelector('#article-empty-state-title');
      if (result?.getBoundingClientRect().height && result.innerText.trim()) {
        return performance.measure('sidebar-ready', 'sidebar-click').duration;
      }
    }, first?.id);
    assert.equal(await button.getAttribute('aria-current'), 'page', label);
    const waitMs = Math.round(await wait.jsonValue());
    const apiMs = Math.round(response.request().timing().responseEnd);
    t.diagnostic(JSON.stringify({ step, label, waitMs, apiMs, loaded: articles.length, total }));
    results.push(articles.map(article => article.id));
  }

  for (const [label, filter] of [
    ['Daily briefing', 'briefing'], ['Unread', 'unread'], ['Read', 'read'], ['Saved', 'saved'], ['Hot', 'hot'], ['Opened originals', 'openedOriginal']
  ]) {
    await visit(status(label), filter, label);
  }
  await visit(sidebar.locator('.sidebar-tags button').first(), 'openedOriginal', 'First Tag');
  const categoryId = await category.getAttribute('id');
  await visit(category.locator('.sidebar-category-select'), 'openedOriginal', 'First Category', { categoryId });
  const feed = category.locator('.sidebar-feed-select').first();
  await visit(feed, 'openedOriginal', 'First Feed', { categoryId, feedId: await feed.getAttribute('id') });
  return results;
}
