import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import request from 'supertest';

// Only generation is under test. Disable remote calls, tags and scoring.
Object.assign(process.env, {
  GENERATION_PROVIDER: 'local', EMBEDDING_PROVIDER: 'local',
  CLASSIFICATION_PROVIDER: 'openai-compatible', CLASSIFICATION_API_KEY: '',
  SKIP_ARTICLE_CLASSIFICATION_ANALYSIS: 'false'
});
const { createApp } = await import('../src/app.js');
const { modelExecutor } = await import('../src/modelExecutor.js');
const fixture = new URL('../../server/tests/fixtures/semantic-regression-batch001.json', import.meta.url);
const { articles, feeds } = JSON.parse(await readFile(fixture, 'utf8'));
const eligible = articles.filter(article => article.contentText?.trim().length >= 500);
const sample = eligible.filter((_, index) => index % 2 === 0).slice(0, 20);
assert.equal(sample.length, 20);
const app = createApp();
const started = performance.now();
let nonempty = 0;
let structured = 0;
let overlap = 0;
try {
  for (const { title, contentText, feedId, language } of sample) {
    const feedName = feeds.find(feed => feed.id === feedId)?.feedName;
    const response = await request(app).post('/api/classifications/article')
      .set('X-Inference-Api-Key', process.env.INFERENCE_API_KEY || '')
      .send({ title, text: contentText, language, feedName, categories: ['News'] });
    assert.equal(response.status, 200);
    const bullets = response.body.contentSummaryBullets;
    if (bullets.length) nonempty++;
    if (new Set(bullets).size < 3) continue;
    structured++;
    // A weak relevance signal. No generated text or per-Article identifiers leave the process.
    const source = (title + ' ' + contentText.slice(0, 3500)).toLowerCase();
    if (bullets.every(line => line.toLowerCase().match(/\p{L}{5,}/gu)?.some(word => source.includes(word)))) overlap++;
  }
  console.log(JSON.stringify({ articles: sample.length, nonempty, structured, overlap,
    elapsedMs: Math.round(performance.now() - started), peakMiB: Math.round(process.resourceUsage().maxRSS / 1024) }));
} finally {
  await modelExecutor.close();
}
