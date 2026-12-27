import { afterEach, describe, expect, it, vi } from 'vitest';
import db from '../../models/index.js';
import { readNewArticleSettings } from '../../services/crawl/orchestration/newArticleSettings.js';

describe('new Article settings', () => {
  afterEach(async () => {
    vi.unstubAllEnvs();
    await db.InferenceSetting.destroy({ where: {} });
  });

  it('reads current enabled sources and inference eligibility together without crossing users', async () => {
    vi.stubEnv('INFERENCE_BASE_URL', '');
    await db.InferenceSetting.destroy({ where: {} });
    const createUser = suffix => db.User.create({
      username: `lookup-${Date.now()}-${suffix}`, password: 'test-password'
    });
    const user = await createUser('owner');
    const other = await createUser('other');
    try {
      await db.OfficialSource.bulkCreate([
        { userId: other.id, domain: 'news.example.org', entity: 'Other' },
        { userId: user.id, domain: 'example.org', entity: 'Root' },
        { userId: user.id, domain: 'news.example.org', entity: 'News', enabled: false }
      ]);
      const query = vi.spyOn(db.sequelize, 'query');
      try {
        expect(await readNewArticleSettings(user.id)).toEqual({
          sources: [{ domain: 'example.org', entity: 'Root' }], inferenceConfigured: true
        });
        expect(query).toHaveBeenCalledTimes(1);
      } finally {
        query.mockRestore();
      }
      await db.OfficialSource.destroy({ where: { userId: user.id } });
      await db.InferenceSetting.create({ id: 1, baseUrl: 'http://example.org', apiKeyEncrypted: 'invalid' });
      expect(await readNewArticleSettings(user.id)).toEqual({ sources: [], inferenceConfigured: false });
      vi.stubEnv('INFERENCE_BASE_URL', 'http://localhost:3001');
      expect(await readNewArticleSettings(user.id)).toEqual({ sources: [], inferenceConfigured: true });
    } finally {
      await user.destroy();
      await other.destroy();
    }
  });
});
