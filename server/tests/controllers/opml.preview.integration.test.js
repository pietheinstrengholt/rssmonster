import { expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import db from '../../models/index.js';

it('authenticates before charging the OPML upload rate limit and limits before parsing', async () => {
  process.env.DISABLE_LISTENER = 'true';
  const app = (await import('../../app.js')).default;
  const user = await db.User.create({ username: `opml-budget-${Date.now()}`, password: 'unused' });
  const token = jwt.sign({ userId: user.id, accountKey: user.accountKey }, process.env.JWT_SECRET);
  try {
    for (let count = 0; count < 11; count++) {
      await request(app).post('/api/opml/preview').expect(401);
    }
    for (let count = 0; count < 10; count++) {
      await request(app).post('/api/opml/preview').set('Authorization', `Bearer ${token}`).expect(400);
    }
    const limited = await request(app).post('/api/opml/preview')
      .set('Authorization', `Bearer ${token}`).expect(429);
    expect(limited.headers).toHaveProperty('retry-after');
  } finally {
    await user.destroy();
  }
});
