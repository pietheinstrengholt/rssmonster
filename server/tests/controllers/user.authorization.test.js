import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import db from '../../models/index.js';
import { getJwtSecret } from '../../config/auth.js';
import {
  createFeverApiKey,
  createFeverCredentialHash
} from '../../utils/apiCredentials.js';

const { User, sequelize } = db;

let app;

const uniqueName = prefix => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const createUser = (username, role = 'user') => User.create({
  username,
  password: 'hashed-password',
  feverCredentialHash: `${username}-hash`,
  role
});

const authHeaderFor = user => {
  const token = jwt.sign(
    {
      username: user.username,
      userId: user.id, accountKey: user.accountKey
    },
    getJwtSecret()
  );

  return `Bearer ${token}`;
};

describe('user admin authorization', () => {
  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('DISABLE_LISTENER', 'true');
    vi.stubEnv('EMAIL_ENABLED', 'false');
    vi.stubEnv('PUBLIC_APP_URL', 'https://rss.example.com');
    vi.stubEnv('SMTP_HOST', 'smtp.example.com');
    vi.stubEnv('SMTP_PORT', '587');
    vi.stubEnv('SMTP_SECURE', 'false');
    vi.stubEnv('SMTP_REQUIRE_TLS', 'true');
    vi.stubEnv('SMTP_POOL', 'false');
    vi.stubEnv('SMTP_USER', '');
    vi.stubEnv('SMTP_PASSWORD', '');
    vi.stubEnv('SMTP_PASSWORD_FILE', '');
    vi.stubEnv('EMAIL_FROM', 'RSSMonster <rssmonster@example.com>');
    vi.stubEnv('EMAIL_REPLY_TO', '');

    const mod = await import('../../app.js');
    app = mod.default;

    await sequelize.authenticate();
  }, 50_000);

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('GET user by ID allows admins even when the token has no role claim', async () => {
    const admin = await createUser(uniqueName('admin'), 'admin');
    const target = await createUser(uniqueName('target'));

    const res = await request(app)
      .get(`/api/users/${target.id}`)
      .set('Authorization', authHeaderFor(admin));

    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(target.id);
    expect(res.body.user.username).toBe(target.username);
    expect(res.body.user).not.toHaveProperty('password');
    expect(res.body.user).not.toHaveProperty('feverCredentialHash');
  });

  it('GET user by ID rejects non-admin users', async () => {
    const nonAdmin = await createUser(uniqueName('viewer'));
    const target = await createUser(uniqueName('target'));

    const res = await request(app)
      .get(`/api/users/${target.id}`)
      .set('Authorization', authHeaderFor(nonAdmin));

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      message: 'Access denied. Only admins can view all users.'
    });
  });

  it('restricts email status and SMTP tests to administrators', async () => {
    const admin = await createUser(uniqueName('admin'), 'admin');
    const nonAdmin = await createUser(uniqueName('viewer'));

    const status = await request(app)
      .get('/api/users/email-configuration')
      .set('Authorization', authHeaderFor(admin));
    const forbidden = await request(app)
      .get('/api/users/email-configuration')
      .set('Authorization', authHeaderFor(nonAdmin));
    const disabledTest = await request(app)
      .post('/api/users/email-configuration/test')
      .set('Authorization', authHeaderFor(admin));

    expect(status.status).toBe(200);
    expect(status.body).toEqual({ configured: true, enabled: false });
    expect(forbidden.status).toBe(403);
    expect(disabledTest.status).toBe(409);
  });

  it('POST user update does not return stored credentials', async () => {
    const admin = await createUser(uniqueName('admin'), 'admin');
    const target = await createUser(uniqueName('target'));

    const res = await request(app)
      .post(`/api/users/${target.id}`)
      .set('Authorization', authHeaderFor(admin))
      .send({
        username: target.username,
        role: target.role,
        password: 'updated-password'
      });

    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(target.id);
    expect(res.body.user.username).toBe(target.username);
    expect(res.body.user).not.toHaveProperty('password');
    expect(res.body.user).not.toHaveProperty('feverCredentialHash');

    await target.reload();
    const feverApiKey = createFeverApiKey(
      target.username,
      'updated-password'
    );
    expect(target.feverCredentialHash).toBe(
      createFeverCredentialHash(feverApiKey)
    );
    expect(target.feverCredentialHash).not.toBe(feverApiKey);
  });
});
