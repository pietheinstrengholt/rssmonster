const ownerKey = 'rssmonster-v3-push-owner';
let transition = Promise.resolve();

// A PushManager subscription belongs to the origin and survives a server replacement.
// Retire an unknown or previous owner's endpoint before exposing it to a new session.
export const bindPushAccount = accountKey => {
  if (!navigator.serviceWorker?.getRegistration || !window.PushManager) return;
  transition = transition.catch(() => {}).then(async () => {
    if (accountKey && localStorage.getItem(ownerKey) === accountKey) return accountKey;
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    if (subscription && !await subscription.unsubscribe()) throw new Error('Could not retire the previous push subscription.');
    for (const notification of await registration?.getNotifications?.() || []) notification.close();
    if (accountKey) localStorage.setItem(ownerKey, accountKey);
    else localStorage.removeItem(ownerKey);
    return accountKey;
  });
  // Push failures must not block reading. Subscription operations still await the rejection.
  transition.catch(error => console.warn('Push subscription unavailable:', error));
};

export const waitForPushAccount = () => transition;
