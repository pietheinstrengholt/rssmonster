import { bindPushAccount, waitForPushAccount } from '../src/services/pushAccount.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
  configuration: vi.fn(),
  status: vi.fn(),
  deleteSubscription: vi.fn(),
  saveSubscription: vi.fn()
}));

vi.mock('../src/api/push.js', () => ({
  fetchPushConfiguration: apiMocks.configuration,
  checkPushSubscription: apiMocks.status,
  deletePushSubscription: apiMocks.deleteSubscription,
  savePushSubscription: apiMocks.saveSubscription
}));

import {
  getPushNotificationState,
  subscribeToPushNotifications,
  unsubscribeFromPushNotifications
} from '../src/services/pushNotifications.js';

const installPushBrowser = ({ permission = 'default', subscription = null } = {}) => {
  const pushManager = {
    getSubscription: vi.fn().mockResolvedValue(subscription),
    subscribe: vi.fn()
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager }) }
  });
  vi.stubGlobal('PushManager', function PushManager() {});
  vi.stubGlobal('Notification', {
    permission,
    requestPermission: vi.fn(async () => {
      Notification.permission = 'granted';
      return Notification.permission;
    })
  });
  return pushManager;
};

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  delete navigator.serviceWorker;
  delete navigator.maxTouchPoints;
});

describe('push notification subscription lifecycle', () => {
  it('requires iOS users to open the installed Home Screen app', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }));

    await expect(getPushNotificationState()).resolves.toEqual({
      available: false,
      reason: 'ios-install-required',
      subscribed: false,
      permission: 'unsupported'
    });
    expect(apiMocks.configuration).not.toHaveBeenCalled();
  });

  it('recognizes iPadOS desktop-class user agents', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X)');
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    Object.defineProperty(navigator, 'maxTouchPoints', {
      configurable: true,
      value: 5
    });
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }));

    await expect(getPushNotificationState()).resolves.toMatchObject({
      reason: 'ios-install-required'
    });
  });

  it.each([true, false])('checks existing endpoint ownership without subscribing (%s)', async subscribed => {
    apiMocks.status.mockResolvedValue({ data: { subscribed } });
    const subscription = {
      endpoint: 'https://push.example/existing'
    };
    installPushBrowser({ permission: 'granted', subscription });
    apiMocks.configuration.mockResolvedValue({
      data: { enabled: true, publicKey: 'public-key' }
    });

    await expect(getPushNotificationState()).resolves.toMatchObject({
      available: true,
      reason: null,
      subscribed,
      permission: 'granted'
    });
    expect(apiMocks.status).toHaveBeenCalledWith(subscription.endpoint);
    expect(apiMocks.saveSubscription).not.toHaveBeenCalled();
  });

  it.each(['default', 'denied'])('avoids subscription lookup during sign-in and status checks with %s permission', async permission => {
    const pushManager = installPushBrowser({ permission });
    navigator.serviceWorker.getRegistration = async () => ({ pushManager });
    apiMocks.configuration.mockResolvedValue({ data: { enabled: true, publicKey: 'public-key' } });

    bindPushAccount('reader');
    await expect(waitForPushAccount()).resolves.toBe('reader');
    await expect(getPushNotificationState()).resolves.toMatchObject({ subscribed: false, permission });
    expect(pushManager.getSubscription).not.toHaveBeenCalled();
    expect(Notification.requestPermission).not.toHaveBeenCalled();
  });

  it('retires an unknown endpoint when permission is granted after sign-in', async () => {
    const previous = { unsubscribe: vi.fn().mockResolvedValue(true) };
    const pushManager = installPushBrowser();
    navigator.serviceWorker.getRegistration = async () => ({ pushManager });
    bindPushAccount('next');
    await waitForPushAccount();

    pushManager.getSubscription.mockResolvedValueOnce(previous);
    const created = { toJSON: () => ({ endpoint: 'https://push.example/next' }) };
    pushManager.subscribe.mockResolvedValue(created);
    await expect(subscribeToPushNotifications('AQID')).resolves.toBe(created);
    expect(previous.unsubscribe).toHaveBeenCalledOnce();
    expect(apiMocks.saveSubscription).toHaveBeenCalledWith({ ...created.toJSON(), accountKey: 'next' });
  });

  it('retires unowned subscriptions on replacement and logout but keeps the same account', async () => {
    const subscription = { unsubscribe: vi.fn().mockResolvedValue(true) };
    const pushManager = installPushBrowser({ permission: 'granted', subscription });
    const close = vi.fn();
    navigator.serviceWorker.getRegistration = async () => ({ pushManager, getNotifications: async () => [{ close }] });
    for (const accountKey of ['first', 'first', 'replacement', null]) {
      bindPushAccount(accountKey);
      await waitForPushAccount();
    }
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(3);
    expect(close).toHaveBeenCalledTimes(3);
    expect(apiMocks.saveSubscription).not.toHaveBeenCalled();
  });

  it('does not re-register a revoked subscription', async () => {
    installPushBrowser({ permission: 'denied', subscription: { endpoint: 'expired' } });
    apiMocks.configuration.mockResolvedValue({ data: { enabled: true, publicKey: 'public-key' } });
    await expect(getPushNotificationState()).resolves.toMatchObject({ subscribed: false, permission: 'denied' });
    expect(apiMocks.status).not.toHaveBeenCalled();
  });

  it('creates and persists a new PushManager subscription', async () => {
    const created = {
      toJSON: () => ({ endpoint: 'https://push.example/new', keys: {} })
    };
    const pushManager = installPushBrowser();
    navigator.serviceWorker.getRegistration = async () => ({ pushManager });
    bindPushAccount('current');
    pushManager.subscribe.mockResolvedValue(created);

    await expect(subscribeToPushNotifications('AQID')).resolves.toBe(created);
    expect(pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: new Uint8Array([1, 2, 3])
    });
    expect(apiMocks.saveSubscription).toHaveBeenCalledWith({ ...created.toJSON(), accountKey: 'current' });
  });

  it('removes the server record before unsubscribing the browser endpoint', async () => {
    const subscription = {
      endpoint: 'https://push.example/current',
      unsubscribe: vi.fn().mockResolvedValue(true)
    };
    installPushBrowser({ permission: 'granted', subscription });

    await expect(unsubscribeFromPushNotifications()).resolves.toBe(true);
    expect(apiMocks.deleteSubscription).toHaveBeenCalledWith(subscription.endpoint);
    expect(subscription.unsubscribe).toHaveBeenCalledOnce();
  });
});
