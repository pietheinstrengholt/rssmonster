import './database.js';
import db from '../../models/index.js';
import { resetDatabase } from '../helpers/resetDb.js';

export default async function globalSetup() {
  // The retired SQLite migration chain no longer prepares the compatibility suite.
  if (db.sequelize.getDialect() === 'sqlite') await db.sequelize.sync();
  else await resetDatabase();

  return async () => {
    await db.sequelize.close();
  };
}
