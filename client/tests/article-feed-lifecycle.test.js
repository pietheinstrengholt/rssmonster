import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import ArticleFeed from '../src/components/articles/ArticleFeed.vue';
import api from '../src/api/client.js';
import { articleStateActions } from '../src/services/articleStateActions.js';
import { loadUnreadBaseline } from '../src/services/unreadBaseline.js';
import { useOfflineReadingStore } from '../src/store/offlineReading.js';
import { createFocusedStores } from './helpers/focusedStores.js';
import { deferred } from './helpers/deferred.js';

const page = (title, nextCursor = null) => ({
  data: {
    paginationVersion: 1, totalCount: nextCursor ? 2 : 1, sourceCount: 1,
    page: {
      itemIds: [1], hasMore: Boolean(nextCursor), nextCursor,
      articles: [{
        id: 1, title, status: 'unread', openedOriginalCount: 0,
        url: 'https://example.com/story', feed: { feedName: 'Example' }
      }]
    }
  }
});

let stores;
let wrapper;
let get;
const render = () => {
  wrapper = mount(ArticleFeed, { global: { plugins: [stores.pinia] } });
};
const selectFolder = id => stores.selectionStore.setSmartFolder({
  id, name: 'Folder ' + id, query: 'unread:true sort:desc grouping:none', limitCount: 50
});

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  stores = createFocusedStores({ selection: { currentSelection: {
    viewMode: 'expanded', sort: 'desc', status: 'unread', grouping: 'none'
  } } });
  get = vi.spyOn(api, 'get').mockRejectedValue(new Error('Unexpected request'));
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  articleStateActions.clearSession();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ArticleFeed lifecycle', () => {
  it('keeps the active Smart Folder when an earlier first page arrives last', async () => {
    const earlier = deferred();
    get.mockReturnValueOnce(earlier.promise).mockResolvedValueOnce(page('Current result'));
    selectFolder(1);
    render();
    await flushPromises();
    selectFolder(2);
    await flushPromises();
    expect(wrapper.text()).toContain('Current result');
    expect(get.mock.calls.at(-1)[1].params).toMatchObject({ smartFolderId: 2, persistSettings: false });
    earlier.resolve(page('Obsolete result'));
    await flushPromises();
    expect(wrapper.text()).toContain('Current result');
    expect(wrapper.text()).not.toContain('Obsolete result');
  });

  it('ignores a failed continuation after switching Smart Folders', async () => {
    const continuation = deferred();
    get.mockResolvedValueOnce(page('Previous result', 'next')).mockReturnValueOnce(continuation.promise)
      .mockResolvedValueOnce(page('Current result'));
    selectFolder(1);
    render();
    await flushPromises();
    const loadMore = wrapper.findAll('button').find(button => button.text() === 'Load more articles');
    await loadMore.trigger('click');
    expect(loadMore.element.disabled).toBe(true);
    selectFolder(2);
    await flushPromises();
    continuation.reject(new Error('Previous page failed'));
    await flushPromises();
    expect(wrapper.text()).toContain('Current result');
    expect(wrapper.text()).not.toContain('Previous result');
    expect(wrapper.text()).not.toContain('Could not load more articles');
  });

  it('keeps the replacement unread baseline when a destroyed feed finishes loading', async () => {
    stores.authStore.userId = 19;
    const selection = stores.selectionStore.currentSelection;
    const previous = deferred();
    const current = page('Current row');
    current.data.snapshot = { highestUnreadArticleId: 52 };
    get.mockReturnValueOnce(previous.promise).mockResolvedValueOnce(current);
    render();
    await flushPromises();
    wrapper.unmount();
    render();
    await flushPromises();
    expect(wrapper.text()).toContain('Current row');
    const obsolete = page('Obsolete row');
    obsolete.data.snapshot = { highestUnreadArticleId: 12 };
    previous.resolve(obsolete);
    await flushPromises();
    expect(loadUnreadBaseline(19, selection)).toBe(52);
  });

  it('cancels recommendations when Expanded replaces Reader and shows only fresh cards on return', async () => {
    const previous = deferred();
    const recommendations = title => ({ data: { articles: [{ id: 2, title }] } });
    get.mockResolvedValueOnce(page('Selected story')).mockReturnValueOnce(previous.promise)
      .mockResolvedValueOnce(recommendations('Current recommendation'));
    const show = viewMode => stores.selectionStore.setCurrentSelection({ viewMode });
    show('reader');
    render();
    const select = '[aria-label="Select article: Selected story"]';
    await vi.waitFor(() => expect(wrapper.find(select).exists()).toBe(true));
    const [, { signal }] = get.mock.calls.find(([path]) => path.endsWith('/recommendations'));
    show('expanded');
    await flushPromises();
    expect(wrapper.find(select).exists()).toBe(false);
    expect(wrapper.text()).toContain('Selected story');
    expect(signal.aborted).toBe(true);
    show('reader');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Current recommendation'));
    previous.resolve(recommendations('Obsolete recommendation'));
    await flushPromises();
    expect(wrapper.text()).toContain('Current recommendation');
    expect(wrapper.text()).not.toContain('Obsolete recommendation');
  });

  it('keeps a pending original action disabled across feed destruction and applies its result to the replacement', async () => {
    const account = { apiOrigin: 'https://reader.example/api', userId: 1 };
    useOfflineReadingStore().account = account;
    articleStateActions.setSession(account, 0);
    const pending = deferred();
    vi.spyOn(api, 'post').mockReturnValueOnce(pending.promise);
    get.mockResolvedValueOnce(page('Previous row')).mockResolvedValueOnce(page('Replacement row'));
    const originalAction = () => wrapper.findAll('[role="menuitem"]').find(item => item.text().includes('original'));
    render();
    await flushPromises();
    await wrapper.get('[aria-label="Article actions"]').trigger('click');
    await originalAction().trigger('click');
    wrapper.unmount();
    render();
    await flushPromises();
    expect(wrapper.text()).toContain('Replacement row');
    await wrapper.get('[aria-label="Article actions"]').trigger('click');
    expect(originalAction().element.disabled).toBe(true);
    pending.resolve({ data: { openedOriginalCount: 1 } });
    await flushPromises();
    expect(originalAction().text()).toBe('Remove from opened originals');
    expect(originalAction().element.disabled).toBe(false);
  });
});
