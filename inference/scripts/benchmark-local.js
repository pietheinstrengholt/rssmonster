import assert from 'node:assert/strict';
import { env } from '@huggingface/transformers';
import { createQwenEmbeddingProvider } from '../src/embeddings/providers/qwenEmbeddingProvider.js';
import { createQwenGenerationProvider } from '../src/generation/providers/qwenGenerationProvider.js';
import { createModernBertArticleScoringProvider } from '../src/classifications/providers/modernBertArticleScoringProvider.js';

// One cached model per fresh process. Never download weights or persist generated content.
env.allowRemoteModels = false;
const [capability, threads] = process.argv.slice(2);
const environment = { ...process.env, INFERENCE_CPU_THREADS: threads === 'auto' ? '' : threads };
const text = 'The regional railway will add six electric trains in September. The new schedule adds two evening departures on weekdays.';
const createProvider = {
  embedding: createQwenEmbeddingProvider,
  generation: createQwenGenerationProvider,
  scoring: createModernBertArticleScoringProvider
}[capability];
const provider = createProvider({ environment });
const invoke = {
  embedding: () => provider.embed([text]),
  generation: () => provider.generate({ systemPrompt: 'Summarize in one short sentence.', prompt: text, maxNewTokens: 32 }),
  scoring: () => provider.score({ text, title: 'Rail timetable changes', feedName: 'Local news' })
}[capability];

const started = performance.now();
await provider.initialize();
const loadMs = Math.round(performance.now() - started);
const warm = await invoke();
assert.ok(capability === 'generation' ? warm.trim().length : Object.keys(warm).length);
const cpu = process.cpuUsage();
const start = performance.now();
const samples = [];
for (let i = 0; i < 3; i++) {
  const before = performance.now();
  const result = await invoke();
  samples.push(Math.round(performance.now() - before));
  assert.ok(JSON.stringify(result) === JSON.stringify(warm), 'Output differed from warm-up');
}
const elapsed = performance.now() - start;
const usage = process.cpuUsage(cpu);
console.log(JSON.stringify({ capability, threads, loadMs, samples,
  cpuCores: Number(((usage.user + usage.system) / (elapsed * 1000)).toFixed(2)),
  peakMiB: Math.round(process.resourceUsage().maxRSS / 1024) }));
