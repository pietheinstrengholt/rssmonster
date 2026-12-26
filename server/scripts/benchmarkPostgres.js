// Called only by scripts/test-postgres-candidate.sh on a private, disposable cluster.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import os from 'node:os';
import pg from 'pg';
import db from '../models/index.js';
import { searchArticles } from '../services/articleSearch/articleSearch.service.js';
import updateArticle from '../services/crawl/persistence/updateArticle.js';
import { claimProcessingJobs } from '../services/jobs/processingJobQueue.js';

const [, , size, variant] = process.argv;
const { sequelize, User, Category, Feed, Article } = db;
const { NODE_ENV, DB_DATABASE, DB_HOSTNAME, DB_PORT, RSSMONSTER_CANDIDATE_PASSWORD } = process.env;
assert.equal(NODE_ENV, 'test');
assert.equal(DB_HOSTNAME, '127.0.0.1');
assert.ok(RSSMONSTER_CANDIDATE_PASSWORD && DB_PORT);
assert.ok(['2000', '40000'].includes(size) && ['baseline', 'fulltext', 'trigram'].includes(variant));
assert.equal(DB_DATABASE, `bench_${size}_${variant}`);
const admin = new pg.Client({
  host: DB_HOSTNAME, port: DB_PORT, database: DB_DATABASE,
  user: 'postgres', password: RSSMONSTER_CANDIDATE_PASSWORD
});
const query = sql => sequelize.query(sql, { type: 'SELECT' });
const emit = data => console.log(JSON.stringify({ size, variant, ...data }));
const vector = `to_tsvector('simple', title || ' ' || coalesce("contentText", ''))`;
const needle = `${vector} @@ plainto_tsquery('simple', 'aurora')`;
const seed = async () => {
  assert.equal(await User.count(), 0);
  // Recreate the Phase 3 index inventory for the control and full-text experiment.
  if (variant !== 'trigram') {
    await sequelize.query('DROP INDEX articles_title_trgm_idx, articles_content_text_trgm_idx');
  }
  for (let i = 1; i <= 4; i++) {
    const { id: userId } = await User.create({ username: `reader${i}` });
    const { id: categoryId } = await Category.create({ userId, name: 'News' });
    for (const feedName of ['Daily', 'Weekly']) {
      await Feed.create({ userId, categoryId, feedName, url: `https://reader${i}.test/${feedName}` });
    }
  }
  await sequelize.query(`INSERT INTO articles
    ("userId","feedId","externalIdType","externalId",title,"contentText",status,"savedInd","publishedAt","createdAt","updatedAt")
    SELECT u, 2*u-1+(i%10=0)::int, 'guid', 'item-'||i,
      CASE WHEN i%157=0 THEN 'Aurora report ' ELSE 'Daily news ' END || i,
      CASE WHEN i%113=0 THEN 'Preaurora light ' WHEN i%97=0 THEN 'Aurora light ' ELSE 'Science ' END ||
      repeat('research energy technology travel health market policy climate culture news ' || md5(i::text) || ' ',
             CASE WHEN i%8=0 THEN 80 ELSE 5 END),
      CASE WHEN i%50=1 THEN 'unread' ELSE 'read' END, (i%100=3)::int,
      now() - (i/2)*interval '1 minute', now(), now()
    FROM generate_series(1,4) u CROSS JOIN generate_series(1,${Number(size)/4}) i`);
  await sequelize.query(`INSERT INTO processing_jobs
    (id,type,"userId","dedupeKey",payload,"availableAt","createdAt","updatedAt")
    SELECT gen_random_uuid(),'article_enrichment',1,'job-'||i,'{}',now(),now(),now()
    FROM generate_series(1,1000) i`);
  if (variant === 'fulltext') {
    await sequelize.query(`CREATE INDEX bench_fts ON articles USING gin (${vector})`);
  }
  // Flush pending GIN entries before measuring the read workload.
  await sequelize.query('VACUUM ANALYZE articles');
  await sequelize.query('ANALYZE processing_jobs');
};

const search = options => async () => {
  const result = await searchArticles({ userId: 1, status: '%', ...options });
  return result.page?.itemIds ?? result.itemIds ?? result.articleCount;
};

const measure = async (name, run) => {
  const statements = [];
  sequelize.options.logging = line => statements.push(line.replace(/^Executing \([^)]+\): /, ''));
  const result = await run();
  sequelize.options.logging = false;
  assert.ok(Array.isArray(result) ? result.length : result > 0, name);
  const plans = [];
  for (const sql of statements.filter(s => /^SELECT /i.test(s))) {
    const [plan] = await query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);
    plans.push(plan['QUERY PLAN'][0].Plan);
  }
  const metrics = {};
  for (const mode of ['cold', 'warm']) {
    const times = [];
    for (let i = 0; i < 20; i++) {
      if (mode === 'cold') {
        await admin.query('CHECKPOINT');
        await admin.query('SELECT pg_buffercache_evict_all()');
      }
      const start = performance.now();
      await run();
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    metrics[mode] = { p50: times[9], p95: times[18], perSecond: 20000 / times.reduce((a, b) => a + b) };
  }
  emit({ name, queries: statements.length, ...metrics,
    matches: Array.isArray(result) ? result.length : result,
    digest: createHash('sha256').update(JSON.stringify(result)).digest('hex'),
    blocks: plans.reduce((sum, p) => sum + p['Shared Hit Blocks'] + p['Shared Read Blocks'], 0), plans });
};

try {
  await admin.connect();
  await admin.query('CREATE EXTENSION pg_buffercache');
  await seed();
  emit({ cpu: os.cpus()[0].model, cores: os.availableParallelism(), memory: os.totalmem(),
    settings: await query(`SELECT name, setting, unit FROM pg_settings WHERE name IN
      ('server_version','shared_buffers','work_mem','random_page_cost','max_parallel_workers_per_gather','effective_cache_size')`),
    distribution: await query(`SELECT "userId","feedId",count(*),count(*) FILTER(WHERE status='unread') unread,
      avg(length("contentText")) FROM articles GROUP BY 1,2 ORDER BY 1,2`),
    indexes: await query(`SELECT pg_indexes_size('articles') bytes`) });
  const page = { userId: 1, status: '%', pagination: { pageSize: 25 } };
  const cursor = (await searchArticles(page)).page.nextCursor;
  assert.ok(cursor);
  await measure('list', search({ status: 'unread' }));
  await measure('count', search({ countOnly: true, status: 'unread' }));
  await measure('firstUnread', search({ status: 'unread', pagination: { pageSize: 25 } }));
  await measure('firstSaved', search({ search: 'saved:true', pagination: { pageSize: 25 } }));
  await measure('firstKeyword', search({ search: 'aurora', pagination: { pageSize: 25 } }));
  await measure('page', search({ pagination: { pageSize: 25, cursor } }));
  await measure('keyword', search({ search: 'aurora' }));
  await measure('phrase', search({ search: '"aurora light"' }));
  await measure('short', search({ search: 'AI' }));
  await measure('title', search({ search: 'title:aurora' }));
  await measure('folder', search({ smartFolderSearch: true, countOnly: true, search: 'aurora' }));
  await measure('recommended', search({ status: 'unread', sort: 'recommended' }));
  const targetId = Number(size) / 4 - 1;
  await measure('identity', async () => {
    const result = await updateArticle({ userId: 1, id: 1 }, {
      externalIdType: 'guid', externalId: `item-${targetId}`
    });
    assert.equal(result.article.id, targetId);
    return [result.article.id];
  });
  await measure('claim', async () => (await claimProcessingJobs({ limit: 1 })).map(job => job.status));
  if (variant === 'fulltext') {
    await measure('lexeme', async () => (await query(`SELECT id FROM articles WHERE "userId"=1 AND ${needle}
      ORDER BY "publishedAt" DESC, id DESC LIMIT 500`)).map(row => row.id));
  }
  await measure('insert10', async () => (await Article.bulkCreate(Array.from({ length: 10 }, (_, i) => ({
    userId: 1, feedId: 1, title: 'Market news ' + i, contentText: 'energy economy culture '.repeat(60),
    publishedAt: new Date()
  })), { returning: false })).length);
} finally {
  await admin.end();
  await sequelize.close();
}
