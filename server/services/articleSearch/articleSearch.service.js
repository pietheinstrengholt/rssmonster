// Coordinates article search across query parsing, settings thresholds, tag/feed lookups, and sorting.
// The service returns article ids while keeping database filtering and in-memory ranking behind helper modules.
import db from '../../models/index.js';
// Provides the shared dependencies used by this service.
const { Article, BriefingPreference, Setting } = db;
import { Op } from 'sequelize';
import { computeArticleFreshness } from '../articles/articleFreshness.js';
import { computeArticleQuality } from '../articles/articleQuality.js';
import { sortArticles } from './articleSort.service.js';
import { refreshExpiredArticleInterests } from '../recommendations/refreshExpiredArticleInterests.js';
import { createRecommendationFunnel } from './recommendationFunnel.js';
import { resolveDateFilterToRange } from './articleDateParser.service.js';
import { normalizeArticleSort, parseArticleQuery } from './articleQueryParser.service.js';
import {
  buildArticleSearchQuery,
  executeSearch,
  executeSearchBoundedCount,
  executeSearchCount,
  executeCursorCounts
} from './articleSearchExecutor.service.js';
import { fetchFeedIds, fetchTaggedArticleIds } from './articleSearchDataAccess.service.js';
import { buildTextSearchWhereClause } from './articleTextSearch.service.js';
import { unfilteredCanonicalArticleWhere } from '../duplicates/articleDuplicates.js';
import { applyArticleScoreEligibility } from '../articles/articleScoreEligibility.js';
import {
  ArticleSearchCursorError,
  articleSearchCursorExpiresAt,
  createArticleSearchCursor,
  fingerprintArticleSearch,
  parseArticleSearchCursor
} from './articleSearchCursor.service.js';

// Defines the default briefing search enforced by this service.
const DEFAULT_BRIEFING_SEARCH = 'briefing:true @lastweek sort:recommended';

// Validates optional internal execution ceilings without changing normal search behavior.
const normalizeExecutionBounds = executionBounds => {
  if (executionBounds === null || executionBounds === undefined) return null;

  const maxResults = Number(executionBounds?.maxResults);
  const maxCandidates = Number(executionBounds?.maxCandidates);
  if (
    !Number.isSafeInteger(maxResults)
    || maxResults < 1
    || !Number.isSafeInteger(maxCandidates)
    || maxCandidates < maxResults
  ) {
    throw new TypeError('Invalid article search execution bounds');
  }

  return { maxResults, maxCandidates };
};

// Emits article-search diagnostics only during local development.
const debugLog = (...args) => {
  if (process.env.NODE_ENV === 'development') {
    console.log(...args);
  }
};

// Selects the article value based on whether article is function.
const articleValue = (article, key) => (
  typeof article.get === 'function' ? article.get(key) : article[key]
);

// Adds one cursor predicate without overwriting an existing ID or grouping condition.
const appendCursorCondition = (where, condition) => {
  where[Op.and] ??= [];
  where[Op.and].push(condition);
};

// Compare the ordered pair as one PostgreSQL index boundary, including exact ties.
const applyCursorPosition = (articleQuery, sort, position) => {
  const { publishedAt, articleId } = position;
  if (!Number.isSafeInteger(articleId) || typeof publishedAt !== 'string' || Number.isNaN(Date.parse(publishedAt))) {
    throw new ArticleSearchCursorError('CURSOR_MALFORMED', 'The article cursor is malformed.');
  }

  const comparison = sort === 'asc' ? '>' : '<';
  appendCursorCondition(articleQuery.where, db.sequelize.literal(
    `(articles."publishedAt", articles.id) ${comparison} (${db.sequelize.escape(publishedAt)}::timestamptz, ${articleId})`
  ));
};

/**
 * Get all article IDs based on query parameters with advanced filtering.
 * Supports field filters in search string: saved:true/false, unread:true/false, openedOriginal:true/false,
 * event:true/false, briefing:true/false, developing:true/false, eventCount:>=2, tag:name, title:text, author:text, language:en,
 * sort:desc/asc/topStories/recommended/quality, and date filters: @YYYY-MM-DD, @today, @yesterday, @"N days ago", @"last DayName"
 */
// Searches article ids for a user using query-string filters, score thresholds, feed/category scope, and optional ranking.
export const searchArticles = async ({
    userId,
    search = "",
    categoryId = "%",
    feedId = "%",
    status = "unread",
    minAdvertisementScore = null,
    minToneScore = null,
    minOverallQualityScore = null,
    minQualityScore = null,
    sort = "desc",
    tag = null,
    grouping = 'none',
    includeDevelopingEvents = false,
    persistSettings = false, // IMPORTANT: skip when called internally
    smartFolderSearch = false, // When true, apply smart folder optimizations
    resolvedFeedIds = null, // Reuse a caller-resolved source scope for repeated internal searches
    limitCount = null, // Maximum number of results (used by smart folders)
    countOnly = false, // Return only the matching count without materializing ids when possible
    unreadOnly = false, // Enforce unread arrival checks regardless of query state tokens
    includeSnapshot = false, // Return an arrival boundary for non-cursor article lists
    includeOldestPublishedAt = false, // Return the oldest date after all result filters and limits
    oldestBeforeAgeCutoff = false, // Omit the rolling age bounds from oldest-date metadata
    minArticleIdExclusive = null, // Restrict an internal count to articles admitted after a snapshot
    publishedAfter = null, // Additional inclusive publication cutoff, independent of search date tokens
    publishedBefore = null, // Exclusive calendar-range end supplied by the client
    pagination = null, // Opt-in keyset pagination descriptor for database-native sorts
    executionBounds = null, // Optional trusted ceilings for bounded internal consumers
    briefingSort = 'recommended', // Internal ranking override while retaining briefing filters
    includeDiagnostics = false,
    personalization = null // Optional request-owned evidence shared with article delivery
}) => {

    // Rejects processing when user id is unavailable.
    if (!userId) {
        throw new Error("Missing userId");
    }
    const normalizedExecutionBounds = normalizeExecutionBounds(executionBounds);
    if (includeDiagnostics && (pagination || countOnly)) {
      throw new ArticleSearchCursorError('DIAGNOSTICS_SCOPE_UNSUPPORTED', 'Diagnostics require a non-cursor article list.', 400);
    }

    /**
     * Smart folder optimization: skip settings fetch when score thresholds are explicit.
     * Fetch user settings to determine score thresholds if not explicitly provided.
     * If minAdvertisementScore, minToneScore, or minQualityScore are not provided,
     * use values from settings; otherwise fallback to 0.
     */
    let userSettings = null;
    // Handles the case where persist settings is available or min advertisement score is value or min tone score is value or min quality score is value.
    if (
      persistSettings ||
      (status === 'unread' && !smartFolderSearch) ||
      minAdvertisementScore === null ||
      minToneScore === null ||
      minQualityScore === null ||
      minOverallQualityScore === null
    ) {
        userSettings = await Setting.findOne({
            where: { userId },
            attributes: [
              'minAdvertisementScore',
              'minToneScore',
              'minOverallQualityScore',
              'minQualityScore',
              'prioritizeHighTrust',
              'themeMode',
              'startupViewMode'
            ]
        });
    }

    // Derives the final min advertisement score required while performing search articles.
    const finalMinAdvertisementScore = minAdvertisementScore ?? userSettings?.minAdvertisementScore ?? 0;
    // Derives the final min tone score required while performing search articles.
    const finalMinToneScore = minToneScore ?? userSettings?.minToneScore ?? 0;
    // Derives the final min quality score required while performing search articles.
    const finalMinOverallQualityScore = minOverallQualityScore ?? userSettings?.minOverallQualityScore ?? 0;
    const finalMinQualityScore = minQualityScore ?? userSettings?.minQualityScore ?? 0;

    debugLog(`\x1b[32mScore thresholds: adv=${finalMinAdvertisementScore}, tone=${finalMinToneScore}, quality=${finalMinQualityScore}\x1b[0m`);

    // Selects the raw search based on whether status is briefing.
    let rawSearch = search.trim() || (status === 'briefing' ? DEFAULT_BRIEFING_SEARCH : '');
    let briefingIncludeHotArticles = true;
    let briefingMinDistinctSources = 1;
    let briefingShowOnlyInterestMatchedArticles = false;
    let briefingShowOnlyDevelopingEventArticles = false;
    let prioritizeHighTrust = status === 'unread'
      && Boolean(Number(userSettings?.prioritizeHighTrust));

    // Handles the case where status is briefing.
    if (status === 'briefing') {
        // Loads the briefing preferences needed while performing search articles.
        const briefingPreferences = await BriefingPreference.findOne({
            where: { userId },
            attributes: [
                'selectionPeriod',
                'includeHotArticles',
                'includeOnlyUnreadArticles',
                'minDistinctSources',
                'prioritizeHighTrust',
                'showOnlyInterestMatchedArticles',
                'showOnlyDevelopingEventArticles'
            ],
            raw: true
        });

        // Handles the case where briefing preferences is available.
        if (briefingPreferences) {
            briefingIncludeHotArticles = Boolean(Number(briefingPreferences.includeHotArticles ?? true));
            briefingMinDistinctSources = Number(briefingPreferences.minDistinctSources) || 1;
            briefingShowOnlyInterestMatchedArticles = Boolean(
                Number(briefingPreferences.showOnlyInterestMatchedArticles)
            );
            briefingShowOnlyDevelopingEventArticles = Boolean(
                Number(briefingPreferences.showOnlyDevelopingEventArticles)
            );
            prioritizeHighTrust = Boolean(Number(briefingPreferences.prioritizeHighTrust));
            // Selects the result based on whether number succeeds.
            rawSearch = [
                'briefing:true',
                Number(briefingPreferences.includeOnlyUnreadArticles) ? 'unread:true' : null,
                briefingPreferences.selectionPeriod === '24h' ? '@today' : '@lastweek',
                `sort:${briefingSort === 'topStories' ? 'topStories' : 'recommended'}`
            ].filter(Boolean).join(' ');
        } else if (briefingSort === 'topStories') {
            rawSearch = rawSearch.replace(/sort:recommended/i, 'sort:topStories');
        }
    }

    // Parses the article query while performing search articles.
    const parsedQuery = parseArticleQuery({ search: rawSearch, defaultSort: sort || 'desc' });
    const {
      filters = {},
      sort: sortFilter = sort || 'desc',
      limit: limitFilter = null,
      text = '',
      textMode = 'none',
      hasSearchIntent = false
    } = parsedQuery;

    const {
      saved: savedFilter = null,
      unread: unreadFilter = null,
      read: readFilter = null,
      openedOriginal: openedOriginalFilter = null,
      tag: tagFilter = null,
      seen: seenFilter = null,
      firstSeenAge: firstSeenAgeFilter = null,
      title: titleFilter = null,
      author: authorFilter = null,
      language: languageFilter = null,
      quality: qualityFilter = null,
      freshness: freshnessFilter = null,
      event = null,
      hot: hotFilter = null,
      developing: developingFilter = null,
      briefing: parsedBriefingFilter = null
    } = filters;
    // Selects the briefing filter based on whether status is briefing.
    const briefingFilter = parsedBriefingFilter ?? (status === 'briefing' ? true : null);
    // Selects the event count filter based on whether filters event count is finite.
    const eventCountFilter = Number.isFinite(filters.eventCount) ? filters.eventCount : null;
    // Developing stories are event selections whose developing article must replace the representative.
    const requiresDevelopingEventSelection = developingFilter === true
      || briefingShowOnlyDevelopingEventArticles;
    const effectiveGrouping = status === 'briefing' || requiresDevelopingEventSelection
      ? 'event'
      : filters.grouping ?? grouping;
    const effectiveIncludeDevelopingEvents = requiresDevelopingEventSelection
      ? true
      : includeDevelopingEvents;

    let dateRange = null;
    let dateToken = null;
    // Resolves the date filter to range while performing search articles.
    const resolvedDateFilter = resolveDateFilterToRange(filters.date);
    // Handles the case where resolved date filter is available.
    if (resolvedDateFilter) {
      dateRange = resolvedDateFilter.dateRange;
      dateToken = resolvedDateFilter.dateToken;
      debugLog(`\x1b[31mDate filter applied via parser: ${dateToken}\x1b[0m`);
    }

    // Selects the quoted phrase based on whether text mode is exact.
    const quotedPhrase = textMode === 'exact' ? text : null;
    const remainingTokens = textMode === 'terms' ? text.split(/\s+/) : parsedQuery.additionalTerms ?? [];

    /**
     * Determine final filter values.
     * Field filters from search string take precedence over query parameters.
     */
    // Sort: search token (sort:asc/desc/topStories/recommended/quality) overrides query param
    // Smart folder optimization: skip sort entirely (only counting articles)
    const logicalSort = normalizeArticleSort(sortFilter !== null ? sortFilter : sort);
    // Derives the sort recommended required while performing search articles.
    const sortRecommended = logicalSort === 'recommended';
    const funnel = includeDiagnostics ? createRecommendationFunnel({
      view: status === 'briefing' ? 'briefing' : 'articles', sort: logicalSort,
      briefing: { applied: briefingFilter !== null, included: briefingFilter,
        includeHotArticles: briefingIncludeHotArticles,
        minDistinctSources: briefingMinDistinctSources,
        interestOnly: briefingShowOnlyInterestMatchedArticles, developingOnly: briefingShowOnlyDevelopingEventArticles },
      grouping: effectiveGrouping
    }) : null;
    // Derives the Top Stories runtime ranking requirement.
    const sortTopStories = logicalSort === 'topStories';
    // Derives the sort quality required while performing search articles.
    const sortQuality = logicalSort === 'quality';
    // Selects the database sort based on whether value contains logical sort.
    const databaseSort = ['topStories', 'recommended', 'quality'].includes(logicalSort)
      ? 'desc'
      : logicalSort;
    debugLog(`\x1b[31mFinal sort value: "${databaseSort}" (logical: ${logicalSort}, smartFolder: ${smartFolderSearch})\x1b[0m`);

    const queryMetadata = { userId, search, tag: tagFilter, sort: logicalSort, date: dateToken };

    // Tag: search token (tag:name) overrides query param
    const workingTag = tagFilter !== null ? tagFilter : (tag || "").trim();
    debugLog(`\x1b[31mFinal tag value: "${workingTag}"\x1b[0m`);

    /**
     * If tag filter is present, fetch all article IDs with that tag.
     * Tags are stored in a separate table with articleId references.
     */
    let taggedArticleIds = null;
    // Handles the case where working tag is available.
    if (workingTag) {
      taggedArticleIds = await fetchTaggedArticleIds({ userId, tagName: workingTag });
      debugLog(`\x1b[31mFound ${taggedArticleIds.length} articles with tag "${workingTag}" for user ${userId}\x1b[0m`);

      // Snapshot consumers need the normal response even before a tag has its first match.
      if (taggedArticleIds.length === 0 && !includeSnapshot && !pagination && !funnel) {
        // Builds the empty result assembled while performing search articles.
        const emptyResult = { query: queryMetadata };

        // Selects the result based on whether count only is available.
        return countOnly
          ? { ...emptyResult, articleCount: 0 }
          : { ...emptyResult, itemIds: [] };
      }
    }

    /**
     * Determine which feeds to query based on categoryId.
     * If categoryId is "%" (all), get all feeds for the user.
     * Otherwise, get only feeds in the specified category.
     */
    const feedIds = resolvedFeedIds
      ?? await fetchFeedIds({ userId, categoryId, feedId });
    funnel?.captureQuery('owned_articles', { userId });
    funnel?.captureQuery('canonical_source_scope', { userId, feedId: feedIds, ...unfilteredCanonicalArticleWhere() });

    /**
     * Build base WHERE clause for article query.
     * Combines user/feed filtering with text search (OR on title/content)
     * and quality score thresholds.
     */
    const baseWhere = applyArticleScoreEligibility({
      userId: userId,
      feedId: feedIds,
      ...unfilteredCanonicalArticleWhere()
    }, {
      minAdvertisementScore: finalMinAdvertisementScore,
      minToneScore: finalMinToneScore,
      minOverallQualityScore: finalMinOverallQualityScore,
      minQualityScore: finalMinQualityScore
    });

    // Intersect the saved Category with the caller's scope, including preloaded folder counts.
    if (filters.categoryId !== undefined) {
      baseWhere[Op.and].push({
        feedId: {
          [Op.in]: db.sequelize.literal(
            `(SELECT id FROM feeds WHERE "userId" = ${db.sequelize.escape(userId)} ` +
            `AND "categoryId" = ${db.sequelize.escape(filters.categoryId)})`
          )
        }
      });
    }

    // Text search logic:
    baseWhere[Op.and].push(
      buildTextSearchWhereClause({
        titleFilter,
        quotedPhrase,
        remainingTokens
      })
    );

    // Apply date range filter if present (supports all date patterns)
    if (dateRange) {
      baseWhere.publishedAt = { [Op.between]: [dateRange.start, dateRange.end] };
    }
    const publishedAtBeforeAgeCutoff = baseWhere.publishedAt;
    if (publishedAfter) {
      baseWhere.publishedAt = { ...baseWhere.publishedAt, [Op.gte]: new Date(publishedAfter) };
    }

    if (publishedBefore) {
      baseWhere.publishedAt = { ...baseWhere.publishedAt, [Op.lt]: new Date(publishedBefore) };
    }

    // Apply tag filter if present (restricts to specific article IDs)
    if (taggedArticleIds !== null) {
      baseWhere.id = taggedArticleIds;
    }

    funnel?.captureQuery('score_text_date_tag_filters', baseWhere);
    // Builds the article search query while performing search articles.
    const articleQuery = buildArticleSearchQuery({
      baseWhere,
      smartFolderSearch,
      sortRecommended,
      sortTopStories,
      sortQuality,
      prioritizeHighTrust,
      workingSort: databaseSort,
      qualityFilter,
      freshnessFilter,
      savedFilter,
      unreadFilter: unreadOnly ? true : unreadFilter,
      readFilter: unreadOnly ? null : readFilter,
      openedOriginalFilter,
      seenFilter,
      hotFilter,
      status,
      hasSearchIntent,
      event,
      developingFilter,
      briefingFilter,
      briefingIncludeHotArticles,
      briefingMinDistinctSources,
      briefingShowOnlyInterestMatchedArticles,
      briefingShowOnlyDevelopingEventArticles,
      includeDevelopingEvents: effectiveIncludeDevelopingEvents,
      grouping: effectiveGrouping,
      groupingExplicit: filters.grouping != null,
      eventCountFilter,
      firstSeenAgeFilter,
      authorFilter,
      languageFilter,
      onEligibilityStage: funnel?.captureQuery
    });

    if (filters.minArticleIdExclusive != null) {
      appendCursorCondition(articleQuery.where, { id: { [Op.gt]: filters.minArticleIdExclusive } });
    }
    if (includeSnapshot && status === 'unread') articleQuery.attributes.push('status');

    debugLog(`\x1b[36mQuery attributes: ${articleQuery.attributes.join(", ")} (smartFolder: ${smartFolderSearch})\x1b[0m`);
    // Handles the case where first seen age filter is available.
    if (firstSeenAgeFilter) {
      const { value, unit } = firstSeenAgeFilter;
      debugLog(`\x1b[31mFirst-seen age filter applied: firstSeen is null or within the last ${value}${unit}.\x1b[0m`);
    }

    // Coerces the runtime filters required into the representation required while performing search articles.
    const runtimeFiltersRequired = Boolean(qualityFilter || freshnessFilter);
    const needsHighTrustRuntimeSort = prioritizeHighTrust;
    // Selects the result limit based on the expression, saved-view default, and caller ceiling.
    const requestedResultLimit = limitFilter || (smartFolderSearch ? limitCount : null);
    const resultLimit = normalizedExecutionBounds
      ? Math.min(
          requestedResultLimit ?? normalizedExecutionBounds.maxResults,
          normalizedExecutionBounds.maxResults
        )
      : requestedResultLimit;

    // Limited queries must rank and limit the full collection before checking which results arrived.
    const filterArrivalsAfterLimit = minArticleIdExclusive !== null && Boolean(
      resultLimit || (!smartFolderSearch && hasSearchIntent && rawSearch !== '%')
    );
    if (minArticleIdExclusive !== null && !filterArrivalsAfterLimit) {
      appendCursorCondition(articleQuery.where, {
        id: { [Op.gt]: minArticleIdExclusive }
      });
    }

    // Handles the case where count only is available and runtime filters required is unavailable.
    if (countOnly && !runtimeFiltersRequired && !filterArrivalsAfterLimit) {
      const articleCount = resultLimit
        ? await executeSearchBoundedCount({ ...articleQuery, limit: resultLimit })
        : await executeSearchCount(articleQuery);

      debugLog(`\x1b[31mCounted ${articleCount} articles matching query for user ${userId}\x1b[0m`);

      return {
        query: queryMetadata,
        articleCount
      };
    }

    if (pagination) {
      if (
        !['asc', 'desc'].includes(logicalSort)
        || runtimeFiltersRequired
        || needsHighTrustRuntimeSort
      ) {
        throw new ArticleSearchCursorError(
          'CURSOR_SORT_UNSUPPORTED',
          'Cursor pagination is unavailable for this article ordering.',
          422
        );
      }

      const pageSize = pagination.pageSize;
      const cursorQuery = {
        search: rawSearch,
        categoryId: String(categoryId ?? '%'),
        feedId: String(feedId ?? '%'),
        status: String(status ?? 'unread'),
        tag: workingTag || null,
        sort: logicalSort,
        grouping: effectiveGrouping,
        includeDevelopingEvents: effectiveIncludeDevelopingEvents,
        minAdvertisementScore: Number(finalMinAdvertisementScore),
        minToneScore: Number(finalMinToneScore),
        minOverallQualityScore: Number(finalMinOverallQualityScore),
        minQualityScore: Number(finalMinQualityScore),
        prioritizeHighTrust,
        dateFrom: dateRange?.start?.toISOString?.() || null,
        dateTo: dateRange?.end?.toISOString?.() || null,
        publishedAfter,
        publishedBefore,
        pageSize,
        resultLimit: resultLimit || null
      };
      const queryHash = fingerprintArticleSearch(cursorQuery);
      const parsedCursor = pagination.cursor
        ? parseArticleSearchCursor(pagination.cursor, {
          userId,
          queryHash,
          sort: logicalSort
        })
        : null;
      const snapshotMaxArticleId = parsedCursor?.snapshotMaxArticleId
        ?? Number(await Article.max('id', { where: { userId } }) || 0);
      appendCursorCondition(articleQuery.where, {
        id: { [Op.lte]: snapshotMaxArticleId }
      });
      const effectiveResultLimit = resultLimit
        || (!smartFolderSearch && hasSearchIntent && rawSearch !== '%' ? 500 : null);
      const counts = parsedCursor ?? await executeCursorCounts(
        articleQuery, status === 'unread' && effectiveResultLimit === null
      );
      const totalCount = effectiveResultLimit === null
        ? counts.totalCount
        : Math.min(counts.totalCount, effectiveResultLimit);
      const { sourceCount } = counts;
      let oldestPublishedAt = null;
      if (includeOldestPublishedAt && !parsedCursor) {
        const oldestWhere = {
          ...articleQuery.where,
          [Op.and]: [...(articleQuery.where[Op.and] || [])]
        };
        if (oldestBeforeAgeCutoff) {
          if (publishedAtBeforeAgeCutoff) oldestWhere.publishedAt = publishedAtBeforeAgeCutoff;
          else delete oldestWhere.publishedAt;
        }
        if (effectiveResultLimit !== null) {
          const rows = await executeSearch({
            ...articleQuery, where: oldestWhere, attributes: ['id', 'publishedAt'], limit: effectiveResultLimit
          });
          oldestPublishedAt = rows.reduce((oldest, row) => {
            const publishedAt = articleValue(row, 'publishedAt');
            return publishedAt && (!oldest || publishedAt < oldest) ? publishedAt : oldest;
          }, null);
        } else {
          oldestPublishedAt = await Article.min('publishedAt', { where: oldestWhere });
        }
      }
      // The full unread result boundary differs from the library-wide pagination snapshot.
      let highestUnreadArticleId;
      if (!parsedCursor && status === 'unread') {
        if (effectiveResultLimit !== null) {
          const rows = await executeSearch({ ...articleQuery, attributes: ['id', 'status'], limit: effectiveResultLimit });
          highestUnreadArticleId = rows.reduce((max, row) => row.status === 'unread' ? Math.max(max, Number(row.id)) : max, 0);
        } else {
          highestUnreadArticleId = counts.highestUnreadArticleId;
        }
      }
      if (parsedCursor) {
        applyCursorPosition(articleQuery, logicalSort, parsedCursor.position);
      }

      const consumedCount = parsedCursor?.consumedCount || 0;
      const remainingCount = effectiveResultLimit === null
        ? null
        : Math.max(0, effectiveResultLimit - consumedCount);
      const pageCapacity = remainingCount === null
        ? pageSize
        : Math.min(pageSize, remainingCount);
      const requestedRowCount = pageCapacity > 0 ? pageCapacity + 1 : 0;
      // Keep microseconds across page requests. The driver truncates timestamptz to JS milliseconds.
      const cursorTimestamp = db.sequelize.literal(
        `to_char(articles."publishedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
      );
      const pageRows = requestedRowCount > 0
        ? await Article.findAll({
          where: articleQuery.where,
          order: articleQuery.order,
          attributes: ['id', [cursorTimestamp, 'cursorTimestamp']],
          limit: requestedRowCount,
          raw: true
        })
        : [];
      const hasMore = pageRows.length > pageCapacity
        && (remainingCount === null || remainingCount > pageCapacity);
      const articles = pageRows.slice(0, pageCapacity);
      const itemIds = articles.map(article => articleValue(article, 'id'));
      const nextConsumedCount = consumedCount + articles.length;
      const cursorIssuedAt = Date.now();
      const nextCursor = hasMore && articles.length
        ? createArticleSearchCursor({
          userId,
          queryHash,
          sort: logicalSort,
          snapshotMaxArticleId,
          position: { publishedAt: articles.at(-1).cursorTimestamp, articleId: articles.at(-1).id },
          consumedCount: nextConsumedCount,
          totalCount,
          sourceCount,
          now: cursorIssuedAt
        })
        : null;

      if (persistSettings) {
        await Setting.upsert({
          userId,
          categoryId,
          feedId,
          status,
          sort: logicalSort,
          minAdvertisementScore: finalMinAdvertisementScore,
          minToneScore: finalMinToneScore,
          minOverallQualityScore: finalMinOverallQualityScore,
          minQualityScore: finalMinQualityScore,
          grouping: effectiveGrouping,
          includeDevelopingEvents: effectiveIncludeDevelopingEvents,
          prioritizeHighTrust: Boolean(userSettings?.prioritizeHighTrust),
          themeMode: userSettings?.themeMode ?? 'system',
          startupViewMode: userSettings?.startupViewMode ?? 'last-used'
        });
      }

      return {
        paginationVersion: 1,
        query: queryMetadata,
        totalCount,
        sourceCount,
        ...(includeOldestPublishedAt ? { oldestPublishedAt } : {}),
        snapshot: {
          snapshotMaxArticleId,
          ...(highestUnreadArticleId !== undefined ? { highestUnreadArticleId } : {}),
          expiresAt: parsedCursor
            ? new Date(parsedCursor.expiresAt).toISOString()
            : articleSearchCursorExpiresAt(cursorIssuedAt)
        },
        page: {
          itemIds,
          hasMore,
          nextCursor
        }
      };
    }

    // Capture the user's arrival boundary before loading ranked results, including empty collections.
    const snapshotMaxArticleId = includeSnapshot && !countOnly
      ? Number(await Article.max('id', { where: { userId } }) || 0)
      : null;
    if (snapshotMaxArticleId !== null) {
      appendCursorCondition(articleQuery.where, {
        id: { [Op.lte]: snapshotMaxArticleId }
      });
    }

    const runtimeOrderingRequired = sortRecommended
      || sortTopStories
      || sortQuality
      || needsHighTrustRuntimeSort;
    const boundedCandidateExecution = normalizedExecutionBounds
      && (runtimeOrderingRequired || runtimeFiltersRequired);
    if (boundedCandidateExecution && !articleQuery.order) {
      articleQuery.order = [
        ['publishedAt', 'DESC'],
        ['id', 'DESC']
      ];
    }
    const executionLimit = normalizedExecutionBounds
      ? boundedCandidateExecution
        ? normalizedExecutionBounds.maxCandidates
        : resultLimit
      : filterArrivalsAfterLimit && !runtimeOrderingRequired && !runtimeFiltersRequired
        ? resultLimit || 500
        : null;
    funnel?.captureQuery('snapshot_and_arrival_scope', articleQuery.where);

    // Fetch articles based on the prepared query and optional internal execution ceiling.
    let articles = await executeSearch({
      ...articleQuery,
      ...(executionLimit ? { limit: executionLimit } : {})
    });
    funnel?.captureArticles('candidate_execution_limit', articles);

    debugLog(`\x1b[33mFetched ${articles.length} articles from database (before in-memory filters)\x1b[0m`);

    if (sortRecommended) {
      // Read ranks by stored scores. A search can override the sidebar's status.
      const readArchive = status === 'read' && articleQuery.where.status === 'read';
      if (!readArchive) {
        await refreshExpiredArticleInterests(userId, articles, personalization?.now, personalization ?? undefined);
      }
      // Plain candidates need the same virtual fields as hydrated Articles.
      const now = Date.now();
      for (const article of articles) {
        article.freshness ??= computeArticleFreshness(article.publishedAt, now);
        if (qualityFilter) article.quality ??= computeArticleQuality(article);
      }
    }

    // Delegate all in-memory sorting and filtering to sortArticles
    if (
      !smartFolderSearch
      || sortRecommended
      || sortTopStories
      || sortQuality
      || qualityFilter
      || freshnessFilter
      || needsHighTrustRuntimeSort
    ) {
      articles = sortArticles(articles, {
        sortRecommended,
        sortTopStories,
        sortQuality,
        sortDirection: logicalSort,
        qualityFilter,
        freshnessFilter,
        prioritizeHighTrust,
        onStage: funnel?.captureArticles
      });
    } else {
      debugLog(`\x1b[33mSkipping sort for smart folder search\x1b[0m`);
    }

    let itemIds;
    // Maps source values into the result produced while performing search articles.
    itemIds = articles.map(article => article.id);

    // Applies the expression, saved-view, or trusted internal result ceiling.
    if (resultLimit && itemIds.length > resultLimit) {
      itemIds = itemIds.slice(0, resultLimit);
      debugLog(`\x1b[31mLimited search results to ${resultLimit} articles\x1b[0m`);
    // Handles the case where smart folder search is unavailable and limit filter is unavailable.
    } else if (!smartFolderSearch && !limitFilter) {
      // Limit to 500 articles when search expressions are used (non-smart folder, no explicit limit)
      const hasSearchExpression = hasSearchIntent && rawSearch !== "%";
      // Handles the case where has search expression is available and item id count exceeds 500.
      if (hasSearchExpression && itemIds.length > 500) {
        itemIds = itemIds.slice(0, 500);
        debugLog(`\x1b[31mLimited results to 500 articles due to search expression usage\x1b[0m`);
      }
    }

    debugLog(`\x1b[31mFound ${itemIds.length} articles matching query for user ${userId}\x1b[0m`);
    if (funnel) {
      const selected = new Set(itemIds.map(String));
      funnel.captureArticles('result_limit', articles.filter(article => selected.has(String(article.id))));
    }

    // Returns early when count only is available.
    if (countOnly) {
      return {
        query: queryMetadata,
        articleCount: filterArrivalsAfterLimit
          ? itemIds.filter(id => Number(id) > minArticleIdExclusive).length
          : itemIds.length
      };
    }

    // Tracks distinct item id set while performing search articles.
    const itemIdSet = new Set(itemIds.map(id => String(id)));
    // Filters source values to the entries eligible while performing search articles.
    const sourceCount = new Set(
      articles
        .filter(article => itemIdSet.has(String(articleValue(article, 'id'))))
        .map(article => articleValue(article, 'feedId'))
        .filter(feedId => feedId !== null && feedId !== undefined)
    ).size;
    const oldestPublishedAt = includeOldestPublishedAt
      ? articles.reduce((oldest, article) => {
          if (!itemIdSet.has(String(articleValue(article, 'id')))) return oldest;
          const publishedAt = articleValue(article, 'publishedAt');
          return publishedAt && (!oldest || new Date(publishedAt) < new Date(oldest)) ? publishedAt : oldest;
        }, null)
      : null;

    // Handles the case where persist settings is available.
    if (persistSettings) {
      // Update user settings (skip when tag-based query is used)
      // Note: tag is not persisted in settings currently
      debugLog(`\x1b[32mPersisting search settings for user ${userId}\x1b[0m`);
      // Builds the settings payload assembled while performing search articles.
      const settingsPayload = {
        userId: userId,
        categoryId: categoryId,
        feedId: feedId,
        status: status,
        sort: logicalSort,
        minAdvertisementScore: finalMinAdvertisementScore,
        minToneScore: finalMinToneScore,
        minOverallQualityScore: finalMinOverallQualityScore,
        minQualityScore: finalMinQualityScore,
        grouping: effectiveGrouping,
        includeDevelopingEvents: effectiveIncludeDevelopingEvents,
        prioritizeHighTrust: Boolean(userSettings?.prioritizeHighTrust),
        themeMode: userSettings?.themeMode ?? 'system',
        startupViewMode: userSettings?.startupViewMode ?? 'last-used'
      };

      // Persist atomically to avoid race conditions across concurrent requests.
      await Setting.upsert(settingsPayload);
    }

    return {
        query: queryMetadata,
        itemIds,
        sourceCount,
        ...(includeOldestPublishedAt ? { oldestPublishedAt } : {}),
        ...(funnel ? { diagnostics: await funnel.finish() } : {}),
        ...(snapshotMaxArticleId !== null ? { snapshot: {
          snapshotMaxArticleId,
          ...(status === 'unread' ? {
            highestUnreadArticleId: articles.reduce((max, article) => (
              itemIdSet.has(String(article.id)) && article.status === 'unread'
                ? Math.max(max, Number(article.id)) : max
            ), 0)
          } : {})
        } } : {})
    };
};
