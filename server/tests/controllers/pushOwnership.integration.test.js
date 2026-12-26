import { expect, it } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import db from '../../models/index.js';
import { getJwtSecret } from '../../config/auth.js';
import push from '../../routes/push.js';

it('checks this browser for the signed-in user without transferring its subscription', async () => {
  const app = express().use(express.json()).use('/api/push', push);
  const users = [];
  const endpoint = 'https://push.example/device';
  const post = (user, path, body) => request(app).post('/api/push/subscription' + path)
    .set('Authorization', 'Bearer ' + jwt.sign({ userId: user.id, accountKey: user.accountKey }, getJwtSecret())).send(body);
  const check = (user, url = endpoint) => post(user, '/status', { endpoint: url });
  try {
    for (const username of ['push-owner', 'push-peer']) users.push(await db.User.create({ username }));
    const [owner, peer] = users;
    const subscription = { endpoint, keys: { p256dh: 'public', auth: 'test' } };
    const rejected = await post(owner, '', subscription).expect(401);
    expect(rejected.body.message).toBe('Your session is not valid!');
    await post(owner, '', { ...subscription, accountKey: owner.accountKey }).expect(201);
    await check(peer).expect(200, { subscribed: false });
    await check(owner, endpoint + '-other').expect(200, { subscribed: false });
    await check(owner).expect(200, { subscribed: true });
    await check(owner, '').expect(400);
    await post(peer, '', { ...subscription, accountKey: peer.accountKey }).expect(201);
    await check(owner).expect(200, { subscribed: false });
    await check(peer).expect(200, { subscribed: true });
  } finally {
    for (const user of users) await user.destroy();
  }
});
