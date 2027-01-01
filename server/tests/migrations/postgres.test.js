import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import config from '../../config/config.cjs';
import { databaseStatus, migrateDatabase } from '../../config/migrateDatabase.js';
import db from '../../models/index.js';

const { sequelize, User, Category, Feed, Article, CrawlRun, IslandTaxonomy } = db;
const options = config.test;
const query = sql => sequelize.query(sql, { type: db.Sequelize.QueryTypes.SELECT });
const ledger = () => query('SELECT name, checksum, applied_at FROM rssmonster_migrations ORDER BY name');

describe.runIf(process.env.RSSMONSTER_TEST_MIGRATIONS === '1')('PostgreSQL 3.0 on an empty test database', () => {
  beforeAll(async () => {
    if (options.database !== 'rssmonstertest' || options.host !== '127.0.0.1') {
      throw new Error('Use an isolated local rssmonstertest database.');
    }
    expect(await databaseStatus(options)).toMatchObject({ applied: 0, pending: 11 });
  });

  it('refuses another application schema without writing metadata', async () => {
    await sequelize.query('CREATE TABLE unrelated (id integer)');
    try {
      await expect(migrateDatabase(options)).rejects.toThrow('cannot adopt');
      expect(await sequelize.getQueryInterface().showAllTables()).toEqual(['unrelated']);
    } finally {
      await sequelize.query('DROP TABLE unrelated');
    }
  });

  it('rejects concurrent startup and releases the session lock after failure', async () => {
    await sequelize.transaction(async transaction => {
      await sequelize.query("SELECT pg_advisory_xact_lock(hashtext('rssmonster:migrations'))", { transaction });
      await expect(migrateDatabase(options)).rejects.toThrow('migration lock');
    });
    // Force a name collision partway through the table migration.
    await sequelize.query("CREATE TYPE feeds AS ENUM ('blocked')");
    try {
      await expect(migrateDatabase(options)).rejects.toThrow(/feeds/);
      expect(await sequelize.getQueryInterface().showAllTables()).toEqual([]);
    } finally {
      await sequelize.query('DROP TYPE feeds');
    }
    await migrateDatabase(options);
  });

  describe('installed schema', () => {
    beforeAll(async () => { await migrateDatabase(options); });

    it('installs only required data and preserves the ledger on restart', async () => {
      const before = await ledger();
      // Freeze the baseline SQL independently of the runner's self-generated ledger.
      expect(before.slice(0, 3).map(({ name, checksum }) => [name, checksum])).toEqual([
        ['0001-v3-tables.mjs', '9413f3326b1965e07dc034c86219e6c9f76a2f1ede5c71f0b3358e685bbdc5a6'],
        ['0002-indexes-and-references.mjs', '22d7dc8b64967825097a16a5b1d4a858887419d5f8aeab7f670b711f6f2bf3e0'],
        ['0003-taxonomy.mjs', '28071b0ca8950212a04239e70cd996590c03bf09ddb4903ca04e72441059d5eb']
      ]);
      expect(await databaseStatus(options)).toMatchObject({ applied: 11, pending: 0 });
      await migrateDatabase(options);
      expect(await ledger()).toEqual(before);
      expect(await User.count()).toBe(0);
      expect(await IslandTaxonomy.findAll({ attributes: ['displayName'], raw: true })).toEqual([{ displayName: 'C++' }]);
    });

    it('matches every persisted model column, type and nullability', async () => {
      const types = {
        INTEGER: 'integer', BIGINT: 'bigint', SMALLINT: 'smallint', BOOLEAN: 'boolean',
        FLOAT: 'double precision', UUID: 'uuid', DATE: 'timestamp with time zone',
        STRING: 'character varying', TEXT: 'text', JSON: 'jsonb', ENUM: 'text'
      };
      const columns = await query(`SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name <> 'rssmonster_migrations'`);
      const actual = columns.map(c => [c.table_name, c.column_name, c.data_type, c.is_nullable === 'YES']);
      const expected = Object.values(sequelize.models).flatMap(model =>
        Object.values(model.tableAttributes).map(a => [model.tableName, a.field, types[a.type.key], !a.primaryKey && a.allowNull !== false]));
      expect(actual.sort()).toEqual(expected.sort());
    });

    it('retains the ownership constraints, deletion rules and indexes', async () => {
      const indexes = await query(`SELECT i.indisunique, i.indexrelid::regclass::text AS name
        FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
        WHERE c.relnamespace = 'public'::regnamespace AND NOT i.indisprimary`);
      expect(indexes).toHaveLength(143);
      const partial = await query(`SELECT indexrelid::regclass::text AS name FROM pg_index
        WHERE indrelid = 'articles'::regclass AND indpred IS NOT NULL AND indisvalid`);
      expect(partial.map(index => index.name)).toEqual(expect.arrayContaining([
        'articles_visible_unread_page_idx', 'articles_visible_saved_page_idx', 'articles_visible_overview_idx'
      ]));
      expect(indexes.filter(i => i.indisunique)).toHaveLength(27);
      expect(indexes.map(i => i.name)).toEqual(expect.arrayContaining([
        'reading_positions_owner_idx', 'apple_push_owner_idx', 'deleted_articles_identity_idx', 'deleted_articles_normalized_url_idx', 'deleted_articles_url_idx',
        'articles_user_feed_identity_crawl_idx', 'articles_user_snapshot_idx'
      ]));
      expect(await query("SELECT extname FROM pg_extension WHERE extname = 'pg_trgm'")).toEqual([{ extname: 'pg_trgm' }]);
      const searchIndexes = await query(`SELECT indexdef FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'articles' AND indexname LIKE '%_trgm_idx'`);
      expect(searchIndexes.map(index => index.indexdef)).toEqual(expect.arrayContaining([
        expect.stringContaining('USING gin (lower(title) gin_trgm_ops)'),
        expect.stringContaining('USING gin (lower("contentText") gin_trgm_ops)')
      ]));
      const references = await query("SELECT confdeltype FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace");
      expect(references).toHaveLength(55);
      expect(references.filter(r => r.confdeltype === 'n')).toHaveLength(4);
    });

    it('refuses provisional histories in both status and migration without rewriting them', async () => {
      await sequelize.query("UPDATE rssmonster_migrations SET name = '0001-tables.mjs' WHERE name = '0001-v3-tables.mjs'");
      try {
        const provisional = await ledger();
        await expect(databaseStatus(options)).rejects.toThrow('Provisional RSSMonster 3.0 history');
        await expect(migrateDatabase(options)).rejects.toThrow('Provisional RSSMonster 3.0 history');
        expect(await ledger()).toEqual(provisional);
      } finally {
        await sequelize.query("UPDATE rssmonster_migrations SET name = '0001-v3-tables.mjs' WHERE name = '0001-tables.mjs'");
      }
    });

    it('rejects schema drift and unknown history without repairing either', async () => {
      const before = await ledger();
      await sequelize.query('ALTER TABLE articles ADD COLUMN unexpected integer');
      try {
        await expect(migrateDatabase(options)).rejects.toThrow('schema drift');
        expect(await ledger()).toEqual(before);
      } finally {
        await sequelize.query('ALTER TABLE articles DROP COLUMN unexpected');
      }
      await sequelize.query("UPDATE rssmonster_migrations SET name = 'unknown' WHERE name = '0001-v3-tables.mjs'");
      try {
        await expect(migrateDatabase(options)).rejects.toThrow('history');
      } finally {
        await sequelize.query("UPDATE rssmonster_migrations SET name = '0001-v3-tables.mjs' WHERE name = 'unknown'");
      }
    });

    it('enforces user ownership, case-sensitive Feed URLs and a single running Crawl per user', async () => {
      const owner = await User.create({ username: 'owner', password: 'test-password' });
      const other = await User.create({ username: 'other', password: 'test-password' });
      const category = await Category.create({ name: 'News', userId: owner.id });
      const feed = { userId: owner.id, categoryId: category.id, feedName: 'Source', url: 'https://example.test/Feed' };
      await Feed.create(feed);
      await Feed.create({ ...feed, url: feed.url.toLowerCase() });
      await expect(Feed.create(feed)).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });
      await expect(Feed.create({ ...feed, userId: other.id })).rejects.toMatchObject({ name: 'SequelizeForeignKeyConstraintError' });
      const run = await CrawlRun.create({ userId: owner.id });
      await expect(CrawlRun.create({ userId: owner.id })).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });
      await CrawlRun.create({ userId: other.id });
      await run.update({ status: 'completed' });
      await CrawlRun.create({ userId: owner.id });
      await db.SidebarSetting.create({ userId: owner.id });
      await db.ArchivingSetting.create({ userId: owner.id });
      await expect(db.SidebarSetting.create({ userId: owner.id })).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });
      await owner.destroy();
      expect(await db.SidebarSetting.count({ where: { userId: owner.id } })).toBe(0);
      expect(await db.ArchivingSetting.count({ where: { userId: owner.id } })).toBe(0);
      expect(await Feed.count({ where: { userId: owner.id } })).toBe(0);
      await other.destroy();
    });

    it('round-trips Article data, long identities and large receipt IDs through Sequelize', async () => {
      const user = await User.create({ username: 'reader', password: 'test-password' });
      const userId = user.id;
      const { id: categoryId } = await Category.create({ userId, name: 'News' });
      const { id: feedId } = await Feed.create({ userId, categoryId, feedName: 'Feed', url: 'https://example.test/rss' });
      const values = {
        userId, feedId, title: 'Article', externalId: Array.from({ length: 950 }, (_, i) => String.fromCodePoint(0x10000 + i)).join(''),
        externalIdType: 'guid', imageWidth: 4294967295, imageHeight: 480,
        contentOriginal: '<script>source</script>', contentHtml: '<p>Visible</p>', contentText: 'Visible',
        description: '<b>Original</b>', descriptionHtml: '<b>Original</b>', descriptionText: 'Original',
        articleVector: [0.25, 0.75], semanticAffinityScore: 0.123456789, filteredInd: true,
        publishedAt: new Date('2026-01-02T03:04:05.678Z')
      };
      const article = await Article.create(values);
      await article.reload();
      expect(article.get({ plain: true })).toMatchObject(values);
      const serialized = JSON.parse(JSON.stringify(article));
      expect(serialized).not.toHaveProperty('contentOriginal');
      expect(serialized).toMatchObject({ contentText: 'Visible', imageWidth: 4294967295, publishedAt: values.publishedAt.toISOString() });
      await expect(article.update({ imageHeight: -1 })).rejects.toMatchObject({ original: { code: '23514' } });
      const receipt = await db.ArticleSyncAction.create({
        userId, articleId: '9007199254740993', actionId: randomUUID(), kind: 'set-saved', value: 'true', outcome: 'applied'
      });
      expect((await receipt.reload()).articleId).toBe('9007199254740993');
      await user.destroy();
    });
  });
});
