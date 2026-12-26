import { describe, expect, it } from 'vitest';
import db from '../../models/index.js';

const { ArchivingSetting, User } = db;

describe('ArchivingSetting', () => {
  it('persists defaults, enforces one record per user, and cascades user deletion', async () => {
    const user = await User.create({ username: `archive-${Date.now()}`, password: 'test-password' });
    const settings = await ArchivingSetting.create({ userId: user.id });

    expect(await settings.reload()).toMatchObject({
      neverDeleteUnreadArticles: true,
      neverDeleteSaved: true,
      neverDeleteOpenedOriginalArticles: false,
      maximumArticleAge: 7,
      maximumArticleAgeUnit: 'years',
      maximumArticlesPerFeed: null,
      maximumArticlesTotal: null
    });
    expect(await user.getArchivingSetting()).toMatchObject({ id: settings.id });
    expect(await settings.getUser()).toMatchObject({ id: user.id });
    await expect(ArchivingSetting.create({ userId: user.id })).rejects.toMatchObject({
      name: 'SequelizeUniqueConstraintError'
    });
    await user.destroy();
    expect(await ArchivingSetting.findByPk(settings.id)).toBeNull();
  });

  it.each(['days', 'weeks', 'months', 'years'])('accepts %s and the requested count ceilings', async unit => {
    await expect(ArchivingSetting.build({
      userId: 1,
      maximumArticleAgeUnit: unit,
      maximumArticlesPerFeed: 1000000,
      maximumArticlesTotal: 1000000000
    }).validate()).resolves.toBeTruthy();
  });

  it.each([
    ['maximumArticleAge', 0],
    ['maximumArticleAge', 1.5],
    ['maximumArticleAgeUnit', 'hours'],
    ['maximumArticlesPerFeed', 1000001],
    ['maximumArticlesPerFeed', -1],
    ['maximumArticlesPerFeed', 1.5],
    ['maximumArticlesTotal', 1000000001],
    ['maximumArticlesTotal', 0],
    ['maximumArticlesTotal', 1.5]
  ])('rejects invalid %s: %s', async (field, value) => {
    await expect(ArchivingSetting.build({ userId: 1, [field]: value }).validate()).rejects.toThrow();
  });
});
