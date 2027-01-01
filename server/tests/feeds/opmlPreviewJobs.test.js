import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearOpmlPreviewJobs,
  OPML_PREVIEW_MAX_JOBS,
  OPML_PREVIEW_MAX_RETAINED_BYTES,
  OPML_PREVIEW_RESULT_TTL_MS,
  getOpmlPreviewJob,
  startOpmlPreviewJob
} from '../../services/feeds/opmlPreviewJobs.js';
import { OPML_PREVIEW_TIMEOUT_MS } from '../../services/feeds/opmlImport.js';

afterEach(() => {
  clearOpmlPreviewJobs();
  vi.useRealTimers();
});

describe('OPML preview jobs', () => {
  const prepared = { subscriptions: [], existingCategoryNames: [] };

  it('reserves admission before asynchronous preparation and releases it on failure', async () => {
    let rejectPreparation;
    const first = startOpmlPreviewJob({ userId: 1 }, {
      prepare: () => new Promise((_resolve, reject) => { rejectPreparation = reject; })
    });
    await expect(startOpmlPreviewJob({ userId: 1 })).rejects.toThrow('already running');
    rejectPreparation(new Error('Invalid upload'));
    await expect(first).rejects.toThrow('Invalid upload');
    await expect(startOpmlPreviewJob({ userId: 1 }, {
      prepare: async () => prepared, markConnections: async () => []
    })).resolves.toMatchObject({ status: 'running' });
  });

  it('bounds total jobs across accounts even while preparation is pending', async () => {
    let release;
    const waiting = new Promise(resolve => { release = resolve; });
    const pending = Array.from({ length: OPML_PREVIEW_MAX_JOBS }, (_, userId) =>
      startOpmlPreviewJob({ userId }, { prepare: () => waiting, markConnections: async () => [] })
    );
    await expect(startOpmlPreviewJob({ userId: 100 })).rejects.toThrow('capacity reached');
    release(prepared);
    await Promise.all(pending);
  });

  it('replaces an owned terminal preview and expires retained results', async () => {
    vi.useFakeTimers();
    const options = { prepare: async () => prepared, markConnections: async () => [] };
    const first = await startOpmlPreviewJob({ userId: 1 }, options);
    await vi.waitFor(() => expect(getOpmlPreviewJob({ userId: 1, previewId: first.previewId }).status).toBe('completed'));
    const second = await startOpmlPreviewJob({ userId: 1 }, options);
    expect(getOpmlPreviewJob({ userId: 1, previewId: first.previewId })).toBeNull();
    await vi.waitFor(() => expect(getOpmlPreviewJob({ userId: 1, previewId: second.previewId }).status).toBe('completed'));
    await vi.advanceTimersByTimeAsync(OPML_PREVIEW_RESULT_TTL_MS);
    expect(getOpmlPreviewJob({ userId: 1, previewId: second.previewId })).toBeNull();
  });

  it('bounds aggregate retained preview bytes', async () => {
    const options = { prepare: async () => prepared, markConnections: async () => [],
      buildPreview: () => ({ text: 'x'.repeat(OPML_PREVIEW_MAX_RETAINED_BYTES / 8) }) };
    let last;
    for (let userId = 0; userId < 8; userId++) {
      last = await startOpmlPreviewJob({ userId }, options);
      await vi.waitFor(() => expect(getOpmlPreviewJob({ userId, previewId: last.previewId }).status).not.toBe('running'));
    }
    expect(getOpmlPreviewJob({ userId: 7, previewId: last.previewId })).toMatchObject({
      status: 'failed', error: expect.stringContaining('storage limit')
    });
    expect(getOpmlPreviewJob({ userId: 7, previewId: last.previewId })).not.toHaveProperty('preview');
  });

  it('does not retain an oversized individual preview', async () => {
    const started = await startOpmlPreviewJob({ userId: 1 }, {
      prepare: async () => prepared, markConnections: async () => [],
      buildPreview: () => ({ text: 'x'.repeat(8 * 1024 * 1024) })
    });
    await vi.waitFor(() => expect(getOpmlPreviewJob({ userId: 1, previewId: started.previewId }))
      .toMatchObject({ status: 'failed', error: expect.stringContaining('storage limit') }));
    expect(getOpmlPreviewJob({ userId: 1, previewId: started.previewId })).not.toHaveProperty('preview');
  });

  it('tracks connection progress and exposes the completed preview to its owner', async () => {
    const subscriptions = [{
      inputUrl: 'https://example.test/first',
      alreadySubscribed: false,
      duplicateInFile: false
    }, {
      inputUrl: 'https://example.test/existing',
      alreadySubscribed: true,
      duplicateInFile: false
    }, {
      inputUrl: 'https://example.test/duplicate',
      alreadySubscribed: false,
      duplicateInFile: true
    }];
    const prepare = vi.fn().mockResolvedValue({
      subscriptions,
      existingCategoryNames: ['Existing']
    });
    const markConnections = vi.fn().mockImplementation(async (_input, options) => {
      options.onProgress();
      return subscriptions.map(subscription => ({
        ...subscription,
        connectionStatus: subscription.alreadySubscribed || subscription.duplicateInFile
          ? 'not_checked'
          : 'available'
      }));
    });
    const preview = { subscriptionCount: 3, categories: [], subscriptions };
    const buildPreview = vi.fn().mockReturnValue(preview);

    const started = await startOpmlPreviewJob({
      userId: 42,
      content: Buffer.from('<opml />')
    }, {
      idFactory: () => 'preview-job',
      clock: () => 1000,
      prepare,
      markConnections,
      buildPreview
    });

    expect(started).toEqual({
      previewId: 'preview-job',
      status: 'running',
      checkedFeeds: 0,
      totalFeeds: 1
    });
    expect(getOpmlPreviewJob({ previewId: 'preview-job', userId: 7 })).toBeNull();

    await vi.waitFor(() => {
      expect(getOpmlPreviewJob({
        previewId: 'preview-job',
        userId: 42
      })).toEqual({
        previewId: 'preview-job',
        status: 'completed',
        checkedFeeds: 1,
        totalFeeds: 1,
        preview
      });
    });
    expect(markConnections).toHaveBeenCalledWith({
      userId: 42,
      subscriptions,
      deadlineAt: 1000 + OPML_PREVIEW_TIMEOUT_MS
    }, expect.objectContaining({
      clock: expect.any(Function),
      onProgress: expect.any(Function)
    }));
    expect(buildPreview).toHaveBeenCalledWith({
      subscriptions: expect.any(Array),
      existingCategoryNames: ['Existing']
    });
  });

  it('retains a safe terminal error when asynchronous validation fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await startOpmlPreviewJob({
      userId: 42,
      content: Buffer.from('<opml />')
    }, {
      idFactory: () => 'failed-job',
      prepare: vi.fn().mockResolvedValue({
        subscriptions: [{
          inputUrl: 'https://example.test/feed',
          alreadySubscribed: false,
          duplicateInFile: false
        }],
        existingCategoryNames: []
      }),
      markConnections: vi.fn().mockRejectedValue(new Error('private details'))
    });

    await vi.waitFor(() => {
      expect(getOpmlPreviewJob({
        previewId: 'failed-job',
        userId: 42
      })).toEqual({
        previewId: 'failed-job',
        status: 'failed',
        checkedFeeds: 0,
        totalFeeds: 1,
        error: 'OPML preview validation failed'
      });
    });
  });
});
