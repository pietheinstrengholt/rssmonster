import Cookies from 'js-cookie';
import { offlineReading, offlineAccount, offlineApiOrigin } from './offlineReading.js';

export const SESSION_COOKIE = 'rssmonster-v3-token';
export const identityKey = () => `rssmonster-v3-offline-identity:${offlineApiOrigin()}`;
const fingerprint = async token => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
};

// Bind the last server-validated identity to its existing cookie without duplicating credentials.
export const rememberOfflineIdentity = async ({ token, userId, role, accountKey }) => {
  if (!accountKey) return;
  const tokenFingerprint = await fingerprint(token);
  if (Cookies.get(SESSION_COOKIE) !== token) return;
  localStorage.setItem(identityKey(), JSON.stringify({ apiOrigin: offlineApiOrigin(), userId, role, accountKey, tokenFingerprint }));
};
export const loadOfflineIdentity = async token => {
  const identity = JSON.parse(localStorage.getItem(identityKey()) || 'null');
  if (!identity?.accountKey || identity.apiOrigin !== offlineApiOrigin() || identity.tokenFingerprint !== await fingerprint(token)) return null;
  return { userId: identity.userId, role: identity.role, accountKey: identity.accountKey };
};
export const clearRememberedOfflineSnapshot = async token => {
  const identity = token && await loadOfflineIdentity(token);
  if (identity) await offlineReading.clearSnapshot(offlineAccount(identity.userId, identity.accountKey));
};
export const forgetOfflineIdentity = () => {
  try { localStorage.removeItem(identityKey()); } catch (error) { console.warn('Could not clear offline identity:', error); }
};
