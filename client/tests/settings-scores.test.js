import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsScores from '../src/components/settings/SettingsScores.vue';
import { saveSettings } from '../src/api/settings';
import { createFocusedStores } from './helpers/focusedStores.js';

vi.mock('../src/api/settings', () => ({
  saveSettings: vi.fn()
}));

vi.mock('../src/services/actionNotifications.js', () => ({
  notifyActionError: vi.fn()
}));

// This function mounts score settings with explicit persisted thresholds.
const mountScores = (currentSelection = {}) => {
  const stores = createFocusedStores({
    selection: { currentSelection }
  });
  const wrapper = mount(SettingsScores, {
    global: {
      plugins: [stores.pinia],
      stubs: {
        BootstrapIcon: true
      }
    }
  });

  return { stores, wrapper };
};

beforeEach(() => {
  vi.clearAllMocks();
  saveSettings.mockResolvedValue({ data: { saved: true } });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('score settings', () => {
  it('makes Overall quality primary and keeps active component filters discoverable under Advanced', async () => {
    const { stores, wrapper } = mountScores({ minOverallQualityScore: 75 });
    const advanced = wrapper.findAll('details').find(detail => detail.text().includes('Advanced — component thresholds'));
    expect(advanced.attributes('open')).toBeUndefined();
    expect(wrapper.get('#overallQualityScore').element.value).toBe('75');
    await wrapper.get('[aria-label="Overall quality threshold value"]').setValue('80');
    await wrapper.get('.scores-save-button').trigger('click');
    await flushPromises();
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ minOverallQualityScore: 80 }));
    expect(stores.selectionStore.currentSelection.minOverallQualityScore).toBe(80);
    wrapper.unmount();
    const configured = mountScores({ minQualityScore: 60 }).wrapper;
    expect(configured.findAll('details').find(detail => detail.text().includes('Advanced — component thresholds')).attributes('open')).toBeDefined();
    configured.unmount();
  });

  it('keeps score explanations optional so thresholds remain prominent', async () => {
    const { wrapper } = mountScores();
    const details = wrapper.get('.scores-intro-details');

    expect(details.attributes('open')).toBeUndefined();
    expect(details.get('summary').text()).toBe('Learn how scores work');
    expect(wrapper.findAll('.scores-explanation')).toHaveLength(3);
    expect(wrapper.get('.scores-info-row--filtering').text()).toContain(
      'Score filters hide articles below your thresholds. Articles waiting for analysis, being analyzed, or with failed analysis are exempt, except for scores set by Actions. Set a threshold to 0 to turn that filter off.'
    );
    expect(wrapper.get('.scores-threshold-heading p').text()).toBe(
      'Choose the minimum score an article must have to remain in your feed.'
    );

    await details.get('summary').trigger('click');
    expect(details.attributes('open')).toBeDefined();
    expect(details.text()).toContain('configured inference service with local models or a compatible remote provider');
    expect(details.text()).toContain('OpenAI is not required');
    expect(details.text()).toContain('These defaults are not an AI assessment');
    expect(details.text()).toContain('An unchanged all-70 fallback does not display an Overall quality badge');
    expect(details.text()).toContain('Scores and inferred tags stay hidden');
    expect(details.text()).not.toContain('Without it, articles receive default scores');
  });

  it('initializes every available threshold from the current selection', () => {
    const { wrapper } = mountScores({
      minAdvertisementScore: 15,
      minQualityScore: 35,
      minToneScore: 25
    });

    expect(wrapper.vm.advertisementScore).toBe(15);
    expect(wrapper.vm.toneScore).toBe(25);
    expect(wrapper.vm.qualityScore).toBe(35);
    expect(wrapper.findAll('.scores-threshold-row')).toHaveLength(4);
  });

  it('keeps defaults when persisted thresholds are unavailable', () => {
    const { wrapper } = mountScores();

    expect(wrapper.vm.advertisementScore).toBe(0);
    expect(wrapper.vm.toneScore).toBe(0);
    expect(wrapper.vm.qualityScore).toBe(0);
  });

  it('updates threshold controls, clamps bounds, and ignores non-numeric values', async () => {
    const { wrapper } = mountScores();
    const qualityInput = wrapper.get('[aria-label="Writing quality threshold value"]');

    await wrapper.get('#qualityScore').setValue('42');
    expect(wrapper.vm.qualityScore).toBe(42);
    await qualityInput.setValue('64');
    expect(wrapper.vm.qualityScore).toBe(64);
    expect(wrapper.vm.scoreValue('qualityScore')).toBe(64);

    wrapper.vm.setScoreValue('qualityScore', 125);
    expect(wrapper.vm.qualityScore).toBe(100);
    wrapper.vm.setScoreValue('qualityScore', -10);
    expect(wrapper.vm.qualityScore).toBe(0);
    wrapper.vm.setScoreValue('qualityScore', 'not-a-number');
    expect(wrapper.vm.qualityScore).toBe(0);
  });

  it('resets locally edited thresholds to defaults', async () => {
    const { wrapper } = mountScores({
      minAdvertisementScore: 15,
      minQualityScore: 35,
      minToneScore: 25
    });

    await wrapper.get('.scores-reset-button').trigger('click');

    expect(wrapper.vm.advertisementScore).toBe(0);
    expect(wrapper.vm.toneScore).toBe(0);
    expect(wrapper.vm.qualityScore).toBe(0);
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('saves thresholds, updates selection state, and requests a reload and close', async () => {
    const { stores, wrapper } = mountScores({
      minAdvertisementScore: 10,
      minQualityScore: 30,
      minToneScore: 20
    });
    await wrapper.setData({
      advertisementScore: 40,
      qualityScore: 60,
      toneScore: 50
    });

    await wrapper.get('.scores-save-button').trigger('click');
    await flushPromises();

    expect(saveSettings).toHaveBeenCalledWith({
      minOverallQualityScore: 0,
      minAdvertisementScore: 40,
      minQualityScore: 60,
      minToneScore: 50
    });
    expect(stores.selectionStore.currentSelection).toMatchObject({
      minOverallQualityScore: 0,
      minAdvertisementScore: 40,
      minQualityScore: 60,
      minToneScore: 50
    });
    expect(wrapper.emitted('forceReload')).toHaveLength(1);
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('reports a safe action error and leaves selection state unchanged when saving fails', async () => {
    const internalError = new Error('database details');
    saveSettings.mockRejectedValue(internalError);
    const { stores, wrapper } = mountScores({
      minAdvertisementScore: 10,
      minQualityScore: 30,
      minToneScore: 20
    });
    await wrapper.setData({ advertisementScore: 90 });

    await wrapper.get('.scores-save-button').trigger('click');
    await flushPromises();

    expect(wrapper.get('[role="alert"]').text()).toContain('Score settings weren’t saved. Your changes are still here. Try again.');
    expect(stores.selectionStore.currentSelection.minAdvertisementScore).toBe(10);
    expect(wrapper.emitted('forceReload')).toBeUndefined();
    expect(wrapper.emitted('close')).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(
      'Error saving article score settings:',
      internalError
    );
  });
});

it('locks score edits during save and leaves a replacement session untouched', async () => {
  const pending = Promise.withResolvers();
  saveSettings.mockReturnValueOnce(pending.promise);
  const { stores, wrapper } = mountScores({ minToneScore: 37 });
  await wrapper.findAll('button').find(button => button.text().includes('Save')).trigger('click');
  expect(wrapper.findAll('input').every(input => input.element.disabled)).toBe(true);
  stores.selectionStore.resetSessionState();
  pending.resolve({ data: { success: true } });
  await flushPromises();
  expect(stores.selectionStore.currentSelection.minToneScore).toBe(0);
  expect(wrapper.emitted('forceReload')).toBeUndefined();
  wrapper.unmount();
});
