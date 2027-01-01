import { beforeEach, describe, it, expect, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { nextTick } from 'vue';
import SettingsFeedsOverview from '../src/components/settings/SettingsFeedsOverview.vue';
import { fetchFeeds } from '../src/api/feeds';
import { useUiStore } from '../src/store/ui.js';
import { useOverviewStore } from '../src/store/overview.js';

// MOCK THE API MODULE, NOT AXIOS
vi.mock('../src/api/feeds', () => ({
  fetchFeeds: vi.fn(),
  recalculateFeedTrust: vi.fn()
}));

beforeEach(() => {
  vi.clearAllMocks();
  fetchFeeds.mockResolvedValue({ data: { feeds: [] } });
});

// Mounts the overview with its real Pinia dependencies and icon boundary stubbed.
const mountOverview = () => mount(SettingsFeedsOverview, {
  global: {
    plugins: [createPinia()],
    stubs: {
      BootstrapIcon: true
    }
  }
});

describe('SettingsFeedsOverview', () => {
  it('keeps filters and feed actions when switching between portrait cards and the table', async () => {
    fetchFeeds.mockResolvedValue({ data: { feeds: [
      { id: 1, feedName: 'North', url: 'https://north.example/rss', health: 'HEALTHY', articleCount: 1, feedTrust: 0.75, reliabilityPct: 90 },
      { id: 2, feedName: 'South', url: 'https://south.example/rss', health: 'FAILING' }
    ] } });
    const wrapper = mountOverview();
    await flushPromises();
    await wrapper.setProps({ portrait: true });
    expect(wrapper.find('table').exists()).toBe(false);
    expect(wrapper.findAll('.feed-card')).toHaveLength(2);
    expect(wrapper.get('.feed-card summary').text()).toContain('1 article · 75% trust');
    expect(wrapper.get('.feed-card dl').text()).toContain('90%');
    await wrapper.get('input[type="search"]').setValue('north.example');
    await wrapper.get('select').setValue('FAILING');
    expect(wrapper.text()).toContain('No feeds match your filters.');
    await wrapper.get('.feeds-filter-summary button').trigger('click');
    expect(wrapper.findAll('.feed-card')).toHaveLength(1);
    await wrapper.setProps({ portrait: false });
    expect(wrapper.get('input[type="search"]').element.value).toBe('north.example');
    expect(wrapper.findAll('tbody tr')).toHaveLength(1);
    await wrapper.setProps({ portrait: true });
    await wrapper.get('.feeds-edit-button').trigger('click');
    expect(useUiStore().showModal).toBe('UpdateFeed');
    expect(wrapper.vm.selectedFeedId).toBeNull();
    expect(fetchFeeds).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('distinguishes a waiting subscription from manual-only, disabled and previously imported feeds', async () => {
    const feed = { status: 'active', nextFetchAt: '2026-07-01T10:00:00Z', lastAttemptAt: null, initialImportCompletedAt: null };
    fetchFeeds.mockResolvedValue({ data: { feeds: [
      { ...feed, id: 1, feedName: 'Daily News' },
      { ...feed, id: 2, feedName: 'Manual', nextFetchAt: null },
      { ...feed, id: 3, feedName: 'Disabled', status: 'disabled' },
      { ...feed, id: 4, feedName: 'Imported', initialImportCompletedAt: '2026-06-30T10:00:00Z' }
    ] } });
    const wrapper = mountOverview();
    await flushPromises();
    const waiting = wrapper.findAll('tbody tr').filter(row => row.text().includes('Waiting for initial crawl'));
    expect(waiting).toHaveLength(1);
    expect(waiting[0].text()).toContain('Daily News');
    wrapper.unmount();
  });

  it('opens the shared Add feed form from an empty subscription list', async () => {
    const wrapper = mountOverview();
    await flushPromises();
    await wrapper.findAll('button').find(button => button.text() === 'Add feed').trigger('click');
    expect(useUiStore().showModal).toBe('NewFeed');
    expect(wrapper.text()).toContain('No feeds found.');
    wrapper.unmount();
  });

  it('refreshes the feed list after a subscription is added without losing the search', async () => {
    const wrapper = mountOverview();
    await flushPromises();
    await wrapper.get('input[type="search"]').setValue('New subscription');
    fetchFeeds.mockResolvedValue({ data: { feeds: [{ id: 99, feedName: 'New subscription' }] } });
    useOverviewStore().addCategory({ id: 1, name: 'News', feeds: [] });
    useOverviewStore().addFeed(1, { id: 99, feedName: 'New subscription' });
    await flushPromises();
    expect(fetchFeeds).toHaveBeenLastCalledWith({ forceRefresh: true });
    expect(wrapper.get('input[type="search"]').element.value).toBe('New subscription');
    expect(wrapper.get('tbody').text()).toContain('New subscription');
    wrapper.unmount();
  });

  it('keeps recalculation inside the keyboard-accessible Maintenance menu', async () => {
    const wrapper = mountOverview();
    await flushPromises();
    const trigger = wrapper.findAll('button').find(button => button.text() === 'Maintenance');
    expect(trigger.attributes('aria-expanded')).toBe('false');
    await trigger.trigger('keydown', { key: 'ArrowDown' });
    expect(trigger.attributes('aria-expanded')).toBe('true');
    const action = wrapper.get('[role="menuitem"]');
    expect(action.text()).toBe('Recalculate Scores');
    expect(action.attributes('disabled')).toBeDefined();
    const parentKeydown = vi.fn();
    wrapper.element.addEventListener('keydown', parentKeydown);
    await trigger.trigger('keydown', { key: 'Escape' });
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(parentKeydown).not.toHaveBeenCalled();
    await trigger.trigger('keydown', { key: 'Escape' });
    expect(parentKeydown).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('renders empty state', async () => {
    const wrapper = mountOverview();

    await nextTick();
    await nextTick();

    expect(wrapper.text()).toContain('No feeds found.');
  });

  // Verifies the health overview renders backend states, meters, crawl times, and accents.
  it('renders crawl health rows without additional feed requests', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(new Date('2026-08-10T09:00:00.000Z').getTime());
    fetchFeeds.mockResolvedValue({
      data: {
        feeds: [
          {
            id: 1,
            feedName: 'Recovered Feed',
            health: 'RECOVERED',
            reliabilityPct: 91,
            lastCrawlAt: '2026-08-10T08:55:00.000Z',
            feedTrust: 0.8
          },
          {
            id: 2,
            feedName: 'Degraded Feed',
            health: 'DEGRADED',
            reliabilityPct: 84,
            lastCrawlAt: null,
            feedTrust: null
          },
          {
            id: 3,
            feedName: 'Failing Feed',
            health: 'FAILING',
            reliabilityPct: null,
            lastCrawlAt: null,
            feedTrust: 0.2
          }
        ]
      }
    });

    const wrapper = mountOverview();
    await nextTick();
    await nextTick();

    expect(fetchFeeds).toHaveBeenCalledOnce();
    expect(wrapper.text()).toContain('Recovered');
    expect(wrapper.text()).toContain('Degraded');
    expect(wrapper.text()).toContain('Failing');
    expect(wrapper.text()).toContain('91%');
    expect(wrapper.text()).toContain('84%');
    expect(wrapper.text()).toContain('5m ago');
    expect(wrapper.text()).toContain('Never');
    expect(wrapper.findAll('.feeds-reliability-bar')).toHaveLength(2);
    expect(wrapper.find('.feeds-table-row--recovered').exists()).toBe(true);
    expect(wrapper.find('.feeds-table-row--degraded').exists()).toBe(true);
    expect(wrapper.find('.feeds-table-row--failing').exists()).toBe(true);

    const recoveredRow = wrapper.find('.feeds-table-row--recovered');
    const rowClick = vi.fn();
    recoveredRow.element.addEventListener('click', rowClick);
    await recoveredRow.find('.feeds-edit-button').trigger('click');
    expect(rowClick).not.toHaveBeenCalled();
  });
});
