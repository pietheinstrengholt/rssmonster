import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

// Only use explicit occurrence expectations. Temporal cases use different clocks in the consolidated batches.
export function occurrenceCases(batches) {
  const { longitudinalScenarios, expansionScenarios } = batches[1];
  const cases = [];
  for (const { id, expect, baseline, follow, later, groups, members } of longitudinalScenarios) {
    if (expect.includes('same-event-followup')) cases.push({ id, groups: [[...baseline, ...follow], later] });
    if (expect.includes('same-event-within-group')) cases.push({ id, groups });
    if (expect.includes('same-event')) cases.push({ id, groups: [members] });
  }
  const expansion = batches.flatMap(batch => batch.articles)
    .filter(a => a.regression.originFixture === 'semantic-regression-expansion');
  for (const { id, kind, category } of expansionScenarios) {
    if (!['event', 'multilingual'].includes(kind) || category === 'temporal') continue;
    const rows = expansion.filter(a => a.regression.scenario === id);
    const groups = Object.values(Object.groupBy(rows, a => a.regression.eventGroup));
    cases.push({ id, groups: groups.map(group => group.map(a => a.sourceId)) });
  }
  return cases;
}

const percent = (n, total) => total ? 100 * n / total : null;
const numeric = data => Object.fromEntries(Object.entries(data).filter(([, value]) => Number.isFinite(value)));

export function benchmarkSnapshot(phase, cases) {
  const { rows, islandPersistence, metrics: { phase: name, ...metrics } } = phase;
  const bySource = new Map(rows.map(row => [row.sourceId, row]));
  const errors = [];
  let joins = 0, missed = 0, falseJoins = 0, separate = 0;
  for (const { id, groups } of cases) {
    const members = groups.flatMap((group, index) => group.map(sourceId => ({ sourceId, index })));
    for (const [i, a] of members.entries()) {
      if (!bySource.has(a.sourceId)) {
        if (name === 'BATCH002') throw new Error('Missing fixture Article ' + a.sourceId);
        continue;
      }
      for (const b of members.slice(i + 1)) {
        if (!bySource.has(b.sourceId)) continue;
        const event = bySource.get(a.sourceId).eventId;
        const same = event != null && event === bySource.get(b.sourceId).eventId;
        const expected = a.index === b.index;
        if (same !== expected) errors.push({ scenario: id, sources: [a.sourceId, b.sourceId], expectedSame: expected });
        if (expected && same) joins++;
        else if (expected) missed++;
        else if (same) falseJoins++;
        else separate++;
      }
    }
  }

  // Event and Island IDs belong to one run. Compare sorted sets of fixture Article IDs.
  const groups = Map.groupBy(rows.filter(r => r.eventId != null), r => r.eventId);
  const eventMembers = new Map([...groups].map(([id, members]) => [id, members.map(r => r.sourceId).sort()]));
  const articles = rows.map(({ sourceId, title, eventId, recommended, interestScore, semanticAffinityScore, corroboration }) =>
    ({ sourceId, title, members: eventMembers.get(eventId) ?? [], recommended, interestScore, semanticAffinityScore, corroboration }))
    .sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  const sources = new Map(rows.map(r => [r.id, r.sourceId]));
  const islands = phase.islands.islands.map(({ islandId: _id, supportIds, ...details }) =>
    ({ ...details, support: supportIds.map(id => sources.get(id)).sort() }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.support.join().localeCompare(b.support.join()));

  return { name, errors, articles, islands, metrics: {
    ...metrics, ...numeric(phase), ...numeric(islandPersistence),
    'Correct joins': joins, 'False joins': falseJoins, 'Missed joins': missed, 'Correct separations': separate,
    'Event pair precision (%)': percent(joins, joins + falseJoins),
    'Event pair recall (%)': percent(joins, joins + missed)
  } };
}

function pairWins(rows, higher, lower) {
  const high = rows.filter(p => p.expected === higher);
  const low = rows.filter(p => p.expected === lower);
  let wins = 0;
  for (const a of high) {
    for (const b of low) wins += a.recommended > b.recommended ? 1 : a.recommended === b.recommended ? 0.5 : 0;
  }
  return percent(wins, high.length * low.length);
}

const count = (rows, predicate) => rows.filter(predicate).length;
const summarize = rows => ({
  total: rows.length, explicit: count(rows, p => p.correct !== null), correct: count(rows, p => p.correct),
  positive: count(rows, p => p.interestScore > 0), neutral: count(rows, p => p.interestScore === 0),
  negative: count(rows, p => p.interestScore < 0)
});

export function benchmarkProbes(heldOut) {
  const probes = heldOut.map(({ sourceId, title, scenario, expected = 'unlabelled', interestScore, recommended, rank, neutralRank, diagnostics }) => {
    if (!Number.isFinite(interestScore) || !Number.isFinite(recommended)) throw new Error('Invalid probe ' + sourceId);
    const sign = { positive: 1, neutral: 0, negative: -1 }[expected];
    return { sourceId, title, scenario, expected, interestScore, recommended, rank, neutralRank,
      affinity: diagnostics?.semanticAffinityScore, paths: diagnostics?.paths.map(p => p.matchType),
      correct: sign == null ? null : Math.sign(interestScore) === sign };
  }).sort((a, b) => b.recommended - a.recommended || a.sourceId.localeCompare(b.sourceId));
  const grouped = key => Object.fromEntries(Object.entries(Object.groupBy(probes, p => p[key]))
    .sort(([a], [b]) => a.localeCompare(b)).map(([id, rows]) => [id, summarize(rows)]));
  const { total, explicit, correct } = summarize(probes);
  const positive = probes.filter(p => p.expected === 'positive');
  const placements = {};
  for (const k of [10, 20, 50]) {
    placements['Positive probes in top ' + k] = count(positive, p => p.rank <= k);
    placements['Without personalization in top ' + k] = count(positive, p => p.neutralRank <= k);
  }
  return { probes, scenarios: grouped('scenario'), expectations: grouped('expected'), metrics: {
    'Pre-feedback probes': total, 'Explicit signs': explicit, 'Correct signs': correct,
    'Correct signs (%)': percent(correct, explicit), ...placements,
    'Positive over neutral (%)': pairWins(probes, 'positive', 'neutral'),
    'Neutral over negative (%)': pairWins(probes, 'neutral', 'negative'),
    'Positive over negative (%)': pairWins(probes, 'positive', 'negative')
  } };
}

export function buildBenchmark(trace, batches, metadata) {
  const digest = createHash('sha256').update(JSON.stringify(batches)).digest('hex');
  if (digest !== trace.fixtureDigest) throw new Error('Fixtures changed during the trace');
  const cases = occurrenceCases(batches);
  if (trace.phases.length !== 2 || trace.heldOut.length !== 160) throw new Error('Incomplete semantic trace');
  const held = benchmarkProbes(trace.heldOut);
  held.metrics['Unread arrivals ranked'] = trace.ranking.recommended.length;
  return { ...metadata, affinity: trace.affinity, ranking: trace.ranking, inputs: { version: 2, fixtureDigest: trace.fixtureDigest, ...trace.inputs },
    settings: trace.settings, totalMilliseconds: trace.totalMilliseconds,
    phases: trace.phases.map(phase => benchmarkSnapshot(phase, cases)),
    held };
}

function changedArticles(before, after) {
  const rows = new Map(after.map(row => [row.sourceId, row]));
  if (rows.size !== before.length || rows.size !== after.length) throw new Error('Incompatible Article counts');
  return before.flatMap(row => {
    const next = rows.get(row.sourceId);
    if (!next) throw new Error('Incompatible Article ' + row.sourceId);
    return isDeepStrictEqual(row, next) ? [] : [{ sourceId: row.sourceId, before: row, after: next }];
  });
}

function differences(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].map(metric => {
    const a = before[metric], b = after[metric];
    return { metric, before: a, after: b, delta: a == null || b == null ? null : b - a };
  });
}

function added(items, previous) {
  const known = new Set(previous.map(item => JSON.stringify(item)));
  return items.filter(item => !known.has(JSON.stringify(item)));
}

export function compareBenchmarks(before, after) {
  if (!isDeepStrictEqual(before.inputs, after.inputs) || before.phases.length !== after.phases.length) {
    throw new Error('Incompatible benchmark inputs. Check version, fixtures, clocks, model and vector hashes.');
  }
  const settingsChanged = !isDeepStrictEqual(before.settings, after.settings);
  const checksChanged = !isDeepStrictEqual(before.checks, after.checks);
  const snapshots = run => run.initial ? [run.initial, ...run.phases] : run.phases;
  const candidate = snapshots(after);
  if (candidate.length !== snapshots(before).length) throw new Error('Incompatible initial snapshots');
  const phases = snapshots(before).map((phase, index) => {
    const next = candidate[index];
    if (phase.name !== next.name) throw new Error('Incompatible phases');
    return { name: phase.name, metrics: differences(phase.metrics, next.metrics),
      changes: changedArticles(phase.articles, next.articles),
      newErrors: added(next.errors, phase.errors), resolved: added(phase.errors, next.errors),
      previousIslands: added(phase.islands, next.islands), currentIslands: added(next.islands, phase.islands) };
  });
  const held = { metrics: differences(before.held.metrics, after.held.metrics),
    changes: changedArticles(before.held.probes, after.held.probes) };
  const rankingChanged = !isDeepStrictEqual(before.ranking, after.ranking);
  const affinityChanged = before.affinity && after.affinity ? !isDeepStrictEqual(before.affinity, after.affinity) : null;
  const reproducible = !affinityChanged && !checksChanged && !rankingChanged && !settingsChanged && !held.changes.length && phases.every(p =>
    !p.previousIslands.length && !p.currentIslands.length && !p.newErrors.length && !p.resolved.length && !p.changes.length &&
    p.metrics.every(m => m.metric === 'milliseconds' || m.before === m.after));
  return { baseline: before.name, candidate: after.name, settingsChanged, checksChanged, rankingChanged, affinityChanged, reproducible, phases, held };
}
