import api from './client';

export const fetchSettings = ({ startup = false } = {}) =>
  startup ? api.get('/setting', { params: { startup: true } }) : api.get('/setting');

// The validation request owns login failures. Never install a bootstrap token on shared defaults.
export const preloadSettings = token =>
  api.get('/setting', {
    params: { startup: true },
    headers: { Authorization: `Bearer ${token}` },
    suppressGlobalError: true
  }).then(response => response.data).catch(() => null);

export const fetchReadingCapabilities = () =>
  api.get('/setting/capabilities', { suppressGlobalError: true });

export const fetchArchivingSettings = () => api.get('/setting/archiving');
export const saveArchivingSettings = settings => api.put('/setting/archiving', settings);

/**
 * Save settings
 */
export const saveSettings = (settingsData) =>
  api.post('/setting', settingsData);

// This function saves the developing-events preference for the current user.
export const saveIncludeDevelopingEvents = includeDevelopingEvents =>
  api.patch('/setting/developing-events', { includeDevelopingEvents });

export const saveReadingSelection = selection =>
  api.patch('/setting/selection', selection, { suppressGlobalError: true });

export const saveViewMode = viewMode =>
  api.patch('/setting/view-mode', { viewMode });

export const saveThemeMode = themeMode =>
  api.patch('/setting/theme', { themeMode }, { suppressGlobalError: true });

// This function saves the user's article body link behavior.
export const saveOpenArticleLinksInNewTab = openArticleLinksInNewTab =>
  api.patch('/setting/article-links', { openArticleLinksInNewTab });

// This function saves the user's preferred startup selection behavior.
export const saveStartupViewMode = startupViewMode =>
  api.patch('/setting/startup-view', { startupViewMode });

// This function saves whether scrolling past unread articles marks them as read.
export const saveMarkAsReadOnScroll = markAsReadOnScroll =>
  api.patch('/setting/mark-as-read-on-scroll', { markAsReadOnScroll });

// This function saves the generic unread high-trust preference.
export const savePrioritizeHighTrust = prioritizeHighTrust =>
  api.patch('/setting/prioritize-high-trust', { prioritizeHighTrust });

export const fetchIslandsOverview = () =>
  api.get('/setting/islands');

export const recalculateIslands = () =>
  api.post('/setting/islands/recalculate', null, { timeout: 120000 });

export const fetchEventsOverview = () =>
  api.get('/setting/events');

export const fetchCrawlStatistics = (params = {}) =>
  api.get('/setting/crawl-statistics', { params });

// This function retrieves the current user's read-only background processing status.
export const fetchProcessingJobStatus = () =>
  api.get('/setting/processing-jobs');

export const retryFailedProcessingJobs = () =>
  api.post('/setting/processing-jobs/retry');

export const clearCompletedProcessingJobs = () =>
  api.delete('/setting/processing-jobs');

export const fetchProcessingFailureGroups = (params = {}) =>
  api.get('/setting/observability', { params });

export const fetchProcessingFailureOccurrences = (fingerprint, params = {}) =>
  api.get(`/setting/observability/groups/${encodeURIComponent(fingerprint)}`, { params });

export const fetchProcessingFailureDetail = failureId =>
  api.get(`/setting/observability/failures/${failureId}`);

export const clearProcessingFailures = () =>
  api.delete('/setting/observability');

export const fetchOfficialSources = () =>
  api.get('/setting/official-sources');

export const saveOfficialSources = officialSources =>
  api.post('/setting/official-sources', { officialSources });

export const fetchServiceHealth = () =>
  api.get('/setting/observability/health');

export const fetchInferenceSettings = () => api.get('/setting/inference');
export const saveInferenceSettings = input => api.put('/setting/inference', input);
export const clearInferenceSettings = () => api.delete('/setting/inference');
export const testInferenceSettings = configuration => api.post('/setting/inference/test', configuration);

export const fetchServerSettings = () => api.get('/setting/server');
export const saveServerSettings = input => api.put('/setting/server', input);

export const fetchSmtpSettings = () => api.get('/setting/server/smtp');
export const saveSmtpSettings = input => api.put('/setting/server/smtp', input);
export const clearSmtpSettings = () => api.delete('/setting/server/smtp');

export const fetchOidcSettings = () => api.get('/setting/server/oidc');
export const saveOidcSettings = input => api.put('/setting/server/oidc', input);
export const clearOidcSettings = () => api.delete('/setting/server/oidc');

export const fetchPushSettings = () => api.get('/setting/server/push');
export const savePushSettings = input => api.put('/setting/server/push', input);
export const clearPushSettings = () => api.delete('/setting/server/push');

export const fetchCrawlSettings = () => api.get('/setting/server/crawl');
export const saveCrawlSettings = input => api.put('/setting/server/crawl', input);
export const clearCrawlSettings = () => api.delete('/setting/server/crawl');

export const fetchInferenceRuntimeSettings = () => api.get('/setting/inference/runtime');
export const saveInferenceRuntimeSettings = data => api.put('/setting/inference/runtime', data);
export const clearInferenceRuntimeSettings = () => api.delete('/setting/inference/runtime');

export const completeOnboarding = () => api.patch('/setting/onboarding');
