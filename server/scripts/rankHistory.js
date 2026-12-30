import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, basename, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { RECOMMENDED_WEIGHTS } from '../config/recommended.js';
import { historyReport, compareHistory } from '../tests/helpers/historyBenchmark.js';
import { table } from '../tests/helpers/semanticBenchmarkMarkdown.js';

const read = async file => JSON.parse(await readFile(file, 'utf8'));
const json = value => JSON.stringify(value, null, 2) + '\n';
const columns = ['ndcg10', 'outsideNdcg10', 'outsideDeep', 'outsideRecall10', 'outsideRecall20',
  'outsideOpened', 'outsideOpenedRecall10', 'ndcg20', 'recall5', 'recall10', 'recall20', 'recall50', 'mrr', 'medianRank',
  'auc', 'sameFeedAuc', 'feeds10', 'repeats10', 'adjacentRepeats', 'repeatArticles', 'stories10', 'stories20', 'storyRecall10', 'storyRecall20', 'savedRecall10', 'openedRecall10', 'positiveRecall10', 'negativeRecall10'];
const scores = m => columns.map(k => m[k]);
const interval = m => [m.delta, m.low, m.high];

function render(report) {
  const { population: p, inputs, metrics, lift, targets, profiles } = report;
  const m = metrics.Recommended;
  const moves = targets.filter(a => a.labels.includes('deep'))
    .sort((a, b) => (a.ranks.Neutral - a.ranks.Recommended) - (b.ranks.Neutral - b.ranks.Recommended));
  return [
    '# Historical ranking · ' + report.name, '',
    report.created + ' · ' + report.commit + ' · evidence from ' + report.source, '',
    inputs.model + ' · ' + inputs.dimensions + ' dimensions · snapshot ' + inputs.digest, '',
    p.retained + ' retained · ' + p.arrivals + ' eligible arrivals · ' + p.withoutVector + ' without vectors · ' + p.events + ' Events created', '',
    profiles.length + ' daily Island profiles · ' + p.exposed + ' first exposures · ' + report.totalSessions + ' reconstructed sessions · ' + inputs.minutes + ' minute gap', '',
    report.evaluated + ' exposures in ' + m.sessions + ' sessions of at least ten · ' + m.positiveSessions + ' sessions with dated deep reads', '',
    report.exposedDeep + ' dated deep reads across all sessions. ' + p.undatedDeep + ' exposed deep reads lack a timestamp and receive no credit. Unseen Articles are outside the ranking evaluation.', '',
    ...table(['Dated outcome', 'Articles', 'Recommended top 10', 'Neutral top 10'],
      ['deep', 'saved', 'opened', 'positive', 'negative'].map(label => {
        const matches = targets.filter(a => a.labels.includes(label));
        return [label, matches.length, ...['Recommended', 'Neutral'].map(k => matches.filter(a => a.ranks[k] <= 10).length)];
      })),
    ...(report.related ? [
      '## Choosing among similar Articles', '',
      'Each deep read counts equally. Alternatives are semantically similar Articles in the session with no dated outcome.', '',
      ...table(['Deep reads', 'Pairs', 'Mean share outranked'],
        [[report.related.reads, report.related.pairs, report.related.winRate]])
    ] : []),
    '## Attention and explicit choices', '',
    'Each dated Article appears once. Saves or positive feedback take precedence over reading signals. High attention is a duration estimate, not a rating.', '',
    ...table(['Outcome', 'Articles', 'Top 10', 'Top 20'], Object.entries(report.outcomeGroups)
      .map(([name, g]) => [name, g.count, g.top10, g.top20])),
    ...(Object.keys(report.evidence).length ? [
      '## Personal evidence', '',
      'Recent wins count deep reads where recent activity provided stronger affinity than the Island alone.', '',
      ...table(['Signed interest or zero reason', 'Articles', 'Deep reads', 'Recent wins', 'Deep reads in top ten'],
        Object.entries(report.evidence).map(([reason, g]) => [reason, g.articles, g.deep, g.recentDeep, g.top10]))
    ] : []),
    '## Deep reads by raw Recommended rank', '',
    'Established means explicit or sustained Island support. Positive means signed interest above zero. Affinity top ten requires nonzero affinity. Final ranks include all selection steps.', '',
    ...table(['Score rank', 'Deep reads', 'Established', 'Positive', 'Affinity top ten', 'Final top ten', 'Final top twenty'],
      Object.entries(report.placement).map(([band, g]) => [band, g.deep, g.established, g.positive, g.affinityTop10, g.selectedTop10, g.selectedTop20])),
    '## Story coverage', '',
    'Each Event counts once per session. Articles without an Event count individually. Story recall credits any coverage of a deep read. Article recall requires the exact Article.', '',
    ...table(['Order', 'Stories in 10', 'Stories in 20', 'Story recall@10', 'Article recall@10', 'Feeds in 10', 'Consecutive repeats', 'All repeats'],
      ['Recommended', 'WithoutPromotion', 'NoBalancing', 'Neutral', 'Newest', 'TopStories'].map(name => {
        const r = metrics[name];
        return [name, r.stories10, r.stories20, r.storyRecall10, r.recall10, r.feeds10, r.adjacentRepeats, r.repeatArticles];
      })),
    '## Discovery outside the two dominant Feeds', '',
    'The other Feeds account for ' + m.outsideDeep + ' deep reads and ' + m.outsideOpened + ' original opens. Ranks include all competitors.', '',
    ...table(['UTC month', 'Deep reads', 'NDCG@10', 'Recall@10', 'Recall@20', 'Original opens', 'Open recall@10'],
      Object.entries(report.monthly).map(([month, { Recommended: r }]) => [month, r.outsideDeep, r.outsideNdcg10,
        r.outsideRecall10, r.outsideRecall20, r.outsideOpened, r.outsideOpenedRecall10])),
    '## Strategies by deep-read NDCG@10', '',
    'The final three columns show Recommended minus the row strategy with a paired 95% UTC-day bootstrap interval.', '',
    ...table(['Strategy', ...columns, 'Difference', 'Low', 'High'], Object.entries(metrics)
      .sort(([, a], [, b]) => b.ndcg10 - a.ndcg10).map(([name, row]) => [name, ...scores(row), ...interval(lift[name])])),
    '## Affinity experiments against Recommended', '',
    'Movement across the top-ten boundary. Zero interest means no signed score. Monthly NDCG@10 changes below show each variant minus Recommended.', '',
    ...table(['Variant', 'Entered', 'Left', 'Left with zero interest', 'Deep reads gained', 'Deep reads lost'],
      Object.entries(report.affinity).map(([name, a]) => [name, a.entered, a.left, a.unmatchedLeft, a.deepEntered, a.deepLeft])),
    ...table(['UTC month', ...Object.keys(report.affinity)], Object.entries(report.monthly)
      .filter(([, group]) => group.Recommended.ndcg10 != null)
      .map(([month, group]) => [month, ...Object.keys(report.affinity).map(k => group[k].ndcg10 - group.Recommended.ndcg10)])),
    '## Concentration of top-ten deep reads', '',
    ...(Object.keys(report.supportGroups).length ? [
      'The strongest positive Island before the time adjustment determines each group. Explicit feedback takes precedence.', '',
      ...table(['Affinity support', 'Deep reads', 'Recommended top 10'], Object.entries(report.supportGroups)
        .map(([group, g]) => [group, g.deep, g.top10]))
    ] : []),
    'The first group contains the two Feeds with the most dated deep reads in evaluated sessions. These groups are used only for evaluation.', '',
    ...table(['Feeds', 'Deep reads', 'Recommended', ...Object.keys(report.affinity)], Object.entries(report.feedGroups)
      .map(([group, g]) => [group, g.deep, g.top10.Recommended, ...Object.keys(report.affinity).map(k => g.top10[k])])),
    '## Sessions with at least 50 candidates', '',
    ...table(['Strategy', 'Sessions', 'Deep reads', ...columns], Object.entries(report.competitive)
      .map(([name, row]) => [name, row.sessions, row.deep, ...scores(row)])),
    '## UTC months', '',
    ...table(['Month', 'Sessions', 'Deep reads', 'Recommended', 'Neutral', 'Newest', 'Top Stories', 'Feed prior'],
      Object.entries(report.monthly).map(([month, group]) => [month, group.Recommended.sessions, group.Recommended.deep,
        ...['Recommended', 'Neutral', 'Newest', 'TopStories', 'FeedPrior'].map(k => group[k].ndcg10)])),
    '## Largest deep-read rank changes against Neutral', '',
    ...table(['Session', 'Article', 'Neutral', 'Recommended'], [...new Set([...moves.slice(0, 10), ...moves.slice(-10)])]
      .map(a => [a.at, a.title, a.ranks.Neutral, a.ranks.Recommended])),
    'This retrospective comparison is conditional on recorded exposure. It cannot establish causal lift or recover the original unread pool.', ''
  ].join('\n');
}

async function leaderboard(directory, report) {
  const root = dirname(directory);
  const runs = [];
  for (const name of await readdir(root)) {
    try {
      const row = await read(join(root, name, 'history-summary.json'));
      if (row.key === report.key) runs.push(row);
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    }
  }
  const headline = ['ndcg10', 'recall10', 'outsideNdcg10', 'outsideRecall10', 'openedRecall10', 'outsideOpenedRecall10',
    'savedRecall10', 'feeds10', 'repeats10', 'adjacentRepeats', 'storyRecall10'];
  const lines = ['# Historical experiments by deep-read NDCG@10', '', 'Compatible exposures and inputs · ' + report.key, '',
    'Check discovery, original opens and repeated Events alongside overall placement. Dashes indicate missing measurements.', '',
    ...table(['Run', 'Evidence', 'Commit', ...headline], runs.sort((a, b) => b.metrics.ndcg10 - a.metrics.ndcg10)
      .map(r => [r.name, r.source, r.commit.slice(0, 10), ...headline.map(k => r.metrics[k])]))];
  const file = join(root, 'history-' + report.key + '.md');
  await writeFile(file, lines.join('\n'), { mode: 0o600 });
  console.log(file);
}

export async function rankHistory(directory, source, metadata) {
  const start = performance.now();
  const data = await readFile(join(source, 'features.json'));
  const digest = createHash('sha256').update(data).digest('hex');
  if (source !== directory && (await read(join(source, 'history-summary.json'))).features !== digest) {
    throw new Error('Changed historical evidence');
  }
  const replay = JSON.parse(data);
  const report = { ...metadata, source: basename(source), features: digest, settings: { ...replay.settings, RECOMMENDED_WEIGHTS },
    ...historyReport(replay) };
  report.rankingMilliseconds = performance.now() - start;
  const key = createHash('sha256').update(JSON.stringify([report.inputs, report.cohort])).digest('hex').slice(0, 16);
  const summary = { key, name: report.name, source: report.source, features: digest, commit: report.commit, metrics: report.metrics.Recommended };
  await writeFile(join(directory, 'benchmark.md'), render(report));
  await writeFile(join(directory, 'benchmark.json'), json(report));
  await writeFile(join(directory, 'history-summary.json'), json(summary));
  console.log(join(directory, 'benchmark.md'), Math.round(report.rankingMilliseconds) + ' ms');
  await leaderboard(directory, summary);
}

export async function compareRuns(before, after, path) {
  const result = compareHistory(before, after);
  const a = before.metrics.Recommended, b = after.metrics.Recommended;
  const lines = ['# ' + after.name + ' against ' + before.name, '',
    ...(result.latest ? [
      '## Latest evaluated session', '',
      result.latest.at + ' · ' + result.latest.size + ' candidates', '',
      ...table(['Rank', before.name, after.name, 'Previous rank'], result.latest.rows.map((r, i) =>
        [i + 1, r.before, r.after, r.previousRank]))
    ] : []),
    ...(Object.keys(after.supportGroups ?? {}).length ? ['Both orders use the candidate run’s interest groups.', ''] : []),
    ...(Object.keys(result.outcomeGroups).length ? [
      'Each Article is counted once below using the same dated outcomes for both rankings. Duration is a reading signal, not explicit feedback.', '',
      ...table(['Outcome', 'Articles', 'Before @10', 'After @10', 'Entered', 'Left', 'Before @20', 'After @20'],
        Object.entries(result.outcomeGroups).map(([name, g]) =>
          [name, g.count, g.top10.before, g.top10.after, g.top10.entered, g.top10.left, g.top20.before, g.top20.after]))
    ] : []),
    ...table(['Top-ten outcomes', 'Before', 'After', 'Entered', 'Left'], Object.entries(result.top10)
      .map(([label, m]) => [label, m.before, m.after, m.entered, m.left])),
    ...(result.related ? [
      'Both orders use the same related alternatives from the candidate replay.', '',
      ...table(['Deep reads', 'Related pairs', 'Share outranked before', 'After', 'Improved', 'Declined'],
        [[result.related.reads, result.related.pairs, result.related.before, result.related.after,
          result.related.improved, result.related.declined]])
    ] : []),
    ...(result.established ? table(['Deep reads with explicit or sustained support', 'Before', 'After', 'Entered', 'Left'],
      Object.entries(result.established).map(([limit, m]) => ['Top ' + limit, m.before, m.after, m.entered, m.left])) : []),
    ...table(['Deep reads', 'Days', 'NDCG@10 change', '95% low', '95% high'], [
      ['All Feeds', result.ndcg10.days, ...interval(result.ndcg10)],
      ...(result.outsideNdcg10 ? [['Outside dominant Feeds', result.outsideNdcg10.days, ...interval(result.outsideNdcg10)]] : [])
    ]),
    result.outsideNdcg10 ? '' : 'Rerank older evidence to enable paired discovery comparisons.',
    ...table(['Metric', 'Before', 'After', 'Change'], columns.map(k =>
      [k, a[k], b[k], a[k] == null || b[k] == null ? null : b[k] - a[k]])),
    ...table(['UTC month', 'Before NDCG@10', 'After NDCG@10'], Object.entries(after.monthly).map(([month, group]) =>
      [month, before.monthly[month].Recommended.ndcg10, group.Recommended.ndcg10])),
    result.changedSessions + ' session orders changed. ' + result.changes.length + ' outcome Articles changed rank.', '',
    ...table(['Article', 'Outcomes', 'Before', 'After'], result.changes.slice(0, 30).map(a => [a.title, a.labels, a.from, a.to]))];
  await writeFile(path + '.json', json(result));
  await writeFile(path + '.md', lines.join('\n'));
  console.log(path + '.md');
}
