import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Sidebar from '../src/components/sidebar/Sidebar.vue';
import { triggerCrawl } from '../src/api/crawl';
import {
  startFeedRefresh
} from '../src/api/feeds';
import { openFeedRefreshEvents } from '../src/api/feedRefreshStream.js';
import { ACTION_ERROR_EVENT } from '../src/services/actionNotifications.js';
import { createFocusedStores } from './helpers/focusedStores.js';

vi.mock('../src/api/articles', () => ({
  markAllAsRead: vi.fn()
}));

vi.mock('../src/api/crawl', () => ({
  triggerCrawl: vi.fn()
}));

vi.mock('../src/api/feeds', () => ({
  startFeedRefresh: vi.fn()
}));

vi.mock('../src/api/feedRefreshStream.js', async importOriginal => ({
  ...await importOriginal(),
  openFeedRefreshEvents: vi.fn()
}));

vi.mock('../src/api/manager', () => ({
  updateCategoryOrder: vi.fn()
}));

// This function mounts the sidebar with stable child-component boundaries.
const mountSidebar = () => {
  const stores = createFocusedStores({
    auth: {
      token: 'refresh-token'
    },
    overview: {
      briefingCount: 0,
      categories: [],
      openedOriginalCount: 0,
      savedCount: 0,
      fetchSmartFolders: vi.fn().mockResolvedValue({}),
      fetchTopTags: vi.fn().mockResolvedValue({}),
      hotCount: 0,
      readCount: 0,
      smartFolders: [],
      topTags: [],
      unreadCount: 2,
      unreadsSinceLastUpdate: 0
    },
    selection: {
      currentSelection: {
        AIEnabled: false,
        categoryId: '%',
        feedId: '%',
        smartFolderId: null,
        status: 'unread',
        tag: null
      }
    },
    ui: { setShowModal: vi.fn() }
  });
  const wrapper = mount(Sidebar, {
    global: {
      plugins: [stores.pinia],
      stubs: {
      BootstrapIcon: true,
      draggable: {
        template: '<div><slot /></div>'
      }
      }
    }
  });
  return { stores, wrapper };
};

// This function creates an event source whose server events are controlled by the test.
const createEventSource = () => {
  const handlers = {};
  const eventSource = {
    addEventListener: vi.fn((type, handler) => {
      handlers[type] = handler;
    }),
    close: vi.fn(),
    removeEventListener: vi.fn(),
    onerror: null,
    onopen: null
  };

  return { eventSource, handlers };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Sidebar feed refresh', () => {
  it.each([[1, '1 feed is still due.'], [71, '71 feeds are still due.'], [0, null]])(
    'reports %i remaining due feeds separately from the completed batch', async (remainingDueFeeds, message) => {
      const { eventSource, handlers } = createEventSource();
      startFeedRefresh.mockResolvedValue({ data: { jobId: 'bounded' } });
      openFeedRefreshEvents.mockReturnValue(eventSource);
      const { wrapper } = mountSidebar();
      await wrapper.vm.refreshFeeds();
      handlers.done({ type: 'done', data: JSON.stringify({ totalFeeds: 100, processedFeeds: 100, remainingDueFeeds }) });
      await flushPromises();

      expect(wrapper.text()).toContain('100 of 100 feeds processed');
      if (message) expect(wrapper.text()).toContain(message);
      else expect(wrapper.text()).not.toContain('still due');
      wrapper.unmount();
    }
  );

  it('keeps a zero-feed result understandable until explicitly dismissed', async () => {
    const { eventSource, handlers } = createEventSource();
    startFeedRefresh.mockResolvedValue({ data: { jobId: 'empty' } });
    openFeedRefreshEvents.mockReturnValue(eventSource);
    const { wrapper } = mountSidebar();
    await wrapper.vm.refreshFeeds();
    expect(wrapper.text()).not.toContain('Processed: 0/0');
    handlers.done({ type: 'done', data: JSON.stringify({ totalFeeds: 0, processedFeeds: 0 }) });
    await flushPromises();
    expect(wrapper.text()).toContain('Feed fetch complete');
    expect(wrapper.text()).toContain('No feeds were fetched. 0 new articles.');
    expect(wrapper.text()).not.toContain('Waiting to start');
    await wrapper.get('[aria-label="Dismiss feed fetch result"]').trigger('click');
    expect(wrapper.text()).not.toContain('No feeds were fetched');
    wrapper.unmount();
  });

  it('shows partial failures and starts a fresh attempt from Retry feed fetch', async () => {
    const { eventSource, handlers } = createEventSource();
    startFeedRefresh.mockResolvedValue({ data: { jobId: 'partial' } });
    openFeedRefreshEvents.mockReturnValue(eventSource);
    const { wrapper } = mountSidebar();
    await wrapper.vm.refreshFeeds();
    handlers.done({ type: 'done', data: JSON.stringify({ totalFeeds: 2, processedFeeds: 2, errors: 1, newArticles: 4 }) });
    await flushPromises();
    expect(wrapper.text()).toContain('Feed fetch finished with errors');
    expect(wrapper.text()).toContain('4 new articles. 1 error.');
    await wrapper.findAll('button').find(button => button.text() === 'Retry feed fetch').trigger('click');
    await flushPromises();
    expect(startFeedRefresh).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).not.toContain('Feed fetch finished with errors');
    wrapper.unmount();
  });

  it('opens one authenticated progress stream and reloads after completion', async () => {
    const { eventSource, handlers } = createEventSource();
    startFeedRefresh.mockResolvedValue({
      data: {
        jobId: 'job-7',
        reused: true
      }
    });
    openFeedRefreshEvents.mockReturnValue(eventSource);
    const { stores, wrapper } = mountSidebar();

    await wrapper.vm.refreshFeeds();
    await wrapper.vm.refreshFeeds();

    expect(startFeedRefresh).toHaveBeenCalledOnce();
    expect(openFeedRefreshEvents).toHaveBeenCalledWith('job-7');
    expect(Object.keys(handlers)).toContain('progress');
    expect(wrapper.text()).toContain('Resuming live updates');

    handlers.progress({
      data: JSON.stringify({
        feedName: 'Example feed',
        newArticles: 3,
        processedFeeds: 1,
        totalFeeds: 2
      }),
      type: 'progress'
    });
    handlers.done({
      data: JSON.stringify({
        processedFeeds: 2,
        totalFeeds: 2
      }),
      type: 'done'
    });
    await wrapper.vm.$nextTick();

    expect(wrapper.text()).toContain('2 of 2 feeds processed. 3 new articles. 0 errors.');
    expect(wrapper.text()).not.toContain('Waiting to start');
    expect(eventSource.close).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(500);

    expect(stores.feedRefreshStore.successfulCompletionId).toBe(1);
    await vi.advanceTimersByTimeAsync(60000);
    expect(wrapper.find('.sidebar-refresh-progress-panel').exists()).toBe(true);
  });

  it('falls back once and reports a safe error when both refresh paths fail', async () => {
    const liveFailure = new Error('live endpoint unavailable');
    const fallbackFailure = new Error('crawler database detail');
    const notifications = [];
    // This function retains recoverable notification details for assertions.
    const handleNotification = event => notifications.push(event.detail);
    window.addEventListener(ACTION_ERROR_EVENT, handleNotification);
    startFeedRefresh.mockRejectedValue(liveFailure);
    triggerCrawl.mockRejectedValue(fallbackFailure);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { wrapper } = mountSidebar();

    await wrapper.vm.refreshFeeds();
    await flushPromises();

    expect(triggerCrawl).toHaveBeenCalledOnce();
    expect(notifications).toEqual([{
      message: 'Could not fetch new articles from feeds. Please try again.',
      diagnostics: expect.any(String)
    }]);
    expect(wrapper.find('.sidebar-refresh-progress-panel').exists()).toBe(true);
    expect(wrapper.text()).not.toContain(fallbackFailure.message);
    expect(wrapper.text()).toContain('Feed fetch failed');
    expect(wrapper.text()).toContain('Retry feed fetch');
    expect(console.error).toHaveBeenCalledWith(
      'Error refreshing feeds after stream fallback:',
      fallbackFailure
    );

    window.removeEventListener(ACTION_ERROR_EVENT, handleNotification);
  });

  it('removes progress listeners and closes the live connection on unmount', async () => {
    const { eventSource } = createEventSource();
    startFeedRefresh.mockResolvedValue({
      data: {
        jobId: 'job-cleanup',
        reused: false
      }
    });
    openFeedRefreshEvents.mockReturnValue(eventSource);
    const { stores, wrapper } = mountSidebar();

    await wrapper.vm.refreshFeeds();
    wrapper.unmount();

    expect(eventSource.close).not.toHaveBeenCalled();

    stores.feedRefreshStore.teardown();
    expect(eventSource.removeEventListener).toHaveBeenCalledTimes(9);
    expect(eventSource.close).toHaveBeenCalledOnce();
    expect(eventSource.onopen).toBeNull();
    expect(eventSource.onerror).toBeNull();
  });
});
