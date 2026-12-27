import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { memorySnapshot } from '../../scripts/benchmark.mjs';

const threads = process.argv[2];
Object.assign(process.env, {
  SKIP_ARTICLE_CLASSIFICATION_ANALYSIS: 'false',
  INFERENCE_CPU_THREADS: threads === 'auto' ? '' : threads,
  GENERATION_CPU_THREADS: '', MODERNBERT_CPU_THREADS: '',
  GENERATION_PROVIDER: 'local', CLASSIFICATION_PROVIDER: 'local', EMBEDDING_PROVIDER: 'local'
});
const { createApp } = await import('../src/app.js');
const { initializeConfiguredModels } = await import('../src/configuredModelStartup.js');
const { modelExecutor } = await import('../src/modelExecutor.js');
const { takeLocalInferenceMetrics } = await import('../src/queue/localInferencePriorityGate.js');

// Fixed synthetic inputs. Anchor matches check relevance, not factual correctness.
const articles = [
  ['Rail timetable changes', /train|rail|station/i, 'The regional railway will add six electric trains in September. The new schedule adds two evening departures on weekdays. The trains will stop at every station between the coast and the capital. Officials expect shorter waits for commuters after the summer holidays. Tickets will remain valid at the existing price. The operator will publish a detailed timetable in August after a public consultation. Construction crews are installing charging equipment at both terminals. A second expansion depends on passenger demand next winter.'],
  ['Bibliotheek heropent', /biblio|librar/i, 'De bibliotheek aan de Markt opent op zaterdag opnieuw de deuren. De verbouwing heeft negen maanden geduurd. De gemeente heeft het dak laten isoleren en er zijn nieuwe leesplekken voor kinderen gekomen. De toegang blijft gratis. Bezoekers kunnen op de eerste verdieping terecht voor een cursus over digitale veiligheid. De bibliotheek is voortaan ook op zondagmiddag open. Tijdens de verbouwing konden leden boeken ophalen bij het buurthuis. Dat tijdelijke afhaalpunt sluit op vrijdag. Alle geleende boeken kunnen vanaf zaterdag in het hoofdgebouw worden ingeleverd.'],
  ['Software update', /database|backup|snapshot/i, 'Version 4.2 of the database tool adds incremental backups. Administrators can restore a single table from a snapshot without stopping the server. The developers recommend testing the restore procedure before upgrading. Existing configuration files remain compatible. The release also fixes an error that prevented scheduled backups from running after a daylight saving time change. Support for version 4.1 ends in December. The command "verify" checks stored snapshots for missing files. The team plans to publish a migration guide next week.'],
  ['Water survey', /water|river|sensor/i, 'Researchers measured water temperatures along the river for twelve months. Solar sensors collected readings at fifteen locations every hour. The team observed cooler water under trees during the hottest days. The survey did not measure the effects of water quality on fish populations. Volunteers checked sensor batteries each month. The group will repeat the survey next year and share the readings with local schools. The public dataset includes coordinates and calibration notes. ' +
    Array.from({ length: 60 }, (_, i) => 'Sample ' + (i + 1) + ' was collected during the first week of the river survey.').join(' ')]
];
const app = createApp();
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const request = async (path, body) => {
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.INFERENCE_API_KEY) headers['X-Inference-Api-Key'] = process.env.INFERENCE_API_KEY;
  const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
    headers, method: body ? 'POST' : 'GET', body: JSON.stringify(body)
  });
  assert.equal(response.status, 200);
  return response.json();
};
const classify = (title, text) => request('/api/classifications/article', { title, text, categories: ['News'] });
const embed = async text => {
  const { embeddings } = await request('/api/embeddings', { texts: [text] });
  assert.equal(embeddings[0].length, 1024);
  assert.ok(embeddings[0].every(Number.isFinite));
};
let timer;
try {
  await initializeConfiguredModels({ embeddingService: app.locals.embeddingService });
  await embed('Warm up');
  await classify('Short item', articles[0][2].slice(0, 300));
  takeLocalInferenceMetrics();
  const health = [];
  let minimum = 100;
  let probe;
  const sample = async () => {
    const { total, available } = memorySnapshot();
    minimum = Math.min(minimum, available / total * 100);
    const start = performance.now();
    assert.equal((await request('/health')).status, 'ok');
    health.push(performance.now() - start);
  };
  const started = performance.now();
  const cpu = process.cpuUsage();
  let failed;
  timer = setInterval(() => {
    if (!probe) probe = sample().catch(error => { failed = error; }).finally(() => { probe = null; });
  }, 250);
  const results = [];
  for (const [title, anchor, text] of articles) {
    assert.ok(text.length >= 500);
    const [analysis] = await Promise.all([classify(title, text), sleep(250).then(() => embed(text.slice(0, 300)))]);
    const bullets = analysis.contentSummaryBullets;
    results.push({ count: bullets.length, relevant: bullets.some(line => anchor.test(line)),
      scores: [analysis.qualityScore, analysis.toneScore, analysis.advertisementScore] });
  }
  clearInterval(timer);
  await probe;
  if (failed) throw failed;
  const elapsedMs = Math.round(performance.now() - started);
  const usage = process.cpuUsage(cpu);
  health.sort((a, b) => a - b);
  assert.ok(health.length);
  const local = takeLocalInferenceMetrics();
  assert.equal(local.embedding.executions, articles.length);
  assert.equal(local.generation.executions, articles.length);
  assert.equal(local.scoring.executions, articles.length);
  const useful = results.filter(result => result.count >= 3 && result.relevant).length;
  const endMiB = Math.round(process.memoryUsage.rss() / 1024 ** 2);
  await sleep(5000);
  const idleMiB = Math.round(process.memoryUsage.rss() / 1024 ** 2);
  console.log(JSON.stringify({ threads, results, useful, elapsedMs, local, endMiB, idleMiB,
    cpuCores: +((usage.user + usage.system) / (elapsedMs * 1000)).toFixed(2),
    healthSamples: health.length, healthP95Ms: +health[Math.ceil(health.length * 0.95) - 1].toFixed(2),
    minAvailablePercent: +minimum.toFixed(2), peakMiB: Math.round(process.resourceUsage().maxRSS / 1024) }));
} finally {
  clearInterval(timer);
  server.close();
  await modelExecutor.close();
}
