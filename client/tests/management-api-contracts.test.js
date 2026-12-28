import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fetchActions,
  saveActions
} from '../src/api/actions.js';
import {
  createCategory,
  deleteCategory,
  updateCategory
} from '../src/api/categories.js';
import { cleanupOldArticles } from '../src/api/cleanup.js';
import { triggerCrawl } from '../src/api/crawl.js';
import {
  createGeneratedFeed,
  deleteGeneratedFeed,
  fetchGeneratedFeeds,
  regenerateGeneratedFeedToken,
  updateGeneratedFeed
} from '../src/api/generatedFeeds.js';
import {
  fetchOverview,
  fetchOverviewCounts,
  fetchOverviewLite,
  updateCategoryOrder,
  updateFeedOrder
} from '../src/api/manager.js';
import {
  clearCompletedProcessingJobs,
  retryFailedProcessingJobs,
  clearProcessingFailures,
  fetchCrawlStatistics,
  fetchIslandsOverview,
  fetchOfficialSources,
  fetchProcessingJobStatus,
  fetchProcessingFailureDetail,
  fetchProcessingFailureGroups,
  fetchProcessingFailureOccurrences,
  fetchSettings,
  preloadSettings,
  fetchReadingCapabilities,
  fetchEventsOverview,
  saveIncludeDevelopingEvents,
  saveMarkAsReadOnScroll,
  saveOfficialSources,
  saveSettings,
  saveStartupViewMode,
  saveThemeMode
} from '../src/api/settings.js';
import {
  fetchSmartFolderCounts,
  fetchSmartFolderInsights,
  fetchSmartFolders,
  saveSmartFolders
} from '../src/api/smartfolders.js';

const { del, get, patch, post, put } = vi.hoisted(() => ({
  del: vi.fn(),
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
  put: vi.fn()
}));

vi.mock('../src/api/client', () => ({
  default: {
    delete: del,
    get,
    patch,
    post,
    put
  }
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('actions and category API contracts', () => {
  // Verifies user action configuration requests preserve the action list.
  it('builds action configuration requests', () => {
    const actions = [{ type: 'webhook', enabled: true }];

    fetchActions();
    saveActions(actions);

    expect(get).toHaveBeenCalledWith('/actions');
    expect(post).toHaveBeenCalledWith('/actions', { actions });
  });

  // Verifies category CRUD calls preserve names, icons, and identifiers.
  it('builds category CRUD requests', () => {
    createCategory('Security', 'shield-lock-fill');
    updateCategory(4, 'Infosec', 'shield-fill');
    deleteCategory(5);

    expect(post).toHaveBeenCalledWith('/categories', {
      name: 'Security',
      iconName: 'shield-lock-fill',
      clusteringBehavior: null
    });
    expect(put).toHaveBeenCalledWith('/categories/4', {
      name: 'Infosec',
      iconName: 'shield-fill',
      clusteringBehavior: undefined
    });
    expect(del).toHaveBeenCalledWith('/categories/5');
  });

  it.each([true, false])('sends pinned=%s with category edits', pinned => {
    updateCategory(4, 'News', 'newspaper', null, pinned);
    expect(put).toHaveBeenLastCalledWith('/categories/4', { name: 'News', iconName: 'newspaper', clusteringBehavior: null, pinned });
  });

  it.each([null, 'aggressive', 'moderate', 'conservative'])('sends clusteringBehavior %s in category requests', clusteringBehavior => {
    createCategory('News', 'newspaper', clusteringBehavior);
    updateCategory(4, 'News', 'newspaper', clusteringBehavior);
    expect(post).toHaveBeenCalledWith('/categories', { name: 'News', iconName: 'newspaper', clusteringBehavior });
    expect(put).toHaveBeenCalledWith('/categories/4', { name: 'News', iconName: 'newspaper', clusteringBehavior });
  });

  // Verifies maintenance calls use their dedicated endpoints.
  it('builds crawl and cleanup requests', () => {
    cleanupOldArticles();
    triggerCrawl();

    expect(post).toHaveBeenCalledWith('/cleanup', null, { timeout: 0 });
    expect(get).toHaveBeenCalledWith('/crawl');
  });
});

describe('manager API contracts', () => {
  // Verifies overview endpoints receive only the grouping filters consumed by the server.
  it('builds overview requests', () => {
    const selection = {
      includeDevelopingEvents: true,
      status: 'unread',
      search: 'sort:quality tag:ai',
      sort: 'quality',
      grouping: 'event',
      themeMode: 'dark',
      userId: 42
    };

    fetchOverview(selection);
    fetchOverviewCounts(selection);
    fetchOverviewLite();

    expect(post).toHaveBeenNthCalledWith(
      1,
      '/manager/overview',
      {
        grouping: 'event',
        includeDevelopingEvents: true
      }
    );
    expect(post).toHaveBeenNthCalledWith(
      2,
      '/manager/overview-counts',
      {
        grouping: 'event',
        includeDevelopingEvents: true
      }
    );
    expect(get).toHaveBeenCalledWith('/manager/overview-lite');
  });

  it('scopes the feed order to a category', () => {
    updateFeedOrder(10, [2, 1]);
    expect(post).toHaveBeenCalledWith('/manager/feedorder', { categoryId: 10, order: [2, 1] });
  });

  // Verifies category ordering uses the manager mutation endpoint.
  it('builds the category-order request', () => {
    updateCategoryOrder([3, 1, 2]);

    expect(post).toHaveBeenCalledWith('/manager/updateorder', {
      order: [3, 1, 2]
    });
  });
});

describe('Generated Feed API contracts', () => {
  it('builds management requests without placing bearer tokens in route identifiers', () => {
    const generatedFeed = {
      name: 'Security',
      expression: 'tag:security',
      enabled: true
    };

    fetchGeneratedFeeds();
    createGeneratedFeed(generatedFeed);
    updateGeneratedFeed(7, { enabled: false });
    regenerateGeneratedFeedToken(7);
    deleteGeneratedFeed(7);

    expect(get).toHaveBeenCalledWith('/generated-feeds');
    expect(post).toHaveBeenNthCalledWith(1, '/generated-feeds', generatedFeed);
    expect(put).toHaveBeenCalledWith('/generated-feeds/7', { enabled: false });
    expect(post).toHaveBeenNthCalledWith(2, '/generated-feeds/7/regenerate-token');
    expect(del).toHaveBeenCalledWith('/generated-feeds/7');
  });
});

describe('settings API contracts', () => {
  it('scopes saved credentials to the startup request and allows optional discovery to fail locally', async () => {
    get.mockResolvedValueOnce({ data: { userId: 7 } });
    await expect(preloadSettings('saved')).resolves.toEqual({ userId: 7 });
    expect(get).toHaveBeenCalledWith('/setting', {
      params: { startup: true }, headers: { Authorization: 'Bearer saved' }, suppressGlobalError: true
    });
    get.mockRejectedValueOnce(new Error('offline'));
    await expect(preloadSettings('expired')).resolves.toBeNull();
    fetchReadingCapabilities();
    expect(get).toHaveBeenLastCalledWith('/setting/capabilities', { suppressGlobalError: true });
  });

  // Verifies general settings fetch and save calls preserve the settings document.
  it('builds general settings requests', () => {
    const settings = { viewMode: 'reader', grouping: 'event' };

    fetchSettings();
    saveSettings(settings);

    expect(get).toHaveBeenCalledWith('/setting');
    expect(post).toHaveBeenCalledWith('/setting', settings);
  });

  // Verifies dedicated preference patches send only their owned setting.
  it('builds dedicated preference requests', () => {
    saveIncludeDevelopingEvents(true);
    saveThemeMode('dark');
    saveStartupViewMode('briefing');
    saveMarkAsReadOnScroll(false);

    expect(patch).toHaveBeenNthCalledWith(
      1,
      '/setting/developing-events',
      { includeDevelopingEvents: true }
    );
    expect(patch).toHaveBeenNthCalledWith(
      2,
      '/setting/theme',
      { themeMode: 'dark' },
      { suppressGlobalError: true }
    );
    expect(patch).toHaveBeenNthCalledWith(
      3,
      '/setting/startup-view',
      { startupViewMode: 'briefing' }
    );
    expect(patch).toHaveBeenNthCalledWith(
      4,
      '/setting/mark-as-read-on-scroll',
      { markAsReadOnScroll: false }
    );
  });

  // Verifies semantic and crawl overview reads preserve optional statistics parameters.
  it('builds settings overview requests', () => {
    const params = { period: '30d', limit: 25 };

    fetchIslandsOverview();
    fetchEventsOverview();
    fetchCrawlStatistics(params);
    fetchCrawlStatistics();

    expect(get).toHaveBeenNthCalledWith(1, '/setting/islands');
    expect(get).toHaveBeenNthCalledWith(2, '/setting/events');
    expect(get).toHaveBeenNthCalledWith(
      3,
      '/setting/crawl-statistics',
      { params }
    );
    expect(get).toHaveBeenNthCalledWith(
      4,
      '/setting/crawl-statistics',
      { params: {} }
    );
  });

  it('builds bounded processing failure drill-down requests', () => {
    const params = { days: 30, limit: 50 };
    const fingerprint = 'a/b';

    fetchProcessingFailureGroups(params);
    fetchProcessingFailureOccurrences(fingerprint, params);
    fetchProcessingFailureDetail(91);
    clearProcessingFailures();

    expect(get).toHaveBeenNthCalledWith(1, '/setting/observability', { params });
    expect(get).toHaveBeenNthCalledWith(
      2,
      '/setting/observability/groups/a%2Fb',
      { params }
    );
    expect(get).toHaveBeenNthCalledWith(3, '/setting/observability/failures/91');
    expect(del).toHaveBeenCalledWith('/setting/observability');
  });

  it('builds processing-job status and terminal cleanup requests', () => {
    fetchProcessingJobStatus();
    clearCompletedProcessingJobs();
    retryFailedProcessingJobs();

    expect(get).toHaveBeenCalledWith('/setting/processing-jobs');
    expect(del).toHaveBeenCalledWith('/setting/processing-jobs');
    expect(post).toHaveBeenCalledWith('/setting/processing-jobs/retry');
  });

  // Verifies official-source settings retain the complete source list.
  it('builds official-source requests', () => {
    const officialSources = [{ hostname: 'example.com', enabled: true }];

    fetchOfficialSources();
    saveOfficialSources(officialSources);

    expect(get).toHaveBeenCalledWith('/setting/official-sources');
    expect(post).toHaveBeenCalledWith('/setting/official-sources', {
      officialSources
    });
  });
});

describe('Smart Folder API contracts', () => {
  // Verifies Smart Folder reads use distinct structure, count, and insight endpoints.
  it('builds Smart Folder read requests', () => {
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(1234);
    fetchSmartFolders();
    fetchSmartFolderCounts();
    fetchSmartFolderInsights();

    expect(get).toHaveBeenNthCalledWith(
      1,
      '/smartfolders?withCounts=false'
    );
    expect(get).toHaveBeenNthCalledWith(
      2,
      '/smartfolders/counts',
      { params: { refreshedAt: 1234 } }
    );
    expect(get).toHaveBeenNthCalledWith(3, '/smartfolders/insights');
    dateNow.mockRestore();
  });

  // Verifies Smart Folder saves never turn missing input into a deletion.
  it('builds Smart Folder save requests', () => {
    const folders = [{
      id: 2,
      name: 'AI',
      query: 'tag:ai sort:quality',
      limitCount: 50
    }];

    saveSmartFolders(folders, 'v1');
    saveSmartFolders(null);
    saveSmartFolders([]);

    expect(post).toHaveBeenNthCalledWith(1, '/smartfolders', {
      smartFolders: folders, revision: 'v1'
    });
    expect(post).toHaveBeenNthCalledWith(2, '/smartfolders', { smartFolders: null });
    expect(post).toHaveBeenNthCalledWith(3, '/smartfolders', {
      smartFolders: []
    });
  });
});
