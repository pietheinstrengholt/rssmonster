import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Settings from '../src/components/settings/Settings.vue';
import ArticleReaderLayout from '../src/components/articles/ArticleReaderLayout.vue';
import { createFocusedStores } from './helpers/focusedStores.js';

// This function mounts Settings with the store values required by its navigation.
const mountSettings = () => {
  const stores = createFocusedStores({
    auth: { role: 'user' },
    overview: { smartFolders: [] },
    selection: { currentSelection: { AIEnabled: false } }
  });
  return mount(Settings, {
    attachTo: document.body,
    global: { plugins: [stores.pinia] }
  });
};

// This function mounts a reader list with the requested articles for keyboard and pane tests.
const mountReaderLayout = (articles = [
  { id: 1, title: 'First article', status: 'unread', tags: [] },
  { id: 2, title: 'Second article', status: 'unread', tags: [] }
]) => {
  const stores = createFocusedStores({
    overview: {
      categories: [],
      smartFolders: [],
      topTags: [],
      unreadsSinceLastUpdate: 0
    },
    selection: {
      currentSelection: {
        categoryId: '%',
        feedId: '%',
        smartFolderId: null,
        status: 'unread',
        tag: null
      },
      setCurrentSelection: vi.fn()
    }
  });
  return mount(ArticleReaderLayout, {
  attachTo: document.body,
  props: {
    articles,
    container: articles.map(article => article.id),
    collectionSummary: {
      status: 'unread', selectedTag: '', unreadCount: 2, sourceCount: 2
    },
    collectionProgress: {
      hasLoadedContent: true,
      isFlushed: false,
      hasReachedEnd: true,
      showFeedRefreshProgress: true
    }
  },
  global: {
    plugins: [stores.pinia],
    stubs: {
      ArticleItem: true,
      ArticleEndState: true,
      DailyBriefingIntro: true,
      UnreadSelectionContext: true
    }
  }
  });
};

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('keyboard access and focus', () => {
  it('moves initial focus into Settings and closes it with Escape', async () => {
    const wrapper = mountSettings();
    await flushPromises();
    const closeButton = wrapper.get('.settings-close-button');

    expect(document.activeElement).toBe(closeButton.element);
    await closeButton.trigger('keydown', { key: 'Escape' });

    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });

  it('wraps forward and backward Tab focus inside Settings', async () => {
    const wrapper = mountSettings();
    await flushPromises();
    const dialog = wrapper.get('.settings-dialog');
    const focusableElements = wrapper.vm.getFocusableElements();
    const firstElement = focusableElements[0];
    const lastElement = focusableElements[focusableElements.length - 1];

    lastElement.focus();
    await dialog.trigger('keydown', { key: 'Tab' });
    expect(document.activeElement).toBe(firstElement);

    firstElement.focus();
    await dialog.trigger('keydown', { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(lastElement);
    wrapper.unmount();
  });

  // Verifies Tab falls back to the dialog when a section has no usable controls.
  it('focuses the Settings dialog when no focusable controls remain', () => {
    const focus = vi.fn();
    const preventDefault = vi.fn();
    const context = {
      $refs: {
        settingsDialog: { focus }
      },
      getFocusableElements: vi.fn(() => []),
      $emit: vi.fn()
    };

    Settings.methods.handleDialogKeydown.call(context, {
      key: 'Tab',
      shiftKey: false,
      preventDefault
    });

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(focus).toHaveBeenCalledOnce();
  });

  // Verifies an outside focus target is wrapped into the first Settings control.
  it('moves outside focus into Settings and ignores unrelated keys', () => {
    const firstElement = { focus: vi.fn() };
    const lastElement = { focus: vi.fn() };
    const preventDefault = vi.fn();
    const context = {
      $refs: {
        settingsDialog: {
          contains: vi.fn(() => false)
        }
      },
      getFocusableElements: vi.fn(() => [firstElement, lastElement]),
      $emit: vi.fn()
    };

    Settings.methods.handleDialogKeydown.call(context, {
      key: 'Tab',
      shiftKey: false,
      preventDefault
    });
    Settings.methods.handleDialogKeydown.call(context, {
      key: 'ArrowDown',
      preventDefault
    });

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(firstElement.focus).toHaveBeenCalledOnce();
    expect(lastElement.focus).not.toHaveBeenCalled();
  });

  it('restores focus to the Settings opener after unmount', async () => {
    const opener = document.createElement('button');
    opener.textContent = 'Open settings';
    document.body.appendChild(opener);
    opener.focus();
    const stores = createFocusedStores({
      auth: { role: 'user' },
      overview: { smartFolders: [] },
      selection: { currentSelection: { AIEnabled: false } }
    });
    const wrapper = mount(Settings, {
      attachTo: document.body,
      props: {
        returnFocusTo: opener
      },
      global: {
        plugins: [stores.pinia]
      }
    });
    await flushPromises();

    expect(document.activeElement).not.toBe(opener);
    wrapper.unmount();

    expect(document.activeElement).toBe(opener);
  });

  it.each([
    ['Enter', 'Enter'],
    ['Space', ' ']
  ])('selects reader articles with %s', async (_label, key) => {
    const wrapper = mountReaderLayout();
    const controls = wrapper.findAll('.article-reader__selection');
    await wrapper.setData({ selectedArticleId: 1 });

    await controls[1].trigger('keydown', { key });

    expect(controls[1].attributes('aria-current')).toBe('true');
    expect(wrapper.emitted('mark-previous-article-read')?.[0]).toEqual([1]);
    wrapper.unmount();
  });

  it('moves focus with reader keyboard navigation', async () => {
    const wrapper = mountReaderLayout();
    await wrapper.setData({ selectedArticleId: 1 });
    const readerArticlePanel = wrapper.get('.article-reader__content').element;
    readerArticlePanel.scrollTop = 240;

    window.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true
    }));
    await flushPromises();

    const controls = wrapper.findAll('.article-reader__selection');
    expect(document.activeElement).toBe(controls[1].element);
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
    expect(readerArticlePanel.scrollTop).toBe(0);
    wrapper.unmount();
  });

  it('exposes reader shortcuts and visually distinguishes read rows', () => {
    const wrapper = mountReaderLayout([
      { id: 1, title: 'Unread article', status: 'unread', tags: [] },
      { id: 2, title: 'Read article', status: 'read', tags: [] }
    ]);

    const rows = wrapper.findAll('.article-reader__item');
    const controls = wrapper.findAll('.article-reader__selection');
    expect(rows[0].classes()).not.toContain('article-reader__item--read');
    expect(rows[1].classes()).toContain('article-reader__item--read');
    expect(controls[0].attributes('aria-keyshortcuts'))
      .toBe('ArrowDown ArrowUp J K Enter O M R S');
    wrapper.unmount();
  });

  it('renders expanded similar articles in the reader panel instead of the article list', () => {
    const wrapper = mountReaderLayout([
      { id: 1, title: 'Selected article', status: 'unread', tags: [] },
      {
        id: 3,
        title: 'Similar article',
        status: 'unread',
        tags: [],
        isEventArticle: true,
        clusterParentId: 1
      }
    ]);

    expect(wrapper.findAll('.article-reader__item')).toHaveLength(1);
    expect(wrapper.findAll('article-item-stub')).toHaveLength(2);
    wrapper.unmount();
  });
});

it('contains focus in mobile Options and returns it to the opener after Escape', async () => {
  const { default: Options } = await import('../src/components/shell/MobileMenuOverlay.vue');
  const stores = createFocusedStores();
  const opener = document.body.appendChild(document.createElement('button'));
  opener.focus();
  const menu = mount(Options, { attachTo: document.body, props: { mobile: true }, global: { plugins: [stores.pinia] } });
  try {
    await flushPromises();
    const close = menu.get('[aria-label="Close mobile menu"]');
    expect(document.activeElement).toBe(close.element);
    expect(menu.findAll('button').some(button => button.text() === 'Show all categories')).toBe(true);
    await close.trigger('keydown', { key: 'Tab', shiftKey: true });
    expect(document.activeElement.textContent).toBe('Add new feed');
    await menu.get('[role="dialog"]').trigger('keydown', { key: 'Tab' });
    expect(document.activeElement).toBe(close.element);
    await close.trigger('keydown', { key: 'Escape' });
    expect(menu.emitted('mobile')).toEqual([[null]]);
    await menu.setProps({ mobile: false });
    expect(document.activeElement).toBe(opener);
  } finally {
    menu.unmount();
    opener.remove();
  }
});

it('targets only selectable Reader rows after moving past related Articles and recommendations', async () => {
  const wrapper = mountReaderLayout([
    { id: 1, status: 'unread', title: 'First', tags: [] },
    { id: 2, status: 'unread', title: 'Related', tags: [], clusterParentId: 1 },
    { id: 3, status: 'unread', title: 'Recommendation', tags: [], readerRecommendationInd: true },
    { id: 4, status: 'read', title: 'Last', tags: [] }
  ]);
  try {
    for (const key of ['j', 'j', 'm', 's', 'k', 'm']) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
      await flushPromises();
    }
    expect(wrapper.emitted('shortcut-toggle-read')).toEqual([
      [{ id: 4, status: 'read' }], [{ id: 1, status: 'unread' }]
    ]);
    expect(wrapper.emitted('shortcut-toggle-saved')).toEqual([[{ id: 4 }]]);
  } finally {
    wrapper.unmount();
  }
});
