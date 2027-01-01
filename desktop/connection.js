import { createHash } from 'node:crypto';

export const isServerUrl = value => {
  if (typeof value !== 'string' || !URL.canParse(value)) return false;
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return !url.username && !url.password && !url.search && !url.hash &&
    (url.protocol === 'https:' || (local && url.protocol === 'http:'));
};

export const sameServer = (value, serverUrl) => Boolean(serverUrl && URL.canParse(value) &&
  new URL(value).origin === new URL(serverUrl).origin);

// Cookies ignore ports, so give each server origin a separate persistent profile.
export const serverPartition = address => 'persist:rssmonster-' +
  createHash('sha256').update(new URL(address).origin).digest('hex');

export const externalLink = address => {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
};

export const validateServer = async (target, request, signal = AbortSignal.timeout(10000)) => {
  let response;
  try {
    response = await request(new URL('/api/auth/configuration', target).href, {
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal
    });
  } catch {
    throw new Error('Could not reach RSSMonster. Check the address, network and server certificate.');
  }
  if (!response.ok) throw new Error(`RSSMonster sign-in is unavailable (HTTP ${response.status}). Check the server address.`);
  const config = await response.json().catch(() => null);
  if (typeof config?.localAuthEnabled !== 'boolean' || typeof config.oidcEnabled !== 'boolean' ||
      typeof config.registrationEnabled !== 'boolean' || !(config.localAuthEnabled || config.oidcEnabled)) {
    throw new Error('This address did not return a valid RSSMonster sign-in configuration.');
  }
  return config;
};

export const createNavigationPolicy = (target, oidcEnabled) => {
  let signingIn = false;
  let provider = null;
  let linkDestination = null;
  const observeLink = ({ method, url, statusCode, responseHeaders }) => {
    if (!oidcEnabled || url !== new URL('/api/auth/oidc/link', target).href || method !== 'POST') return;
    const location = Object.entries(responseHeaders || {}).find(([key]) => key.toLowerCase() === 'location')?.[1];
    linkDestination = statusCode === 200 && location?.length === 1 ? location[0] : null;
  };
  const allow = (address, redirect = false) => {
    const linking = !redirect && address === linkDestination;
    linkDestination = null;
    if (!externalLink(address)) return false;
    const url = new URL(address);
    if (sameServer(address, target)) {
      signingIn = oidcEnabled && url.pathname === '/api/auth/oidc/login';
      provider = null;
      return true;
    }
    // Login redirects, while linking uses location.assign with the approved URL.
    if (((redirect && signingIn) || linking) && !provider && url.protocol === 'https:') provider = url.origin;
    return url.origin === provider;
  };
  return { allow, observeLink };
};
