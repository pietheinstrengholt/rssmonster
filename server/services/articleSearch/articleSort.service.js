// Handles all in-memory sorting and score-based filtering for articles.
// This module complements database search when ranking requires runtime virtual fields or joined metadata.
import { RECOMMENDED_WEIGHTS } from '../../config/recommended.js';
import { computeRecommended, RULE_TAG_BOOST } from '../recommendations/recommendedScore.js';
import { SCORE_THRESHOLD_EXEMPT_ANALYSIS_STATUSES } from '../articles/articleScoreEligibility.js';
import { computeQuality, computeFeedTrust } from '../articles/articleQuality.js';
import { computeTopStories } from '../recommendations/topStoriesScore.js';
import { debugRecommendedScores } from './articleDebug.service.js';

// Applies a numeric comparison operator to a score value.
const compareValues = (left, operator, right) => {
  // Selects behavior from the supported operator values.
  switch (operator) {
    // Applies the =-specific behavior.
    case '=': return left === right;
    // Applies the >-specific behavior.
    case '>': return left > right;
    // Applies the <-specific behavior.
    case '<': return left < right;
    // Applies the >=-specific behavior.
    case '>=': return left >= right;
    // Applies the <=-specific behavior.
    case '<=': return left <= right;
    default: return true;
  }
};

// Sorts articles descending by a provided scoring function.
const sortByScore = (articles, scorer) =>
  articles
    .map(article => ({
      article,
      score: scorer(article)
    }))
    .sort((a, b) => {
      const scoreOrder = b.score - a.score;
      if (scoreOrder) return scoreOrder;

      const publishedAt = article => article.get?.('publishedAt') ?? article.publishedAt;
      const publishedOrder = new Date(publishedAt(b.article) || 0).getTime()
        - new Date(publishedAt(a.article) || 0).getTime();
      if (publishedOrder) return publishedOrder;

      return Number(b.article.id || 0) - Number(a.article.id || 0);
    })
    .map(({ article }) => article);

const STORY_WINDOW = 5;
const AFFINITY_WINDOW = 50;
const CLOSE_AFFINITY_RATIO = 0.9;
const PERSONAL_LEAD_RATIO = 1.25;
const eventIdOf = article => article.eventId ?? article.event?.id;

// Compare the reader's two strongest positive affinities within each visible
// Feed. A lone match gives no evidence about the Feed's usual coverage.
function clearFeedMatches(ranked) {
  const feeds = new Map();
  for (const article of ranked) {
    const affinity = article.semanticAffinityScore ?? 0;
    if (article.feedId == null || affinity <= 0) continue;
    const best = feeds.get(article.feedId);
    if (!best || affinity > best.first.semanticAffinityScore) {
      feeds.set(article.feedId, { first: article, second: best?.first.semanticAffinityScore ?? 0 });
    } else best.second = Math.max(best.second, affinity);
  }
  const matches = new Set();
  for (const { first, second } of feeds.values()) {
    if (second > 0 && first.semanticAffinityScore > second * PERSONAL_LEAD_RATIO) matches.add(first);
  }
  return matches;
}

// Shift only the intervening Articles, preserving their relative order.
function moveStory(ranked, from, to) {
  if (from === to) return;
  const selected = ranked[from];
  ranked.copyWithin(to + 1, to, from);
  ranked[to] = selected;
}

// Prefer distinct stories without changing which Articles make the top ten.
function prioritizeDistinctStories(ranked) {
  const limit = Math.min(ranked.length, 2 * STORY_WINDOW);
  const events = new Set();
  let next = 0;
  for (let i = 0; i < limit && next < STORY_WINDOW; i++) {
    const id = eventIdOf(ranked[i]);
    if (id != null && events.has(id)) continue;
    if (id != null) events.add(id);
    moveStory(ranked, i, next);
    next++;
  }
}

// Give a direct personal match a chance to lead each group of five.
// One rule boost bounds how much freshness and corroboration it can overcome.
function promotePersonalLeads(ranked, scores, leads) {
  if (!RECOMMENDED_WEIGHTS.positiveInterest) return;
  for (let i = 0; i < ranked.length - 1; i += STORY_WINDOW) {
    const current = ranked[i];
    const minimumInterest = Math.max(0, current.interestScore ?? 0) * PERSONAL_LEAD_RATIO;
    let best = i;
    let affinity = (current.semanticAffinityScore ?? 0) * PERSONAL_LEAD_RATIO;
    for (let j = i + 1; j < Math.min(ranked.length, i + 2 * STORY_WINDOW); j++) {
      const candidate = ranked[j];
      // Earlier moves leave the remaining candidates in score order.
      if (scores.get(current) - scores.get(candidate) > RULE_TAG_BOOST) break;
      if ((candidate.interestScore ?? 0) <= minimumInterest || (candidate.semanticAffinityScore ?? 0) <= affinity) continue;
      const id = eventIdOf(candidate);
      if (id != null && leads.get(id) !== candidate) continue;
      best = j;
      affinity = candidate.semanticAffinityScore;
    }
    moveStory(ranked, best, i);
  }
}

// All passes use the original Event leaders and preserve displayed scores.
function promoteAffinityStories(ranked, scores) {
  if (!RECOMMENDED_WEIGHTS.affinity || ranked.length <= STORY_WINDOW ||
      !ranked.some(a => a.feedId !== ranked[0].feedId)) return;
  const leads = new Map();
  const matches = clearFeedMatches(ranked);
  const protects = (leader, challenger) => leader.feedId !== challenger.feedId &&
    (challenger.interestScore ?? 0) <= 0 &&
    (leader.interestScore > 0 || (matches.has(leader) && !matches.has(challenger)));
  for (const article of ranked) {
    const id = eventIdOf(article);
    if (id != null && !leads.has(id)) leads.set(id, article);
  }
  promotePersonalLeads(ranked, scores, leads);
  for (let i = STORY_WINDOW - 1; i < ranked.length - 1; i += STORY_WINDOW) {
    const recent = new Set(ranked.slice(i - STORY_WINDOW + 1, i).map(a => a.feedId));
    const eligible = [];
    let best = i;
    const firstWindow = i === STORY_WINDOW - 1 && RECOMMENDED_WEIGHTS.positiveInterest > 0;
    const limit = firstWindow ? 2 * AFFINITY_WINDOW : i + AFFINITY_WINDOW;
    for (let j = i + 1; j < Math.min(ranked.length, limit); j++) {
      const candidate = ranked[j];
      const gap = scores.get(ranked[i]) - scores.get(candidate);
      if (gap > RULE_TAG_BOOST) continue;
      // Beyond the usual window, signed interest must also cover the gap.
      if (j >= i + AFFINITY_WINDOW) {
        const personal = RECOMMENDED_WEIGHTS.positiveInterest * (candidate.interestScore ?? 0);
        if (personal <= 0 || gap > personal) continue;
      }
      if (candidate.feedId == null || recent.has(candidate.feedId)) continue;
      if ((candidate.interestScore ?? 0) < Math.max(0, ranked[i].interestScore ?? 0)) continue;
      const id = eventIdOf(candidate);
      if (id != null && leads.get(id) !== candidate) continue;
      if ((candidate.semanticAffinityScore ?? 0) <= (ranked[i].semanticAffinityScore ?? 0)) continue;
      if (ranked[i].semanticAffinityScore >= candidate.semanticAffinityScore * CLOSE_AFFINITY_RATIO &&
          (protects(ranked[i], candidate) || (firstWindow && ranked[i].interestScore > 0 && ranked[i].feedId === candidate.feedId))) continue;
      eligible.push(j);
      if (best === i || candidate.semanticAffinityScore > ranked[best].semanticAffinityScore) best = j;
    }
    // Anchor the comparison to the strongest match so successive close calls
    // cannot push a weak personal match into a promotion slot.
    if (eligible.length > 1) {
      const leader = ranked[best];
      const minimum = leader.semanticAffinityScore * CLOSE_AFFINITY_RATIO;
      for (const j of eligible) {
        const candidate = ranked[j];
        if (candidate.semanticAffinityScore < minimum || protects(leader, candidate)) continue;
        const quality = (candidate.qualityScore ?? 50) - (ranked[best].qualityScore ?? 50);
        if (quality > 0 || (quality === 0 && candidate.semanticAffinityScore > ranked[best].semanticAffinityScore)) best = j;
      }
    }
    moveStory(ranked, best, i);
  }
}

// Balance the complete ranked ID collection before it is sliced into pages.
// Pending deferred entries belong to one feed at a time; each entry is
// visited at most twice, preserving per-feed order without repeated full-list scans.
export function balanceRecommendedFeeds(articles) {
  const feeds = articles.map(article => String(article.get?.('feedId') ?? article.feedId ?? ''));
  if (feeds.includes('') || new Set(feeds).size < 2) return articles;

  const result = [];
  const deferred = [];
  let deferredIndex = 0;
  let nextIndex = 0;
  let lastFeed = null;
  let consecutive = 0;
  while (nextIndex < articles.length || deferredIndex < deferred.length) {
    let index;
    if (deferredIndex < deferred.length
      && (feeds[deferred[deferredIndex]] !== lastFeed || consecutive < 2)) {
      index = deferred[deferredIndex++];
    } else {
      while (nextIndex < articles.length && consecutive >= 2 && feeds[nextIndex] === lastFeed) {
        deferred.push(nextIndex++);
      }
      // If no other feed remains, drain the deferred tail normally.
      index = nextIndex < articles.length ? nextIndex++ : deferred[deferredIndex++];
    }
    consecutive = feeds[index] === lastFeed ? consecutive + 1 : 1;
    lastFeed = feeds[index];
    result.push(articles[index]);
  }
  return result;
}

// Adds the optional Unread feed-trust boost to a normalized base sort score.
const boostedSortScore = (article, baseScore, prioritizeHighTrust) => (
  Number(baseScore || 0) + (prioritizeHighTrust ? computeFeedTrust(article) : 0)
);

// Applies runtime filters and optional score-based ordering to a list of article models.
export function sortArticles(articles, {
  sortRecommended,
  sortTopStories,
  sortQuality,
  sortDirection = 'desc',
  qualityFilter,
  freshnessFilter,
  prioritizeHighTrust = false,
  onStage
}) {
  // Apply quality score filter if present
  if (qualityFilter) {
    const beforeQualityCount = articles.length;
    // Filters source values to the entries eligible while performing sort articles.
    articles = articles.filter(article => {
      const analysisStatus = article.get?.('aiAnalysisStatus') ?? article.aiAnalysisStatus;
      const actionOwned = Boolean(
        article.get?.('qualityScoreActionOverrideInd') ??
        article.qualityScoreActionOverrideInd
      ) || Boolean(article.get?.('advertisementScoreActionOverrideInd') ?? article.advertisementScoreActionOverrideInd);
      // Settings may admit unresolved analysis, but explicit comparisons require a usable score.
      if (!actionOwned && SCORE_THRESHOLD_EXEMPT_ANALYSIS_STATUSES.includes(analysisStatus)) return false;
      return compareValues(article.quality, qualityFilter.operator, qualityFilter.value);
    });
    console.log(`\x1b[31mApplied quality filter (${qualityFilter.operator}${qualityFilter.value}): ${beforeQualityCount} → ${articles.length} articles\x1b[0m`);
  }

  // Apply freshness score filter if present
  onStage?.('quality_filter', articles);
  if (freshnessFilter) {
    const beforeFreshnessCount = articles.length;
    // Filters source values to the entries eligible while performing sort articles.
    articles = articles.filter(article => compareValues(article.freshness, freshnessFilter.operator, freshnessFilter.value));
    console.log(`\x1b[31mApplied freshness filter (${freshnessFilter.operator}${freshnessFilter.value}): ${beforeFreshnessCount} → ${articles.length} articles\x1b[0m`);
  }

  // Unified sorting logic
  onStage?.('freshness_filter', articles);
  if (sortRecommended) {
    const debug = process.env.NODE_ENV === 'development';
    const scores = new Map();
    const ranked = sortByScore(articles, article => {
      const score = computeRecommended(article);
      scores.set(article, score);
      return score;
    });
    promoteAffinityStories(ranked, scores);
    articles = balanceRecommendedFeeds(ranked);
    prioritizeDistinctStories(articles);
    onStage?.('recommended_scored', articles, scores);
    if (debug) {
      debugRecommendedScores(articles.map(article => ({ article, recommended: scores.get(article) })));
    }
  // Handles the case where Top Stories ranking is available.
  } else if (sortTopStories) {
    articles = sortByScore(articles, computeTopStories);
  // Handles the case where sort quality is available.
  } else if (sortQuality) {
    articles = sortByScore(articles, computeQuality);
  // Applies the optional Unread trust boost to chronological sorts.
  } else if (prioritizeHighTrust && ['asc', 'desc'].includes(sortDirection)) {
    articles = sortByScore(articles, article => {
      const freshness = Number(article.freshness || 0);
      const chronologicalScore = sortDirection === 'asc' ? 1 - freshness : freshness;
      return boostedSortScore(article, chronologicalScore, true);
    });
  }

  return articles;
}
