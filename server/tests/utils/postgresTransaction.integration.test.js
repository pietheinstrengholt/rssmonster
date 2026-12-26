import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import db from '../../models/index.js';
import { retryDatabaseTransaction } from '../../utils/databaseRetry.js';

it('replays the entire transaction on a concurrent PostgreSQL serialization failure', async () => {
  const user = await db.User.create({ username: randomUUID() });
  let attempts = 0;
  await retryDatabaseTransaction(db.sequelize, async transaction => {
    attempts++;
    await db.sequelize.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ', { transaction });
    const row = await db.User.findByPk(user.id, { transaction });
    if (attempts === 1) {
      // A separate pooled connection commits after this transaction took its snapshot.
      await user.update({ username: randomUUID() });
    }
    await row.update({ username: row.username + '-done' }, { transaction });
  });
  expect(attempts).toBe(2);
  const expected = user.username + '-done';
  expect((await user.reload()).username).toBe(expected);
});
