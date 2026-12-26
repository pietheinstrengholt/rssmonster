process.env.NODE_ENV = 'test';
process.env.DB_DIALECT ||= 'postgres';
process.env.DB_DATABASE = 'rssmonstertest';
process.env.DB_HOSTNAME = process.env.DB_HOSTNAME || 'localhost';
if (!['127.0.0.1', 'localhost', '::1'].includes(process.env.DB_HOSTNAME)) {
  throw new Error('Use an isolated local PostgreSQL test database.');
}
process.env.DB_PORT = process.env.DB_PORT || '5432';
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'test-secret-used-for-sign-and-verify';
process.env.FEVER_CREDENTIAL_SECRET =
  process.env.FEVER_CREDENTIAL_SECRET || 'test-fever-credential-secret';
process.env.INFERENCE_AI_ENABLED = 'true';
process.env.INFERENCE_BASE_URL = 'http://127.0.0.1:3001';
