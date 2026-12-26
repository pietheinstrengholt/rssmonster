import { mount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import SettingsOfflineReading from '../src/components/settings/SettingsOfflineReading.vue';
import { useOfflineReadingStore } from '../src/store/offlineReading.js';
import { offlineAccount, offlineReading } from '../src/services/offlineReading.js';

let pinia;
let profile;
let wrapper;
beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  profile = { enabled: false, articleLimit: 100, activeGeneration: 'old', preparedArticleCount: 50 };
  const store = useOfflineReadingStore();
  store.account = offlineAccount(1);
  store.profile = profile;
  vi.spyOn(offlineReading, 'getProfile').mockImplementation(async () => profile);
  vi.spyOn(offlineReading, 'updateConfiguration').mockImplementation(async (account, changes) => (profile = { ...profile, ...changes }));
  vi.spyOn(offlineReading, 'refreshSnapshot').mockImplementation(async () => profile);
  vi.spyOn(offlineReading, 'clearSnapshot').mockImplementation(async () => { profile = null; });
  wrapper = mount(SettingsOfflineReading, { global: { plugins: [pinia] } });
});
afterEach(() => { wrapper.unmount(); vi.restoreAllMocks(); });
const button = label => wrapper.findAll('button').find(item => item.text() === label);

describe('offline Settings', () => {
  it('explains a storage quota failure even without a browser message and clears it on retry', async () => {
    const store = useOfflineReadingStore();
    await store.updateConfiguration({ enabled: true });
    offlineReading.refreshSnapshot.mockRejectedValueOnce(new DOMException('', 'QuotaExceededError'));

    await store.refreshSnapshot();
    expect(wrapper.get('[role="alert"]').text()).toContain('Free up space on this device and try again.');

    await store.refreshSnapshot();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it.each([true, false])('requests storage protection without gating downloads (granted %s)', async granted => {
    const persist = vi.fn().mockResolvedValue(granted);
    offlineReading.refreshSnapshot.mockImplementationOnce(async () => (profile = { ...profile, activeGeneration: 'new' }));
    vi.stubGlobal('navigator', { storage: { persist, estimate: async () => ({ usage: 2097152 }) } });
    try {
      await wrapper.get('input[role="switch"]').setValue(true);
      await flushPromises();
      expect(persist).toHaveBeenCalledOnce();
      expect(offlineReading.refreshSnapshot).toHaveBeenCalledOnce();
      expect(wrapper.text()).toContain(granted ? 'Persistent' : 'Best effort');
      expect(wrapper.text()).toContain('2 MB');
    } finally { vi.unstubAllGlobals(); }
  });

  it('continues downloading when the browser rejects the persistence request', async () => {
    const persist = vi.fn().mockRejectedValue(new DOMException('Unavailable'));
    vi.stubGlobal('navigator', { storage: { persist } });
    try {
      await wrapper.get('input[role="switch"]').setValue(true);
      await flushPromises();
      expect(persist).toHaveBeenCalledOnce();
      expect(offlineReading.refreshSnapshot).toHaveBeenCalledOnce();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });

  it('enables downloads, and disabling retains the snapshot', async () => {
    await wrapper.get('input[role="switch"]').setValue(true);
    await flushPromises();
    expect(profile.enabled).toBe(true);
    expect(offlineReading.refreshSnapshot).toHaveBeenCalledOnce();
    await wrapper.get('input[role="switch"]').setValue(false);
    await flushPromises();
    expect(profile.enabled).toBe(false);
    expect(profile.activeGeneration).toBe('old');
    expect(wrapper.text()).toContain('Existing downloads are retained');
    expect(offlineReading.clearSnapshot).not.toHaveBeenCalled();
  });
  it.each([250, 1000, 2500, 5000])('saves the %s limit and refreshes when enabled', async limit => {
    profile.enabled = true;
    useOfflineReadingStore().profile = { ...profile };
    await wrapper.get(`input[value="${limit}"]`).setValue(true);
    await flushPromises();
    expect(profile.articleLimit).toBe(limit);
    expect(offlineReading.refreshSnapshot).toHaveBeenCalledOnce();
  });
  it('allows disabled configuration without downloading', async () => {
    await wrapper.get('input[value="250"]').setValue(true);
    await flushPromises();
    expect(profile.articleLimit).toBe(250);
    expect(offlineReading.refreshSnapshot).not.toHaveBeenCalled();
  });
  it('shows progress and provides Update offline downloads', async () => {
    profile.enabled = true;
    useOfflineReadingStore().profile = { ...profile };
    await flushPromises();
    let finish;
    offlineReading.refreshSnapshot.mockImplementation((account, progress) => {
      progress({ status: 'preparing', prepared: 72, total: 100 });
      return new Promise(resolve => { finish = resolve; });
    });
    await button('Update offline downloads').trigger('click');
    expect(wrapper.text()).toContain('72 of 100 articles prepared');
    expect(wrapper.get('progress').attributes('value')).toBe('72');
    expect(button('Update offline downloads').attributes('disabled')).toBeDefined();
    finish(profile);
    await flushPromises();
    expect(wrapper.find('progress').exists()).toBe(false);
  });
  it('confirms Clear downloaded articles and removes configuration and articles', async () => {
    await button('Clear downloaded articles').trigger('click');
    expect(offlineReading.clearSnapshot).not.toHaveBeenCalled();
    expect(wrapper.get('[role="dialog"]').text()).toContain('Clear downloaded articles?');
    const confirm = wrapper.get('[role="dialog"]').findAll('button').find(item => item.text() === 'Clear downloaded articles');
    await confirm.trigger('click');
    await flushPromises();
    expect(offlineReading.clearSnapshot).toHaveBeenCalledWith(offlineAccount(1));
    expect(wrapper.text()).toContain('No articles downloaded yet.');
    expect(useOfflineReadingStore().profile).toBeNull();
  });
});
