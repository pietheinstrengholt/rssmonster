vi.mock('../../services/inference/status.js', () => ({ getAvailableInferenceCapabilities: async () => ({ embeddings: process.env.INFERENCE_AI_ENABLED === 'true', generation: process.env.INFERENCE_AI_ENABLED === 'true', classification: process.env.INFERENCE_AI_ENABLED === 'true', assistant: process.env.INFERENCE_AI_ENABLED === 'true' }) }));
import { beforeAll, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import db from '../../models/index.js';
import { getJwtSecret } from '../../config/auth.js';

const { BriefingPreference, Setting, User, sequelize } = db;

let app;

const uniqueName = prefix => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

// This function creates a signed authorization header for settings endpoint tests.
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

// This function creates a persisted user for settings endpoint tests.
const createUser = () => User.create({
  username: uniqueName('settings-user'),
  password: 'hashed-password',
  feverCredentialHash: uniqueName('settings-hash'),
  role: 'user'
});

describe('settings controller', () => {
  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DISABLE_LISTENER = 'true';

    const mod = await import('../../app.js');
    app = mod.default;

    await sequelize.authenticate();
  }, 50_000);

  it('persists Overall quality separately from Writing quality and preserves it for older clients', async () => {
    const user = await createUser();
    const other = await createUser();
    const auth = authHeaderFor(user);
    const components = { minAdvertisementScore: 10, minToneScore: 20, minQualityScore: 30 };
    const saved = await request(app).post('/api/setting').set('Authorization', auth)
      .send({ ...components, minOverallQualityScore: 75 });
    expect(saved.status).toBe(200);
    expect((await request(app).get('/api/setting').set('Authorization', auth)).body)
      .toMatchObject({ ...components, minOverallQualityScore: 75 });
    expect((await request(app).get('/api/setting').set('Authorization', authHeaderFor(other))).body.minOverallQualityScore).toBe(0);
    await request(app).post('/api/setting').set('Authorization', auth).send(components);
    expect((await Setting.findOne({ where: { userId: user.id } })).minOverallQualityScore).toBe(75);
    for (const minOverallQualityScore of [-1, 101, 50.5, 'invalid']) {
      expect((await request(app).post('/api/setting').set('Authorization', auth)
        .send({ ...components, minOverallQualityScore })).status).toBe(400);
    }
  });

  it('requires and returns canonical Tone thresholds and isolates users', async () => {
    const user = await createUser();
    const other = await createUser();
    const auth = authHeaderFor(user);
    expect((await request(app).post('/api/setting').set('Authorization', auth)
      .send({ minAdvertisementScore: 0, minQualityScore: 0, minSentimentScore: 80 })).status).toBe(400);
    expect((await request(app).post('/api/setting').set('Authorization', auth)
      .send({ minAdvertisementScore: 0, minQualityScore: 0, minToneScore: 80 })).status).toBe(200);
    const restored = await request(app).get('/api/setting').set('Authorization', auth);
    expect(restored.body.minToneScore).toBe(80);
    expect(restored.body).not.toHaveProperty('minSentimentScore');
    expect((await request(app).get('/api/setting').set('Authorization', authHeaderFor(other))).body.minToneScore).toBe(0);
  });

  it('restores the selected article view without fetching articles and isolates users', async () => {
    const user = await createUser();
    const other = await createUser();
    await Setting.create({ userId: other.id, viewMode: 'summarized' });
    for (const viewMode of ['summarized', 'expanded', 'reader', 'headlines', 'summaryBullets']) {
      const saved = await request(app).patch('/api/setting/view-mode')
        .set('Authorization', authHeaderFor(user)).send({ viewMode });
      expect(saved.status).toBe(200);
      const restored = await request(app).get('/api/setting').set('Authorization', authHeaderFor(user));
      expect(restored.body.viewMode).toBe(viewMode);
    }
    expect((await Setting.findOne({ where: { userId: other.id } })).viewMode).toBe('summarized');
  });

  it.each(['full', 'minimal'])('rejects obsolete view mode %s without changing settings', async viewMode => {
    const user = await createUser();
    const auth = authHeaderFor(user);
    await Setting.create({ userId: user.id, viewMode: 'reader' });
    const response = await request(app).patch('/api/setting/view-mode').set('Authorization', auth).send({ viewMode });
    expect(response.status).toBe(400);
    expect((await Setting.findOne({ where: { userId: user.id } })).viewMode).toBe('reader');
  });

  it('rejects invalid and unauthenticated article view changes', async () => {
    const user = await createUser();
    for (const viewMode of ['invalid', null, 1]) {
      const response = await request(app).patch('/api/setting/view-mode')
        .set('Authorization', authHeaderFor(user)).send({ viewMode });
      expect(response.status).toBe(400);
    }
    const response = await request(app).patch('/api/setting/view-mode').send({ viewMode: 'expanded' });
    expect(response.status).toBe(401);
    expect(await Setting.findOne({ where: { userId: user.id } })).toBeNull();
  });

  it('persists article link preferences only for the signed-in user', async () => {
    const user = await createUser();
    const other = await createUser();
    for (const enabled of [true, false]) {
      const response = await request(app).patch('/api/setting/article-links')
        .set('Authorization', authHeaderFor(user))
        .send({ openArticleLinksInNewTab: enabled });
      expect(response.status).toBe(200);
      const settings = await request(app).get('/api/setting').set('Authorization', authHeaderFor(user));
      expect(settings.body.openArticleLinksInNewTab).toBe(enabled);
      expect((await Setting.findOne({ where: { userId: user.id } })).openArticleLinksInNewTab).toBe(enabled);
    }
    const otherSettings = await request(app).get('/api/setting').set('Authorization', authHeaderFor(other));
    expect(otherSettings.body.openArticleLinksInNewTab).toBe(false);
  });

  it('rejects invalid and unauthenticated article link preference changes', async () => {
    const user = await createUser();
    for (const value of ['true', 1, null]) {
      const response = await request(app).patch('/api/setting/article-links')
        .set('Authorization', authHeaderFor(user)).send({ openArticleLinksInNewTab: value });
      expect(response.status).toBe(400);
    }
    const response = await request(app).patch('/api/setting/article-links').send({ openArticleLinksInNewTab: true });
    expect(response.status).toBe(401);
  });

  it('defers discovery only for a saved last-used selection and exposes authenticated capability flags', async () => {
    const user = await createUser();
    const auth = authHeaderFor(user);
    vi.stubEnv('INFERENCE_AI_ENABLED', 'true');
    vi.stubEnv('INFERENCE_ASSISTANT_ENABLED', 'true');
    try {
      const startup = () => request(app).get('/api/setting?startup=true').set('Authorization', auth);
      expect((await startup()).body).toMatchObject({ sort: 'recommended', grouping: 'event', AIEnabled: true });
      const row = await Setting.create({ userId: user.id, status: 'saved', sort: 'desc', viewMode: 'headlines' });
      const response = await startup();
      expect(response.body).toMatchObject({ status: 'saved', sort: 'desc', viewMode: 'headlines', capabilitiesPending: true });
      expect(response.body).not.toHaveProperty('AIEnabled');
      expect((await request(app).get('/api/setting/capabilities')).status).toBe(401);
      expect((await request(app).get('/api/setting/capabilities').set('Authorization', auth)).body)
        .toEqual({ AIEnabled: true, AssistantEnabled: true });
      expect((await request(app).get('/api/setting').set('Authorization', auth)).body)
        .toMatchObject({ status: 'saved', AIEnabled: true });
      await row.update({ startupViewMode: 'default' });
      expect((await startup()).body).toMatchObject({ sort: 'recommended', status: 'unread', AIEnabled: true });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('returns the standard defaults when AI is disabled', async () => {
    const originalAIEnabled = process.env.INFERENCE_AI_ENABLED;
    delete process.env.INFERENCE_AI_ENABLED;
    const user = await createUser();

    try {
      const response = await request(app)
        .get('/api/setting')
        .set('Authorization', authHeaderFor(user));

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        categoryId: '%',
        feedId: '%',
        status: 'unread',
        sort: 'desc',
        minAdvertisementScore: 0,
        minToneScore: 0,
        minQualityScore: 0,
        viewMode: 'expanded',
        grouping: 'none',
        includeDevelopingEvents: false,
        prioritizeHighTrust: false,
        themeMode: 'system',
        startupViewMode: 'last-used',
        markAsReadOnScroll: true,
        AIEnabled: false,
        AssistantEnabled: false
      });
    } finally {
      if (originalAIEnabled === undefined) delete process.env.INFERENCE_AI_ENABLED;
      else process.env.INFERENCE_AI_ENABLED = originalAIEnabled;
    }
  });

  it('returns AI-first defaults when AI is enabled', async () => {
    const originalAIEnabled = process.env.INFERENCE_AI_ENABLED;
    const originalAssistantEnabled = process.env.INFERENCE_ASSISTANT_ENABLED;
    process.env.INFERENCE_AI_ENABLED = 'true';
    process.env.INFERENCE_ASSISTANT_ENABLED = 'true';
    const user = await createUser();

    try {
      const response = await request(app)
        .get('/api/setting')
        .set('Authorization', authHeaderFor(user));

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        categoryId: '%',
        feedId: '%',
        status: 'unread',
        sort: 'recommended',
        minAdvertisementScore: 0,
        minToneScore: 0,
        minQualityScore: 0,
        viewMode: 'reader',
        grouping: 'event',
        includeDevelopingEvents: true,
        prioritizeHighTrust: false,
        themeMode: 'system',
        startupViewMode: 'last-used',
        markAsReadOnScroll: true,
        AIEnabled: true,
        AssistantEnabled: true
      });
    } finally {
      if (originalAIEnabled === undefined) delete process.env.INFERENCE_AI_ENABLED;
      else process.env.INFERENCE_AI_ENABLED = originalAIEnabled;
      if (originalAssistantEnabled === undefined) delete process.env.INFERENCE_ASSISTANT_ENABLED;
      else process.env.INFERENCE_ASSISTANT_ENABLED = originalAssistantEnabled;
    }
  });

  it('uses built-in selection defaults while retaining durable preferences in default mode', async () => {
    const originalAIEnabled = process.env.INFERENCE_AI_ENABLED;
    delete process.env.INFERENCE_AI_ENABLED;
    const user = await createUser();

    await Setting.create({
      userId: user.id,
      categoryId: '42',
      feedId: '84',
      status: 'saved',
      sort: 'quality',
      minAdvertisementScore: 10,
      minToneScore: 20,
      minQualityScore: 30,
      viewMode: 'headlines',
      grouping: 'event',
      includeDevelopingEvents: true,
      prioritizeHighTrust: true,
      themeMode: 'dark',
      startupViewMode: 'default',
      markAsReadOnScroll: false
    });

    try {
      const response = await request(app)
        .get('/api/setting')
        .set('Authorization', authHeaderFor(user));

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        categoryId: '%',
        feedId: '%',
        status: 'unread',
        sort: 'desc',
        minAdvertisementScore: 10,
        minToneScore: 20,
        minQualityScore: 30,
        viewMode: 'expanded',
        grouping: 'none',
        includeDevelopingEvents: true,
        prioritizeHighTrust: true,
        themeMode: 'dark',
        startupViewMode: 'default',
        markAsReadOnScroll: false,
        AIEnabled: false
      });
    } finally {
      if (originalAIEnabled === undefined) delete process.env.INFERENCE_AI_ENABLED;
      else process.env.INFERENCE_AI_ENABLED = originalAIEnabled;
    }
  });

  it('restores persisted selection and filter settings in last-used mode', async () => {
    const originalAIEnabled = process.env.INFERENCE_AI_ENABLED;
    delete process.env.INFERENCE_AI_ENABLED;
    const user = await createUser();

    await Setting.create({
      userId: user.id,
      categoryId: '42',
      feedId: '84',
      status: 'saved',
      sort: 'quality',
      minAdvertisementScore: 10,
      minToneScore: 20,
      minQualityScore: 30,
      viewMode: 'headlines',
      grouping: 'event',
      startupViewMode: 'last-used'
    });

    try {
      const response = await request(app)
        .get('/api/setting')
        .set('Authorization', authHeaderFor(user));

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        categoryId: '42',
        feedId: '84',
        status: 'saved',
        sort: 'quality',
        minAdvertisementScore: 10,
        minToneScore: 20,
        minQualityScore: 30,
        viewMode: 'headlines',
        grouping: 'event',
        startupViewMode: 'last-used',
        AIEnabled: false
      });
    } finally {
      if (originalAIEnabled === undefined) delete process.env.INFERENCE_AI_ENABLED;
      else process.env.INFERENCE_AI_ENABLED = originalAIEnabled;
    }
  });

  it('validates and persists the developing-events setting', async () => {
    const user = await createUser();
    const response = await request(app)
      .post('/api/setting')
      .set('Authorization', authHeaderFor(user))
      .send({
        minAdvertisementScore: 0,
        minToneScore: 0,
        minQualityScore: 0,
        includeDevelopingEvents: true,
        prioritizeHighTrust: true
      });

    const settings = await Setting.findOne({ where: { userId: user.id } });
    const hydratedResponse = await request(app)
      .get('/api/setting')
      .set('Authorization', authHeaderFor(user));

    expect(response.status).toBe(200);
    expect(response.body.includeDevelopingEvents).toBe(true);
    expect(response.body.prioritizeHighTrust).toBe(true);
    expect(Boolean(settings.includeDevelopingEvents)).toBe(true);
    expect(Boolean(settings.prioritizeHighTrust)).toBe(true);
    expect(hydratedResponse.status).toBe(200);
    expect(hydratedResponse.body.includeDevelopingEvents).toBe(true);
    expect(hydratedResponse.body.prioritizeHighTrust).toBe(true);
  });

  it('rejects a non-boolean developing-events setting', async () => {
    const user = await createUser();
    const response = await request(app)
      .post('/api/setting')
      .set('Authorization', authHeaderFor(user))
      .send({
        minAdvertisementScore: 0,
        minToneScore: 0,
        minQualityScore: 0,
        includeDevelopingEvents: 'true'
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('includeDevelopingEvents must be a boolean');
  });

  it('rejects a non-boolean high-trust setting', async () => {
    const user = await createUser();
    const response = await request(app)
      .post('/api/setting')
      .set('Authorization', authHeaderFor(user))
      .send({
        minAdvertisementScore: 0,
        minToneScore: 0,
        minQualityScore: 0,
        prioritizeHighTrust: 'true'
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('prioritizeHighTrust must be a boolean');
  });

  it('updates only the current user developing-events setting', async () => {
    const user = await createUser();
    const otherUser = await createUser();
    await Setting.create({
      userId: user.id,
      minAdvertisementScore: 15,
      minToneScore: 25,
      minQualityScore: 35,
      includeDevelopingEvents: false
    });
    await BriefingPreference.create({
      userId: user.id,
      includeDevelopingEvents: false,
      minDistinctSources: 4,
      selectionPeriod: '24h'
    });
    await Setting.create({
      userId: otherUser.id,
      includeDevelopingEvents: false
    });
    await BriefingPreference.create({
      userId: otherUser.id,
      includeDevelopingEvents: false
    });

    const response = await request(app)
      .patch('/api/setting/developing-events')
      .set('Authorization', authHeaderFor(user))
      .send({ includeDevelopingEvents: true });

    const settings = await Setting.findOne({ where: { userId: user.id }, raw: true });
    const otherSettings = await Setting.findOne({ where: { userId: otherUser.id }, raw: true });
    const briefingPreference = await BriefingPreference.findOne({
      where: { userId: user.id },
      raw: true
    });
    const otherBriefingPreference = await BriefingPreference.findOne({
      where: { userId: otherUser.id },
      raw: true
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      includeDevelopingEvents: true
    });
    expect(Boolean(settings.includeDevelopingEvents)).toBe(true);
    expect(settings).toMatchObject({
      minAdvertisementScore: 15,
      minToneScore: 25,
      minQualityScore: 35
    });
    expect(Boolean(otherSettings.includeDevelopingEvents)).toBe(false);
    expect(Boolean(briefingPreference.includeDevelopingEvents)).toBe(false);
    expect(briefingPreference).toMatchObject({
      minDistinctSources: 4,
      selectionPeriod: '24h'
    });
    expect(Boolean(otherBriefingPreference.includeDevelopingEvents)).toBe(false);
  });

  it('creates current user settings and validates the dedicated payload', async () => {
    const user = await createUser();

    const invalidResponse = await request(app)
      .patch('/api/setting/developing-events')
      .set('Authorization', authHeaderFor(user))
      .send({ includeDevelopingEvents: 'true' });
    const validResponse = await request(app)
      .patch('/api/setting/developing-events')
      .set('Authorization', authHeaderFor(user))
      .send({ includeDevelopingEvents: true });

    const settings = await Setting.findOne({ where: { userId: user.id } });
    const briefingPreference = await BriefingPreference.findOne({ where: { userId: user.id } });

    expect(invalidResponse.status).toBe(400);
    expect(invalidResponse.body.error).toBe('includeDevelopingEvents must be a boolean');
    expect(validResponse.status).toBe(200);
    expect(Boolean(settings.includeDevelopingEvents)).toBe(true);
    expect(briefingPreference).toBeNull();
  });

  it('validates and persists the startup view mode for the current user', async () => {
    const user = await createUser();
    const otherUser = await createUser();
    await Setting.create({ userId: otherUser.id });

    const invalidResponse = await request(app)
      .patch('/api/setting/startup-view')
      .set('Authorization', authHeaderFor(user))
      .send({ startupViewMode: 'recent' });
    const validResponse = await request(app)
      .patch('/api/setting/startup-view')
      .set('Authorization', authHeaderFor(user))
      .send({ startupViewMode: 'default' });

    const settings = await Setting.findOne({ where: { userId: user.id }, raw: true });
    const otherSettings = await Setting.findOne({ where: { userId: otherUser.id }, raw: true });

    expect(invalidResponse.status).toBe(400);
    expect(invalidResponse.body.error).toBe('startupViewMode must be last-used or default');
    expect(validResponse.status).toBe(200);
    expect(validResponse.body).toMatchObject({ success: true, startupViewMode: 'default' });
    expect(settings.startupViewMode).toBe('default');
    expect(otherSettings.startupViewMode).toBe('last-used');
  });

  it('validates and persists mark-as-read scrolling for the current user', async () => {
    const user = await createUser();
    const otherUser = await createUser();
    await Setting.create({ userId: otherUser.id });

    const invalidResponse = await request(app)
      .patch('/api/setting/mark-as-read-on-scroll')
      .set('Authorization', authHeaderFor(user))
      .send({ markAsReadOnScroll: 'false' });
    const validResponse = await request(app)
      .patch('/api/setting/mark-as-read-on-scroll')
      .set('Authorization', authHeaderFor(user))
      .send({ markAsReadOnScroll: false });

    const settings = await Setting.findOne({ where: { userId: user.id }, raw: true });
    const otherSettings = await Setting.findOne({ where: { userId: otherUser.id }, raw: true });

    expect(invalidResponse.status).toBe(400);
    expect(invalidResponse.body.error).toBe('markAsReadOnScroll must be a boolean');
    expect(validResponse.status).toBe(200);
    expect(validResponse.body).toMatchObject({ success: true, markAsReadOnScroll: false });
    expect(Boolean(settings.markAsReadOnScroll)).toBe(false);
    expect(Boolean(otherSettings.markAsReadOnScroll)).toBe(true);
  });

  it('validates and persists generic high-trust prioritization for the current user', async () => {
    const user = await createUser();
    const otherUser = await createUser();
    await Setting.create({ userId: otherUser.id });
    await BriefingPreference.create({ userId: user.id, prioritizeHighTrust: false });

    const invalidResponse = await request(app)
      .patch('/api/setting/prioritize-high-trust')
      .set('Authorization', authHeaderFor(user))
      .send({ prioritizeHighTrust: 'true' });
    const validResponse = await request(app)
      .patch('/api/setting/prioritize-high-trust')
      .set('Authorization', authHeaderFor(user))
      .send({ prioritizeHighTrust: true });

    const settings = await Setting.findOne({ where: { userId: user.id }, raw: true });
    const otherSettings = await Setting.findOne({ where: { userId: otherUser.id }, raw: true });
    const briefingPreference = await BriefingPreference.findOne({
      where: { userId: user.id },
      raw: true
    });

    expect(invalidResponse.status).toBe(400);
    expect(invalidResponse.body.error).toBe('prioritizeHighTrust must be a boolean');
    expect(validResponse.status).toBe(200);
    expect(validResponse.body).toMatchObject({ success: true, prioritizeHighTrust: true });
    expect(Boolean(settings.prioritizeHighTrust)).toBe(true);
    expect(Boolean(otherSettings.prioritizeHighTrust)).toBe(false);
    expect(Boolean(briefingPreference.prioritizeHighTrust)).toBe(false);
  });
});
