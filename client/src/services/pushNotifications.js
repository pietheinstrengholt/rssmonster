import {
  checkPushSubscription,
  deletePushSubscription,
  fetchPushConfiguration,
  savePushSubscription
} from '../api/push.js';
import { waitForPushAccount } from './pushAccount.js';
import api from '../api/client.js';
import { isIOSDevice, isStandaloneWebApp } from './appInstallation.js';

const decodeVapidPublicKey = value => {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const binary = atob((value + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
};

export const supportsPushNotifications = () =>
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

export const getBrowserPushSubscription = async () => {
  if (!supportsPushNotifications() || Notification.permission !== 'granted') return null;
  await waitForPushAccount();
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
};

export const getPushNotificationState = async () => {
  if (isIOSDevice() && !isStandaloneWebApp()) {
    return {
      available: false,
      reason: 'ios-install-required',
      subscribed: false,
      permission: 'unsupported'
    };
  }

  if (!supportsPushNotifications()) {
    return {
      available: false,
      reason: 'unsupported',
      subscribed: false,
      permission: 'unsupported'
    };
  }

  const [{ data: configuration }, subscription] = await Promise.all([
    fetchPushConfiguration(),
    getBrowserPushSubscription()
  ]);

  if (!configuration.enabled || !configuration.publicKey) {
    return {
      available: false,
      reason: 'server-not-configured',
      subscribed: false,
      permission: Notification.permission
    };
  }

  const subscribed = Notification.permission === 'granted' && subscription && (await checkPushSubscription(subscription.endpoint)).data.subscribed;
  return {
    available: true,
    reason: null,
    subscribed: Boolean(subscribed),
    permission: Notification.permission,
    publicKey: configuration.publicKey
  };
};

export const subscribeToPushNotifications = async publicKey => {
  const generation = api.defaults.authGeneration;
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return null;

  const accountKey = await waitForPushAccount();
  const registration = await navigator.serviceWorker.ready;
  if (generation !== api.defaults.authGeneration) return null;
  const existing = await registration.pushManager.getSubscription();
  const subscription = existing || await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeVapidPublicKey(publicKey)
  });
  if (generation !== api.defaults.authGeneration) return null;
  await savePushSubscription({ ...subscription.toJSON(), accountKey });
  return subscription;
};

export const unsubscribeFromPushNotifications = async () => {
  const generation = api.defaults.authGeneration;
  const subscription = await getBrowserPushSubscription();
  if (!subscription || generation !== api.defaults.authGeneration) return false;

  await deletePushSubscription(subscription.endpoint);
  if (generation !== api.defaults.authGeneration) return false;
  await subscription.unsubscribe();
  return true;
};
