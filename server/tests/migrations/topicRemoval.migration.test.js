import { readdir } from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import db from '../../models/index.js';
import { scoreArticlesFromIslandsForUser } from '../../services/score/scoreArticlesFromIslands.js';
import { computeRecommended } from '../../services/recommendations/recommendedScore.js';
import { up, down } from '../../migrations/pre-2.4/20260914000000-remove-topics.mjs';
import { up as addEmbeddingModels } from '../../migrations/pre-2.4/20260915000000-add-aggregate-embedding-models.mjs';
import { up as addInteractionClocks } from '../../migrations/pre-2.4/20260914001000-add-article-interaction-timestamps.mjs';
import { up as addArticleQueryIndexes } from '../../migrations/pre-2.4/20260919002000-add-article-query-performance-indexes.mjs';
import { renameReadingStateColumns } from '../../migrations/pre-2.4/20261012000000-standardize-saved-opened-original.mjs';
import { up as standardizeToneScore } from '../../migrations/pre-2.4/20261012002000-standardize-tone-score.mjs';
import { up as addInterestScoredAt } from '../../migrations/pre-2.4/20260915001000-add-interest-scored-at.mjs';
import { up as addSemanticAffinityScore } from '../../migrations/20261018220000-add-semantic-affinity-score.mjs';
import { up as addPersonalizationRefreshedAt } from '../../migrations/pre-2.4/20260915002000-add-personalization-refreshed-at.mjs';
import { up as addAnalysisProvenance } from '../../migrations/pre-2.4/20260917000000-add-article-analysis-provenance.mjs';
import { up as addIslandBehaviorTime } from '../../migrations/pre-2.4/20260917001000-add-island-behavior-time.mjs';
import { up as addIslandSupport } from '../../migrations/pre-2.4/20260919001000-add-island-support-article-ids.mjs';
import { up as addIslandMuted } from '../../migrations/pre-2.4/20260925001000-add-island-muted-ind.mjs';
import { up as addFeedSourceAffinity } from '../../migrations/pre-2.4/20260925002000-add-feed-source-affinity.mjs';
import { up as addOriginalSource } from '../../migrations/pre-2.4/20260922000000-add-article-original-source.mjs';
import { up as addAuthors } from '../../migrations/pre-2.4/20260922001000-add-article-authors.mjs';
import { up as addPinnedItems } from '../../migrations/pre-2.4/20260923006000-add-sidebar-pinned-items.mjs';
import { up as addFeedAuthentication } from '../../migrations/pre-2.4/20260923008000-add-feed-authentication.mjs';
import { up as expandFeedAuthentication } from '../../migrations/pre-2.4/20260923009000-expand-feed-authentication-password.mjs';
import { up as addCategoryClusteringBehavior } from '../../migrations/pre-2.4/20260922002000-add-category-clustering-behavior.mjs';

import { up as addBriefingHotArticles } from '../../migrations/pre-2.4/20260925000000-add-briefing-include-hot-articles.mjs';

import { resetDatabase } from '../helpers/resetDb.js';

const qi = db.sequelize.getQueryInterface();
const directory = new URL('../../migrations/pre-2.4/', import.meta.url);

async function installHistoricalSchema() {
  if (db.sequelize.getDialect() === 'mysql' && db.sequelize.getDatabaseName() !== 'rssmonstertest') {
    throw new Error('Migration validation requires the isolated test database.');
  }
  if (db.sequelize.getDialect() === 'mysql') {
    const connection = await db.sequelize.connectionManager.getConnection();
    const query = sql => new Promise((resolve, reject) => connection.query(sql, error => error ? reject(error) : resolve()));
    try {
      const tables = await qi.showAllTables();
      await query('SET FOREIGN_KEY_CHECKS = 0');
      try {
        if (tables.length) await query(`DROP TABLE ${tables.map(table => qi.quoteIdentifier(table)).join(', ')}`);
      } finally {
        await query('SET FOREIGN_KEY_CHECKS = 1');
      }
    } finally {
      await db.sequelize.connectionManager.releaseConnection(connection);
    }
  } else await qi.dropAllTables();
  const names = (await readdir(directory)).filter(name => /^\d.*\.(js|mjs)$/.test(name)
    && name < '20260914000000').sort();
  for (const name of names) {
    const imported = await import(new URL(name, directory));
    await (imported.default || imported).up(qi, db.Sequelize);
  }
  // Keep the current models usable while isolating the historical relationship upgrade.
  await addInteractionClocks(qi, db.Sequelize);
  // Current MySQL scoring uses the behavior index, originally created before favoriteInd was renamed.
  if (db.sequelize.getDialect() === 'mysql') await addArticleQueryIndexes(qi);
  await renameReadingStateColumns(qi);
  // This fixture deliberately retains the historical settings table name.
  const toneTable = name => name === 'user_settings' ? 'settings' : name;
  await standardizeToneScore({
    sequelize: qi.sequelize,
    describeTable: name => qi.describeTable(toneTable(name)),
    renameColumn: (name, ...args) => qi.renameColumn(toneTable(name), ...args),
    quoteIdentifier: name => qi.quoteIdentifier(toneTable(name))
  });
  await addEmbeddingModels(qi, db.Sequelize);
  await addInterestScoredAt(qi, db.Sequelize);
  await addSemanticAffinityScore(qi, db.Sequelize);
  await addPersonalizationRefreshedAt(qi, db.Sequelize);
  await addAnalysisProvenance(qi, db.Sequelize);
  await addIslandBehaviorTime(qi, db.Sequelize);
  await addIslandSupport(qi, db.Sequelize);
  await addIslandMuted(qi, db.Sequelize);
  await addFeedSourceAffinity(qi, db.Sequelize);
  await addOriginalSource(qi, db.Sequelize);
  await addAuthors(qi, db.Sequelize);
  await addCategoryClusteringBehavior(qi, db.Sequelize);
  await addPinnedItems(qi, db.Sequelize);
  await addFeedAuthentication(qi, db.Sequelize);
  await expandFeedAuthentication(qi, db.Sequelize);
  await addBriefingHotArticles(qi, db.Sequelize);
  await qi.addColumn('feeds', 'initialImportCompletedAt', {
    type: db.Sequelize.DATE, allowNull: true, defaultValue: null
  });
  await qi.addColumn('feeds', 'ongoingAdmissionWindowDays', {
    type: db.Sequelize.INTEGER, allowNull: false, defaultValue: 30
  });
  await qi.addColumn('feeds', 'lastArticleReceivedAt', {
    type: db.Sequelize.DATE, allowNull: true, defaultValue: null
  });
}

const assertRemoved = async () => {
  const tables = await qi.showAllTables();
  for (const table of ['topics', 'article_topics', 'event_topics', 'island_topics']) expect(tables).not.toContain(table);
  for (const table of ['articles', 'events']) expect(await qi.describeTable(table)).not.toHaveProperty('topicId');
};

describe(`semantic schema upgrade (${db.sequelize.getDialect()})`, () => {
  afterAll(async () => {
    if (db.sequelize.getDialect() === 'sqlite') {
      await qi.dropAllTables();
      await db.sequelize.sync();
    } else await resetDatabase();
  }, 120000);
  it('creates a fresh database through the complete migration history', async () => {
    await installHistoricalSchema();
    await up(qi, db.Sequelize);
    await assertRemoved();
    await db.sequelize.authenticate();
    const user = await db.User.create({ username: 'fresh-reader' });
    expect(user.id).toBeGreaterThan(0);
    expect((await user.reload()).personalizationRefreshedAt).toBeNull();
  }, 120000);

  it('preserves articles, Events, Islands, behavior, references and allocated IDs on upgrade', async () => {
    await installHistoricalSchema();
    const user = await db.User.create({ username: 'upgrade-reader' });
    const category = await db.Category.create({ userId: user.id, name: 'Upgrade' });
    const feed = await db.Feed.create({ userId: user.id, categoryId: category.id, feedName: 'Upgrade feed', url: 'https://upgrade.example/feed' });
    const article = await db.Article.create({ userId: user.id, feedId: feed.id, title: 'Database release',
      author: 'Alice, Bob', authors: [{ name: 'Alice', url: 'https://upgrade.example/alice' }, { name: 'Bob', url: null }],
      originalSource: { title: 'Original publisher', id: 'urn:publisher:1', url: 'https://publisher.example/' },
      url: 'https://upgrade.example/article', publishedAt: new Date(), savedInd: 1, openedOriginalCount: 3,
      positiveInd: 1, attentionBucket: 4, embedding_model: 'test-model', articleVector: [1, 0], interestScore: 0.2 });
    const event = await db.Event.create({ userId: user.id, representativeArticleId: article.id,
      developingArticleId: article.id, name: 'Database release', embedding_model: 'test-model', eventVector: [1, 0], articleCount: 2 });
    await article.update({ eventId: event.id });
    const audit = [{ topicIds: [1], articleIds: [article.id], sourceArticles: { articles: [{ id: article.id, title: article.title }] } }];
    const island = await db.Island.create({ userId: user.id, label: 'Databases', weight: 0.5,
      embedding_model: 'test-model', islandVector: [1, 0], populationAudit: audit, positiveSignals: { saves: 1, openedOriginals: 3, deepReads: 1 } });
    const timestamps = { createdAt: new Date(), updatedAt: new Date() };
    await qi.bulkInsert('topics', [{ id: 1, userId: user.id, name: 'Databases', topicKey: 'databases', ...timestamps }]);
    await qi.bulkUpdate('articles', { topicId: 1 }, { id: article.id });
    await qi.bulkUpdate('events', { topicId: 1 }, { id: event.id });
    await qi.bulkInsert('article_topics', [{ articleId: article.id, topicId: 1, confidence: 0.9, ...timestamps }]);
    await qi.bulkInsert('event_topics', [{ eventId: event.id, topicId: 1, confidence: 0.9, ...timestamps }]);
    await qi.bulkInsert('island_topics', [{ islandId: island.id, topicId: 1, confidence: 0.9, similarity: 0.9, ...timestamps }]);
    await db.Article.create({ id: 1000, userId: user.id, feedId: feed.id, title: 'Deleted article', publishedAt: new Date() });
    await db.Article.destroy({ where: { id: 1000 } });
    await article.reload();
    await event.reload();
    expect(article.interestScoredAt).toBeNull();
    // This historical schema predates the settings → user_settings table rename.
    await qi.bulkInsert('settings', [{ userId: user.id, grouping: 'topic', ...timestamps }]);
    const folder = await db.SmartFolder.create({ userId: user.id, name: 'Saved search',
      query: 'title:"grouping:topic" grouping:topic sort:recommended' });
    const jobs = await db.ProcessingJob.bulkCreate(['topic', 'event', 'island'].map(targetType => ({
      userId: user.id, type: 'semantic_label', dedupeKey: `upgrade-${targetType}`,
      payload: { userId: user.id, targetType, targetId: 1 }
    })));
    const indexesBefore = {};
    for (const table of ['articles', 'events']) {
      indexesBefore[table] = (await qi.showIndex(table)).filter(index => !index.fields.some(field => field.attribute === 'topicId'))
        .map(index => ({ unique: index.unique, fields: index.fields.map(field => field.attribute) }));
    }
    const articleBefore = { ...article.dataValues };
    const eventBefore = { ...event.dataValues };
    await up(qi, db.Sequelize);
    await assertRemoved();
    expect({ ...(await article.reload()).dataValues }).toEqual(articleBefore);
    expect({ ...(await event.reload()).dataValues }).toEqual(eventBefore);
    await island.reload();
    expect(island.islandVector).toEqual([1, 0]);
    expect(island.weight).toBe(0.5);
    expect(island.populationAudit).toEqual([{ articleIds: [article.id], sourceArticles: audit[0].sourceArticles }]);
    expect(await db.Feed.count({ where: { id: feed.id, userId: user.id } })).toBe(1);
    const next = await db.Article.create({ userId: user.id, feedId: feed.id, title: 'Next article', publishedAt: new Date() });
    expect(next.id).toBeGreaterThan(1000);
    const [setting] = await qi.select(null, 'settings', { where: { userId: user.id } });
    expect(setting.grouping).toBe('event');
    expect((await folder.reload()).query).toBe('title:"grouping:topic" grouping:event sort:recommended');
    expect(await db.ProcessingJob.findByPk(jobs[0].id)).toBeNull();
    expect(await db.ProcessingJob.count({ where: { userId: user.id } })).toBe(2);
    for (const table of ['articles', 'events']) {
      const indexes = (await qi.showIndex(table)).map(index => ({ unique: index.unique, fields: index.fields.map(field => field.attribute) }));
      expect(indexes).toEqual(expect.arrayContaining(indexesBefore[table]));
    }
    await scoreArticlesFromIslandsForUser(user.id);
    await article.reload();
    expect(article.interestScore).toBeGreaterThan(0);
    expect(Number.isFinite(computeRecommended(article))).toBe(true);
    expect(article.eventId).toBe(event.id);
    expect(article.savedInd).toBe(1);
    await expect(db.Article.create({ userId: user.id, feedId: 999999,
      title: 'Invalid reference', publishedAt: new Date() })).rejects.toThrow();
    await expect(down(qi)).rejects.toThrow('cannot be reconstructed');
    await db.sequelize.authenticate();
  }, 120000);
});
