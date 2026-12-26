const DEFAULT_DEADLOCK_ATTEMPTS = 3;
const DEFAULT_DEADLOCK_RETRY_BASE_MS = 50;
const DEFAULT_DEADLOCK_RETRY_MAX_MS = 250;

// A serialization failure can only be retried by replaying the complete transaction.
const sqlState = error => error?.original?.code ?? error?.parent?.code ?? error?.code;
export const isDatabaseDeadlock = error => sqlState(error) === '40P01';
export const isRetryableTransactionConflict = error =>
  isDatabaseDeadlock(error) || sqlState(error) === '40001';

// Retries one operation using a caller-supplied conflict classifier.
const retryOperation = async (operation, {
  attempts = DEFAULT_DEADLOCK_ATTEMPTS,
  baseDelayMs = DEFAULT_DEADLOCK_RETRY_BASE_MS,
  maxDelayMs = DEFAULT_DEADLOCK_RETRY_MAX_MS,
  random = Math.random,
  wait = delayMs => new Promise(resolve => setTimeout(resolve, delayMs)),
  isRetryable = isDatabaseDeadlock
} = {}) => {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt === attempts || !isRetryable(error)) throw error;

      const retryCeiling = Math.min(maxDelayMs, baseDelayMs * (2 ** (attempt - 1)));
      const delayMs = Math.max(1, Math.floor(random() * retryCeiling));
      await wait(delayMs);
    }
  }

  return undefined;
};

// Retries one idempotent database write with bounded exponential jitter.
export const retryDatabaseWrite = (operation, options = {}) =>
  retryOperation(operation, options);

// Retries only a complete, caller-declared replay-safe transaction callback.
export const retryDatabaseTransaction = (sequelize, operation, options = {}) =>
  retryOperation(
    () => sequelize.transaction({}, operation),
    { ...options, isRetryable: isRetryableTransactionConflict }
  );
