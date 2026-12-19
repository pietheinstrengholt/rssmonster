import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import dbConfig from '../../config/config.cjs';
import db from '../../models/index.js';
import { describe, expect, it, vi } from 'vitest';
import {
  installDatabaseConnectionPolicy,
  resolveEffectiveCrawlConfiguration
} from '../../config/databaseRuntime.js';

describe('resolveEffectiveCrawlConfiguration', () => {
  // Confirms MySQL retains configured crawl concurrency values.
  it('preserves configured MySQL values', () => {
    const result = resolveEffectiveCrawlConfiguration({
      dialect: 'mysql',
      environment: {
        CRAWL_PARALLELPROCESSFLAG: '1',
        CRAWL_USER_BATCH_SIZE: '4'
      }
    });

    expect(result).toEqual({ parallelProcessFlag: 1, userBatchSize: 4 });
  });

  // Confirms SQLite exposes only its supported sequential crawl settings.
  it('overrides unsafe SQLite values and warns clearly', () => {
    const logger = { warn: vi.fn() };
    const result = resolveEffectiveCrawlConfiguration({
      dialect: 'sqlite',
      environment: {
        CRAWL_PARALLELPROCESSFLAG: '1',
        CRAWL_USER_BATCH_SIZE: '4'
      },
      logger
    });

    expect(result).toEqual({ parallelProcessFlag: 0, userBatchSize: 1 });
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  // Confirms safe SQLite settings do not produce override warnings.
  it('does not warn when SQLite values are already safe', () => {
    const logger = { warn: vi.fn() };
    const result = resolveEffectiveCrawlConfiguration({
      dialect: 'sqlite',
      environment: {
        CRAWL_PARALLELPROCESSFLAG: '0',
        CRAWL_USER_BATCH_SIZE: '1'
      },
      logger
    });

    expect(result).toEqual({ parallelProcessFlag: 0, userBatchSize: 1 });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  // Confirms lock waiting is active before SQLite attempts to switch journal mode.
  it('configures the busy timeout before WAL on each SQLite connection', async () => {
    const statements = [];
    const connection = {
      run: (sql, callback) => {
        statements.push(sql);
        callback(null);
      }
    };
    const sequelize = {
      getDialect: () => 'sqlite',
      connectionManager: {
        getConnection: vi.fn().mockResolvedValue(connection)
      }
    };

    installDatabaseConnectionPolicy(sequelize);
    await sequelize.connectionManager.getConnection();
    await sequelize.connectionManager.getConnection();

    expect(statements).toEqual([
      'PRAGMA busy_timeout = 5000',
      'PRAGMA journal_mode = WAL',
      'PRAGMA foreign_keys = ON'
    ]);
  });
});

it.skipIf(db.sequelize.getDialect() !== 'mysql')('enables MySQL public key retrieval in shared configuration and runtime connections', () => {
  for (const config of Object.values(dbConfig)) {
    expect(config.dialectOptions).toMatchObject({ allowPublicKeyRetrieval: true });
  }
  expect(db.sequelize.options.dialectOptions).toMatchObject({ allowPublicKeyRetrieval: true });
});

describe('prepared statement cache', () => {
  // Load startup configuration in isolation from the running test pool and local .env.
  const readOptions = (dialect, limit) => {
    const config = new URL('../../config/config.cjs', import.meta.url).href;
    const script = `import config from '${config}'; console.log(JSON.stringify(config.test.dialectOptions ?? null));`;
    const env = { ...process.env, DB_DIALECT: dialect, DB_STORAGE: ':memory:' };
    if (limit === undefined) delete env.DB_MAX_PREPARED_STATEMENTS;
    else env.DB_MAX_PREPARED_STATEMENTS = limit;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env, cwd: tmpdir(), stdio: 'pipe', encoding: 'utf8'
    }));
  };

  it('bounds MySQL connections by default', () => {
    expect(readOptions('mysql')).toMatchObject({ allowPublicKeyRetrieval: true, maxPreparedStatements: 256 });
  });

  it.each(['mysql', 'mariadb'])('accepts a custom limit for %s', dialect => {
    expect(readOptions(dialect, '73')).toMatchObject({ allowPublicKeyRetrieval: true, maxPreparedStatements: 73 });
  });

  it.each(['', '0', '-1', '1.5', '12x', '9007199254740992'])('rejects invalid limit "%s"', limit => {
    expect(() => readOptions('mysql', limit)).toThrow('DB_MAX_PREPARED_STATEMENTS must be a positive safe integer');
  });

  it('ignores mysql2 settings for SQLite', () => {
    expect(readOptions('sqlite', 'invalid')).toBeNull();
  });
});
