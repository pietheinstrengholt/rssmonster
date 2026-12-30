// Export only replay inputs from one consistent, read-only snapshot of the local restore.
import pg from 'pg';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { datasetDirectory, windows, selectionVersion } from '../tests/helpers/extendedFixtures.js';

const { DB_DATABASE: database, DB_USERNAME: user, DB_PASSWORD: password, DB_HOSTNAME: host, DB_PORT: port } = process.env;
if (database !== 'rssmonster' || !['localhost', '127.0.0.1', '::1'].includes(host)) {
  throw new Error('Expected the local rssmonster restore. Run outside the isolated test environment.');
}
const directory = datasetDirectory(process.argv[2]);
const client = new pg.Client({ database, user, password, host, port,
  options: '-c default_transaction_read_only=on -c statement_timeout=60000' });
const history = process.argv[3] === '--history';
const manifest = { version: history ? 'history-1' : selectionVersion, files: {}, counts: [] };
const save = async (name, value) => {
  const data = JSON.stringify(value);
  manifest.files[name] = createHash('sha256').update(data).digest('hex');
  await writeFile(new URL(name, directory), data, { flag: 'wx', mode: 0o600 });
};

await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const { rows: owners } = await client.query("SELECT id FROM users WHERE username = 'piethein'");
  if (owners.length !== 1) throw new Error('Expected one piethein account');
  await mkdir(new URL('../', directory), { recursive: true, mode: 0o700 });
  await mkdir(directory, { mode: 0o700 });
  const fields = `SELECT a.id, a."feedId", a.title, a.description, a."contentText", a.language,
        a."publishedAt", a."createdAt", a."qualityScore", a."advertisementScore", a."toneScore",
        a."articleVector", a.embedding_model, c."clusteringBehavior",
        a."firstSeen", a."savedAt", a."savedInd", a."positiveInd", a."positiveFeedbackAt",
        a."negativeInd", a."negativeFeedbackAt", a."attentionBucket", a."lastMeaningfulReadAt",
        a."openedOriginalCount", a."lastOpenedOriginalAt"`;
  if (history) {
    const { rows: [counts] } = await client.query(`SELECT count(*)::int AS retained,
      count(*) FILTER (WHERE NOT "filteredInd" AND "duplicateOfArticleId" IS NULL AND status <> 'duplicate')::int AS eligible
      FROM articles WHERE "userId"=$1`, [owners[0].id]);
    manifest.population = counts;
    await client.query(`DECLARE arrivals CURSOR FOR ${fields}, a."hotInd", rules."ruleAt"
      FROM articles a
      JOIN feeds f ON f.id=a."feedId" AND f."userId"=$1
      JOIN categories c ON c.id=f."categoryId" AND c."userId"=$1
      LEFT JOIN (SELECT "articleId", min("createdAt") AS "ruleAt" FROM tags
        WHERE "userId"=$1 AND "tagType"='rule' GROUP BY "articleId") rules ON rules."articleId"=a.id
      WHERE a."userId"=$1 AND NOT a."filteredInd" AND a."duplicateOfArticleId" IS NULL AND a.status <> 'duplicate'
      ORDER BY a."createdAt", a.id`, [owners[0].id]);
  }
  // The full-history cursor streams bounded pages. Extended fixtures keep their original sample.
  for (let index = 0; history || index < windows.length; index++) {
    const window = windows[index];
    const { rows } = history ? await client.query('FETCH 500 FROM arrivals') : await client.query(`
      WITH selected AS MATERIALIZED (
        SELECT id FROM articles WHERE "userId"=$1 AND NOT "filteredInd" AND "duplicateOfArticleId" IS NULL
          AND status <> 'duplicate' AND "createdAt" < $2
          AND ${index ? '"createdAt" >= $3' : '"savedInd"=1 AND "savedAt" < $2'}
        ORDER BY ("savedInd"=1 OR "openedOriginalCount">0 OR "attentionBucket">=3 OR "positiveInd"=1 OR "negativeInd"=1) DESC,
          md5(id::text), id LIMIT ${index ? 800 : 5000}
      )
      ${fields}
      FROM selected JOIN articles a USING (id)
      JOIN feeds f ON f.id=a."feedId" AND f."userId"=$1
      JOIN categories c ON c.id=f."categoryId" AND c."userId"=$1
      ORDER BY a."createdAt", a.id`, [owners[0].id, window.end, ...(index ? [window.start] : [])]);
    if (history && !rows.length) break;
    if (!history && (index ? rows.length !== 800 : !rows.length || rows.length === 5000)) throw new Error('Unexpected sample size at window ' + index);
    const outcomes = {};
    const articles = rows.map(({ id, feedId, firstSeen, savedAt, savedInd, positiveInd, positiveFeedbackAt, negativeInd,
      negativeFeedbackAt, attentionBucket, lastMeaningfulReadAt, openedOriginalCount, lastOpenedOriginalAt, ...fields }) => {
      const sourceId = 'db-' + id;
      outcomes[sourceId] = { ...(history && { createdAt: fields.createdAt, feedId, ruleAt: fields.ruleAt }), firstSeen, savedAt, savedInd, positiveInd, positiveFeedbackAt, negativeInd,
        negativeFeedbackAt, attentionBucket, lastMeaningfulReadAt, openedOriginalCount, lastOpenedOriginalAt };
      delete fields.ruleAt;
      return { sourceId, feed: 'db-' + feedId, ...fields };
    });
    manifest.counts.push(articles.length);
    await save(index + '.articles.json', articles);
    await save(index + '.outcomes.json', outcomes);
  }
  if (history && manifest.counts.reduce((sum, n) => sum + n, 0) !== manifest.population.eligible) throw new Error('Incomplete history');
  await client.query('COMMIT');
  await save('manifest.json', manifest);
  console.log('Frozen Article counts', manifest.population ?? manifest.counts);
} finally {
  await client.end();
}
