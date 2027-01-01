import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import db from '../../models/index.js';
import { getJwtSecret } from '../../config/auth.js';
import push from '../../routes/push.js';
import { applePush, createApplePush } from '../../services/push/applePush.js';

it('isolates Apple installations, rotates tokens and delivers absolute badges without VAPID', async () => {
  const app = express().use(express.json()).use('/api/push', push);
  const owner = await db.User.create({ username: 'apns-owner' });
  const peer = await db.User.create({ username: 'apns-peer' });
  const installation = randomUUID();
  const body = { token: 'ab'.repeat(32), installation, sandbox: true, alerts: true, badge: true };
  const post = (user, values) => request(app).post('/api/push/apple')
    .set('Authorization', 'Bearer ' + jwt.sign({ userId: user.id, accountKey: user.accountKey }, getJwtSecret(), { expiresIn: 600 }))
    .send({ accountKey: user.accountKey, ...values });
  const enabled = vi.spyOn(applePush, 'enabled').mockReturnValue(false);
  const count = () => db.ApplePushSubscription.count({ where: { userId: owner.id } });
  try {
    await post(owner, body).expect(503);
    enabled.mockReturnValue(true);
    await post(owner, { ...body, accountKey: peer.accountKey }).expect(401);
    await post(owner, { ...body, token: '/invalid' }).expect(400);
    await post(owner, body).expect(200);
    await post(owner, { ...body, token: 'cd'.repeat(32) }).expect(200);
    await post(peer, { installation, alerts: false, badge: false }).expect(200);
    expect(await count()).toBe(1);

    const sent = [];
    let status = 200;
    const provider = createApplePush({
      APNS_KEY_ID: 'test', APNS_TEAM_ID: 'team', APNS_BUNDLE_ID: 'test.topic',
      APNS_PRIVATE_KEY: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' })
    }, host => ({
      on: vi.fn(), destroy: vi.fn(),
      request(headers) {
        const stream = new EventEmitter();
        stream.setEncoding = vi.fn();
        stream.end = payload => {
          sent.push({ host, headers, ...JSON.parse(payload) });
          stream.emit('response', { ':status': status });
          stream.emit('end');
        };
        return stream;
      }
    }));
    await provider.send(peer.id, 4);
    expect(sent).toHaveLength(0);
    await provider.send(owner.id, 2);
    expect(sent[0]).toMatchObject({
      host: 'https://api.sandbox.push.apple.com',
      headers: { ':path': '/3/device/' + 'cd'.repeat(32), 'apns-topic': 'test.topic', authorization: expect.stringMatching(/^bearer /) },
      aps: { alert: { body: '2 new articles' }, badge: 0 }
    });
    await provider.send(owner.id);
    expect(sent[1].aps).toEqual({ badge: 0 });
    await post(owner, { ...body, alerts: false }).expect(200);
    await provider.send(owner.id, 3);
    expect(sent[2].aps).toEqual({ badge: 0 });
    await post(owner, { ...body, sandbox: false, badge: false }).expect(200);
    await provider.send(owner.id);
    expect(sent).toHaveLength(3);
    status = 410;
    await provider.send(owner.id, 1);
    expect(sent[3].host).toBe('https://api.push.apple.com');
    expect(sent[3].aps.badge).toBeUndefined();
    expect(await count()).toBe(0);
    await post(owner, body).expect(200);
    await owner.update({ passwordChangedAt: new Date(Date.now() + 1000) });
    await provider.send(owner.id, 1);
    expect(sent).toHaveLength(4);
    await owner.update({ passwordChangedAt: null });
    await post(owner, { installation, alerts: false, badge: false }).expect(200, { subscribed: false });
    expect(await count()).toBe(0);
  } finally {
    enabled.mockRestore();
    await owner.destroy();
    await peer.destroy();
  }
});
