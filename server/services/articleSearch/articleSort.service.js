// Handles all in-memory sorting and score-based filtering for articles.
// This module complements database search when ranking requires runtime virtual fields or joined metadata.
import { computeRecommended } from '../recommendations/recommendedScore.js';
import { computeQuality, computeFeedTrust } from '../articles/articleQuality.js';
import { computeTopStories } from '../recommendations/topStoriesScore.js';
import { debugRecommendedScores } from './articleDebug.service.js';

const SCORE_FILTER_EXEMPT_ANALYSIS_STATUSES = new Set(['pending', 'processing', 'failed']);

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
      return (
        (SCORE_FILTER_EXEMPT_ANALYSIS_STATUSES.has(analysisStatus) && !actionOwned) ||
        compareValues(article.quality, qualityFilter.operator, qualityFilter.value)
      );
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
    const scores = debug || onStage ? new Map() : null;
    articles = balanceRecommendedFeeds(sortByScore(articles, article => {
      const score = computeRecommended(article);
      scores?.set(article, score);
      return score;
    }));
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
