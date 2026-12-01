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
