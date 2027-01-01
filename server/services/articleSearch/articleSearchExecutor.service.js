// Builds and executes Sequelize article search queries from normalized filters.
// It keeps database predicate construction separate from higher-level search orchestration.
import { RECOMMENDED_WEIGHTS } from '../../config/recommended.js';
import db from '../../models/index.js';
import { Op } from 'sequelize';
import { applyBriefingEligibility } from './briefingEligibility.service.js';
import { applyDevelopingStoryEligibility } from './developingStoryEligibility.service.js';

// Provides the shared dependencies used by this service.
const { Article, Event, Feed } = db;

// Converts search-language sort values to the SQL directions Sequelize expect.
const toSqlSortDirection = sort => (
  String(sort).toLowerCase() === 'asc' ? 'ASC' : 'DESC'
);

// Appends a condition to a Sequelize Op.and array, creating the array when needed.
const appendAndCondition = (whereClause, condition) => {
  whereClause[Op.and] ??= [];
  whereClause[Op.and].push(condition);
};

// Builds the database-native cutoff used by first-seen age filtering.
const firstSeenCutoffLiteral = ({ value, unit }) => {
  const intervalUnit = unit === 'h' ? 'hour' : 'day';
  return Article.sequelize.literal(`NOW() - INTERVAL '${value} ${intervalUnit}'`);
};

// Converts normalized search options into a Sequelize findAll query descriptor.
export const buildArticleSearchQuery = ({
  baseWhere,
  smartFolderSearch,
  sortRecommended,
  sortTopStories,
  sortQuality,
  prioritizeHighTrust = false,
  workingSort,
  qualityFilter,
  freshnessFilter,
  savedFilter,
  unreadFilter,
  readFilter,
  openedOriginalFilter,
  seenFilter,
  hotFilter,
  status,
  hasSearchIntent,
  event,
  developingFilter,
  briefingFilter,
  briefingIncludeHotArticles = true,
  briefingMinDistinctSources,
  briefingShowOnlyInterestMatchedArticles,
  briefingShowOnlyDevelopingEventArticles,
  includeDevelopingEvents = false,
  grouping,
  groupingExplicit = false,
  eventCountFilter,
  firstSeenAgeFilter,
  authorFilter,
  languageFilter,
  onEligibilityStage
}) => {
  // Affinity tie-breaking still uses writing quality even with zero Quality weight.
  const leanRecommended = sortRecommended && !RECOMMENDED_WEIGHTS.quality && !qualityFilter
    && !onEligibilityStage && process.env.NODE_ENV !== 'development';
  const queryAttributes = ['id', 'feedId', leanRecommended ? 'qualityScore' : 'aiAnalysisStatus'];

  // Derives the needs quality required while building article search query.
  const needsQuality = qualityFilter || (sortRecommended && !leanRecommended) || sortTopStories || sortQuality;
  // Derives the needs freshness required while building article search query.
  const needsFreshness = freshnessFilter
    || sortRecommended
    || sortTopStories
    || (prioritizeHighTrust && ['asc', 'desc'].includes(workingSort));
  const needsInterestScore = sortRecommended;
  const needsFeedTrust = needsQuality || prioritizeHighTrust;
  // Derives the needs published required while building article search query.
  const needsPublished = !smartFolderSearch || needsFreshness;

  // Handles the case where needs quality is available.
  if (needsQuality) {
    queryAttributes.push(
      'advertisementScore',
      'toneScore',
      'qualityScore',
      'qualityScoreActionOverrideInd',
      'advertisementScoreActionOverrideInd'
    );
  }

  // Handles the case where needs freshness is available.
  if (needsFreshness) {
    // Handles the case where query attributes does not contain published at.
    if (!queryAttributes.includes('publishedAt')) {
      queryAttributes.push('publishedAt');
    }
    // Handles the case where query attributes does not contain quality score.
    if (!queryAttributes.includes('qualityScore')) {
      queryAttributes.push('advertisementScore', 'toneScore', 'qualityScore');
    }
  // Handles the case where needs published is available and query attributes does not contain published at.
  } else if (needsPublished && !queryAttributes.includes('publishedAt')) {
    queryAttributes.push('publishedAt');
  }

  // Handles the case where needs interest score is available.
  if (needsInterestScore) {
    queryAttributes.push('interestScore', 'semanticAffinityScore', 'interestScoredAt');
  }
  if (sortRecommended || sortTopStories || onEligibilityStage) queryAttributes.push('hotInd');
  if (onEligibilityStage && !needsInterestScore) queryAttributes.push('interestScore', 'semanticAffinityScore', 'interestScoredAt');

  // Builds the article query assembled while building article search query.
  const articleQuery = {
    attributes: queryAttributes,
    where: baseWhere
  };

  // Handles the case where sort recommended is available, quality is needed, or feed trust is needed.
  if (sortRecommended || needsQuality || needsFeedTrust) {
    articleQuery.include = leanRecommended ? [] : [
      {
        model: Feed,
        attributes: sortRecommended ? ['feedTrust'] : ['id', 'feedTrust', 'feedDuplicationRate', 'feedAttentionSampleSize'],
        required: false
      }
    ];

    // Handles the case where event-aware intelligent sorting is available.
    if (sortRecommended || sortTopStories) {
      articleQuery.include.unshift({
        model: Event,
        as: 'event',
        attributes: sortRecommended
          ? ['id', 'articleCount', 'sourceCount', ...(process.env.NODE_ENV === 'development' ? ['name'] : [])]
          : ['id', 'name', 'generatedName', 'articleCount', 'eventStrength', 'sourceDiversityScore', 'sourceCount'],
        required: false
      });
    }

    // A rule boost applies once. Joining every Tag multiplies ranking rows.
    if (sortRecommended) {
      articleQuery.raw = true;
      queryAttributes.push([Article.sequelize.literal(`EXISTS (
        SELECT 1 FROM tags rule_tag
        WHERE rule_tag."articleId" = articles.id
          AND rule_tag."userId" = articles."userId"
          AND rule_tag."tagType" = 'rule'
      )`), 'hasRuleTag']);
    }
  }

  // Handles the case where smart folder search is unavailable and no computed sort is active.
  if (!smartFolderSearch && !sortRecommended && !sortTopStories && !sortQuality) {
    // Derives the sql sort direction through to sql sort direction while building article search query.
    const sqlSortDirection = toSqlSortDirection(workingSort);
    articleQuery.order = [
      ['publishedAt', sqlSortDirection],
      ['id', sqlSortDirection]
    ];
  }

  // Handles the case where first seen age filter is available.
  if (firstSeenAgeFilter) {
    appendAndCondition(articleQuery.where, {
      [Op.or]: [
        { firstSeen: { [Op.is]: null } },
        { firstSeen: { [Op.gte]: firstSeenCutoffLiteral(firstSeenAgeFilter) } }
      ]
    });
  }

  // Handles the case where author filter is available.
  if (authorFilter) {
    articleQuery.where.author = { [Op.iLike]: `%${authorFilter}%` };
  }

  // A base code includes its hyphenated variants, never unrelated codes such as eng for en.
  if (languageFilter) {
    articleQuery.where.language = languageFilter.includes('-')
      ? { [Op.iLike]: languageFilter }
      : { [Op.iLike]: { [Op.any]: [languageFilter, `${languageFilter}-%`] } };
  }

  // Handles the case where saved filter is not value.
  if (savedFilter !== null) {
    // Selects the result based on whether saved filter is available.
    articleQuery.where.savedInd = savedFilter ? 1 : 0;
  }

  // Handles the case where unread filter is not value.
  if (unreadFilter !== null) {
    // Selects the result based on whether unread filter is available.
    articleQuery.where.status = unreadFilter ? 'unread' : 'read';
  }

  // Handles the case where read filter is not value.
  if (readFilter !== null) {
    // Selects the result based on whether read filter is available.
    articleQuery.where.status = readFilter ? 'read' : 'unread';
  }

  // Handles the case where openedOriginal filter is not value.
  if (openedOriginalFilter !== null) {
    // Selects the result based on whether openedOriginal filter is available.
    articleQuery.where.openedOriginalCount = openedOriginalFilter ? { [Op.gt]: 0 } : 0;
  }

  // Handles the case where seen filter is not value.
  if (seenFilter !== null) {
    // Selects the result based on whether seen filter is available.
    articleQuery.where.firstSeen = seenFilter ? { [Op.not]: null } : { [Op.is]: null };
  }

  // Handles the case where hot filter is not value.
  if (hotFilter !== null) {
    // Selects the result based on whether hot filter is available.
    articleQuery.where.hotInd = hotFilter ? 1 : 0;
  }

  // Handles the case where saved filter is value and unread filter is value and read filter is value and openedOriginal filter is value and hot filter is value.
  if (savedFilter === null && unreadFilter === null && readFilter === null && openedOriginalFilter === null && hotFilter === null) {
    // Selects the effective status based on whether status is briefing or has search intent is available and value does not contain status.
    const effectiveStatus = status === 'briefing' || (hasSearchIntent && !['saved', 'hot', 'openedOriginal'].includes(status))
      ? '%'
      : status;

    // Applies the canonical saved status after boundary alias normalization.
    if (effectiveStatus === 'saved') {
      articleQuery.where.savedInd = 1;
    // Handles the case where effective status is hot.
    } else if (effectiveStatus === 'hot') {
      articleQuery.where.hotInd = 1;
    // Handles the case where effective status is openedOriginal.
    } else if (effectiveStatus === 'openedOriginal') {
      articleQuery.where.openedOriginalCount = { [Op.gt]: 0 };
    // Handles the case where effective status is not %.
    } else if (effectiveStatus !== '%') {
      articleQuery.where.status = effectiveStatus;
    }
  }

  // Handles the case where event is not value.
  if (event !== null) {
    // Selects the result based on whether event is available.
    articleQuery.where.eventId = event ? { [Op.not]: null } : { [Op.is]: null };
  }

  // Applies the exact persisted conditions exposed by Article.isDevelopingStory.
  if (developingFilter !== null) {
    applyDevelopingStoryEligibility(articleQuery.where, developingFilter);
  }

  // Handles the case where briefing filter is not value.
  onEligibilityStage?.('article_state_metadata_filters', articleQuery.where);
  if (briefingFilter !== null) {
    applyBriefingEligibility(articleQuery.where, briefingFilter, {
      includeHotArticles: briefingIncludeHotArticles,
      minDistinctSources: briefingMinDistinctSources,
      showOnlyInterestMatchedArticles: briefingShowOnlyInterestMatchedArticles,
      showOnlyDevelopingEventArticles: briefingShowOnlyDevelopingEventArticles
    });
  }
  onEligibilityStage?.('briefing_eligibility', articleQuery.where);

  // Handles the case where event count filter is finite.
  if (Number.isFinite(eventCountFilter)) {
    // Derives the count literal through literal while building article search query.
    const countLiteral = Article.sequelize.literal(
      '(SELECT e."articleCount" FROM events e WHERE e.id = articles."eventId")'
    );
    appendAndCondition(articleQuery.where,
      Article.sequelize.where(countLiteral, { [Op.gte]: eventCountFilter })
    );
  }

  // Handles the case where event is value and grouping is event.
  onEligibilityStage?.('event_count_filter', articleQuery.where);
  if ((event === null || groupingExplicit) && grouping === 'event') {
    // Selects the selected event article column based on whether include developing events is available.
    const selectedEventArticleColumn = includeDevelopingEvents
      ? 'COALESCE(grouped_event."developingArticleId", grouped_event."representativeArticleId")'
      : 'grouped_event."representativeArticleId"';

    appendAndCondition(articleQuery.where, {
      [Op.or]: [
        {
          eventId: {
            [Op.is]: null
          }
        },
        Article.sequelize.literal(`
          EXISTS (
            SELECT 1
            FROM events grouped_event
            WHERE grouped_event.id = articles."eventId"
              AND grouped_event."userId" = articles."userId"
              AND articles.id = ${selectedEventArticleColumn}
          )
        `)
      ]
    });
  }

  onEligibilityStage?.('event_grouping', articleQuery.where);
  return articleQuery;
};

// Executes the prepared article query against the Article model.
export const executeSearch = async ({ where, include, attributes, order, limit, raw }) => Article.findAll({
  ...(raw ? { raw: true, nest: true } : {}),
  where,
  include,
  attributes,
  order,
  ...(limit ? { limit } : {})
});

// Counts articles for a prepared query without materializing matching ids.
export const executeSearchCount = async ({ where }) => Article.count({
  where
});

// Counts only the bounded answer requested by a limited database-backed search.
export const executeSearchBoundedCount = async ({ where, limit }) => {
  const rows = await Article.findAll({
    where,
    attributes: ['id'],
    limit,
    raw: true
  });

  return rows.length;
};

// Count the complete matching set once, before applying cursor position or result limits.
export const executeCursorCounts = async ({ where }, includeUnreadBoundary) => {
  const attributes = [
    [Article.sequelize.literal('COUNT(*)'), 'totalCount'],
    [Article.sequelize.literal('COUNT(DISTINCT "feedId")'), 'sourceCount']
  ];
  if (includeUnreadBoundary) {
    attributes.push([Article.sequelize.literal(`MAX(id) FILTER (WHERE status = 'unread')`), 'highestUnreadArticleId']);
  }
  const [row] = await Article.findAll({ where, attributes, raw: true });
  return {
    totalCount: Number(row.totalCount),
    sourceCount: Number(row.sourceCount),
    ...(includeUnreadBoundary ? { highestUnreadArticleId: Number(row.highestUnreadArticleId ?? 0) } : {})
  };
};
