import { expect, it } from 'vitest';
import db from '../../models/index.js';
import { benchmarkUserId } from '../helpers/extendedFixtures.js';

it('selects only the configured benchmark account and rejects missing or unknown names', async () => {
  const transaction = await db.sequelize.transaction();
  try {
    await db.User.create({ username: 'benchmark-other' }, { transaction });
    const owner = await db.User.create({ username: "reader's account" }, { transaction });
    const lookup = username => benchmarkUserId(transaction.connection, username);
    await expect(lookup(owner.username)).resolves.toBe(owner.id);
    for (const username of [undefined, '   ', 'benchmark-unknown']) {
      await expect(lookup(username)).rejects.toThrow(/BENCHMARK_USERNAME/);
    }
  } finally {
    await transaction.rollback();
  }
});
