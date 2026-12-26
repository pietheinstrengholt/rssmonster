import { describe, expect, it, vi } from 'vitest';

import {
  isDatabaseDeadlock,
  isRetryableTransactionConflict,
  retryDatabaseTransaction,
  retryDatabaseWrite
} from '../../utils/databaseRetry.js';

describe('database write retry', () => {
  it('retries PostgreSQL deadlocks with bounded jitter before returning the result', async () => {
    const deadlock = Object.assign(new Error(
      'Deadlock found when trying to get lock; try restarting transaction'
    ), {
      original: { code: '40P01' }
    });
    const operation = vi.fn()
      .mockRejectedValueOnce(deadlock)
      .mockRejectedValueOnce(deadlock)
      .mockResolvedValue('updated');
    const wait = vi.fn().mockResolvedValue();

    await expect(retryDatabaseWrite(operation, {
      baseDelayMs: 50,
      maxDelayMs: 75,
      random: () => 0.5,
      wait
    })).resolves.toBe('updated');

    expect(operation).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenNthCalledWith(1, 25);
    expect(wait).toHaveBeenNthCalledWith(2, 37);
  });

  it('does not retry unrelated failures or retry beyond the deadlock budget', async () => {
    const ordinaryError = new Error('database unavailable');
    const ordinaryOperation = vi.fn().mockRejectedValue(ordinaryError);
    const deadlock = { parent: { code: '40P01' } };
    const deadlockOperation = vi.fn().mockRejectedValue(deadlock);
    const wait = vi.fn().mockResolvedValue();

    await expect(retryDatabaseWrite(ordinaryOperation, { wait }))
      .rejects.toBe(ordinaryError);
    await expect(retryDatabaseWrite(deadlockOperation, { wait }))
      .rejects.toBe(deadlock);

    expect(ordinaryOperation).toHaveBeenCalledOnce();
    expect(deadlockOperation).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledTimes(2);
    expect(isDatabaseDeadlock(deadlock)).toBe(true);
    expect(isDatabaseDeadlock(ordinaryError)).toBe(false);
  });

  it.each([
    { code: '40001' },
    { parent: { code: '40001' } },
    { original: { code: '40001' } }
  ])('recognizes serialization conflicts from wrapped errors', error => {
    expect(isRetryableTransactionConflict(error)).toBe(true);
  });

  it('retries the complete serializable transaction callback', async () => {
    const busy = { original: { code: '40001' } };
    const transaction = vi.fn(async (options, operation) => operation({ options }));
    const sequelize = { transaction };
    const operation = vi.fn()
      .mockRejectedValueOnce(busy)
      .mockResolvedValue('reconciled');
    const wait = vi.fn().mockResolvedValue();

    await expect(retryDatabaseTransaction(sequelize, operation, {
      random: () => 0.5,
      wait
    })).resolves.toBe('reconciled');

    expect(transaction).toHaveBeenCalledTimes(2);
    expect(transaction.mock.calls[0][0]).toEqual({});
    expect(operation).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(25);
  });

  it('does not broaden individual write retries to serialization errors', async () => {
    const busy = { code: '40001' };
    const operation = vi.fn().mockRejectedValue(busy);
    const wait = vi.fn().mockResolvedValue();

    await expect(retryDatabaseWrite(operation, { wait })).rejects.toBe(busy);

    expect(operation).toHaveBeenCalledOnce();
    expect(wait).not.toHaveBeenCalled();
  });
});
