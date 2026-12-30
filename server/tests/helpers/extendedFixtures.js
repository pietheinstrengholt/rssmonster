import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export async function benchmarkUserId(client, username) {
  if (!username?.trim()) throw new Error('Set BENCHMARK_USERNAME to the RSSMonster account to export');
  const { rows } = await client.query('SELECT id FROM users WHERE username = $1', [username]);
  if (rows.length !== 1) throw new Error('Expected exactly one RSSMonster account matching BENCHMARK_USERNAME');
  return rows[0].id;
}

export const selectionVersion = 2;
export function datasetDirectory(name) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(name ?? '')) throw new Error('Supply a local dataset name');
  return new URL('../.semantic-regression/datasets/' + name + '/', import.meta.url);
}

// Keep the first continuation inside the Event candidate cache, then test later coverage and inactivity.
const start = Date.parse('2026-09-13T00:00Z');
export const windows = [{ end: new Date(start) }];
for (const [index, hours] of [60, 42, 78, 60, 60, 60, 60, 72, 72, 72].entries()) {
  const from = index === 7 ? Date.parse('2026-12-17T00:00Z') : +windows[index].end;
  windows.push({ start: new Date(from), end: new Date(from + hours * 3600000) });
}

export async function openDataset(name, version = selectionVersion) {
  const directory = datasetDirectory(name);
  const manifest = JSON.parse(await readFile(new URL('manifest.json', directory)));
  if (manifest.version !== version) throw new Error('Incompatible historical selection');
  const load = async file => {
    const data = await readFile(new URL(file, directory));
    if (createHash('sha256').update(data).digest('hex') !== manifest.files[file]) throw new Error('Fixture mismatch ' + file);
    return JSON.parse(data);
  };
  return { manifest, load };
}

const clocks = {
  savedInd: 'savedAt', negativeInd: 'negativeFeedbackAt', positiveInd: 'positiveFeedbackAt',
  attentionBucket: 'lastMeaningfulReadAt', openedOriginalCount: 'lastOpenedOriginalAt'
};

export function availableBehavior(outcome, cutoff) {
  const values = {};
  for (const [field, clock] of Object.entries(clocks)) {
    if (outcome[field] && Date.parse(outcome[clock]) <= cutoff) {
      values[field] = outcome[field];
      values[clock] = outcome[clock];
    }
  }
  return values;
}

// Controlled feedback is revealed only after ranking. Retain the original arrival order within each family.
export function distributeControls(articles) {
  const batches = windows.map(() => []);
  const background = [];
  for (const a of articles) {
    const { scenario, group, role, batch } = a.regression;
    let index;
    if (scenario?.startsWith('continuity-')) index = group === 'later' ? 4 : batch === 1 ? 1 : 2;
    else if (role === 'training') {
      if (scenario.startsWith('emerging-')) index = 5;
      else if (a.negativeInd) index = 6;
      else if (scenario === 'capacity-and-intent') index = 7;
      else index = 3;
    } else if (role === 'held-out') index = 9;
    else if (a.regression.originFixture === 'semantic-regression-expansion') index = 7;
    else if (a.regression.feedbackAfterScoring) index = 8;
    if (index) batches[index].push(a);
    else background.push(a);
  }
  for (const batch of batches.slice(1)) {
    if (batch.length > 200) throw new Error('Controlled batch overflow');
    batch.push(...background.splice(0, 200 - batch.length));
  }
  if (background.length || batches[10].length !== 200) throw new Error('Expected 2,000 controlled Articles');
  return batches;
}

export function controlInput(article, vector, { start, end }, position) {
  const { sourceId, title, description, contentOriginal, contentText, language, feedId, regression } = article;
  const feedback = regression.feedbackAfterScoring ?? article;
  const outcome = {};
  for (const [field, clock] of Object.entries(clocks)) {
    if (feedback[field]) {
      outcome[field] = feedback[field];
      outcome[clock] = end.toISOString();
    }
  }
  // Space competition across the window instead of always giving controlled probes the newest slots.
  const continuity = regression.scenario?.startsWith('continuity-') && regression.group === 'current';
  const offset = continuity ? (position + 1) * 60000 : (position + 1) * (end - start) / 201;
  const publishedAt = new Date(continuity && regression.batch === 1 ? +end - offset : +start + offset);
  return { fields: { sourceId, title, description, contentOriginal, contentText, language, feed: 'fixture-' + feedId,
    articleVector: vector.articleVector, embedding_model: vector.embeddingModel, publishedAt, createdAt: publishedAt },
  outcome };
}
