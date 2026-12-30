import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadSemanticBatch } from '../tests/helpers/semanticBatchFixtures.js';
import { buildBenchmark, compareBenchmarks } from '../tests/helpers/semanticBenchmark.js';
import { renderBenchmark, renderComparison, renderExtended } from '../tests/helpers/semanticBenchmarkMarkdown.js';

const live = fileURLToPath(new URL('../tests/.semantic-regression/', import.meta.url));
const root = join(live, 'benchmarks');
const json = value => JSON.stringify(value, null, 2) + '\n';
const read = async file => JSON.parse(await readFile(file, 'utf8'));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

async function verifyDatabase() {
  const { DB_DATABASE: database, DB_HOSTNAME: host, DB_USERNAME: user, DB_PASSWORD: password, DB_PORT: port } = process.env;
  if (database !== 'rssmonstertest' || !['localhost', '127.0.0.1', '::1'].includes(host) || !user || !password || !port) {
    throw new Error('Supply explicit DB_DATABASE=rssmonstertest and isolated local DB_HOSTNAME, DB_PORT, DB_USERNAME and DB_PASSWORD.');
  }
  const client = new pg.Client({ database, host, user, password, port });
  await client.connect();
  try {
    const { rows: [info] } = await client.query('SELECT current_database() AS db, current_setting(\'server_version\') AS version');
    if (info.db !== database || !info.version.startsWith('18.')) throw new Error('Expected PostgreSQL 18 rssmonstertest');
    return info.version;
  } finally {
    await client.end();
  }
}

async function capture(name, dataset) {
  const ranking = command === 'rank';
  const postgres = ranking ? undefined : await verifyDatabase();
  const directory = join(root, name);
  await mkdir(root, { recursive: true });
  await mkdir(directory, { mode: 0o700 });
  const metadata = { name, postgres, node: process.version, npm: process.env.npm_config_user_agent,
    created: new Date().toISOString(), commit: git('rev-parse', 'HEAD'), workingTree: git('status', '--short'),
    diffHash: createHash('sha256').update(git('diff', 'HEAD', '--', '.')).digest('hex') };
  if (ranking) {
    const { rankHistory } = await import('./rankHistory.js');
    return rankHistory(directory, join(root, dataset), metadata);
  }
  const log = join(directory, 'trace.log');
  console.log('Running semantic trace. Log at', log);
  const fd = openSync(log, 'w');
  const start = performance.now();
  const history = command === 'history';
  const suite = command + 'Benchmark';
  const args = dataset ? ['test', '--', '--run', 'tests/semantic/' + suite + '.test.js'] : ['run', 'test:semantic-trace'];
  const env = { ...process.env };
  if (dataset) {
    const prefix = command.toUpperCase() + '_';
    env[prefix + 'DATASET'] = dataset;
    env[prefix + 'RUN'] = name;
  }
  const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args],
    { stdio: ['ignore', fd, fd], env });
  closeSync(fd);
  metadata.wallMilliseconds = performance.now() - start;
  await writeFile(join(directory, 'exit-status.txt'), String(result.status ?? result.signal) + '\n');
  if (result.status !== 0) throw result.error ?? new Error('Trace failed. See ' + log);
  if (command === 'saved') {
    const { savedMarkdown } = await import('../tests/helpers/savedBenchmark.js');
    const report = { ...metadata, ...await read(join(directory, 'saved-results.json')) };
    await writeFile(join(directory, 'benchmark.json'), json(report));
    await writeFile(join(directory, 'benchmark.md'), savedMarkdown(report));
    console.log(join(directory, 'benchmark.md'));
    return;
  }
  if (history) {
    await writeFile(join(directory, 'metadata.json'), json(metadata));
    const { rankHistory } = await import('./rankHistory.js');
    return rankHistory(directory, directory, metadata);
  }
  if (dataset) {
    const report = { ...metadata, ...await read(join(directory, 'extended-results.json')) };
    await writeFile(join(directory, 'benchmark.md'), renderExtended(report));
    await writeFile(join(directory, 'benchmark.json'), json(report));
    console.log(join(directory, 'benchmark.md'));
    return;
  }
  for (const file of ['batch-results.json', 'batch-report.md', 'batches-decisions.json', 'batches-decisions.md']) {
    await copyFile(join(live, file), join(directory, file));
  }
  const trace = await read(join(directory, 'batch-results.json'));
  const batches = await Promise.all([loadSemanticBatch(1), loadSemanticBatch(2)]);
  const report = buildBenchmark(trace, batches, metadata);
  await writeFile(join(directory, 'benchmark.md'), renderBenchmark(report));
  await writeFile(join(directory, 'benchmark.json'), json(report));
  console.log(join(directory, 'benchmark.md'));
}

async function compare(first, second) {
  const [before, after] = await Promise.all([first, second].map(name => read(join(root, name, 'benchmark.json'))));
  const path = join(root, second, 'against-' + first);
  if (before.probes || after.probes) {
    const { compareSaved, savedMarkdown } = await import('../tests/helpers/savedBenchmark.js');
    const result = compareSaved(before, after);
    await writeFile(path + '.json', json(result));
    await writeFile(path + '.md', savedMarkdown(result));
    console.log(path + '.md');
    return;
  }
  if (before.cohort || after.cohort) {
    const { compareRuns } = await import('./rankHistory.js');
    return compareRuns(before, after, path);
  }
  const result = compareBenchmarks(before, after);
  await writeFile(path + '.json', json(result));
  await writeFile(path + '.md', renderComparison(result, before, after));
  console.log(result.reproducible ? 'Identical semantic results' : 'Differences detected', path + '.md');
}

const [command, ...names] = process.argv.slice(2);
if (!['run', 'compare', 'extended', 'saved', 'history', 'rank'].includes(command) || names.length !== (command === 'run' ? 1 : 2)
  || names.some(name => !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(name))) {
  throw new Error('Use npm run benchmark:semantic -- NAME, npm run benchmark:extended -- NAME DATASET, npm run benchmark:history -- NAME DATASET, npm run benchmark:saved -- NAME DATASET, npm run benchmark:rank -- NAME HISTORY_RUN or npm run benchmark:compare -- BASELINE CANDIDATE');
}
if (command !== 'compare') await capture(...names);
else await compare(...names);
