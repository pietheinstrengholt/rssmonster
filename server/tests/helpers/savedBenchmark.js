import { table } from './semanticBenchmarkMarkdown.js';

const day = 86400000;

// These are publication-time controls. Retention does not establish exposure.
export function savedFolds(articles) {
  const saved = articles.filter(a => a.savedInd && a.savedAt)
    .sort((a, b) => a.savedAt.localeCompare(b.savedAt) || a.sourceId.localeCompare(b.sourceId));
  const others = articles.filter(a => !a.savedInd && a.publishedAt).map(a => ({ ...a, time: Date.parse(a.publishedAt) }));
  let priorCount = 0;
  return Object.entries(Object.groupBy(saved, a => a.savedAt.slice(0, 7))).map(([month, group]) => {
    const probes = group.map(target => {
      const cutoff = Math.min(Date.parse(target.savedAt), Date.parse(target.publishedAt));
      const controls = others.filter(a => a.title !== target.title && a.time <= cutoff && a.time >= cutoff - 30 * day)
        .sort((a, b) => Number(b.feedId === target.feedId) - Number(a.feedId === target.feedId)
          || b.time - a.time || a.sourceId.localeCompare(b.sourceId)).slice(0, 19);
      return { target, controls };
    });
    const fold = { month, priorCount, probes };
    priorCount += group.length;
    return fold;
  });
}

const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const wins = (score, controls) => mean(controls.map(c => score === c.score ? 0.5 : Number(score > c.score)));

export function savedReport(inputs, cases) {
  const probes = cases.map(a => ({ ...a, winRate: a.controls.length >= 9 ? wins(a.score, a.controls) : null,
    sameFeed: wins(a.score, a.controls.filter(c => c.sameFeed)) }));
  return { inputs, groups: savedGroups(probes), probes };
}

function savedGroups(probes) {
  const tested = probes.filter(a => a.priorCount);
  const known = tested.filter(a => a.format && a.relatedFormats?.length);
  // Only older archives contain format annotations.
  const formats = tested.some(a => a.format) ? {
    Reviews: tested.filter(a => a.format === 'review'), Explainers: tested.filter(a => a.format === 'explainer'),
    Guides: tested.filter(a => a.format === 'guide'), Technical: tested.filter(a => a.format === 'technical'),
    'Same subject and format': known.filter(a => a.relatedFormats.includes(a.format)),
    'Same subject without matching format': known.filter(a => !a.relatedFormats.includes(a.format))
  } : {};
  const groups = {};
  for (const [name, group] of Object.entries({ All: tested, Returning: tested.filter(a => a.returning), ...formats,
    ...Object.groupBy(tested, a => a.month.slice(0, 4)) })) {
    const ranked = group.filter(a => a.winRate != null);
    const same = group.filter(a => a.sameFeed != null);
    groups[name] = { saves: group.length, positive: group.filter(a => a.interest > 0).length,
      affinity: mean(group.map(a => a.affinity)), ranked: ranked.length, winRate: mean(ranked.map(a => a.winRate)),
      sameFeedCount: same.length, sameFeed: mean(same.map(a => a.sameFeed)) };
  }
  return groups;
}

export function compareSaved(before, after) {
  const key = report => JSON.stringify([report.inputs, report.probes.map(a =>
    [a.id, a.month, a.priorCount, a.returning, a.controls.map(c => [c.id, c.sameFeed])])]);
  if (!before.probes || !after.probes || key(before) !== key(after)) throw new Error('Incompatible saved probes');
  const changes = after.probes.flatMap((a, i) => {
    const previous = before.probes[i].winRate;
    return a.winRate === previous ? [] : [{ title: a.title, month: a.month, previous, current: a.winRate }];
  });
  // Use one format classification for both orders, including older archives.
  const baseline = savedGroups(before.probes.map((a, i) => ({
    ...a, format: after.probes[i].format, relatedFormats: after.probes[i].relatedFormats
  })));
  return { improved: changes.filter(a => a.current > a.previous).length,
    declined: changes.filter(a => a.current < a.previous).length, changes, before: baseline, after: savedGroups(after.probes) };
}

export function savedMarkdown(report) {
  const groups = report.groups ?? report.after;
  return ['# Enduring interests', '',
    'Predict each month from earlier saves. Returning means a similar save at least a year old and none within the previous 90 days of training history.', '',
    'Win rate averages the share of retained controls outranked per probe, with half credit for ties and at least nine controls. Same-Feed uses any available same-Feed controls. These are publication comparisons, not exposures.', '',
    ...(groups.Reviews ? ['Both orders use the candidate format labels. Subject comparisons include classified probes with at least one similar earlier save. They measure available evidence before applying the one-year scoring requirement.', ''] : []),
    ...table(['Period', 'Saves', 'Positive interest', 'Mean affinity', 'Ranked', 'Win rate', 'Same-Feed probes', 'Same-Feed wins'],
      Object.entries(groups).flatMap(([name, g]) => (report.before ? [report.before[name], g] : [g]).map((v, i) =>
        [name + (report.before ? i ? ' after' : ' before' : ''), v.saves, v.positive, v.affinity, v.ranked, v.winRate, v.sameFeedCount, v.sameFeed]))),
    ...(report.changes ? [report.improved + ' improved, ' + report.declined + ' declined.', '',
      ...table(['Month', 'Article', 'Before', 'After'], report.changes.map(a => [a.month, a.title, a.previous, a.current]))] : [])
  ].join('\n');
}
