const dotenv = require('dotenv');

dotenv.config({ quiet: true });

const getDialect = () => {
  const dialect = process.env.DB_DIALECT || 'postgres';
  if (dialect === 'postgres') return dialect;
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

  return {
    dialect,
    username: requireEnvironmentVariable('DB_USERNAME'),
    password: requireEnvironmentVariable('DB_PASSWORD'),
    database: requireEnvironmentVariable('DB_DATABASE'),
    host: requireEnvironmentVariable('DB_HOSTNAME'),
    port: process.env.DB_PORT || 5432,
    logging
  };
};

module.exports = {
  development: createDatabaseConfig(console.log),
  test: createDatabaseConfig(false),
  production: createDatabaseConfig(false)
};
