import db from '../models/index.js';
const { Feed, FeedCrawlResult, Article, Category } = db;

import { rediscoverRssUrl } from '../services/feeds/rediscoverRssUrl.js';
import { getSafeInferenceErrorDetails, getSafeInferenceErrorMessage } from '../services/ai/errors.js';
import crawlController from './crawl.js';
import { crawlJobManager } from '../services/crawl/index.js';
import { normalizeTagList } from '../services/crawl/persistence/tags.js';
import { unfilteredCanonicalArticleWhere } from '../services/duplicates/articleDuplicates.js';
import { calculateFeedTrustForAllFeeds } from '../scripts/calculateFeedTrust.js';
import {
  addFeedSubscription,
  discoverFeedSubscription,
  isFeedManagementError,
  normalizeFeedUrl,
  removeFeedSubscription,
  updateFeedSubscription
} from '../services/feeds/feedManagement.js';
import { deriveFeedOverviewHealth } from '../services/feeds/feedOverviewHealth.js';
import { compileItemFilter } from '../services/crawl/filtering/itemFilter.js';
import { testHtmlXpathSource } from '../services/feeds/htmlXpath/testHtmlXpathSource.js';
import { normalizeHtmlXpathConfig } from '../services/feeds/htmlXpath/config.js';
import { FeedAuthenticationError, normalizeFeedAuthentication } from '../services/feeds/feedAuthentication.js';
import { decryptSecret, SecretEncryptionError } from '../services/secretEncryption.js';

const UPDATE_INTERVAL_MINUTES = [null, 0, 5, 15, 30, 60, 120, 360, 720, 1440];
const ADMISSION_WINDOW_DAYS = [3, 7, 14, 30, 90, 365, 1095, 1825];
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const RETRY_CRAWL_RESULT_ATTRIBUTES = [
  'id', 'status', 'errorCategory', 'durationMs', 'itemsFetched', 'articlesNew',
  'articlesUpdated', 'articlesFiltered', 'articlesUnchanged', 'articlesSkippedDeleted', 'articlesDuplicate'
];

// This function normalizes feed tag input from arrays or text fields.
const normalizeFeedTags = value => {
  if (typeof value === 'undefined') {
    return [];
  }

  const tags = Array.isArray(value)
    ? value
    : String(value).split(/[\s,]+/);

  return normalizeTagList(tags);
};

// This function validates the feed update interval selector value.
const normalizeUpdateIntervalMinutes = value => {
  if (value === null || value === '') {
    return null;
  }

  const interval = Number(value);

  if (!Number.isInteger(interval) || !UPDATE_INTERVAL_MINUTES.includes(interval)) {
    throw new Error('Invalid update interval');
  }

  return interval;
};

// Accepts the admission-window presets offered by the feed editor.
const normalizeAdmissionWindowDays = value => {
  const days = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  if (!ADMISSION_WINDOW_DAYS.includes(days)) throw new Error('Invalid ongoing admission window');
  return days;
};

// This function validates boolean feed processing controls.
const normalizeBooleanControl = (value, fieldName) => {
  if (typeof value === 'boolean') {
    return value;
  }

  throw new Error(`Invalid ${fieldName}`);
};

// This function stores non-empty item filter text while keeping the optional field nullable.
const normalizeItemFilter = value => {
  const expression = String(value ?? '');
  return expression.trim() ? expression : null;
};

// This function maps shared feed-management failures to regular API responses.
const sendFeedManagementError = (res, error, validationStartedAt, hostname) => {
  const managed = isFeedManagementError(error);
  if (validationStartedAt !== undefined && managed && error.details?.classification) {
    const { classification, upstreamStatus, attempts, retryAfter, manualSubscriptionToken } = error.details;
    console.warn({
      event: 'feed_validation_failed',
      transportCode: error.details.transportCode,
      hostname,
      upstreamStatus,
      classification,
      manualSubscriptionAllowed: Boolean(manualSubscriptionToken),
      durationMs: Math.round(performance.now() - validationStartedAt),
      attempts,
      retryAfter
    });
  } else if (validationStartedAt !== undefined) {
    const status = managed && error.details?.upstreamStatus;
    console.error('Feed validation failed', {
      classification: managed ? error.code : error instanceof FeedAuthenticationError ? 'INVALID_AUTHENTICATION' : 'VALIDATION_ERROR',
      upstreamStatus: Number.isInteger(status) ? status : null,
      durationMs: Math.round(performance.now() - validationStartedAt)
    });
  }
  if (error instanceof FeedAuthenticationError) {
    return res.status(400).json({ error: error.message, error_msg: error.message, field: error.field });
  }
  if (error instanceof SecretEncryptionError) {
    return res.status(503).json({ error: 'Feed credentials could not be stored. Check the server ENCRYPTION_KEY configuration.' });
  }
  if (!managed) {
    return res.status(500).json({ error: 'Could not complete the feed request.' });
  }
  if (error.code === 'FEED_NOT_FOUND') {
    return res.status(404).json({ message: 'Feed not found' });
  }
  if (error.code === 'FEED_EXISTS') {
    return res.status(409).json({ error_msg: 'Feed already exists.' });
  }
  if (['FEED_AUTHENTICATION_FAILED', 'FEED_ACCESS_DENIED', 'FEED_AUTHENTICATION_ORIGIN_CHANGED', 'INVALID_MANUAL_SUBSCRIPTION'].includes(error.code)) {
    return res.status(422).json({ code: error.code, error_msg: error.message });
  }
  if (['FEED_DISCOVERY_TIMEOUT', 'FEED_BOT_PROTECTION', 'FEED_TEMPORARILY_UNAVAILABLE', 'FEED_HTTP_ERROR', 'FEED_VALIDATION_FAILED'].includes(error.code)) {
    const { upstreamStatus, classification, attempts, retryAfter, manualSubscriptionToken } = error.details || {};
    return res.status(error.code === 'FEED_DISCOVERY_TIMEOUT' ? 504 : 422).json({
      code: error.code, error_msg: error.message, upstreamStatus, classification, attempts, retryAfter, manualSubscriptionToken
    });
  }
  if (error.code === 'CLOUDFLARE_BLOCKED') {
    return res.status(403).json({
      error_msg:
        'This feed is protected by Cloudflare bot detection and cannot be validated automatically.',
      cloudflare: true,
      upstreamStatus: error.details.upstreamStatus,
      feedUrl: error.details.feedUrl
    });
  }
  if (error.code === 'NON_FEED_CONTENT') {
    return res.status(422).json({
      code: error.code,
      error_msg: error.message,
      pageUrl: error.details.pageUrl
    });
  }
  if (error.code === 'CATEGORY_NOT_FOUND') {
    return res.status(400).json({ error: 'Category not found' });
  }

  return res.status(400).json({
    error_msg: 'Feed url is invalid. Are you sure the RSS feed is correct?'
  });
};

const getFeeds = async (req, res, _next) => {
  try {
    const userId = req.userData.userId;

    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    const feeds = await Feed.findAll({
      where: {
        userId: userId
      },
      order: [["feedName", "ASC"]]
    });
    // Aggregate article counts per feed for this user
    const articleCounts = await Article.findAll({
      attributes: [
        'feedId',
        [Article.sequelize.fn('COUNT', Article.sequelize.col('id')), 'articleCount'],
        [Article.sequelize.fn('COUNT', Article.sequelize.col('eventId')), 'eventArticleCount']
      ],
      where: { userId: userId, ...unfilteredCanonicalArticleWhere() },
      group: ['feedId'],
      raw: true
    });

    // Calculate ingestion rate (average articles per day over last 30 days)
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const ingestionRates = await Article.findAll({
      attributes: [
        'feedId',
        [Article.sequelize.fn('COUNT', Article.sequelize.col('id')), 'articleCount30Days']
      ],
      where: { 
        userId: userId,
        ...unfilteredCanonicalArticleWhere(),
        publishedAt: { [db.Sequelize.Op.gte]: thirtyDaysAgo }
      },
      group: ['feedId'],
      raw: true
    });

    // Aggregate rolling crawl reliability once across this user's feeds.
    const crawlReliability = await FeedCrawlResult.findAll({
      attributes: [
        'feedId',
        [db.Sequelize.fn('COUNT', db.Sequelize.col('id')), 'totalCount'],
        [
          db.Sequelize.fn(
            'SUM',
            db.Sequelize.literal(
              `CASE WHEN status IN ('SUCCESS', 'RECOVERED') THEN 1 ELSE 0 END`
            )
          ),
          'successfulCount'
        ]
      ],
      where: {
        userId: userId,
        completedAt: { [db.Sequelize.Op.gte]: thirtyDaysAgo }
      },
      group: ['feedId'],
      raw: true
    });

    const countsByFeedId = articleCounts.reduce((acc, row) => {
      const articleCount = Number(row.articleCount) || 0;
      const eventArticleCount = Number(row.eventArticleCount) || 0;

      acc[row.feedId] = {
        articleCount,
        eventArticleCount,
        eventCoveragePct: articleCount > 0
          ? Math.round((eventArticleCount * 1000) / articleCount) / 10
          : 0
      };
      return acc;
    }, {});

    const ingestionByFeedId = ingestionRates.reduce((acc, row) => {
      // Average per day over 30 days
      acc[row.feedId] = Math.round((Number(row.articleCount30Days) || 0) / 30 * 10) / 10;
      return acc;
    }, {});

    const crawlStatsByFeedId = crawlReliability.reduce((acc, row) => {
      const totalCount = Number(row.totalCount) || 0;
      const successfulCount = Number(row.successfulCount) || 0;
      acc[row.feedId] = {
        totalCount,
        reliabilityPct: totalCount > 0
          ? Math.round((successfulCount * 1000) / totalCount) / 10
          : null
      };
      return acc;
    }, {});

    const feedsWithCounts = feeds.map(feed => {
      const feedData = feed.toJSON();
      const crawlStats = crawlStatsByFeedId[feed.id] || null;
      const reliabilityPct = crawlStats?.reliabilityPct ?? null;
      return {
        ...feedData,
        articleCount: countsByFeedId[feed.id]?.articleCount ?? 0,
        articlesPerDay: ingestionByFeedId[feed.id] ?? 0,
        eventArticleCount: countsByFeedId[feed.id]?.eventArticleCount ?? 0,
        eventCoveragePct: countsByFeedId[feed.id]?.eventCoveragePct ?? 0,
        health: deriveFeedOverviewHealth(
          feedData,
          reliabilityPct,
          crawlStats?.totalCount || 0,
          countsByFeedId[feed.id]?.articleCount ?? 0
        ),
        reliabilityPct,
        lastCrawlAt: feedData.lastCrawlAt ?? null,
        lastCrawlStatus: feedData.lastCrawlStatus ?? null,
        lastCrawlErrorCategory: feedData.lastCrawlErrorCategory ?? null,
        lastSuccessfulCrawlAt: feedData.lastSuccessfulCrawlAt ?? null,
        consecutiveFailures: Number(feedData.consecutiveFailures) || 0
      };
    });

    return res.status(200).json({ feeds: feedsWithCounts });
  } catch (err) {
    console.error('Error in getFeeds:', err);
    return res.status(500).json({ error: err.message });
  }
};

const getFeed = async (req, res, _next) => {
  try {
    const userId = req.userData.userId;

    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    const feedId = req.params.feedId;
    const feed = await Feed.findOne({
      where: {
        id: feedId,
        userId: userId
      }
    });
    if (!feed) {
      return res.status(404).json({ message: 'Feed not found' });
    }
    return res.status(200).json({ feed });
  } catch (err) {
    console.error('Error in getFeed:', err);
    return res.status(500).json({ error: err.message });
  }
};

// Runs the production crawl pipeline for one user-owned feed and returns its final result.
const retryFeed = async (req, res, _next) => {
  try {
    const userId = req.userData?.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    const feed = await Feed.findOne({
      attributes: ['id'],
      where: { id: req.params.feedId, userId },
      raw: true
    });
    if (!feed) return res.status(404).json({ message: 'Feed not found' });

    const crawl = await crawlController.performCrawlWithSemanticGrouping(userId, {
      feedId: feed.id,
      triggerType: 'api'
    });
    if (crawl.reason === 'crawl_already_running' || crawl.total === 0) {
      return res.status(409).json({
        message: 'Feed is already being processed.'
      });
    }

    const [crawlResult, updatedFeed, reliability] = await Promise.all([
      FeedCrawlResult.findOne({
        attributes: RETRY_CRAWL_RESULT_ATTRIBUTES,
        where: { crawlRunId: crawl.crawlRunId, feedId: feed.id, userId },
        raw: true
      }),
      Feed.findOne({ where: { id: feed.id, userId }, raw: true }),
      FeedCrawlResult.findOne({
        attributes: [
          [db.Sequelize.fn('COUNT', db.Sequelize.col('id')), 'totalCount'],
          [db.Sequelize.literal(
            `SUM(CASE WHEN status IN ('SUCCESS', 'RECOVERED') THEN 1 ELSE 0 END)`
          ), 'successfulCount']
        ],
        where: {
          feedId: feed.id,
          userId,
          completedAt: { [db.Sequelize.Op.gte]: new Date(Date.now() - THIRTY_DAYS_MS) }
        },
        raw: true
      })
    ]);
    if (!crawlResult || !updatedFeed) {
      throw new Error('Manual feed retry completed without a persisted crawl result.');
    }

    const totalCount = Number(reliability?.totalCount) || 0;
    const successfulCount = Number(reliability?.successfulCount) || 0;
    const reliabilityPct = totalCount > 0
      ? Math.round((successfulCount * 1000) / totalCount) / 10
      : null;

    return res.status(200).json({
      feedId: feed.id,
      status: crawlResult.status,
      health: deriveFeedOverviewHealth(updatedFeed, reliabilityPct, totalCount),
      crawlResult
    });
  } catch (err) {
    console.error('Error in retryFeed:', err);
    return res.status(500).json({ error: err.message });
  }
};

const updateFeed = async (req, res, _next) => {
  try {
    const userId = req.userData.userId;

    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    const feed = await Feed.findOne({
      where: {
        id: req.params.feedId,
        userId: userId
      }
    });
    if (!feed) {
      return res.status(404).json({ message: 'Feed not found' });
    }

    let updateIntervalMinutes;
    let ongoingAdmissionWindowDays;
    let feedTags;
    let generateEmbeddings;
    let applyAiAnalysis;
    let itemFilter;
    let pinned;

    try {
      if (req.body.ongoingAdmissionWindowDays !== undefined) {
        ongoingAdmissionWindowDays = normalizeAdmissionWindowDays(req.body.ongoingAdmissionWindowDays);
      }
      pinned = req.body.pinned === undefined ? undefined : normalizeBooleanControl(req.body.pinned, 'pinned');
      updateIntervalMinutes = typeof req.body.updateIntervalMinutes === 'undefined'
        ? feed.updateIntervalMinutes
        : normalizeUpdateIntervalMinutes(req.body.updateIntervalMinutes);
      feedTags = typeof req.body.feedTags === 'undefined'
        ? feed.feedTags
        : normalizeFeedTags(req.body.feedTags);
      generateEmbeddings = typeof req.body.generateEmbeddings === 'undefined'
        ? feed.generateEmbeddings
        : normalizeBooleanControl(req.body.generateEmbeddings, 'generateEmbeddings');
      applyAiAnalysis = typeof req.body.applyAiAnalysis === 'undefined'
        ? feed.applyAiAnalysis
        : normalizeBooleanControl(req.body.applyAiAnalysis, 'applyAiAnalysis');
      itemFilter = typeof req.body.itemFilter === 'undefined'
        ? feed.itemFilter
        : normalizeItemFilter(req.body.itemFilter);
      compileItemFilter(itemFilter);
    } catch (validationError) {
      return res.status(400).json({ error: validationError.message });
    }

    const updatedFeed = await updateFeedSubscription({
      userId: userId,
      feedId: feed.id,
      categoryId: req.body.categoryId,
      updates: {
        feedName: req.body.feedName,
        feedDesc: req.body.feedDesc,
        url: req.body.url === undefined ? undefined : normalizeFeedUrl(req.body.url),
        favicon: req.body.favicon,
        status: req.body.status,
        updateIntervalMinutes,
        ...(ongoingAdmissionWindowDays !== undefined ? { ongoingAdmissionWindowDays } : {}),
        feedTags,
        generateEmbeddings,
        applyAiAnalysis,
        itemFilter,
        authenticationType: req.body.authenticationType,
        authenticationUsername: req.body.authenticationUsername,
        authenticationPassword: req.body.authenticationPassword,
        ...(pinned !== undefined ? { pinned } : {})
      }
    });
    return res.status(200).json({ feed: updatedFeed });
  } catch (err) {
    console.error('Error in updateFeed');
    return sendFeedManagementError(res, err);
  }
};

const newFeed = async (req, res, _next) => {
  try {
    const userId = req.userData.userId;

    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    // Map crawlSince selector (e.g., '7d', '1m', '3m', '1y', 'all') to a Date or null
    const isHtmlXpath = req.body.feedType === 'html_xpath';
    let sourceConfig = null;
    if (isHtmlXpath) {
      try {
        sourceConfig = normalizeHtmlXpathConfig(req.body.sourceConfig);
      } catch (error) {
        return res.status(400).json({
          code: error.code || 'HTML_XPATH_INVALID_CONFIG',
          error: error.message,
          ...(error.field ? { field: error.field } : {})
        });
      }
    }
    const result = await addFeedSubscription({
      userId,
      inputUrl: req.body.url,
      categoryId: req.body.categoryId,
      useDefaultCategory: req.body.categoryId == null,
      title: req.body.feedName,
      description: req.body.feedDesc,
      status: req.body.status,
      crawlSince: req.body.crawlSince,
      skipDiscovery: isHtmlXpath,
      manualSubscriptionToken: isHtmlXpath ? undefined : req.body.manualSubscriptionToken,
      feedType: isHtmlXpath ? 'html_xpath' : null,
      sourceConfig,
      authentication: {
        authenticationType: req.body.authenticationType,
        authenticationUsername: req.body.authenticationUsername,
        authenticationPassword: req.body.authenticationPassword
      }
    });
    return res.status(201).json({
      feed: result.feed,
      ...(req.body.categoryId == null ? {
        category: await Category.findOne({ where: { id: result.feed.categoryId, userId } })
      } : {})
    });
  } catch (err) {
    console.error('Error in newFeed');
    return sendFeedManagementError(res, err);
  }
};

const deleteFeed = async (req, res, _next) => {
  try {
    const userId = req.userData.userId;

    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    const feed = await removeFeedSubscription({
      userId,
      feedId: req.params.feedId
    });
    if (!feed) {
      return res.status(404).json({ message: 'Feed not found' });
    }
    return res.status(204).send();
  } catch (err) {
    console.error('Error in deleteFeed:', err);
    return res.status(500).json({ error: err.message });
  }
};

const validateFeed = async (req, res, _next) => {
  const startedAt = performance.now();
  try {
    const userId = req.userData.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    const category = req.body.categoryId == null ? null : await Category.findOne({
      where: { id: req.body.categoryId, userId }
    });
    if (req.body.categoryId != null && !category) {
      return res.status(400).json({ error_msg: 'Category is invalid.' });
    }

    let existingFeed = null;
    if (req.body.feedId !== undefined) {
      existingFeed = await Feed.findOne({
        where: { id: req.body.feedId, userId },
        attributes: { include: ['authenticationPassword'] },
        logging: false
      });
      if (!existingFeed) return res.status(404).json({ message: 'Feed not found' });
    }
    const authentication = {
      ...(existingFeed ? { authenticationType: existingFeed.authenticationType, authenticationUsername: existingFeed.authenticationUsername } : {}),
      ...normalizeFeedAuthentication(req.body, existingFeed)
    };
    if (authentication.authenticationType === 'basic' && authentication.authenticationPassword === undefined) {
      authentication.authenticationPassword = decryptSecret(existingFeed.authenticationPassword);
    }
    const discovery = await discoverFeedSubscription({
      userId,
      inputUrl: req.body.url,
      requireDirectFeed: true,
      authentication,
      existingFeedId: existingFeed?.id ?? null
    });

    //check if feed already exists
    if (discovery.existingFeed && discovery.existingFeed.id !== existingFeed?.id) {
      return res.status(409).json({
        error_msg: 'Feed already exists.'
      });
    }

    // --- Resolve feed title
    const feedName = discovery.feedName || null;

    // --- Resolve feed description
    const feedDesc = discovery.feedDesc || null;
    
    // --- Resolve favicon / image
    const favicon = discovery.favicon || null;

    //return feed data to the frontend, the frontend will create the feed by invoking the newFeed endpoint
    return res.status(200).json({
      userId,
      categoryId: category?.id ?? null,
      feedName,
      feedDesc,
      feedType: discovery.feedType,
      url: discovery.feedUrl,
      favicon
    });
  } catch (err) {
    return sendFeedManagementError(res, err, startedAt, URL.parse(req.body.url)?.hostname);
  }
};

// Tests one HTML/XPath configuration without persisting subscription or crawl state.
const testHtmlXpathFeed = async (req, res, _next) => {
  try {
    const userId = req.userData?.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }
    if (req.body?.sourceType !== 'html_xpath') {
      return res.status(400).json({
        code: 'HTML_XPATH_INVALID_CONFIG',
        error: 'sourceType must be html_xpath'
      });
    }

    const preview = await testHtmlXpathSource({
      url: req.body.url,
      config: req.body.sourceConfig
    });
    return res.status(200).json(preview);
  } catch (error) {
    const outcomeType = error?.fetchOutcome?.type;
    let status = 500;
    if (
      error?.code === 'INVALID_URL' ||
      ['HTML_XPATH_INVALID_CONFIG', 'HTML_XPATH_INVALID_EXPRESSION'].includes(error?.code)
    ) status = 400;
    else if (
      ['HTML_XPATH_NO_ITEMS', 'HTML_XPATH_ITEM_EXTRACTION', 'HTML_XPATH_INVALID_HTML'].includes(error?.code)
    ) status = 422;
    else if (
      error?.code === 'HTML_XPATH_TOO_MANY_ITEMS' ||
      error?.code === 'FEED_INPUT_LIMIT_EXCEEDED' ||
      outcomeType === 'too_large'
    ) status = 413;
    else if (outcomeType === 'security_rejected') status = 403;
    else if (outcomeType === 'rate_limited') status = 429;
    else if (outcomeType === 'timed_out' || error?.name === 'TimeoutError') status = 504;
    else if (error?.code === 'HTML_XPATH_EMPTY_BODY' || error?.code === 'HTML_XPATH_FETCH_FAILED') {
      status = 502;
    }

    if (status === 500) console.error('Error testing HTML/XPath feed:', error);
    return res.status(status).json({
      code: error?.code || 'HTML_XPATH_TEST_FAILED',
      error: status === 500
        ? 'HTML/XPath preview failed unexpectedly'
        : error.message,
      ...(error?.field ? { field: error.field } : {})
    });
  }
};

const rediscoverFeedRss = async (req, res) => {
  try {
    const userId = req.userData.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const feedId = req.params.feedId;

    const feed = await Feed.findOne({
      where: { id: feedId, userId }
    });

    if (!feed) {
      return res.status(404).json({ error: 'Feed not found' });
    }

    const result = await rediscoverRssUrl({
      feedName: feed.feedName,
      websiteUrl: feed.url,
      oldRssUrl: feed.url
    });

    if (!result.url) {
      return res.status(404).json({
        error: 'No RSS feed found',
        confidence: result.confidence,
        reason: result.reason
      });
    }

    return res.status(200).json({
      suggestedUrl: result.url,
      confidence: result.confidence,
      reason: result.reason
    });

  } catch (err) {
    console.error('Error in rediscoverFeedRss:', getSafeInferenceErrorDetails(err, { capability: 'feed rediscovery' }));
    return res.status(500).json({ error: getSafeInferenceErrorMessage(err, { capability: 'feed rediscovery' }) });
  }
};

const muteFeed = async (req, res, _next) => {
  try {
    const userId = req.userData.userId;

    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    const feedId = req.params.feedId;
    if (!feedId) {
      return res.status(400).json({ error: 'Bad request: missing feedId' });
    }

    const mutedUntil = req.body.mutedUntil;
    if (!mutedUntil) {
      return res.status(400).json({ error: 'Bad request: missing mutedUntil' });
    }

    const feed = await Feed.findOne({
      where: {
        id: feedId,
        userId: userId
      }
    });

    if (!feed) {
      return res.status(404).json({ error: 'Feed not found' });
    }

    await feed.update({ mutedUntil: new Date(mutedUntil) });

    return res.status(200).json({ 
      message: 'Feed muted successfully', 
      feedId,
      mutedUntil 
    });
  } catch (err) {
    console.error('Error in muteFeed:', err);
    return res.status(500).json({ error: err.message });
  }
};

const startRefresh = async (req, res) => {
  try {
    const userId = req.userData.userId;

    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    const activeJob = crawlJobManager.getActiveJobForUser(userId);
    if (activeJob) {
      return res.status(200).json({ jobId: activeJob.id, reused: true });
    }

    const jobId = crawlJobManager.createJob(userId);
    crawlJobManager.publishEvent(jobId, {
      type: 'progress',
      stage: 'queued',
      message: 'Refresh job queued'
    });

    crawlController.performCrawlWithSemanticGrouping(userId, {
      triggerType: 'api',
      onProgress: (event) => {
        crawlJobManager.publishEvent(jobId, event);
      }
    })
      .catch((err) => {
        console.error('Error in startRefresh async crawl:', err);
        crawlJobManager.publishEvent(jobId, {
          type: 'error',
          message: err?.message || 'Unknown refresh error'
        });
      });

    return res.status(200).json({ jobId });
  } catch (err) {
    console.error('Error in startRefresh:', err);
    return res.status(500).json({ error: err.message });
  }
};

const recalculateFeedTrust = async (req, res) => {
  try {
    const userId = req.userData.userId;

    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    const result = await calculateFeedTrustForAllFeeds({ userId });

    return res.status(200).json({
      message: 'Feed trust recalculated',
      ...result
    });
  } catch (err) {
    console.error('Error in recalculateFeedTrust:', err);
    return res.status(500).json({ error: err.message });
  }
};

const streamRefreshEvents = async (req, res) => {
  try {
    const userId = req.userData?.userId;

    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized: missing userId' });
    }

    const { jobId } = req.params;
    const job = crawlJobManager.getJob(jobId);

    if (!job) {
      return res.status(404).json({ error: 'Refresh job not found' });
    }

    if (job.userId && job.userId !== userId) {
      return res.status(404).json({ error: 'Refresh job not found' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    res.write(': connected\n\n');

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeatId);
      crawlJobManager.unsubscribe(jobId, res);
    };

    const heartbeatId = setInterval(() => {
      try {
        res.write(': heartbeat\n\n');
      } catch {
        cleanup();
        try { res.end(); } catch { /* ignore */ }
      }
    }, 15_000);

    req.on('close', () => {
      cleanup();
    });

    const subscribed = crawlJobManager.subscribe(jobId, req, res);
    if (!subscribed) {
      cleanup();
    }
  } catch (err) {
    console.error('Error in streamRefreshEvents:', err);
    if (!res.headersSent) {
      return res.status(500).json({ error: err.message });
    }
    return res.end();
  }
};

export default {
  getFeeds,
  getFeed,
  retryFeed,
  updateFeed,
  newFeed,
  deleteFeed,
  validateFeed,
  testHtmlXpathFeed,
  rediscoverFeedRss,
  muteFeed,
  startRefresh,
  recalculateFeedTrust,
  streamRefreshEvents
}
