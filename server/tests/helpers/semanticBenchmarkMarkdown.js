const cell = value => {
  if (value == null) return '—';
  if (typeof value === 'number') return Number(value.toFixed(5));
  return String(value).replaceAll('|', '\\|').replace(/[\r\n]/g, ' ');
};
export function table(headers, rows) {
  const line = values => '| ' + values.map(cell).join(' | ') + ' |';
  return [line(headers), line(headers.map(() => '---')), ...rows.map(line), ''];
}

const groupTable = groups => table(['Group', 'Total', 'Correct', 'Explicit', 'Positive', 'Neutral', 'Negative'],
  Object.entries(groups).map(([name, g]) => [name, g.total, g.correct, g.explicit, g.positive, g.neutral, g.negative]));
const metricTable = metrics => table(['Metric', 'Baseline', 'Candidate', 'Delta'],
  metrics.map(m => [m.metric, m.before, m.after, m.delta]));
const outcome = probe => probe.correct === null ? 'Observation' : probe.correct ? 'Match' : 'Miss';

function affinityTable(affinity) {
  if (!affinity) return [];
  return ['## Affinity experiments', '',
    'Ranks are within each arrival batch. Lower mean rank favors positive probes and deep reads. Higher ranks are preferable for negative probes.', '',
    ...table(['Order', 'Target', 'Count', 'Mean rank', 'Top 10', 'Top 50'], Object.entries(affinity).flatMap(([name, groups]) =>
      Object.entries(groups).filter(([, g]) => g.count).map(([label, g]) => [name, label, g.count, g.meanRank, g.top10, g.top50])))];
}

export function renderBenchmark(report) {
  const { phases: [initial, final], held, inputs } = report;
  const titles = new Map(final.articles.map(a => [a.sourceId, a.title]));
  return [
    '# Semantic benchmark · ' + report.name, '',
    [report.created, report.commit, report.node, 'PostgreSQL ' + report.postgres].join(' · '), '',
    inputs.model + ' · ' + inputs.dimensions + ' dimensions · ' + inputs.clocks.join(' → '), '',
    'Fixture digest `' + inputs.fixtureDigest + '`', '',
    '## Held-out Articles before feedback', '',
    'Explicit signs use signed interest. Pair comparisons use raw Recommended with half credit for ties.',
    'Ranks include Feed balancing across unread Batch002 arrivals. The control zeros both personal scores. These are fixture expectations, not user engagement.', '',
    ...table(['Metric', 'Value'], Object.entries(held.metrics)),
    ...groupTable(held.expectations), ...groupTable(held.scenarios),
    ...affinityTable(report.affinity),
    '## Cumulative snapshots', '',
    'Event pairs are compared within labelled scenarios. A missed join includes expected partners left Eventless.', '',
    ...table(['Metric', 'Batch001', 'After Batch002'],
      Object.keys(final.metrics).map(key => [key, initial.metrics[key], final.metrics[key]])),
    'Processing took ' + cell(report.totalMilliseconds) + ' ms. Trace wall time was ' + cell(report.wallMilliseconds) + ' ms.', '',
    '## Final Event disagreements', '',
    'The table shows up to 25 examples. All disagreements are recorded in benchmark.json.', '',
    ...table(['Scenario', 'Expected', 'First Article', 'Second Article'], final.errors.slice(0, 25).map(error =>
      [error.scenario, error.expectedSame ? 'Join' : 'Separate', ...error.sources.map(id => titles.get(id))])),
    '## Held-out Articles in descending raw score order', '',
    ...table(['Source', 'Scenario', 'Expected', 'Outcome', 'Interest', 'Affinity', 'Recommended', 'Rank', 'Control rank', 'Article'],
      held.probes.map(p => [p.sourceId, p.scenario, p.expected, outcome(p), p.interestScore, p.affinity, p.recommended, p.rank, p.neutralRank, p.title]))
  ].join('\n');
}

export function renderComparison(result, before, after) {
  const { baseline, candidate, phases, held } = result;
  return [
    '# ' + baseline + ' → ' + candidate, '',
    result.reproducible ? 'Identical semantic results and settings.' : 'Differences detected.',
    result.rankingChanged ? 'Arrival ordering changed.' : 'Arrival ordering unchanged.',
    result.affinityChanged == null ? 'Affinity experiments unavailable for one or both runs.' :
      result.affinityChanged ? 'Experimental affinity placements changed. Inspect the affinity tables in both reports.' : 'Affinity placements unchanged.',
    result.checksChanged ? 'Lifecycle or paired checks differ. Inspect both reports.' : '',
    result.settingsChanged ? 'Semantic settings changed. Inspect settings in both benchmark.json files.' : '', '',
    ...table(['Run', 'Commit', 'Node', 'PostgreSQL', 'Processing ms', 'Wall ms'],
      [before, after].map(r => [r.name, r.commit, r.node, r.postgres, r.totalMilliseconds, r.wallMilliseconds])),
    '## Held-out Articles before feedback', '', ...metricTable(held.metrics),
    ...table(['Scenario', 'Expected', 'Before', 'After', 'Interest before', 'Interest after', 'Recommended before', 'Recommended after', 'Rank before', 'Rank after', 'Article'],
      held.changes.map(({ before: a, after: b }) =>
        [a.scenario, a.expected, outcome(a), outcome(b), a.interestScore, b.interestScore, a.recommended, b.recommended, a.rank, b.rank, a.title])),
    ...phases.flatMap(p => [
      '## ' + p.name, '',
      'New Event disagreements ' + p.newErrors.length + ' · resolved ' + p.resolved.length, '',
      ...table(['Change', 'Scenario', 'Expected', 'First source', 'Second source'],
        [...p.newErrors.map(e => ['New', e]), ...p.resolved.map(e => ['Resolved', e])]
          .map(([change, e]) => [change, e.scenario, e.expectedSame ? 'Join' : 'Separate', ...e.sources])),
      'Changed Island snapshots', '',
      ...table(['Run', 'Island', 'Support', 'Preference', 'Confidence'],
        [p.previousIslands, p.currentIslands].flatMap((list, i) => list.map(island =>
          [i ? candidate : baseline, island.label, island.support.length, island.preferenceStrength, island.islandConfidence]))),
      ...metricTable(p.metrics),
      'Changed Articles (' + p.changes.length + ' total, largest 20 absolute Recommended movements shown)', '',
      ...table(['Source', 'Event members changed', 'Interest before', 'Interest after', 'Recommended delta', 'Article'],
        p.changes.map(({ before: a, after: b }) =>
          [a.sourceId, JSON.stringify(a.members) !== JSON.stringify(b.members), a.interestScore, b.interestScore,
            a.recommended == null ? null : b.recommended - a.recommended, a.title]).sort((a, b) => Math.abs(b[4]) - Math.abs(a[4])).slice(0, 20))
    ])
  ].join('\n');
}

export function renderExtended({ name, affinity, phases, inputs, checks, held, totalMilliseconds }) {
  const keys = [...new Set(phases.flatMap(p => Object.keys(p.metrics)))];
  const totals = key => phases.reduce((n, phase) => n + (phase.metrics[key] ?? 0), 0);
  const outcomes = ['Deep reads', 'Opened originals', 'Saved', 'Positive probes'];
  return [
    '# Extended semantic benchmark · ' + name, '',
    inputs.history + ' historical saves · 10 × 1,000 arrivals · ' + cell(totalMilliseconds / 1000) + ' seconds', '',
    'Event and Island counts are cumulative. Ranking metrics concern new arrivals before feedback, without Event grouping.',
    'Real outcomes and controlled probes are separate. The control zeros interest and affinity with the same Feed balancing.', '',
    'Outcomes are deliberately oversampled. Top counts sum placements within each batch. No unobserved Article is labelled negative.', '',
    ...table(['Outcome', 'Total', 'Top 10', 'Control', 'Top 20', 'Control', 'Top 50', 'Control'],
      outcomes.map(label => [label, totals(label), ...[10, 20, 50].flatMap(k => [
        totals(label + ' in top ' + k), totals('Control ' + (label === 'Saved' ? label : label.toLowerCase()) + ' in top ' + k)
      ])])),
    ...table(['Metric', ...phases.map(p => p.name)], keys.map(key => [key, ...phases.map(p => p.metrics[key])])),
    '## Paired and lifecycle checks', '', ...table(['Check', 'Result'], Object.entries(checks)),
    ...affinityTable(affinity),
    '## Controlled held-out Articles before feedback', '', ...table(['Metric', 'Value'], Object.entries(held.metrics)),
    ...groupTable(held.expectations), ...groupTable(held.scenarios),
    ...table(['Scenario', 'Expected', 'Outcome', 'Rank', 'Control rank', 'Interest', 'Later interest', 'Article'],
      held.probes.map(p => [p.scenario, p.expected, outcome(p), p.rank, p.neutralRank, p.interestScore, p.laterInterest, p.title]))
  ].join('\n');
}
