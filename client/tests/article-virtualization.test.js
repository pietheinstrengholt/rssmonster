import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { measureRow, useArticleWindow } from '../src/composables/useArticleWindow.js';
import { expect, it, vi } from 'vitest';
import { articleFeedVisibilityMethods } from '../src/components/articles/feed/visibilityTracking.js';

it('ignores replaced nodes and rows mounted above the viewport until actually seen', () => {
  const target = { id: 'article-7' };
  const context = {
    visibleMap: new Map(), observedArticleElements: new Map([['7', target]]),
    finalizeVisibleDuration: vi.fn(), addToPool: vi.fn(), getReadingViewportTop: () => 0,
    selectionStore: { currentSelection: { status: 'unread' } }
  };
  const deliver = (isIntersecting, element = target) =>
    articleFeedVisibilityMethods.handleArticleIntersections.call(context, [
      { target: element, isIntersecting, boundingClientRect: { bottom: -1 } }
    ]);
  deliver(false);
  deliver(true);
  deliver(false, { ...target });
  expect(context.addToPool).not.toHaveBeenCalled();
  deliver(false);
  expect(context.addToPool).toHaveBeenCalledExactlyOnceWith(7);
});

it.each([false, true])('bounds a long collection, preserves focus and uses logical positions (Reader %s)', async reader => {
  const articles = Array.from({ length: 5000 }, (_, id) => ({ id: id + 1 }));
  articles[1].clusterParentId = 1;
  articles[2].readerRecommendationInd = true;
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
  const wrapper = mount({
    props: ['articles'],
    setup: props => useArticleWindow(props, reader),
    template: `
      <section ref="${reader ? 'articleListScrollRef' : 'expandedArticleScrollRef'}"
        style="overflow-y:auto" @focusin="focusRow" @focusout="releaseRow"
        @play.capture="trackPlayback" @pause.capture="trackPlayback">
        <div ref="windowStart"></div>
        <button v-for="{ article, index } in rows" :key="article.id"
          :data-index="index" :data-article-id="article.id">{{ article.id }}</button>
      </section>`
  }, { props: { articles }, attachTo: document.body });
  try {
    await nextTick();
    await nextTick();
    expect(wrapper.get('[data-index="1"]').text()).toBe(reader ? '4' : '2');
    const first = wrapper.get('button').element;
    first.focus();
    wrapper.element.scrollTop = 300000;
    await wrapper.trigger('scroll');
    expect(document.activeElement).toBe(first);
    expect(wrapper.find('[data-index="1"]').exists()).toBe(false);
    expect(wrapper.findAll('button').length).toBeLessThan(30);
    if (!reader) first.dispatchEvent(new Event('play'));
    first.blur();
    await nextTick();
    if (!reader) {
      expect(first.isConnected).toBe(true);
      first.dispatchEvent(new Event('pause'));
      await nextTick();
    }
    expect(first.isConnected).toBe(false);
    await wrapper.setProps({ articles: [{ id: 7000 }] });
    expect(wrapper.get('button').text()).toBe('7000');
  } finally {
    wrapper.unmount();
    height.mockRestore();
  }
});

it('waits until the next frame to recycle rows after a late Article resize', async () => {
  const observers = new Map();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { this.callback = callback; }
    observe(target) { observers.set(target, this.callback); }
    unobserve(target) { observers.delete(target); }
    disconnect() {}
  });
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () {
    return this.hasAttribute('data-index') ? 200 : 600;
  });
  const wrapper = mount({
    directives: { measureRow },
    setup: () => useArticleWindow({ articles: Array.from({ length: 60 }, (_, id) => ({ id })) }),
    template: `<section ref="expandedArticleScrollRef" style="overflow-y:auto">
      <div ref="windowStart"></div>
      <div v-for="{ index } in rows" :key="index" v-measure-row="virtualizer" :data-index="index"></div>
    </section>`
  }, { attachTo: document.body });
  try {
    await nextTick();
    await nextTick();
    const target = wrapper.get('[data-index="0"]').element;
    const count = () => wrapper.findAll('[data-index]').length;
    const initial = count();
    observers.get(target)([{ target, borderBoxSize: [{ blockSize: 800 }] }]);
    await nextTick();
    expect(count()).toBe(initial);
    await new Promise(resolve => requestAnimationFrame(resolve));
    expect(count()).toBeLessThan(initial);
  } finally {
    wrapper.unmount();
    height.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('captures a visible row scrolled past before the observer can deliver its exit', () => {
  const articles = [1, 2, 3, 4].map(id => ({ id }));
  const observed = articles.map(({ id }, index) => ({
    id: 'article-' + id, dataset: { index }, getBoundingClientRect: () => ({ bottom: id === 4 ? 400 : -2 })
  }));
  const context = {
    articles, selectionStore: { currentSelection: { status: 'unread' } },
    visibleMap: new Map([[1, true], [2, false], [3, true], [4, true]]),
    observedArticleElements: new Map(observed.map((element, index) => [String(index + 1), element])),
    getReadingViewportTop: () => 0, finalizeVisibleDuration: vi.fn(), addToPool: vi.fn(),
    handleArticleIntersections: articleFeedVisibilityMethods.handleArticleIntersections
  };
  context.articles[2] = { id: 8 };
  articleFeedVisibilityMethods.beforeArticleWindowChange.call(context, [{ id: 5 }]);
  expect(context.addToPool).toHaveBeenCalledExactlyOnceWith(1);
});

it('uses queued visibility evidence before recycling a passed row and ignores unseen overscan', () => {
  const articles = [1, 2, 3].map(id => ({ id }));
  const rows = articles.map(({ id }, index) => ({
    id: 'article-' + id, dataset: { index }, getBoundingClientRect: () => ({ bottom: -5 })
  }));
  const context = {
    articles, selectionStore: { currentSelection: { status: 'unread' } },
    visibleMap: new Map(), observedArticleElements: new Map(rows.map((row, i) => [String(i + 1), row])),
    visibilityObserver: { takeRecords: () => [
      { target: rows[0], isIntersecting: true },
      { target: { ...rows[1] }, isIntersecting: true },
      { target: rows[2], isIntersecting: false, boundingClientRect: { bottom: -5 } }
    ] },
    getReadingViewportTop: () => 0, finalizeVisibleDuration: vi.fn(), addToPool: vi.fn(),
    handleArticleIntersections: articleFeedVisibilityMethods.handleArticleIntersections
  };
  articleFeedVisibilityMethods.beforeArticleWindowChange.call(context, []);
  expect(context.addToPool).toHaveBeenCalledExactlyOnceWith(1);
});

it('marks only previously visible Articles above the reading line after a rapid forward jump', () => {
  const articles = Array.from({ length: 50 }, (_, index) => ({ id: index + 1 }));
  const rows = articles.map(({ id }, index) => ({
    id: 'article-' + id, dataset: { index }, getBoundingClientRect: () => ({ bottom: (id - 47) * 80 + 56 })
  }));
  const context = {
    articles, selectionStore: { currentSelection: { status: 'unread', markAsReadOnScroll: true } },
    visibleMap: new Map(), observedArticleElements: new Map(rows.map((row, i) => [String(i + 1), row])),
    getReadingViewportTop: () => 56, finalizeVisibleDuration: vi.fn(), addToPool: vi.fn(),
    handleArticleIntersections: articleFeedVisibilityMethods.handleArticleIntersections
  };
  context.handleArticleIntersections(rows.map((target, index) => ({
    target, isIntersecting: index < 12 || index >= 45
  })));
  articleFeedVisibilityMethods.beforeArticleWindowChange.call(context, articles.slice(47));
  expect(context.addToPool.mock.calls.flat()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 46, 47]);
});

it.each(['wheel', 'touchmove', 'keydown'])('fills gaps only during a forward %s gesture in the active stream', async type => {
  const articles = Array.from({ length: 60 }, (_, index) => ({ id: index + 1, status: 'unread' }));
  const root = document.createElement('div');
  const layout = { $el: root };
  const ctx = {
    ...articleFeedVisibilityMethods, articles, $refs: { articleLayout: layout },
    selectionStore: { currentSelection: { status: 'unread' }, effectiveMarkAsReadOnScroll: true },
    manualUnreadArticleIds: new Set([12]), getReadingViewportTop: () => 50,
    getPaginationScrollRoot: () => root, addToPool: vi.fn(), observedArticleElements: new Map()
  };
  const position = index => {
    ctx.visibleMap = new Map([[index + 1, true]]);
    ctx.observedArticleElements.clear();
    ctx.observedArticleElements.set(String(index + 1), {
      dataset: { index }, getBoundingClientRect: () => ({ bottom: 130 })
    });
  };
  vi.useFakeTimers();
  try {
    const input = () => ctx.trackScrollPass({ type, target: root, deltaY: 680, touches: [{}], key: 'PageDown' });
    const move = async index => {
      position(index);
      ctx.trackScrollPass({ type: 'scroll', target: root });
      await vi.advanceTimersByTimeAsync(32);
    };
    await move(9); // Restored position without user input.
    input();
    await move(17);
    expect(ctx.addToPool.mock.calls.flat()).toEqual([10, 11, 13, 14, 15, 16, 17]);
    await move(5);
    ctx.trackScrollPass({ type: 'scrollend', target: root });
    await move(25);
    ctx.isReaderLayoutActive = true;
    input();
    await move(30);
    ctx.isReaderLayoutActive = false;
    ctx.selectionStore.effectiveMarkAsReadOnScroll = false;
    input();
    await move(40);
    expect(ctx.addToPool).toHaveBeenCalledTimes(7);
  } finally {
    vi.useRealTimers();
  }
});

it('waits for the virtual window to settle before marking a recycled boundary row', async () => {
  const root = document.createElement('div');
  const articles = [1, 2, 3].map(id => ({ id, status: 'unread' }));
  const rows = articles.map(({ id }, index) => ({
    id: 'article-' + id, dataset: { index }, getBoundingClientRect: () => ({ bottom: -5 })
  }));
  const ctx = {
    ...articleFeedVisibilityMethods, articles, $refs: { articleLayout: { $el: root } },
    selectionStore: { currentSelection: { status: 'unread' }, effectiveMarkAsReadOnScroll: true },
    manualUnreadArticleIds: new Set(), getReadingViewportTop: () => 0, getPaginationScrollRoot: () => root,
    visibleMap: new Map([[1, true], [2, true]]), addToPool: vi.fn(), finalizeVisibleDuration: vi.fn(),
    observedArticleElements: new Map(rows.map((row, i) => [String(i + 1), row]))
  };
  vi.useFakeTimers();
  try {
    ctx.trackScrollPass({ type: 'wheel', target: root, deltaY: 500 });
    ctx.trackScrollPass({ type: 'scroll', target: root });
    ctx.beforeArticleWindowChange([articles[2]]);
    ctx.trackScrollPass({ type: 'scrollend', target: root });
    await vi.advanceTimersByTimeAsync(16);
    rows[1].getBoundingClientRect = () => ({ bottom: 3 });
    await vi.advanceTimersByTimeAsync(16);
    expect(ctx.addToPool).toHaveBeenCalledExactlyOnceWith(1);
  } finally {
    vi.useRealTimers();
  }
});
