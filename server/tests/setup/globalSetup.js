import './database.js';
import config from '../../config/config.cjs';
import { migrateDatabase } from '../../config/migrateDatabase.js';
import db from '../../models/index.js';
import { resetDatabase } from '../helpers/resetDb.js';

export default async function globalSetup() {
  // The installation suite checks the empty database and required bootstrap rows itself.
  if (process.env.RSSMONSTER_TEST_MIGRATIONS !== '1') {
    await migrateDatabase(config.test);
    await resetDatabase();
  }

  return async () => {
    await db.sequelize.close();
  };
}
