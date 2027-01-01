import { connect } from 'node:http2';
import jwt from 'jsonwebtoken';
import { col, Op } from 'sequelize';
import db from '../../models/index.js';
import { buildVisibleArticleWhere } from '../articles/visibleArticleScope.js';

const { Article, ApplePushSubscription } = db;

const deliver = (client, headers, payload) => new Promise((resolve, reject) => {
  const stream = client.request(headers);
  let status;
  let body = '';
  stream.setEncoding('utf8');
  stream.on('response', response => { status = response[':status']; });
  stream.on('data', chunk => { body += chunk; });
  stream.on('error', reject);
  stream.on('close', () => reject(new Error('APNs connection closed')));
  stream.on('end', () => {
    try { resolve({ status, reason: body && JSON.parse(body).reason }); } catch (error) { reject(error); }
  });
  stream.end(JSON.stringify({ aps: payload }));
});

// One short-lived HTTP/2 session per environment and batch. Provider JWTs can
// be reused for up to an hour, including across requests for different users.
export const createApplePush = (env, open = connect, logger = console) => {
  const { APNS_TEAM_ID: team, APNS_KEY_ID: keyId, APNS_BUNDLE_ID: topic } = env;
  const key = env.APNS_PRIVATE_KEY?.replaceAll('\\n', '\n');
  let bearer;
  let renewAt = 0;
  const enabled = () => Boolean(team && keyId && topic && key);
  const authorization = () => {
    if (Date.now() >= renewAt) {
      bearer = jwt.sign({ iss: team }, key, { algorithm: 'ES256', keyid: keyId });
      renewAt = Date.now() + 45 * 60_000;
    }
    return 'bearer ' + bearer;
  };

  const send = async (userId, newCount = 0) => {
    if (!userId || !enabled()) return;
    const where = { userId, expiresAt: { [Op.gt]: new Date() } };
    if (!newCount) where.badge = true;
    // Changing a password revokes the sessions that registered these devices.
    const devices = await ApplePushSubscription.findAll({
      where, logging: false,
      include: [{
        association: 'user', attributes: [], required: true,
        where: { [Op.or]: [
          { passwordChangedAt: null },
          { passwordChangedAt: { [Op.lte]: col('apple_push_subscriptions.updatedAt') } }
        ] }
      }]
    });
    if (!devices.length) return;
    const unread = devices.some(device => device.badge) ? await Article.count({
      where: { ...await buildVisibleArticleWhere(userId), status: 'unread' }
    }) : null;
    const auth = authorization();
    await Promise.all([true, false].map(async sandbox => {
      const targets = devices.filter(device => device.sandbox === sandbox);
      if (!targets.length) return;
      const client = open(sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com');
      const deadline = setTimeout(() => client.destroy(), 10000);
      client.on('error', () => client.destroy());
      try {
        await Promise.all(targets.map(async device => {
          const alert = newCount > 0 && device.alerts;
          const aps = {};
          if (device.badge) aps.badge = unread;
          if (alert) {
            aps.alert = { title: 'RSSMonster', body: newCount === 1 ? '1 new article' : newCount + ' new articles' };
            aps.sound = 'default';
          }
          try {
            const { status, reason } = await deliver(client, {
              ':method': 'POST', ':path': '/3/device/' + device.token, authorization: auth,
              'apns-topic': topic, 'apns-push-type': 'alert', 'apns-priority': '5',
              'apns-expiration': String(Math.floor(Date.now() / 1000) + 3600),
              'apns-collapse-id': alert ? 'rssmonster-new' : 'rssmonster-badge'
            }, aps);
            if (status === 410 || (status === 400 && reason === 'BadDeviceToken')) {
              await ApplePushSubscription.destroy({
                where: { userId, token: device.token, updatedAt: device.updatedAt }, logging: false
              });
            } else if (status !== 200) {
              logger.error('[APNs] Rejected notification', status, reason);
            }
          } catch {
            logger.error('[APNs] Delivery failed');
          }
        }));
      } finally {
        clearTimeout(deadline);
        client.destroy();
      }
    }));
  };

  // Collapse a burst of mark-read batches before counting. Never block an Article write on Apple.
  const scheduled = new Set();
  const badgeChanged = userId => {
    if (!enabled() || scheduled.has(userId)) return;
    scheduled.add(userId);
    setTimeout(() => {
      scheduled.delete(userId);
      send(userId).catch(() => logger.error('[APNs] Badge refresh failed'));
    }, 1000).unref();
  };
  return { enabled, send, badgeChanged };
};

export const applePush = createApplePush(process.env);
