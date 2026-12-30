import { affinityVariants } from './affinityBenchmark.js';
import { createHash } from 'node:crypto';
import { balanceRecommendedFeeds, sortArticles } from '../../services/articleSearch/articleSort.service.js';
import { computeRecommended } from '../../services/recommendations/recommendedScore.js';
import { computeArticleFreshness } from '../../services/articles/articleFreshness.js';

export function historySessions(outcomes, minutes = 30) {
  const sessions = [];
  let previous;
  const seen = Object.entries(outcomes).filter(([, o]) => o.firstSeen)
    .sort(([, a], [, b]) => a.firstSeen.localeCompare(b.firstSeen));
  for (const [id, o] of seen) {
    if (o.createdAt > o.firstSeen) throw new Error('Exposure before arrival');
    if (!previous || Date.parse(o.firstSeen) - Date.parse(previous) > minutes * 60000 || o.createdAt > sessions.at(-1).at) {
      sessions.push({ at: o.firstSeen, ids: [] });
    }
    sessions.at(-1).ids.push(id);
    previous = o.firstSeen;
  }
  return sessions;
}

export function labelsFor(o) {
  const labels = [];
  if (o.attentionBucket >= 3 && o.lastMeaningfulReadAt >= o.firstSeen) labels.push('deep');
  if (o.savedInd && o.savedAt >= o.firstSeen) labels.push('saved');
  if (o.openedOriginalCount && o.lastOpenedOriginalAt >= o.firstSeen) labels.push('opened');
  if (o.positiveInd && o.positiveFeedbackAt >= o.firstSeen) labels.push('positive');
  if (o.negativeInd && o.negativeFeedbackAt >= o.firstSeen) labels.push('negative');
  return labels;
}

const newest = (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || b.id - a.id;
const by = score => rows => rows.toSorted((a, b) => score(b) - score(a) || newest(a, b));
const recommended = overrides => rows => sortArticles(overrides ? rows.map(a => ({ ...a, ...overrides })) : rows,
  { sortRecommended: true });

const strategies = {
  Recommended: recommended(),
  Neutral: recommended({ interestScore: 0, semanticAffinityScore: 0 }),
  Newest: rows => rows.toSorted(newest),
  TopStories: rows => sortArticles(rows, { sortTopStories: true }),
  FeedPrior: by(a => a.prior),
  Interest: by(a => a.interestScore),
  Affinity: by(a => a.semanticAffinityScore),
  NoInterest: recommended({ interestScore: 0 }),
  ...affinityVariants,
  NoFreshness: recommended({ freshness: 0 }),
  NoEvent: recommended({ event: null }),
  NoQuality: recommended({ qualityScore: 0, toneScore: 0, advertisementScore: 0, feed: { feedTrust: 0 } }),
  NoRule: recommended({ hasRuleTag: false }),
  WithoutPromotion: rows => balanceRecommendedFeeds(by(computeRecommended)(rows)),
  NoBalancing: by(computeRecommended)
};

const sum = numbers => numbers.reduce((a, b) => a + b, 0);
const ratio = (a, b) => b ? a / b : null;
const discount = rank => 1 / Math.log2(rank + 1);

function measure(rows, leading) {
  const ranks = { story: [], deep: [], outside: [], outsideOpened: [], opened: [], saved: [], positive: [], negative: [] };
  const firstRank = new Map(), readStories = new Set();
  const feeds = new Map(), top = rows.slice(0, 10);
  let adjacentRepeats = 0;
  let wins = 0, sameWins = 0, samePairs = 0;
  for (const [i, a] of rows.entries()) {
    if (a.eventId != null && a.eventId === rows[i - 1]?.eventId) adjacentRepeats++;
    const story = a.eventId ?? 'article-' + a.id;
    if (!firstRank.has(story)) firstRank.set(story, i + 1);
    if (a.labels.includes('deep')) readStories.add(story);
    for (const label of a.labels) ranks[label].push(i + 1);
    if (!leading.has(a.feedId)) {
      if (a.labels.includes('deep')) ranks.outside.push(i + 1);
      if (a.labels.includes('opened')) ranks.outsideOpened.push(i + 1);
    }
    const feed = feeds.get(a.feedId) ?? { hits: 0, total: 0 };
    if (a.labels.includes('deep')) feed.hits++;
    else {
      wins += ranks.deep.length;
      sameWins += feed.hits;
    }
    feed.total++;
    feeds.set(a.feedId, feed);
  }
  for (const { hits, total } of feeds.values()) samePairs += hits * (total - hits);
  ranks.story = [...readStories].map(story => firstRank.get(story));
  const distinct = k => [...firstRank.values()].filter(rank => rank <= k).length;
  const stories10 = distinct(10);
  const hits = ranks.deep.length;
  const pairs = hits * (rows.length - hits);
  const ndcg = (k, positions = ranks.deep) => positions.length ? sum(positions.filter(r => r <= k).map(discount)) /
    sum(positions.slice(0, k).map((_, i) => discount(i + 1))) : null;
  return { ranks, adjacentRepeats, repeatArticles: rows.length - firstRank.size,
    outsideNdcg10: ndcg(10, ranks.outside), ndcg10: ndcg(10), ndcg20: ndcg(20), wins, pairs, sameWins, samePairs,
    feeds10: new Set(top.map(a => a.feedId)).size, stories10, stories20: distinct(20), repeats10: top.length - stories10 };
}

function summarize(samples) {
  const total = field => sum(samples.map(s => s[field]));
  const positives = samples.filter(s => s.ranks.deep.length);
  const ranks = samples.flatMap(s => s.ranks.deep).sort((a, b) => a - b);
  const mid = Math.floor(ranks.length / 2);
  const recall = (k, label = 'deep') => {
    const positions = samples.flatMap(s => s.ranks[label]);
    return ratio(positions.filter(r => r <= k).length, positions.length);
  };
  return { sessions: samples.length, positiveSessions: positives.length, deep: ranks.length,
    outsideDeep: sum(samples.map(s => s.ranks.outside.length)),
    outsideNdcg10: ratio(total('outsideNdcg10'), samples.filter(s => s.ranks.outside.length).length),
    outsideRecall10: recall(10, 'outside'), outsideRecall20: recall(20, 'outside'),
    outsideOpened: sum(samples.map(s => s.ranks.outsideOpened.length)), outsideOpenedRecall10: recall(10, 'outsideOpened'),
    ndcg10: ratio(total('ndcg10'), positives.length), ndcg20: ratio(total('ndcg20'), positives.length),
    recall5: recall(5), recall10: recall(10), recall20: recall(20), recall50: recall(50),
    mrr: ratio(sum(positives.map(s => 1 / s.ranks.deep[0])), positives.length),
    medianRank: ranks.length ? (ranks[mid] + ranks[Math.ceil(ranks.length / 2) - 1]) / 2 : null,
    auc: ratio(total('wins'), total('pairs')), sameFeedAuc: ratio(total('sameWins'), total('samePairs')),
    adjacentRepeats: total('adjacentRepeats'), repeatArticles: total('repeatArticles'),
    stories10: ratio(total('stories10'), samples.length), stories20: ratio(total('stories20'), samples.length),
    storyRecall10: recall(10, 'story'), storyRecall20: recall(20, 'story'),
    feeds10: ratio(total('feeds10'), samples.length), repeats10: ratio(total('repeats10'), samples.length),
    savedRecall10: recall(10, 'saved'), openedRecall10: recall(10, 'opened'),
    positiveRecall10: recall(10, 'positive'), negativeRecall10: recall(10, 'negative') };
}

// Resample whole UTC days together to preserve correlations between sessions.
function paired(before, after, metric = 'ndcg10') {
  const days = new Map();
  for (const [i, a] of after.entries()) {
    if (a[metric] == null) continue;
    const day = days.get(a.day) ?? { sum: 0, n: 0 };
    day.sum += a[metric] - before[i][metric];
    day.n++;
    days.set(a.day, day);
  }
  const blocks = [...days.values()];
  const mean = sample => ratio(sum(sample.map(b => b.sum)), sum(sample.map(b => b.n)));
  let seed = 41;
  const pick = () => blocks[Math.floor(((seed = (1664525 * seed + 1013904223) >>> 0) / 2 ** 32) * blocks.length)];
  const draws = blocks.length < 2 ? [] : Array.from({ length: 2000 }, () => mean(blocks.map(pick))).sort((a, b) => a - b);
  return { days: days.size, delta: mean(blocks), low: draws[49] ?? null, high: draws[1949] ?? null };
}

function recordTopTen(counts, current, variant) {
  const entered = variant.filter(a => !current.some(b => b.id === a.id));
  const left = current.filter(a => !variant.some(b => b.id === a.id));
  counts.entered += entered.length;
  counts.left += left.length;
  counts.deepEntered += entered.filter(a => a.labels.includes('deep')).length;
  counts.deepLeft += left.filter(a => a.labels.includes('deep')).length;
  counts.unmatchedLeft += left.filter(a => !a.interestScore).length;
}

// Descriptive only. Never pass full-history Feed counts back into ranking.
function leadingFeeds(sessions) {
  const hits = sessions.filter(s => s.articles.length >= 10).flatMap(s => s.articles.filter(a => a.labels.includes('deep')));
  const counts = Map.groupBy(hits, a => a.feedId);
  return new Set([...counts].sort(([a, x], [b, y]) => y.length - x.length || a - b)
    .slice(0, 2).map(([id]) => id));
}

function feedGroups(targets, leading) {
  const hits = targets.filter(a => a.labels.includes('deep'));
  function summarizeGroup(group) {
    const top10 = {};
    for (const name of Object.keys(strategies)) top10[name] = group.filter(a => a.ranks[name] <= 10).length;
    return { deep: group.length, top10 };
  }
  return { leading: summarizeGroup(hits.filter(a => leading.has(a.feedId))),
    other: summarizeGroup(hits.filter(a => !leading.has(a.feedId))) };
}

const establishedInterest = article => ['explicit', 'sustained'].includes(article.affinitySupport);

// Keep the full set of competitors for every rank, including the affinity-only reference.
function placementByScore(targets) {
  const groups = {};
  const deep = targets.filter(a => a.labels.includes('deep')).sort((a, b) => a.ranks.NoBalancing - b.ranks.NoBalancing);
  for (const a of deep) {
    const rank = a.ranks.NoBalancing;
    const band = rank <= 10 ? '1–10' : rank <= 20 ? '11–20' : rank <= 50 ? '21–50' : '51+';
    const group = groups[band] ??= { deep: 0, established: a.affinitySupport ? 0 : null,
      positive: 0, affinityTop10: 0, selectedTop10: 0, selectedTop20: 0 };
    group.deep++;
    if (establishedInterest(a)) group.established++;
    if (a.interestScore > 0) group.positive++;
    if (a.semanticAffinityScore > 0 && a.ranks.Affinity <= 10) group.affinityTop10++;
    if (a.ranks.Recommended <= 10) group.selectedTop10++;
    if (a.ranks.Recommended <= 20) group.selectedTop20++;
  }
  return groups;
}

// Assign each dated outcome once. A long observation alone cannot establish
// a preference, and a missing observation cannot establish a dislike.
function outcomeGroup({ labels, highAttention }) {
  if (labels.includes('negative')) return 'Negative';
  if (labels.includes('saved') || labels.includes('positive')) return 'Saved or positive';
  if (!labels.includes('deep')) return 'Open only';
  if (labels.includes('opened')) return 'Deep read and open';
  if (highAttention == null) return 'Deep read (duration unavailable)';
  return highAttention ? 'High attention' : 'Other deep read';
}

// Apply the same evaluation-only peers to archived and current orders.
function relatedResults(sessions, cases) {
  const ranks = new Map(sessions.flatMap(s => s.order.map((id, i) => [id, i])));
  const rates = cases.map(({ id, alternatives }) => {
    const rank = ranks.get(id);
    return alternatives.filter(other => ranks.get(other) > rank).length / alternatives.length;
  });
  return { reads: cases.length, pairs: sum(cases.map(c => c.alternatives.length)),
    winRate: ratio(sum(rates), rates.length), rates };
}

export function historyReport({ inputs, population, sessions, profiles }) {
  const leading = leadingFeeds(sessions);
  const evidence = {};
  const affinity = Object.fromEntries(Object.keys(affinityVariants).map(name => [name,
    { entered: 0, left: 0, deepEntered: 0, deepLeft: 0, unmatchedLeft: 0 }]));
  const samples = Object.fromEntries(Object.keys(strategies).map(name => [name, []]));
  const targets = [], cohorts = [], stats = new Map();
  const pending = sessions.flatMap(s => s.articles.filter(a => a.labels.includes('deep') && a.deepAt)
    .map(a => ({ at: a.deepAt > s.at ? a.deepAt : s.at, feed: a.feedId }))).sort((a, b) => b.at.localeCompare(a.at));
  for (const { at, articles } of sessions) {
    while (pending.at(-1)?.at < at) stats.get(pending.pop().feed).hits++;
    // Hot status is reconciled over time. Its final value cannot be projected backwards.
    const rows = articles.map(({ zeroReason: _reason, recentAffinityWon: _recent, affinitySupport: _support,
      labels: _labels, highAttention: _attention, deepAt: _deepAt, hotInd: _hot, ...a }) => {
      const feed = stats.get(a.feedId) ?? { hits: 0, seen: 0 };
      return { ...a, freshness: computeArticleFreshness(a.publishedAt, Date.parse(at)), prior: (feed.hits + 2) / (feed.seen + 100) };
    });
    for (const a of rows) {
      const feed = stats.get(a.feedId) ?? { hits: 0, seen: 0 };
      feed.seen++;
      stats.set(a.feedId, feed);
    }
    if (rows.length < 10) continue;
    cohorts.push([at, articles.map(a => [a.id, a.labels])]);
    const labels = new Map(articles.map(a => [a.id, a.labels]));
    const outcomes = new Map(articles.filter(a => a.labels.length).map(a => [a.id,
      { at, id: a.id, feedId: a.feedId, title: a.title, labels: a.labels, outcomeGroup: outcomeGroup(a), affinitySupport: a.affinitySupport,
        interestScore: a.interestScore, semanticAffinityScore: a.semanticAffinityScore, ranks: {} }]));
    const current = strategies.Recommended(rows);
    const top = current.slice(0, 10).map(a => ({ ...a, labels: labels.get(a.id) }));
    for (const [name, order] of Object.entries(strategies)) {
      const ranked = (name === 'Recommended' ? current : order(rows)).map(a => ({ ...a, labels: labels.get(a.id) }));
      if (affinity[name]) recordTopTen(affinity[name], top, ranked.slice(0, 10));
      for (const [i, a] of ranked.entries()) if (outcomes.has(a.id)) outcomes.get(a.id).ranks[name] = i + 1;
      const sample = { day: at.slice(0, 10), size: rows.length, ...measure(ranked, leading) };
      if (name === 'Recommended') {
        sample.at = at;
        sample.order = ranked.map(a => a.id);
        sample.titles = ranked.map(a => a.title);
      }
      samples[name].push(sample);
    }
    for (const article of articles) {
      if (article.zeroReason === undefined) continue;
      const reason = article.zeroReason ?? (article.interestScore > 0 ? 'positive' : 'negative');
      const group = evidence[reason] ??= { articles: 0, deep: 0, recentDeep: 0, top10: 0 };
      group.articles++;
      if (!article.labels.includes('deep')) continue;
      group.deep++;
      if (article.recentAffinityWon) group.recentDeep++;
      if (outcomes.get(article.id).ranks.Recommended <= 10) group.top10++;
    }
    targets.push(...outcomes.values());
  }
  const metrics = {}, monthly = {}, lift = {}, competitive = {};
  for (const [name, list] of Object.entries(samples)) {
    metrics[name] = summarize(list);
    competitive[name] = summarize(list.filter(s => s.size >= 50));
    lift[name] = paired(list, samples.Recommended);
    for (const [month, group] of Object.entries(Object.groupBy(list, s => s.day.slice(0, 7)))) {
      monthly[month] ??= {};
      monthly[month][name] = summarize(group);
    }
  }
  const outcomeGroups = {};
  for (const [name, group] of Object.entries(Object.groupBy(targets, a => a.outcomeGroup))) {
    outcomeGroups[name] = { count: group.length, top10: group.filter(a => a.ranks.Recommended <= 10).length,
      top20: group.filter(a => a.ranks.Recommended <= 20).length };
  }
  const supportGroups = {};
  for (const a of targets) {
    if (!a.affinitySupport || !a.labels.includes('deep')) continue;
    const group = supportGroups[a.affinitySupport] ??= { deep: 0, top10: 0 };
    group.deep++;
    if (a.ranks.Recommended <= 10) group.top10++;
  }
  const cases = sessions.filter(s => s.articles.length >= 10).flatMap(s => s.related ?? []);
  const related = cases.length ? { ...relatedResults(samples.Recommended, cases), cases } : null;
  return { inputs, population, profiles, related, evidence, outcomeGroups, placement: placementByScore(targets), supportGroups, metrics, monthly, competitive, lift, affinity, targets, sessions: samples.Recommended,
    leadingFeeds: [...leading], feedGroups: feedGroups(targets, leading),
    exposedDeep: sessions.flatMap(s => s.articles).filter(a => a.labels.includes('deep')).length,
    totalSessions: sessions.length, evaluated: sum(cohorts.map(([, ids]) => ids.length)),
    cohort: createHash('sha256').update(JSON.stringify(cohorts)).digest('hex') };
}

export function compareHistory(before, after) {
  if (!before.cohort || before.cohort !== after.cohort || JSON.stringify(before.inputs) !== JSON.stringify(after.inputs)) {
    throw new Error('Incompatible historical inputs or exposures');
  }
  const discovery = before.leadingFeeds && after.leadingFeeds;
  if (discovery && JSON.stringify(before.leadingFeeds) !== JSON.stringify(after.leadingFeeds)) {
    throw new Error('Incompatible dominant Feeds');
  }
  const targets = after.targets.map((a, i) => ({ id: a.id, title: a.title, labels: a.labels, feedId: a.feedId,
    from: before.targets[i].ranks.Recommended, to: a.ranks.Recommended }));
  function movement(rows, limit = 10) {
    return { before: rows.filter(a => a.from <= limit).length, after: rows.filter(a => a.to <= limit).length,
      entered: rows.filter(a => a.from > limit && a.to <= limit).length, left: rows.filter(a => a.from <= limit && a.to > limit).length };
  }
  const outcomeGroups = {};
  for (const name of Object.keys(after.outcomeGroups ?? {})) {
    const group = targets.filter((_, i) => after.targets[i].outcomeGroup === name);
    outcomeGroups[name] = { count: group.length, top10: movement(group), top20: movement(group, 20) };
  }
  const supported = targets.filter((a, i) => a.labels.includes('deep') && establishedInterest(after.targets[i]));
  const established = supported.length ? Object.fromEntries([5, 10, 20, 50].map(limit => [limit, movement(supported, limit)])) : null;
  const top10 = {};
  for (const label of ['deep', 'opened', 'saved', 'positive', 'negative']) {
    const rows = targets.filter(a => a.labels.includes(label));
    top10[label] = movement(rows);
    if (discovery && ['deep', 'opened'].includes(label)) {
      top10[label + ' outside dominant Feeds'] = movement(rows.filter(a => !after.leadingFeeds.includes(a.feedId)));
    }
  }
  // Use one grouping for both orders, even for baselines without evidence diagnostics.
  for (const support of Object.keys(after.supportGroups ?? {})) {
    top10['deep (' + support + ')'] = movement(targets.filter((a, i) =>
      a.labels.includes('deep') && after.targets[i].affinitySupport === support));
  }
  const changes = targets.filter(a => a.from !== a.to).sort((a, b) => Math.abs(b.from - b.to) - Math.abs(a.from - a.to));
  const changedSessions = after.sessions.filter((s, i) => s.order.some((id, j) => id !== before.sessions[i].order[j])).length;
  // Legacy runs retain the full ID order. Resolve both lists against the same candidate titles.
  const session = after.sessions.at(-1);
  const previous = before.sessions.at(-1);
  const latest = session?.titles ? { at: session.at, size: session.size,
    rows: session.order.slice(0, 10).map((id, i) => ({
      before: session.titles[session.order.indexOf(previous.order[i])],
      after: session.titles[i], previousRank: previous.order.indexOf(id) + 1
    })) } : null;
  let related = null;
  if (after.related) {
    const current = after.related;
    const prior = relatedResults(before.sessions, current.cases);
    related = { reads: current.reads, pairs: current.pairs, before: prior.winRate, after: current.winRate,
      improved: current.rates.filter((v, i) => v > prior.rates[i]).length,
      declined: current.rates.filter((v, i) => v < prior.rates[i]).length };
  }
  return { related, latest, outcomeGroups, ndcg10: paired(before.sessions, after.sessions), changedSessions, changes, top10, established,
    outsideNdcg10: discovery ? paired(before.sessions, after.sessions, 'outsideNdcg10') : null };
}
