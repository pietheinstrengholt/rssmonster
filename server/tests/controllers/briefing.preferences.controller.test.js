import { beforeAll, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import db from '../../models/index.js';
import { getJwtSecret } from '../../config/auth.js';

const { BriefingPreference, Setting, User, sequelize } = db;

let app;

const uniqueName = prefix => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

// This function creates a signed authorization header for test requests.
const authHeaderFor = user => {
  const token = jwt.sign(
    { username: user.username, userId: user.id, accountKey: user.accountKey },
    getJwtSecret()
  );

  return `Bearer ${token}`;
};

// This function creates a user for Briefing Preferences endpoint tests.
const createUser = () => User.create({
  username: uniqueName('briefing-preferences-user'),
  password: 'hashed-password',
  feverCredentialHash: uniqueName('briefing-preferences-hash'),
  role: 'user'
});

describe('Briefing Preferences API', () => {
  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DISABLE_LISTENER = 'true';

    const mod = await import('../../app.js');
    app = mod.default;

    await sequelize.authenticate();
  }, 50_000);

  it('returns stored preferences', async () => {
    const user = await createUser();
    await BriefingPreference.create({
      userId: user.id,
      includeHotArticles: true,
      includeOnlyUnreadArticles: false,
      markAsReadOnScroll: false,
      includeDevelopingEvents: false,
      showOnlyInterestMatchedArticles: true,
      showOnlyDevelopingEventArticles: false,
      minDistinctSources: 4,
      prioritizeHighTrust: false,
      selectionPeriod: '24h'
    });

    const response = await request(app)
      .get('/api/briefing/preferences')
      .set('Authorization', authHeaderFor(user));

    expect(response.status).toBe(200);
    expect(response.body.preferences).toEqual({
      includeHotArticles: true,
      includeOnlyUnreadArticles: false,
      markAsReadOnScroll: false,
      includeDevelopingEvents: false,
      showOnlyInterestMatchedArticles: true,
      showOnlyDevelopingEventArticles: false,
      minDistinctSources: 4,
      prioritizeHighTrust: false,
      selectionPeriod: '24h'
    });
    expect(response.body).not.toHaveProperty('interestIslands');
  });

  it('returns effective defaults without persisting a preference row', async () => {
    const user = await createUser();

    const response = await request(app)
      .get('/api/briefing/preferences')
      .set('Authorization', authHeaderFor(user));

    expect(response.status).toBe(200);
    expect(response.body.preferences).toEqual({
      includeHotArticles: true,
      includeOnlyUnreadArticles: false,
      markAsReadOnScroll: false,
      includeDevelopingEvents: false,
      showOnlyInterestMatchedArticles: false,
      showOnlyDevelopingEventArticles: false,
      minDistinctSources: 1,
      prioritizeHighTrust: false,
      selectionPeriod: '7d'
    });
    expect(response.body).not.toHaveProperty('interestIslands');
    expect(await BriefingPreference.count({ where: { userId: user.id } })).toBe(0);
  });

  it('returns the Briefing developing-events preference independently', async () => {
    const user = await createUser();
    await BriefingPreference.create({
      userId: user.id,
      includeDevelopingEvents: false
    });
    await Setting.create({
      userId: user.id,
      includeDevelopingEvents: true
    });

    const response = await request(app)
      .get('/api/briefing/preferences')
      .set('Authorization', authHeaderFor(user));

    expect(response.status).toBe(200);
    expect(response.body.preferences.includeDevelopingEvents).toBe(false);
  });

  it('replaces preferences', async () => {
    const user = await createUser();
    const otherUser = await createUser();

    await BriefingPreference.create({ userId: user.id });
    await Setting.create({
      userId: user.id,
      minAdvertisementScore: 15,
      minToneScore: 25,
      minQualityScore: 35,
      includeDevelopingEvents: false
    });
    await Setting.create({
      userId: otherUser.id,
      includeDevelopingEvents: false
    });

    const response = await request(app)
      .put('/api/briefing/preferences')
      .set('Authorization', authHeaderFor(user))
      .send({
        preferences: {
          includeHotArticles: false,
          includeOnlyUnreadArticles: false,
          markAsReadOnScroll: false,
          includeDevelopingEvents: true,
          showOnlyInterestMatchedArticles: true,
          showOnlyDevelopingEventArticles: false,
          minDistinctSources: 5,
          prioritizeHighTrust: false,
          selectionPeriod: '24h'
        }
      });

    expect(response.status).toBe(200);
    expect(response.body.preferences).toEqual({
      includeHotArticles: false,
      includeOnlyUnreadArticles: false,
      markAsReadOnScroll: false,
      includeDevelopingEvents: true,
      showOnlyInterestMatchedArticles: true,
      showOnlyDevelopingEventArticles: false,
      minDistinctSources: 5,
      prioritizeHighTrust: false,
      selectionPeriod: '24h'
    });
    expect(response.body).not.toHaveProperty('interestIslands');

    const storedPreferences = await BriefingPreference.findOne({
      where: { userId: user.id },
      raw: true
    });
    expect(Boolean(storedPreferences.includeHotArticles)).toBe(false);
    expect(Boolean(storedPreferences.includeOnlyUnreadArticles)).toBe(false);
    expect(Boolean(storedPreferences.markAsReadOnScroll)).toBe(false);
    expect(Boolean(storedPreferences.includeDevelopingEvents)).toBe(true);
    expect(Boolean(storedPreferences.showOnlyInterestMatchedArticles)).toBe(true);
    expect(Boolean(storedPreferences.showOnlyDevelopingEventArticles)).toBe(false);
    expect(Boolean(storedPreferences.prioritizeHighTrust)).toBe(false);
    expect(storedPreferences).toMatchObject({
      minDistinctSources: 5,
      selectionPeriod: '24h'
    });

    const settings = await Setting.findOne({ where: { userId: user.id }, raw: true });
    const otherSettings = await Setting.findOne({ where: { userId: otherUser.id }, raw: true });

    expect(Boolean(settings.includeDevelopingEvents)).toBe(false);
    expect(settings).toMatchObject({
      minAdvertisementScore: 15,
      minToneScore: 25,
      minQualityScore: 35
    });
    expect(Boolean(otherSettings.includeDevelopingEvents)).toBe(false);
  });

  it.each([null, 'false', 0, undefined])('rejects a non-boolean Hot preference: %s', async includeHotArticles => {
    const user = await createUser();
    const preferences = (await request(app).get('/api/briefing/preferences')
      .set('Authorization', authHeaderFor(user))).body.preferences;
    const response = await request(app).put('/api/briefing/preferences')
      .set('Authorization', authHeaderFor(user))
      .send({ preferences: { ...preferences, includeHotArticles } });
    expect(response.status).toBe(400);
    expect(await BriefingPreference.count({ where: { userId: user.id } })).toBe(0);
  });

  it('rejects an invalid complete preference replacement', async () => {
    const user = await createUser();

    const response = await request(app)
      .put('/api/briefing/preferences')
      .set('Authorization', authHeaderFor(user))
      .send({
        preferences: {
          includeHotArticles: true,
          includeOnlyUnreadArticles: true,
          markAsReadOnScroll: true,
          includeDevelopingEvents: true,
          showOnlyInterestMatchedArticles: false,
          showOnlyDevelopingEventArticles: false,
          minDistinctSources: 2,
          prioritizeHighTrust: true,
          selectionPeriod: 'today'
        }
      });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'selectionPeriod must be 24h or 7d' });
    expect(await BriefingPreference.count({ where: { userId: user.id } })).toBe(0);
  });

  it('rejects enabling both exclusive article-type filters', async () => {
    const user = await createUser();

    const response = await request(app)
      .put('/api/briefing/preferences')
      .set('Authorization', authHeaderFor(user))
      .send({
        preferences: {
          includeHotArticles: true,
          includeOnlyUnreadArticles: false,
          markAsReadOnScroll: false,
          includeDevelopingEvents: false,
          showOnlyInterestMatchedArticles: true,
          showOnlyDevelopingEventArticles: true,
          minDistinctSources: 1,
          prioritizeHighTrust: false,
          selectionPeriod: '7d'
        }
      });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Only one article-type filter can be enabled' });
    expect(await BriefingPreference.count({ where: { userId: user.id } })).toBe(0);
  });

  it('rejects scrolling read behavior when unread filtering is disabled', async () => {
    const user = await createUser();

    const response = await request(app)
      .put('/api/briefing/preferences')
      .set('Authorization', authHeaderFor(user))
      .send({
        preferences: {
          includeHotArticles: true,
          includeOnlyUnreadArticles: false,
          markAsReadOnScroll: true,
          includeDevelopingEvents: false,
          showOnlyInterestMatchedArticles: false,
          showOnlyDevelopingEventArticles: false,
          minDistinctSources: 1,
          prioritizeHighTrust: false,
          selectionPeriod: '7d'
        }
      });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'markAsReadOnScroll requires includeOnlyUnreadArticles'
    });
    expect(await BriefingPreference.count({ where: { userId: user.id } })).toBe(0);
  });
});
