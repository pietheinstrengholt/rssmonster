'use strict';

import { createHash } from 'node:crypto';
import db from '../models/index.js';
import { Transaction, Op, fn, col, literal } from 'sequelize';
import { searchArticles } from "../services/articleSearch/articleSearch.service.js";
import {
  ArticleExpressionValidationError,
  normalizeSmartFolderExpression,
  validateArticleExpression
} from '../services/articleSearch/articleQueryParser.service.js';
import { fetchFeedIds } from '../services/articleSearch/articleSearchDataAccess.service.js';
import { getSmartFolderRecommendations } from '../services/smartFolders/smartFolderLLM.js';
const { Article, Feed, Tag, SmartFolder, Setting } = db;

const SMART_FOLDER_COUNT_CONCURRENCY = 4;

const mapWithConcurrency = async (items, limit, mapper) => {
  if (!Array.isArray(items) || items.length === 0) return [];

  const results = Array(items.length);
  let index = 0;

  const workers = Array.from(
    { length: Math.min(Math.max(limit, 1), items.length) },
    async () => {
      while (index < items.length) {
        const currentIndex = index++;
        results[currentIndex] = await mapper(items[currentIndex], currentIndex);
      }
    }
  );

  await Promise.all(workers);
  return results;
};

const folderFields = ['name', 'query', 'limitCount', 'markAsReadOnScroll'];
const definition = folder => folderFields.map(field => folder[field]);
const folderRevision = folders => createHash('sha256')
  .update(JSON.stringify(folders.map(folder => [folder.id, ...definition(folder)]).sort((a, b) => a[0] - b[0])))
  .digest('hex');

const getSmartFolderCountsForUser = async (userId, folders) => {
  const [smartFolders, userSettings, resolvedFeedIds] = await Promise.all([
    folders ?? SmartFolder.findAll({
      where: { userId },
      attributes: ['id', 'name', 'query', 'limitCount'],
      order: [['name', 'ASC']]
    }),
    Setting.findOne({
      where: { userId },
      attributes: ['minAdvertisementScore', 'minToneScore', 'minQualityScore', 'minOverallQualityScore']
    }),
    fetchFeedIds({ userId, categoryId: '%', feedId: '%' })
  ]);

  const minAdvertisementScore = userSettings?.minAdvertisementScore ?? 0;
  const minToneScore = userSettings?.minToneScore ?? 0;
  const minOverallQualityScore = userSettings?.minOverallQualityScore ?? 0;
  const minQualityScore = userSettings?.minQualityScore ?? 0;

  return mapWithConcurrency(smartFolders, SMART_FOLDER_COUNT_CONCURRENCY, async folder => {
    try {
      const result = await searchArticles({
        userId,
        search: normalizeSmartFolderExpression(folder.query),
        minAdvertisementScore,
        minToneScore,
        minOverallQualityScore,
        minQualityScore,
        resolvedFeedIds,
        smartFolderSearch: true,
        limitCount: folder.limitCount || 50,
        countOnly: true
      });

      return {
        id: folder.id,
        ArticleCount: result.articleCount
      };
    } catch (error) {
      console.warn('Smart Folder count unavailable', { userId, folderId: folder.id, code: error.code || error.name });
      return {
        id: folder.id,
        ArticleCount: null
      };
    }
  });
};

/* ---------------------------------------------------
 * GET /api/smartfolders
 * --------------------------------------------------- */
const getSmartFolders = async (req, res, next) => {
  try {
    const userId = req.userData.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    const withCounts = req.query?.withCounts !== 'false';

    const smartFolders = await SmartFolder.findAll({
      where: { userId },
      attributes: ['id', 'name', 'query', 'limitCount', 'markAsReadOnScroll'],
      order: [['name', 'ASC']]
    });

    const revision = folderRevision(smartFolders);
    if (withCounts) {
      const counts = await getSmartFolderCountsForUser(userId, smartFolders);
      const countMap = new Map(counts.map(item => [item.id, item.ArticleCount]));

      for (const folder of smartFolders) {
        folder.dataValues.ArticleCount = countMap.get(folder.id) ?? null;
      }
    }

    for (const folder of smartFolders) {
      folder.dataValues.query = normalizeSmartFolderExpression(folder.query);
    }
    res.status(200).json({ total: smartFolders.length, smartFolders, revision });
  } catch (err) {
    next(err);
  }
};

const getSmartFolderCounts = async (req, res, next) => {
  try {
    const userId = req.userData.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    const smartFolders = await getSmartFolderCountsForUser(userId);
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json({ total: smartFolders.length, smartFolders });
  } catch (err) {
    next(err);
  }
};

/* ---------------------------------------------------
 * POST /api/smartfolders
 * --------------------------------------------------- */
const postSmartFolder = async (req, res, next) => {
  try {
    const userId = req.userData.userId;
    const smartFolders = req.body?.smartFolders;

    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    if (!Array.isArray(smartFolders)) {
      return res.status(400).json({ error: 'Expected a smartFolders array.' });
    }

    // Empty placeholders for new folders are ignored, but dropping an existing ID would delete it.
    if (smartFolders.some(folder => folder?.id != null && !folder.name && !folder.query)) {
      return res.status(400).json({ error: 'An existing Smart Folder needs a name or query.' });
    }

    const payload = smartFolders
      .filter(sf => sf && (sf.name || sf.query))
      .map(sf => ({
        userId,
        ...(sf.id != null ? { id: sf.id } : {}),
        name: sf.name || '',
        query: sf.query || '',
        limitCount: sf.limitCount || 50,
        markAsReadOnScroll: sf.markAsReadOnScroll === undefined
          ? false
          : sf.markAsReadOnScroll
      }));

    if (smartFolders.length && !payload.length) {
      return res.status(400).json({ error: 'Send an empty array to clear all Smart Folders.' });
    }

    for (const [index, smartFolder] of payload.entries()) {
      if (typeof smartFolder.markAsReadOnScroll !== 'boolean') {
        return res.status(400).json({
          error: {
            code: 'SMART_FOLDER_INVALID_MARK_AS_READ_ON_SCROLL',
            message: 'markAsReadOnScroll must be a boolean.',
            index
          }
        });
      }

      try {
        const parsedExpression = validateArticleExpression(smartFolder.query);
        smartFolder.query = normalizeSmartFolderExpression(smartFolder.query);
        validateArticleExpression(smartFolder.query);
        if (
          smartFolder.markAsReadOnScroll &&
          parsedExpression.filters.unread !== true
        ) {
          return res.status(400).json({
            error: {
              code: 'SMART_FOLDER_MARK_AS_READ_ON_SCROLL_REQUIRES_UNREAD',
              message: 'markAsReadOnScroll requires unread:true.',
              index
            }
          });
        }
      } catch (error) {
        if (error instanceof ArticleExpressionValidationError) {
          return res.status(400).json({
            error: {
              code: error.code,
              message: error.message,
              index
            }
          });
        }
        throw error;
      }
    }

    // SQLite needs the write lock before reading the revision. MySQL locks the owner below.
    const created = await db.sequelize.transaction({ type: Transaction.TYPES.IMMEDIATE }, async transaction => {
      // Lock the owner even when the collection is empty, so two first saves cannot both win.
      const owner = await db.User.findByPk(userId, { attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });
      if (!owner) return null;
      const existing = await SmartFolder.findAll({ where: { userId }, transaction });
      if (req.body.revision !== folderRevision(existing)) return null;

      const remaining = new Map(existing.map(folder => [folder.id, folder]));
      const updates = [];
      const additions = [];
      for (const folder of payload) {
        if (folder.id == null) {
          additions.push(folder);
          continue;
        }
        const original = remaining.get(folder.id);
        if (!original) return null;
        remaining.delete(folder.id);
        if (folderFields.some(field => original[field] !== folder[field])) updates.push(folder);
      }

      if (remaining.size) await SmartFolder.destroy({ where: { userId, id: [...remaining.keys()] }, transaction });
      if (updates.length) {
        await SmartFolder.bulkCreate(updates, { transaction, updateOnDuplicate: [...folderFields, 'updatedAt'] });
      }
      const inserted = additions.length ? await SmartFolder.bulkCreate(additions, { transaction }) : [];
      let index = 0;
      return payload.map(folder => folder.id == null ? inserted[index++] : folder);
    });
    if (!created) {
      return res.status(409).json({ error: {
        code: 'SMART_FOLDER_CONFLICT',
        message: 'Smart Folders changed. Reload the latest folders before saving again.'
      } });
    }

    res.status(201).json({ total: created.length, smartFolders: created });
  } catch (err) {
    next(err);
  }
};

/* ---------------------------------------------------
 * Internal: collect Smart Folder insights (STEP 2)
 * Articles + Feeds + Tags
 * --------------------------------------------------- */
const collectSmartFolderSignals = async (
  userId,
  { days = 365, maxSavedTitles = 500 } = {}
) => {
  const since = new Date(Date.now() - days * 86400000);

  const [articleStats, feeds, tagStats, savedArticles, existingSmartFolders] = await Promise.all([
    Article.findAll({
      where: {
        userId,
        publishedAt: { [Op.gte]: since }
      },
      attributes: [
        'feedId',
        [fn('COUNT', col('id')), 'total'],
        [fn('SUM', literal(`CASE WHEN status = 'unread' THEN 1 ELSE 0 END`)), 'unread'],
        [fn('SUM', literal(`CASE WHEN status = 'read' THEN 1 ELSE 0 END`)), 'read'],
        [fn('SUM', literal(`CASE WHEN openedOriginalCount > 0 THEN 1 ELSE 0 END`)), 'openedOriginal'],
        [fn('SUM', literal(`CASE WHEN savedInd = 1 THEN 1 ELSE 0 END`)), 'saved']
      ],
      group: ['feedId'],
      raw: true
    }),
    Feed.findAll({
      where: { userId },
      attributes: ['id', 'feedName'],
      raw: true
    }),
    Tag.findAll({
      where: { userId },
      attributes: [
        'name',
        [fn('COUNT', col('name')), 'count']
      ],
      group: ['name'],
      order: [[literal('count'), 'DESC']],
      raw: true
    }),
    Article.findAll({
      where: {
        userId,
        savedInd: 1,
        publishedAt: { [Op.gte]: since }
      },
      attributes: ['title', 'publishedAt', 'feedId'],
      order: [['publishedAt', 'DESC']],
      limit: maxSavedTitles,
      raw: true
    }),
    SmartFolder.findAll({
      where: { userId },
      attributes: ['name', 'query'],
      raw: true
    })
  ]);

  const feedMap = new Map();
  for (const feed of feeds) {
    feedMap.set(feed.id, {
      name: feed.feedName,
      total: 0,
      unread: 0,
      read: 0,
      openedOriginal: 0,
      saved: 0
    });
  }

  for (const stat of articleStats) {
    const feed = feedMap.get(stat.feedId);
    if (!feed) continue;

    feed.total = Number(stat.total) || 0;
    feed.unread = Number(stat.unread) || 0;
    feed.read = Number(stat.read) || 0;
    feed.openedOriginal = Number(stat.openedOriginal) || 0;
    feed.saved = Number(stat.saved) || 0;
  }

  /* -----------------------------------
   * Engagement summary
   * ----------------------------------- */
  const engagement = {
    totalArticles: 0,
    unread: 0,
    read: 0,
    openedOriginal: 0,
    saved: 0
  };

  for (const f of feedMap.values()) {
    engagement.totalArticles += f.total;
    engagement.unread += f.unread;
    engagement.read += f.read;
    engagement.openedOriginal += f.openedOriginal;
    engagement.saved += f.saved;
  }

  // Map feedId to feedName
  const feedNames = new Map();
  for (const feed of feeds) {
    feedNames.set(feed.id, feed.feedName);
  }

  return {
    window: { days },
    engagement,
    feeds: Array.from(feedMap.values()),
    tags: tagStats.map(t => ({
      name: t.name,
      count: Number(t.count) || 0
    })),
    savedItems: savedArticles.map(a => ({
      feed: feedNames.get(a.feedId),
      title: a.title
    })),
    existingSmartFolders
  };
};

const distillSmartFolderInsights = (raw) => {
  /* -----------------------------------
   * Feed filtering + ranking
   * ----------------------------------- */
  const feeds = raw.feeds
    .filter(f =>
      f.total >= 5 ||
      f.saved > 0 ||
      (f.total > 0 && f.unread / f.total >= 0.7)
    )
    .map(f => ({
      name: f.name,
      unreadRatio: f.total
        ? Number((f.unread / f.total).toFixed(2))
        : 0,
      saved: f.saved,
      volume: f.total
    }))
    .sort((a, b) => b.volume - a.volume)
    .slice(0, 15)
    .map(({ name, unreadRatio, saved }) => ({
      name,
      unreadRatio,
      saved
    }));

  /* -----------------------------------
   * Tag compression
   * ----------------------------------- */
  const topTags = raw.tags.slice(0, 12).map(t => t.name);

  /* -----------------------------------
   * Saved article overview
   * ----------------------------------- */
  const savedItems = Array.isArray(raw.savedItems)
    ? raw.savedItems.slice(0, 10).map(item => ({
        feed: item.feed,
        title: item.title
      }))
    : [];

  /* -----------------------------------
   * Engagement ratios
   * ----------------------------------- */
  const unreadRatio =
    raw.engagement.totalArticles > 0
      ? Number(
          (raw.engagement.unread / raw.engagement.totalArticles).toFixed(2)
        )
      : 0;

  return {
    window: `last ${raw.window.days} days`,

    engagement: {
      unreadRatio,
      savedArticles: raw.engagement.saved
    },

    feeds,

    interests: {
      topTags,
      longTailTagCount: Math.max(raw.tags.length - topTags.length, 0)
    },

    savedItems,

    existingSmartFolders: raw.existingSmartFolders || []
  };
};

/* ---------------------------------------------------
 * GET /api/smartfolders/insights
 * --------------------------------------------------- */
const getSmartFolderInsights = async (req, res, next) => {
  try {
    const userId = req.userData.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const days = Number(req.query.days) || 30;

    const rawInsights = await collectSmartFolderSignals(userId, { days });
    const distilledInsights = distillSmartFolderInsights(rawInsights);
    const recommendations = await getSmartFolderRecommendations({ insights: distilledInsights });

    res.status(200).json({
      insights: distilledInsights,
      recommendations
    });
  } catch (err) {
    next(err);
  }
};

/* ---------------------------------------------------
 * Exports
 * --------------------------------------------------- */
export default {
  getSmartFolders,
  getSmartFolderCounts,
  postSmartFolder,
  collectSmartFolderSignals,
  getSmartFolderInsights
};
