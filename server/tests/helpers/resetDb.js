import '../setup/database.js';
import db from '../../models/index.js';

const TEST_DATABASE_NAME = 'rssmonstertest';

export async function resetDatabase() {
  const { sequelize } = db;
  const databaseName = sequelize.getDatabaseName();
  if (process.env.NODE_ENV !== 'test' || sequelize.getDialect() !== 'postgres' ||
      databaseName !== TEST_DATABASE_NAME) {
    throw new Error(
      `Refusing to reset database "${databaseName}". Tests must use "${TEST_DATABASE_NAME}".`
    );
  }

  // Reset application data together so ownership foreign keys and the migration ledger stay intact.
  const queryInterface = sequelize.getQueryInterface();
  const tables = Object.values(sequelize.models).map(model =>
    queryInterface.quoteIdentifier(model.getTableName())
  );
  await sequelize.query(`TRUNCATE TABLE ${tables.join(', ')} RESTART IDENTITY`);
}
