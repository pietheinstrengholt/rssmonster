import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { useArticleWindow } from '../src/composables/useArticleWindow.js';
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
