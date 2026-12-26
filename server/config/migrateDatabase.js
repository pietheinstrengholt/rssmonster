import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import pg from 'pg';

const directory = new URL('../migrations/', import.meta.url);

const baseline = ['0001-v3-tables.mjs', '0002-indexes-and-references.mjs', '0003-taxonomy.mjs'];

const loadMigrations = async () => {
  const names = (await readdir(directory)).filter(name => /^\d{4}-.*\.mjs$/.test(name)).sort();
  if (baseline.some((name, i) => names[i] !== name)) throw new Error('Missing PostgreSQL baseline migration.');
  return Promise.all(names.map(async name => {
    const { sql } = await import(new URL(name, directory));
    return { name, sql, checksum: createHash('sha256').update(sql.replaceAll('\r\n', '\n')).digest('hex') };
  }));
};

// Record definitions, never row counts, sequence positions or installation-specific OIDs.
const catalog = async client => {
  const { rows } = await client.query(`
    SELECT c.relname AS relation, c.relkind AS kind,
      (SELECT jsonb_agg(jsonb_build_array(a.attname, format_type(a.atttypid, a.atttypmod),
          a.attnotnull, a.attidentity, a.attgenerated, col.collname, pg_get_expr(d.adbin, d.adrelid))
          ORDER BY a.attnum)
       FROM pg_attribute a
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       LEFT JOIN pg_collation col ON col.oid = a.attcollation
       WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns,
      (SELECT jsonb_object_agg(conname, pg_get_constraintdef(oid))
       FROM pg_constraint WHERE conrelid = c.oid) AS constraints,
      (SELECT jsonb_object_agg(indexrelid::regclass::text, pg_get_indexdef(indexrelid))
       FROM pg_index WHERE indrelid = c.oid) AS indexes
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'f', 'S', 'v', 'm')
    ORDER BY c.relname COLLATE "C"
  `);
  return rows;
};

const inspect = async (client, migrations) => {
  const schema = await catalog(client);
  if (!schema.length) return 0;
  if (!schema.some(row => row.relation === 'rssmonster_migrations' && row.kind === 'r')) {
    throw new Error('PostgreSQL public schema is not empty. RSSMonster 3.0 cannot adopt an existing database.');
  }
  const { rows } = await client.query('SELECT name, checksum, schema FROM rssmonster_migrations ORDER BY name');
  if (rows[0]?.name === '0001-tables.mjs') {
    throw new Error('Provisional RSSMonster 3.0 history detected. Start with a new empty PostgreSQL database.');
  }
  if (rows.length < baseline.length || rows.some(({ name, checksum }, i) =>
    name !== migrations[i]?.name || checksum !== migrations[i]?.checksum)) {
    throw new Error('Unknown, incomplete or modified RSSMonster migration history.');
  }
  if (!isDeepStrictEqual(schema, rows.at(-1).schema)) {
    throw new Error('PostgreSQL schema drift detected. Restore the verified schema before migrating.');
  }
  return rows.length;
};

// One dedicated session owns the lock until disconnect, including rollback and status checks.
const run = async (config, apply) => {
  if (config.dialect !== 'postgres') throw new Error('RSSMonster 3.0 migrations require PostgreSQL.');
  const migrations = await loadMigrations();
  const client = new pg.Client({
    host: config.host, port: config.port, database: config.database,
    user: config.username, password: config.password
  });
  await client.connect();
  try {
    const { rows: [lock] } = await client.query(`
      SELECT current_schema() AS target, pg_try_advisory_lock(hashtext('rssmonster:migrations')) AS acquired
    `);
    if (!lock.acquired) throw new Error('Another process holds the database migration lock. Retry after it finishes.');
    if (lock.target !== 'public') throw new Error('RSSMonster requires public as the current PostgreSQL schema.');
    await client.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
    await client.query('SET LOCAL search_path = public');
    const applied = await inspect(client, migrations);
    const pending = migrations.slice(applied);
    if (apply && pending.length) {
      if (!applied) {
        await client.query(`
          CREATE TABLE rssmonster_migrations (
            name text PRIMARY KEY,
            checksum text NOT NULL,
            schema jsonb NOT NULL,
            applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
          )
        `);
      }
      for (const { name, sql, checksum } of pending) {
        await client.query(sql);
        await client.query('INSERT INTO rssmonster_migrations (name, checksum, schema) VALUES ($1, $2, $3)',
          [name, checksum, JSON.stringify(await catalog(client))]);
      }
    }
    await client.query('COMMIT');
    return { dialect: 'postgres', applied: apply ? migrations.length : applied, pending: apply ? 0 : pending.length };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
};

export const migrateDatabase = config => run(config, true);
export const databaseStatus = config => run(config, false);
