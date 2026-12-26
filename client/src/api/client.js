import axios from 'axios';
import { retryAfterMs } from '../services/retryAfter.js';

export const CONNECTIVITY_ERROR_EVENT = 'app:connectivity-error';

// This function resolves API requests to an explicit host or the current origin.
export const resolveApiBaseUrl = hostname => {
  const configuredHostname = hostname?.trim().replace(/\/+$/, '');

  return configuredHostname ? `${configuredHostname}/api` : '/api';
};

export const API_BASE_URL = resolveApiBaseUrl(import.meta.env.VITE_APP_HOSTNAME);

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000
});

let offlineReadOnly = false;
export const setOfflineReadOnly = value => { offlineReadOnly = value; };

// Rate limits are per IP. Share only the endpoint and deadline, never credentials
// or response data. A later caller still owns its retry and account checks.
const readingPaths = new Set(['/auth/validate', '/articles/sync-actions', '/articles/observations',
  '/manager/overview-counts', '/smartfolders/counts']);
const deadlines = new Map();
const cooldowns = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
  ? new BroadcastChannel('rssmonster-reading-limits:' + API_BASE_URL) : null;
const rememberDeadline = ({ url, until }) => {
  if (readingPaths.has(url) && Number.isFinite(until) && until > (deadlines.get(url) || 0)) deadlines.set(url, until);
};
if (cooldowns) cooldowns.onmessage = ({ data }) => rememberDeadline(data);

// Unsupported offline operations stay blocked. Replay validates the account first.
api.interceptors.request.use(config => {
  const authenticatedReplay = config.allowOfflineSync && config.url === '/articles/sync-actions';
  if ((offlineReadOnly || navigator.onLine === false) && !config.url.includes('/auth/validate') && !(authenticatedReplay && navigator.onLine !== false)) {
    return Promise.reject(new axios.AxiosError('This action requires a connection to RSSMonster.', 'ERR_OFFLINE', config));
  }
  const remaining = deadlines.get(config.url) - Date.now();
  if (remaining > 0 && (config.url !== '/auth/validate' || config.data?.identityOnly)) {
    return Promise.reject(new axios.AxiosError('Too many requests. Please try again later.', 'ERR_THROTTLED', config, null, {
      status: 429, headers: { 'retry-after': String(Math.ceil(remaining / 1000)) }
    }));
  }
  return config;
});

const AUTH_BOOTSTRAP_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/validate'
];

// Axios copies defaults when a request starts, before asynchronous interceptors run.
api.defaults.authGeneration = 0;
let hasActiveAuthToken = false;

// This function identifies responses whose callers own authentication bootstrap failures.
const isAuthBootstrapRequest = url =>
  AUTH_BOOTSTRAP_PATHS.some(path => url.includes(path));

// This function identifies response modes that intentionally accept non-JSON content.
const acceptsNonJsonResponse = responseType =>
  responseType === 'blob' || responseType === 'text';

// This function reports whether Axios classified a failure as a canceled request.
const isCanceledRequest = error =>
  axios.isCancel(error) || error?.code === 'ERR_CANCELED';

// This function reports whether a failure came from the configured request deadline.
const isTimeoutError = error =>
  error?.code === 'ECONNABORTED' ||
  error?.code === 'ETIMEDOUT' ||
  /timeout/i.test(error?.message || '');

// This function rejects successful HTML pages returned where API JSON was expected.
const rejectUnexpectedHtml = response => {
  const contentType = response.headers?.['content-type'] || '';

  if (
    contentType.includes('text/html') &&
    !acceptsNonJsonResponse(response.config.responseType)
  ) {
    const error = new axios.AxiosError(
      `API returned HTML instead of JSON for ${response.config.url}`,
      axios.AxiosError.ERR_BAD_RESPONSE,
      response.config,
      response.request,
      response
    );

    console.error('API returned HTML instead of JSON:', response.config.url);
    return Promise.reject(error);
  }

  return response;
};

// This function dispatches global application events only for eligible Axios failures.
const handleApiError = error => {
  const config = error?.config || {};
  const status = error?.response?.status;
  const url = config.url || '';

  if (status === 429 && error.code !== 'ERR_THROTTLED' && readingPaths.has(url) &&
    config.authGeneration === api.defaults.authGeneration) {
    const deadline = { url, until: Date.now() + retryAfterMs(error) };
    rememberDeadline(deadline);
    cooldowns?.postMessage(deadline);
  }

  if (
    !config.suppressGlobalError &&
    config.authGeneration === api.defaults.authGeneration &&
    error?.code === 'ERR_NETWORK' &&
    !isCanceledRequest(error) &&
    !isTimeoutError(error) &&
    !url.includes('/agent')
  ) {
    window.dispatchEvent(new CustomEvent(CONNECTIVITY_ERROR_EVENT, {
      detail: {
        type: 'backend-unreachable',
        message: 'Backend unreachable'
      }
    }));
  }

  if (
    !config.suppressGlobalError &&
    status === 401 &&
    hasActiveAuthToken &&
    config.authGeneration === api.defaults.authGeneration &&
    !isAuthBootstrapRequest(url)
  ) {
    // Prevent concurrent failed requests from expiring the same session repeatedly.
    hasActiveAuthToken = false;
    window.dispatchEvent(new Event('auth:expired'));
  }

  return Promise.reject(error);
};

// This function sets or clears the shared API client's authenticated-session header.
export const setAuthToken = (token) => {
  if (!token || api.defaults.headers.common.Authorization !== `Bearer ${token}`) api.defaults.authGeneration++;
  hasActiveAuthToken = Boolean(token);

  if (token) {
    api.defaults.headers.common.Authorization = `Bearer ${token}`;
  } else {
    delete api.defaults.headers.common.Authorization;
    delete axios.defaults.headers.common.Authorization;
  }
};

api.interceptors.response.use(
  response => {
    const accepted = rejectUnexpectedHtml(response);
    return accepted;
  },
  handleApiError
);

export default api;
