const dotenv = require('dotenv');
const fs = require('node:fs');
const path = require('node:path');

dotenv.config({ quiet: true });

// Keep the old engines confined to the existing test matrix until its Phase 2 cutover.
const getDialect = () => {
  const dialect = process.env.DB_DIALECT || 'postgres';
  if (dialect === 'postgres') return dialect;
  if (process.env.NODE_ENV === 'test' && ['mysql', 'mariadb', 'sqlite'].includes(dialect)) return dialect;
  throw new Error('RSSMonster 3.0 requires DB_DIALECT=postgres and a fresh PostgreSQL database.');
};

// Requires one environment variable for the selected database dialect.
const requireEnvironmentVariable = key => {
  const value = process.env[key];

  if (!value) {
    throw new Error(`Missing required env var for ${getDialect()}: ${key}`);
  }

  return value;
};

// Creates the shared database configuration for one runtime environment.
const createDatabaseConfig = logging => {
  const dialect = getDialect();

  if (dialect === 'postgres') {
    return {
      dialect,
      username: requireEnvironmentVariable('DB_USERNAME'),
      password: requireEnvironmentVariable('DB_PASSWORD'),
      database: requireEnvironmentVariable('DB_DATABASE'),
      host: requireEnvironmentVariable('DB_HOSTNAME'),
      port: process.env.DB_PORT || 5432,
      logging
    };
  }

  if (dialect === 'sqlite') {
    const storage = path.resolve(
      __dirname,
      '..',
      requireEnvironmentVariable('DB_STORAGE')
    );
    fs.mkdirSync(path.dirname(storage), { recursive: true });

    return {
      dialect,
      storage,
      logging
    };
  }

  const limit = process.env.DB_MAX_PREPARED_STATEMENTS ?? '256';
  const maxPreparedStatements = Number(limit);
  if (!/^\d+$/.test(limit) || !Number.isSafeInteger(maxPreparedStatements) || maxPreparedStatements < 1) {
    throw new Error('DB_MAX_PREPARED_STATEMENTS must be a positive safe integer.');
  }

  return {
    username: requireEnvironmentVariable('DB_USERNAME'),
    password: requireEnvironmentVariable('DB_PASSWORD'),
    database: requireEnvironmentVariable('DB_DATABASE'),
    host: requireEnvironmentVariable('DB_HOSTNAME'),
    port: process.env.DB_PORT || 3306,
    dialectOptions: { allowPublicKeyRetrieval: true, maxPreparedStatements },
    // Sequelize 6's MariaDB connector is incompatible with raw query results
    // in supported connector 3.x. mysql2 speaks the MariaDB wire protocol.
    dialect: dialect === 'mariadb' ? 'mysql' : dialect,
    logging
  };
};

module.exports = {
  development: createDatabaseConfig(console.log),
  test: createDatabaseConfig(false),
  production: createDatabaseConfig(false)
};
