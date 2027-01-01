import db from '../models/index.js';
const { Feed, Category, Article, BriefingPreference, sequelize } = db;

import Sequelize from "sequelize";
import { briefingEligibilitySql } from '../services/articleSearch/briefingEligibility.service.js';
import { buildVisibleArticleWhere } from '../services/articles/visibleArticleScope.js';

const DEFAULT_BRIEFING_SELECTION_PERIOD = '7d';
const OVERVIEW_FEED_ATTRIBUTES = [
  'id',
  'categoryId',
  'pinned',
  'createdAt',
  'lastArticleReceivedAt',
  'lastAttemptAt',
  'initialImportCompletedAt',
  'nextFetchAt',
  'feedName',
  'sourceAffinity',
  'feedDesc',
  'url',
  'authenticationType',
  'authenticationUsername',
  'favicon',
  'errorCount',
  'errorMessage',
  'errorSince',
  'status',
  'updateIntervalMinutes',
  'ongoingAdmissionWindowDays',
  'feedTags',
  'itemFilter',
  'generateEmbeddings',
  'applyAiAnalysis'
];
const OVERVIEW_COUNT_FIELDS = [
  'briefingCount',
  'unreadCount',
  'individualUnreadCount',
  'readCount',
  'savedCount',
  'hotCount',
  'openedOriginalCount'
];

// Keep the UTC offset explicit when binding PostgreSQL timestamps.
const formatDatabaseTimestamp = date => date.toISOString();

const buildCategoriesStructure = categoriesRaw => categoriesRaw.map(categoryRow => {
  const category = categoryRow.get({ plain: true });

  category.readCount = 0;
  category.unreadCount = 0;
  category.briefingCount = 0;
  category.savedCount = 0;
  category.hotCount = 0;
  category.openedOriginalCount = 0;

  category.feeds = (category.feeds || []).map(feed => ({
    ...feed,
    readCount: 0,
    unreadCount: 0,
    briefingCount: 0,
    savedCount: 0,
    hotCount: 0,
    openedOriginalCount: 0
  }));

  return category;
});

const buildCategoryFeedMaps = categories => {
  const categoryMap = {};
  const feedMap = {};

  categories.forEach(category => {
    categoryMap[category.id] = category;
    category.feeds.forEach(feed => {
      feedMap[feed.id] = { feed, category };
    });
  });

  return { categoryMap, feedMap };
};

const loadCategoriesStructure = userId => Category.findAll({
  where: { userId },
  attributes: ['id', 'name', 'categoryOrder', 'iconName', 'clusteringBehavior', 'pinned'],
  include: [{
    model: Feed,
    attributes: OVERVIEW_FEED_ATTRIBUTES,
    required: false
  }],
  order: ['categoryOrder', 'name', [Feed, 'feedOrder', 'ASC NULLS LAST'], [Feed, 'id', 'ASC']]
});

// The Briefing list always groups Events, even while the ordinary list is ungrouped.
const OVERVIEW_EVENT = '"articles->event"';
const eventSelectionSql = includeDevelopingEvents => {
  const representative = `${OVERVIEW_EVENT}."representativeArticleId"`;
  const selected = includeDevelopingEvents
    ? `COALESCE(${OVERVIEW_EVENT}."developingArticleId", ${representative})`
    : representative;
  return `(articles."eventId" IS NULL OR articles.id = ${selected})`;
};

// Loads the user's preferences and builds the shared Daily Briefing count predicate.
const loadBriefingCountConfig = async (userId, includeDevelopingEvents) => {
  const briefingPreferences = await BriefingPreference.findOne({
    where: { userId },
    attributes: [
      'selectionPeriod',
      'includeHotArticles',
      'includeOnlyUnreadArticles',
      'markAsReadOnScroll',
      'minDistinctSources',
      'prioritizeHighTrust',
      'showOnlyInterestMatchedArticles',
      'showOnlyDevelopingEventArticles'
    ],
    raw: true
  });
  const briefingSelectionPeriod = briefingPreferences?.selectionPeriod === '24h'
    ? '24h'
    : DEFAULT_BRIEFING_SELECTION_PERIOD;
  const briefingWindowDays = briefingSelectionPeriod === '24h' ? 1 : 7;
  const briefingIncludeOnlyUnreadArticles = Boolean(
    Number(briefingPreferences?.includeOnlyUnreadArticles)
  );
  const briefingMarkAsReadOnScroll = briefingIncludeOnlyUnreadArticles && Boolean(
    Number(briefingPreferences?.markAsReadOnScroll)
  );
  const briefingStatusCondition = briefingIncludeOnlyUnreadArticles
    ? "AND articles.status = 'unread'"
    : '';
  const briefingMinDistinctSources = Number(briefingPreferences?.minDistinctSources) || 1;
  const briefingPrioritizeHighTrust = Boolean(
    Number(briefingPreferences?.prioritizeHighTrust)
  );
  const briefingShowOnlyDevelopingEventArticles = Boolean(
    Number(briefingPreferences?.showOnlyDevelopingEventArticles)
  );
  const briefingPublishedTo = new Date();
  const briefingPublishedFrom = new Date(
    briefingPublishedTo.getTime() - briefingWindowDays * 24 * 60 * 60 * 1000
  );
  const briefingEligibility = briefingEligibilitySql({
    includeHotArticles: Boolean(Number(briefingPreferences?.includeHotArticles ?? true)),
    minDistinctSources: briefingMinDistinctSources,
    showOnlyInterestMatchedArticles: Boolean(
      Number(briefingPreferences?.showOnlyInterestMatchedArticles)
    ),
    showOnlyDevelopingEventArticles: briefingShowOnlyDevelopingEventArticles
  }, { joinedEvent: OVERVIEW_EVENT });

  return {
    briefingSelectionPeriod,
    briefingIncludeOnlyUnreadArticles,
    briefingMarkAsReadOnScroll,
    briefingMinDistinctSources,
    briefingPrioritizeHighTrust,
    briefingShowOnlyDevelopingEventArticles,
    replacements: {
      briefingPublishedFrom: formatDatabaseTimestamp(briefingPublishedFrom),
      briefingPublishedTo: formatDatabaseTimestamp(briefingPublishedTo)
    },
    // A future publication enters the window and an older one leaves without a write.
    nextChangeSql: `LEAST(
      MIN(articles."publishedAt") FILTER (WHERE articles."publishedAt" > :briefingPublishedTo),
      MIN(articles."publishedAt") FILTER (WHERE articles."publishedAt" >= :briefingPublishedFrom)
        + INTERVAL '${briefingWindowDays * 24} hours'
    )`,
    countSql: `COUNT(CASE WHEN
      articles."publishedAt" >= :briefingPublishedFrom
      AND articles."publishedAt" <= :briefingPublishedTo
      AND ${eventSelectionSql(includeDevelopingEvents || briefingShowOnlyDevelopingEventArticles)}
      AND ${briefingEligibility}
      ${briefingStatusCondition}
    THEN 1 END)`
  };
};

// Sums the per-feed aggregation into the global overview counts.
const buildOverviewTotals = (groupedRows, briefingConfig) => {
  const totals = groupedRows.reduce((result, row) => {
    for (const field of OVERVIEW_COUNT_FIELDS) result[field] += Number(row[field]) || 0;
    return result;
  }, Object.fromEntries(OVERVIEW_COUNT_FIELDS.map(field => [field, 0])));

  return {
    briefingSelectionPeriod: briefingConfig.briefingSelectionPeriod,
    briefingIncludeOnlyUnreadArticles: briefingConfig.briefingIncludeOnlyUnreadArticles,
    briefingMarkAsReadOnScroll: briefingConfig.briefingMarkAsReadOnScroll,
    briefingMinDistinctSources: briefingConfig.briefingMinDistinctSources,
    briefingPrioritizeHighTrust: briefingConfig.briefingPrioritizeHighTrust,
    briefingShowOnlyDevelopingEventArticles:
      briefingConfig.briefingShowOnlyDevelopingEventArticles,
    ...totals
  };
};

const loadGroupedFeedCounts = (baseWhere, briefingConfig, grouping, includeDevelopingEvents) => {
  const selection = grouping === 'event' ? ` AND ${eventSelectionSql(includeDevelopingEvents)}` : '';
  const count = condition => Sequelize.literal(`COUNT(*) FILTER (WHERE ${condition}${selection})`);

  return Feed.findAll({
    include: [{
      model: Article,
      attributes: [],
      where: baseWhere,
      include: [{
        association: 'event',
        attributes: [],
        required: false,
        where: { userId: baseWhere.userId }
      }]
    }],
    attributes: [
      'categoryId',
      ['id', 'feedId'],
      [Sequelize.literal(briefingConfig.countSql), 'briefingCount'],
      [Sequelize.literal(briefingConfig.nextChangeSql), 'nextChange'],
      [Sequelize.literal("COUNT(*) FILTER (WHERE articles.status = 'unread')"), 'individualUnreadCount'],
      [count("articles.status = 'unread'"), 'unreadCount'],
      [count("articles.status = 'read'"), 'readCount'],
      [count('articles."savedInd" = 1'), 'savedCount'],
      [count('articles."hotInd" = 1'), 'hotCount'],
      [count('articles."openedOriginalCount" > 0'), 'openedOriginalCount']
    ],
    replacements: briefingConfig.replacements,
    group: ['feeds.categoryId', 'feeds.id'],
    order: ['id'],
    raw: true
  });
};

const loadCounts = async (userId, grouping, developing) => {
  const [scope, config] = await Promise.all([
    buildVisibleArticleWhere(userId),
    loadBriefingCountConfig(userId, developing)
  ]);
  const grouped = await loadGroupedFeedCounts(scope, config, grouping, developing);
  return { grouped, totals: buildOverviewTotals(grouped, config) };
};

// Only share counts. The full overview always loads fresh Feed and Category metadata.
const overviewCounts = async req => {
  const { userId, accountKey } = req.userData;
  const grouping = req.body?.grouping === 'event' ? 'event' : 'none';
  const developing = req.body?.includeDevelopingEvents === true;
  const account = await db.OverviewRevision.findByPk(userId, { raw: true });
  if (!account) return loadCounts(userId, grouping, developing);
  const cache = req.app.locals.overviewCounts;
  const key = `${userId}:${accountKey}:${grouping}:${developing}`;
  const entry = cache.get(key);
  const now = Date.now();
  if (entry && entry.revision === account.revision && entry.expires > now) return entry.result;

  // Share in-flight work without letting a failed request evict a newer entry.
  const result = loadCounts(userId, grouping, developing);
  cache.delete(key);
  if (cache.size >= 256) cache.delete(cache.keys().next().value);
  const pending = { revision: account.revision, expires: now + 15000, result };
  cache.set(key, pending);
  result.then(({ grouped }) => {
    for (const row of grouped) {
      if (row.nextChange) pending.expires = Math.min(pending.expires, new Date(row.nextChange).getTime());
    }
  }, () => {
    if (cache.get(key) === pending) cache.delete(key);
  });
  return result;
};

const mergeCountsIntoStructure = (categories, groupedRows) => {
  const { feedMap } = buildCategoryFeedMaps(categories);

  groupedRows.forEach(row => {
    const feedEntry = feedMap[row.feedId];
    if (!feedEntry) return;

    const unread = Number(row.unreadCount) || 0;
    const read = Number(row.readCount) || 0;
    const briefing = Number(row.briefingCount) || 0;
    const saved = Number(row.savedCount) || 0;
    const hot = Number(row.hotCount) || 0;
    const openedOriginal = Number(row.openedOriginalCount) || 0;

    feedEntry.feed.unreadCount = unread;
    feedEntry.feed.readCount = read;
    feedEntry.feed.briefingCount = briefing;
    feedEntry.feed.savedCount = saved;
    feedEntry.feed.hotCount = hot;
    feedEntry.feed.openedOriginalCount = openedOriginal;

    feedEntry.category.unreadCount += unread;
    feedEntry.category.readCount += read;
    feedEntry.category.briefingCount += briefing;
    feedEntry.category.savedCount += saved;
    feedEntry.category.hotCount += hot;
    feedEntry.category.openedOriginalCount += openedOriginal;
  });

  return categories;
};

// Builds the sparse count-only hierarchy consumed by clients with cached overview structure.
const buildCountSnapshot = groupedRows => {
  const categories = new Map();

  groupedRows.forEach(row => {
    const counts = Object.fromEntries(
      OVERVIEW_COUNT_FIELDS.map(field => [field, Number(row[field]) || 0])
    );
    let category = categories.get(row.categoryId);
    if (!category) {
      category = {
        id: row.categoryId,
        briefingCount: 0,
        unreadCount: 0,
        readCount: 0,
        savedCount: 0,
        hotCount: 0,
        openedOriginalCount: 0,
        feeds: []
      };
      categories.set(row.categoryId, category);
    }

    for (const field of Object.keys(counts)) category[field] += counts[field];
    category.feeds.push({ id: row.feedId, categoryId: row.categoryId, ...counts });
  });

  return [...categories.values()];
};

// Loads the user's category and feed structure without article counts.
export const getOverviewLite = async (req, res, _next) => {
  const userId = req.userData.userId;

  if (!userId) {
    return res.status(401).json({ error: 'Unauthorized: missing userId' });
  }

  try {
    const categoriesRaw = await loadCategoriesStructure(userId);
    const categories = buildCategoriesStructure(categoriesRaw);

    return res.status(200).json({
      total: 0,
      readCount: 0,
      unreadCount: 0,
      savedCount: 0,
      hotCount: 0,
      openedOriginalCount: 0,
      categories
    });
  } catch (err) {
    console.error('Error in getOverviewLite:', err);
    return res.status(500).json({ error: 'Unable to load overview' });
  }
};

// Loads the user's article counts grouped into their category and feed structure.
export const getOverviewCounts = async (req, res, _next) => {
  const userId = req.userData.userId;

  if (!userId) {
    return res.status(401).json({ error: 'Unauthorized: missing userId' });
  }

  try {
    const { grouped, totals } = await overviewCounts(req);

    return res.status(200).json({
      total: totals.unreadCount + totals.readCount,
      ...totals,
      categories: buildCountSnapshot(grouped)
    });
  } catch (err) {
    console.error('Error in getOverviewCounts:', err);
    return res.status(500).json({ error: 'Unable to load overview counts' });
  }
};

// Loads the user's complete category, feed, and article count overview.
export const getOverview = async (req, res, _next) => {
  const userId = req.userData.userId;

  if (!userId) {
    return res.status(401).json({ error: 'Unauthorized: missing userId' });
  }

  try {
    const [categoriesRaw, { grouped, totals }] = await Promise.all([
      loadCategoriesStructure(userId),
      overviewCounts(req)
    ]);
    const categories = buildCategoriesStructure(categoriesRaw);

    mergeCountsIntoStructure(categories, grouped);

    return res.status(200).json({
      total: totals.unreadCount + totals.readCount,
      ...totals,
      categories
    });

  } catch (err) {
    console.error('Error in getOverview:', err);
    return res.status(500).json({ error: 'Unable to load overview' });
  }
};

// Updates the display order of categories owned by the user.
export const categoryUpdateOrder = async (req, res, _next) => {

  const userId = req.userData.userId;

  if (!userId) {
    return res.status(401).json({ error: 'Unauthorized: missing userId' });
  }

  //categories are received in the preferred order
  const order = req.body.order;

  if (order === undefined) {
    return res.status(400).json({
      message: "order is not set"
    });
  }

  try {
    if (order.length > 0) {
      await sequelize.transaction(async transaction => {
        await Promise.all(order.map((item, categoryOrder) =>
          Category.update({
            categoryOrder
          }, {
            where: {
              userId: userId,
              id: item
            },
            transaction
          })
        ));
      });
    }

    return res.status(200).json("order updated");
  } catch (err) {
    console.error('Error in categoryUpdateOrder:', err);
    return res.status(500).json({ error: 'Unable to update category order' });
  }
};

// A stale sidebar must not reorder a different set of subscriptions.
export const feedUpdateOrder = async (req, res) => {
  const userId = req.userData.userId;
  if (!userId) return res.status(401).json({ error: 'Unauthorized: missing userId' });

  const { categoryId, order } = req.body;
  const validId = id => Number.isSafeInteger(id) && id > 0 && id <= 2147483647;
  if (!validId(categoryId) || !Array.isArray(order) || !order.length ||
      !order.every(validId) || new Set(order).size !== order.length) {
    return res.status(400).json({ error: 'Invalid category or feed order' });
  }

  try {
    const saved = await sequelize.transaction(async transaction => {
      const feeds = await Feed.findAll({
        attributes: ['id'],
        where: { userId, categoryId },
        order: [['id', 'ASC']],
        transaction,
        lock: transaction.LOCK.UPDATE
      });
      const ids = new Set(feeds.map(feed => feed.id));
      if (ids.size !== order.length || !order.every(id => ids.has(id))) return false;

      await sequelize.query(`
        UPDATE feeds AS f SET "feedOrder" = position - 1
        FROM unnest($1::integer[]) WITH ORDINALITY AS sorted(id, position)
        WHERE f.id = sorted.id AND f."userId" = $2 AND f."categoryId" = $3
          AND f."feedOrder" IS DISTINCT FROM position - 1
      `, { bind: [order, userId, categoryId], transaction });
      return true;
    });
    if (!saved) return res.status(409).json({ error: 'Feed list changed. Reload and try again.' });
    return res.status(200).json('order updated');
  } catch (error) {
    console.error('Error in feedUpdateOrder:', error);
    return res.status(500).json({ error: 'Unable to update feed order' });
  }
};

// Moves a user-owned feed into a user-owned category.
export const feedChangeCategory = async (req, res, _next) => {
  const userId = req.userData.userId;

  if (!userId) {
    return res.status(401).json({ error: 'Unauthorized: missing userId' });
  }

  //categories are received in the preferred order
  const feedId = req.body.feedId;
  const categoryId = req.body.categoryId;

  if (feedId === undefined || categoryId === undefined) {
    return res.status(400).json({
      message: "feedId or categoryId is not set"
    });
  }

  try {
    const feed = await Feed.findOne({
      where: {
        id: feedId,
        userId: userId
      }
    })

    const category = await Category.findOne({
      where: {
        id: categoryId,
        userId: userId
      }
    })

    if (!feed || !category) {
      return res.status(404).json({
        message: "Feed or category not found"
      });
    }

    await feed.update({
      categoryId: category.id,
      ...(feed.categoryId !== category.id ? { feedOrder: null } : {})
    }, { where: { userId: userId } });

    return res.status(200).json(feed);
  } catch (err) {
    console.error('Error in feedChangeCategory:', err);
    return res.status(500).json({ error: 'Unable to change feed category' });
  }
};

export default {
  getOverview,
  getOverviewLite,
  getOverviewCounts,
  categoryUpdateOrder,
  feedUpdateOrder,
  feedChangeCategory
}
