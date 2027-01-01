import { applePush } from '../services/push/applePush.js';
import db from '../models/index.js';
import {
  getPushConfiguration,
  pushEndpointHash,
  removePushSubscription,
  savePushSubscription
} from '../services/push/pushNotifications.js';

const { PushSubscription } = db;
const isNonEmptyString = (value, maxLength) =>
  typeof value === 'string' && value.length > 0 && value.length <= maxLength;
const isValidExpirationTime = value => value === null || (
  Number.isFinite(Number(value)) &&
  Number(value) >= 0 &&
  Number(value) <= 8_640_000_000_000_000
);

const getConfiguration = async (_req, res) => {
  const configuration = await getPushConfiguration({ publicOnly: true });
  return res.status(200).json({
    enabled: configuration.enabled,
    publicKey: configuration.enabled ? configuration.publicKey : null
  });
};

const getSubscriptionStatus = async (req, res) => {
  const count = await PushSubscription.count({ where: { userId: req.userData.userId } });
  return res.status(200).json({ subscribed: count > 0 });
};

// Keep the device endpoint out of URLs and never reveal another account's ownership.
const checkSubscription = async (req, res) => {
  const { endpoint } = req.body || {};
  if (!isNonEmptyString(endpoint, 4096)) return res.status(400).json({ message: 'Invalid push subscription endpoint.' });
  const count = await PushSubscription.count({
    where: { userId: req.userData.userId, endpointHash: pushEndpointHash(endpoint) }
  });
  return res.status(200).json({ subscribed: count > 0 });
};

const subscribe = async (req, res) => {
  const { endpoint, expirationTime = null, keys } = req.body || {};
  if (
    !isNonEmptyString(endpoint, 4096) ||
    !isNonEmptyString(keys?.p256dh, 1024) ||
    !isNonEmptyString(keys?.auth, 1024) ||
    !isValidExpirationTime(expirationTime)
  ) {
    return res.status(400).json({ message: 'Invalid push subscription.' });
  }

  try {
    const parsedEndpoint = new URL(endpoint);
    if (parsedEndpoint.protocol !== 'https:') throw new Error('Invalid protocol');
  } catch {
    return res.status(400).json({ message: 'Invalid push subscription endpoint.' });
  }

  await savePushSubscription(req.userData.userId, { endpoint, expirationTime, keys });
  return res.status(201).json({ subscribed: true });
};

const unsubscribe = async (req, res) => {
  const { endpoint } = req.body || {};
  if (!isNonEmptyString(endpoint, 4096)) {
    return res.status(400).json({ message: 'Invalid push subscription endpoint.' });
  }

  await removePushSubscription(req.userData.userId, endpoint);
  return res.status(200).json({ subscribed: false });
};

const apple = async (req, res) => {
  const { installation, token, sandbox, alerts, badge } = req.body;
  const { userId, exp } = req.userData;
  if (!userId) return res.sendStatus(401);
  if (typeof installation !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(installation)) {
    return res.status(400).json({ message: 'Invalid installation.' });
  }
  const where = { userId, installation };
  if (alerts === false && badge === false) {
    await db.ApplePushSubscription.destroy({ where, logging: false });
    return res.json({ subscribed: false });
  }
  if (typeof token !== 'string' || !/^(?:[0-9a-f]{2}){16,256}$/.test(token) ||
      [alerts, badge, sandbox].some(value => typeof value !== 'boolean') || !Number.isFinite(exp)) {
    return res.status(400).json({ message: 'Invalid Apple push subscription.' });
  }
  if (!applePush.enabled()) return res.status(503).json({ message: 'Apple push is not configured.' });
  // APNs may rotate tokens. Replace only this account's installation.
  await db.sequelize.transaction(async transaction => {
    await db.ApplePushSubscription.destroy({ where, transaction, logging: false });
    await db.ApplePushSubscription.upsert({
      ...where, token, sandbox, alerts, badge, expiresAt: new Date(exp * 1000)
    }, { transaction, logging: false });
  });
  return res.json({ subscribed: true });
};

export default { apple, getConfiguration, getSubscriptionStatus, checkSubscription, subscribe, unsubscribe };
