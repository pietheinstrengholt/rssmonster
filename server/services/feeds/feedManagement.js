import { getInferenceEnvironment } from '../inference/runtimeConfiguration.js';
import { prepareArticleEventRemoval } from '../events/eventReconciliation.js';
import { isInferenceConfigured } from '../inference/configuration.js';
import { getDefaultFeedIntelligentFeatures } from '../../config/intelligentFeatures.js';
import db from '../../models/index.js';
import discoverRssLink from './discoverRssLink.js';
import parseFeed from './parser.js';
import { normalizeFeedAuthentication } from './feedAuthentication.js';
import { assertFeedAuthenticationOrigin, buildFeedRequestAuthentication } from './http/feedRequestAuthentication.js';
import { Op } from 'sequelize';
import {
  FeedUrlAliasConflictError,
  findFeedByUrlAlias,
  registerFeedUrlAliases
} from './feedUrlAliases.js';
import { describeValidationFailure, verifyManualSubscriptionToken } from './manualSubscription.js';
import { isFeedTimeoutError } from './executionDeadline.js';
import { FETCH_OUTCOMES, isSuccessfulFetchOutcome } from './http/contracts.js';
import {
  calculateIntervalChangeNextFetchAt,
  deterministicJitterMs
} from './feedScheduling.js';
import {
  FEED_PERSISTENCE_LIMITS,
  assertFeedPersistenceUrl,
  boundedOptionalMetadata,
  sanitizeFeedPersistenceMetadata
} from './feedPersistenceMetadata.js';

// Provides the shared dependencies used by this service.
const { Article, Category, Feed, User, sequelize } = db;

// Defines the default feed category name enforced by this service.
export const DEFAULT_FEED_CATEGORY_NAME = 'Uncategorized';

// This class identifies expected feed-management failures for API adapters.
export class FeedManagementError extends Error {
  // Performs the constructor operation.
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'FeedManagementError';
    this.code = code;
    this.details = details;
  }
}

// This function reports whether an error belongs to the feed-management contract.
export const isFeedManagementError = error =>
  error instanceof FeedManagementError;

// This function normalizes one absolute HTTP(S) subscription URL.
export const normalizeFeedUrl = input => {
  let url;
  try {
    url = new URL(String(input || '').trim());
  } catch {
    throw new FeedManagementError('INVALID_URL', 'Feed URL is invalid');
  }

  // Rejects processing when url protocol is not http: and url protocol is not https:.
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FeedManagementError(
      'INVALID_URL',
      'Feed URL must use HTTP or HTTPS'
    );
  }
  // Rejects processing when url username is available or url password is available.
  if (url.username || url.password) {
    throw new FeedManagementError(
      'INVALID_URL',
      'Feed URL credentials are not allowed'
    );
  }

  url.hash = '';
  try {
    return assertFeedPersistenceUrl(url.toString());
  } catch (error) {
    if (error?.code !== 'FEED_PERSISTENCE_URL_TOO_LONG') throw error;
    throw new FeedManagementError('INVALID_URL', error.message, {
      field: error.field,
      limit: error.limit
    });
  }
};

// Collects input, redirect, and final URLs verified by one discovery operation.
const discoveryAliasCandidates = ({
  inputUrl,
  query,
  feedUrl,
  result,
  observedOutcomes = []
}) => {
  const candidates = [{
    originalUrl: String(inputUrl || query).trim(),
    aliasType: 'input'
  }, {
    originalUrl: feedUrl,
    aliasType: 'final'
  }];
  const inputOutcome = observedOutcomes.find(isSuccessfulFetchOutcome);
  const verifiedOutcomes = [inputOutcome, result?.fetchOutcome]
    .filter(outcome => outcome?.response);
  for (const outcome of verifiedOutcomes) {
    for (const redirect of outcome.response.redirects || []) {
      if (redirect.fromUrl) {
        candidates.push({ originalUrl: redirect.fromUrl, aliasType: 'redirect' });
      }
      if (redirect.toUrl) {
        candidates.push({ originalUrl: redirect.toUrl, aliasType: 'redirect' });
      }
    }
  }
  if (result?.publisherSelf?.accepted) {
    candidates.push(...result.publisherSelf.aliases);
  }
  return candidates;
};

// Distinguishes a healthy webpage response from transport and malformed-feed failures.
const discoveryFailure = (observedOutcomes, parseFailures, requireDirectFeed, error) => {
  const primaryOutcome = observedOutcomes[0];
  const upstreamStatus = primaryOutcome?.response?.status;
  const details = { upstreamStatus };
  if (primaryOutcome?.type === FETCH_OUTCOMES.TIMED_OUT || isFeedTimeoutError(error)) {
    return new FeedManagementError('FEED_DISCOVERY_TIMEOUT', 'Feed discovery timed out.', details);
  }
  if (primaryOutcome?.botProtection) {
    return new FeedManagementError('FEED_BOT_PROTECTION',
      `The publisher returned a bot protection challenge (HTTP ${upstreamStatus}).`, details);
  }
  if (requireDirectFeed && upstreamStatus >= 400 && upstreamStatus <= 599) {
    if (primaryOutcome.type === FETCH_OUTCOMES.TRANSIENT_FAILURE || upstreamStatus === 503) {
      return new FeedManagementError('FEED_TEMPORARILY_UNAVAILABLE',
        `The publisher is temporarily unavailable (HTTP ${upstreamStatus}).`, details);
    }
    return new FeedManagementError('FEED_HTTP_ERROR', `The publisher returned HTTP ${upstreamStatus}.`, details);
  }
  const primaryContentType = String(
    primaryOutcome?.response?.headers?.['content-type'] || ''
  );
  const primaryWasNonFeed = parseFailures.some(({ diagnostic, provenance }) =>
    provenance?.role === 'primary' && (
      diagnostic?.code === 'INVALID_FEED' ||
      /text\/html|application\/xhtml\+xml/i.test(primaryContentType)
    )
  );
  if (
    primaryWasNonFeed &&
    isSuccessfulFetchOutcome(primaryOutcome) &&
    String(primaryOutcome.bodyText || '').trim()
  ) {
    return new FeedManagementError(
      'NON_FEED_CONTENT',
      'The URL returned HTML but not a valid RSS or Atom feed',
      { pageUrl: primaryOutcome.response?.url || null, upstreamStatus }
    );
  }
  return new FeedManagementError(
    'DISCOVERY_FAILED',
    'Unable to discover a valid RSS or Atom feed',
    details
  );
};

// Builds nullable feed fields from the latest publisher-self validation result.
const publisherSelfState = validation => validation
  ? {
      publisherSelfUrl: boundedOptionalMetadata(
        validation.resolvedUrl || validation.declaredUrl,
        { maxCharacters: FEED_PERSISTENCE_LIMITS.selfUrlCharacters }
      ),
      publisherSelfStatus: validation.status,
      publisherSelfCheckedAt: new Date(),
      publisherSelfDiagnostic: validation.diagnostic
        ? String(validation.diagnostic).slice(0, 4096)
        : null
    }
  : {};

// Clears state that is valid only for the previously configured endpoint.
const buildEndpointReplacementState = ({ feed, updates, clock }) => {
  const updateIntervalMinutes = updates.updateIntervalMinutes !== undefined
    ? updates.updateIntervalMinutes
    : feed.updateIntervalMinutes;
  const automaticCrawlingDisabled = updateIntervalMinutes !== null &&
    Number(updateIntervalMinutes) === 0;
  const now = new Date(clock());
  if (Number.isNaN(now.getTime())) {
    throw new TypeError('The feed update clock is invalid');
  }

  return {
    etag: null,
    lastModified: null,
    contentHash: null,
    cacheFreshUntil: null,
    publisherSelfUrl: null,
    publisherSelfStatus: null,
    publisherSelfCheckedAt: null,
    publisherSelfDiagnostic: null,
    lastFetched: null,
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastChangedAt: null,
    lastPublishedAt: null,
    observedEntryIntervalMs: null,
    errorCount: 0,
    errorMessage: null,
    errorSince: null,
    consecutiveFailures: 0,
    lastFetchOutcome: null,
    leaseUntil: null,
    leaseOwner: null,
    status: 'active',
    nextFetchAt: automaticCrawlingDisabled
      ? null
      : new Date(now.getTime() + deterministicJitterMs(feed.id ?? feed.url))
  };
};

// Finds an existing subscription through aliases first and exact fetch URLs second.
const findExistingFeedForUrls = async ({
  userId,
  candidates,
  transaction,
  lock = false
}) => {
  for (const candidate of candidates) {
    const match = await findFeedByUrlAlias({
      userId,
      url: candidate.originalUrl,
      transaction,
      lock
    });
    if (match) return match.feed;
  }

  for (const candidate of candidates) {
    const url = normalizeFeedUrl(candidate.originalUrl);
    const feed = await Feed.findOne({
      where: { userId, url },
      transaction,
      ...(lock && transaction ? { lock: transaction.LOCK.UPDATE } : {})
    });
    if (feed) return feed;
  }
  return null;
};

// This function maps the regular feed crawl-history selector to a timestamp.
export const toCrawlSinceDate = value => {
  // Normalizes the now used while performing to crawl since date.
  const now = new Date();
  // Coerces the selector into the representation required while performing to crawl since date.
  const selector = String(value || '7d');

  try {
    // Selects behavior from the supported selector values.
    switch (selector) {
      // Applies the 7d-specific behavior.
      case '7d': {
        // Normalizes the date used while performing to crawl since date.
        const date = new Date(now);
        date.setDate(date.getDate() - 7);
        return date;
      }
      // Applies the 1m-specific behavior.
      case '1m': {
        // Normalizes the date used while performing to crawl since date.
        const date = new Date(now);
        date.setMonth(date.getMonth() - 1);
        return date;
      }
      // Applies the 3m-specific behavior.
      case '3m': {
        // Normalizes the date used while performing to crawl since date.
        const date = new Date(now);
        date.setMonth(date.getMonth() - 3);
        return date;
      }
      // Applies the 1y-specific behavior.
      case '1y': {
        // Normalizes the date used while performing to crawl since date.
        const date = new Date(now);
        date.setFullYear(date.getFullYear() - 1);
        return date;
      }
      // Applies the all-specific behavior.
      case 'all':
        return null; // no limit
      default: {
        // Normalizes the parsed used while performing to crawl since date.
        const parsed = new Date(selector);
        // Returns early when get time is not na n.
        if (!Number.isNaN(parsed.getTime())) return parsed;

        // Normalizes the fallback used while performing to crawl since date.
        const fallback = new Date(now);
        fallback.setDate(fallback.getDate() - 7);
        return fallback;
      }
    }
  } catch {
    // Normalizes the fallback used while performing to crawl since date.
    const fallback = new Date(now);
    fallback.setDate(fallback.getDate() - 7);
    return fallback;
  }
};

// This function serializes category and feed creation for one user.
const lockUser = async (userId, transaction) => {
  // Serialize subscription changes while allowing processing jobs to check their user foreign key.
  const user = await User.findByPk(userId, {
    attributes: ['id'],
    transaction,
    lock: transaction.LOCK.NO_KEY_UPDATE
  });

  // Rejects processing when user is unavailable.
  if (!user) {
    throw new FeedManagementError('USER_NOT_FOUND', 'User not found');
  }

  return user;
};

// This function returns an owned category by ID or throws a public validation error.
const getOwnedCategory = async (categoryId, userId, transaction) => {
  // Loads the category needed while performing get owned category.
  const category = await Category.findOne({
    where: { id: categoryId, userId },
    transaction,
    lock: transaction.LOCK.UPDATE
  });

  // Rejects processing when category is unavailable.
  if (!category) {
    throw new FeedManagementError(
      'CATEGORY_NOT_FOUND',
      'Category not found'
    );
  }

  return category;
};

// This function returns or creates a named category while the user row is locked.
const getOrCreateNamedCategory = async (name, userId, transaction) => {
  // Derives the category name required while performing get or create named category.
  const categoryName = String(name || DEFAULT_FEED_CATEGORY_NAME).trim() ||
    DEFAULT_FEED_CATEGORY_NAME;
  // Loads the existing needed while performing get or create named category.
  const existing = await Category.findOne({
    where: { userId, name: categoryName },
    order: [['id', 'ASC']],
    transaction,
    lock: transaction.LOCK.UPDATE
  });
  // Returns early when existing is available.
  if (existing) return existing;

  // Derives the max order through max while performing get or create named category.
  const maxOrder = await Category.max('categoryOrder', {
    where: { userId },
    transaction
  });

  // Selects the result based on whether number is finite.
  return Category.create({
    userId,
    name: categoryName,
    categoryOrder: Number.isFinite(Number(maxOrder))
      ? Number(maxOrder) + 1
      : 0
  }, { transaction });
};

// This function renames or merges one owned feed category atomically.
export const renameFeedCategory = async ({
  userId,
  sourceName,
  destinationName
}) => sequelize.transaction(async transaction => {
  await lockUser(userId, transaction);
  // Loads the source needed while performing rename feed category.
  const source = await Category.findOne({
    where: { userId, name: sourceName },
    order: [['id', 'ASC']],
    transaction,
    lock: transaction.LOCK.UPDATE
  });
  // Returns no result when source is unavailable.
  if (!source) return null;
  // Returns early when source name is destination name.
  if (source.name === destinationName) return source;

  // Loads the destination needed while performing rename feed category.
  const destination = await Category.findOne({
    where: { userId, name: destinationName },
    order: [['id', 'ASC']],
    transaction,
    lock: transaction.LOCK.UPDATE
  });
  // Handles the case where destination is unavailable.
  if (!destination) {
    await source.update({ name: destinationName }, { transaction });
    return source;
  }

  await Feed.update(
    { categoryId: destination.id, feedOrder: null },
    {
      where: { userId, categoryId: source.id },
      transaction
    }
  );
  await source.destroy({ transaction });
  return destination;
});

// This function disables owned categories and moves their feeds to the default.
export const disableFeedCategories = async ({ userId, categoryNames }) =>
  sequelize.transaction(async transaction => {
    await lockUser(userId, transaction);
    // Collects the names while performing disable feed categories.
    const names = [...new Set(categoryNames
      .map(name => String(name || '').trim())
      .filter(Boolean))];
    // Returns early when names count is value.
    if (names.length === 0) return 0;

    // Loads the categories needed while performing disable feed categories.
    const categories = await Category.findAll({
      where: { userId, name: { [Op.in]: names } },
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    // Keeps the removable entries eligible while performing disable feed categories.
    const removable = categories.filter(
      category => category.name !== DEFAULT_FEED_CATEGORY_NAME
    );
    // Returns early when removable count is value.
    if (removable.length === 0) return 0;

    // Derives the default category through get or create named category while performing disable feed categories.
    const defaultCategory = await getOrCreateNamedCategory(
      DEFAULT_FEED_CATEGORY_NAME,
      userId,
      transaction
    );
    // Transforms source values into the category id required while performing disable feed categories.
    const categoryIds = removable.map(category => category.id);
    await Feed.update(
      { categoryId: defaultCategory.id, feedOrder: null },
      {
        where: { userId, categoryId: { [Op.in]: categoryIds } },
        transaction
      }
    );
    await Category.destroy({
      where: { userId, id: { [Op.in]: categoryIds } },
      transaction
    });
    return removable.length;
  });

// This function resolves explicit and protocol-default feed categories.
const resolveCategory = async ({
  userId,
  categoryId,
  categoryName,
  useDefaultCategory,
  transaction
}) => {
  // Returns early when category id is not undefined and category id is not value.
  if (categoryId !== undefined && categoryId !== null) {
    return getOwnedCategory(categoryId, userId, transaction);
  }
  // Returns early when category name is available.
  if (categoryName) {
    return getOrCreateNamedCategory(categoryName, userId, transaction);
  }
  // Returns early when use default category is available.
  if (useDefaultCategory) {
    return getOrCreateNamedCategory(
      DEFAULT_FEED_CATEGORY_NAME,
      userId,
      transaction
    );
  }

  throw new FeedManagementError(
    'CATEGORY_NOT_FOUND',
    'Category not found'
  );
};

// This function discovers and normalizes feed metadata through the guarded fetch flow.
export const discoverFeedSubscription = async ({
  userId,
  inputUrl,
  requireDirectFeed = false,
  authentication = {},
  existingFeedId = null
}) => {
  // Normalizes the query before performing discover feed subscription.
  const query = normalizeFeedUrl(inputUrl);
  const requestAuthentication = buildFeedRequestAuthentication(query, authentication);
  const inputAliases = discoveryAliasCandidates({
    inputUrl,
    query,
    feedUrl: query
  });
  // Selects the direct existing feed based on conservative alias identity.
  const directExistingFeed = userId
    ? await findExistingFeedForUrls({
      userId,
      candidates: inputAliases
    })
    : null;
  // Returns early when direct existing feed is available.
  if (directExistingFeed && directExistingFeed.id !== existingFeedId) {
    return {
      query,
      feedUrl: directExistingFeed.url,
      feedName: directExistingFeed.feedName,
      feedDesc: directExistingFeed.feedDesc,
      feedType: directExistingFeed.feedType,
      favicon: directExistingFeed.favicon,
      existingFeed: directExistingFeed,
      aliases: inputAliases
    };
  }

  let discoveryResult;
  const observedOutcomes = [];
  const parseFailures = [];
  const authenticationFailure = () => {
    if (!requestAuthentication) return;
    const denied = observedOutcomes.find(outcome => [401, 403].includes(outcome.response?.status));
    if (denied) throw new FeedManagementError(
      denied.response.status === 401 ? 'FEED_AUTHENTICATION_FAILED' : 'FEED_ACCESS_DENIED',
      denied.response.status === 401 ? 'Authentication failed. Check the username and password.' : 'Access to this feed was denied.',
      { upstreamStatus: denied.response.status, attempts: denied.attempts }
    );
  };
  // Only the submitted URL can authorize manual creation. A speculative
  // candidate failing after an HTML page or 404 must never grant permission.
  const validationFailure = error => {
    const failure = discoveryFailure(observedOutcomes, parseFailures, requireDirectFeed, error);
    if (!requireDirectFeed) return failure;
    const primary = observedOutcomes[0] ?? (isFeedTimeoutError(error) ? { type: FETCH_OUTCOMES.TIMED_OUT } : null);
    if (!primary || (isSuccessfulFetchOutcome(primary) && !primary.botProtection)) return failure;
    const { message, details } = describeValidationFailure(
      primary, existingFeedId ? null : userId, query, requestAuthentication
    );
    const code = failure.code === 'DISCOVERY_FAILED' ? 'FEED_VALIDATION_FAILED' : failure.code;
    return new FeedManagementError(code, message, details);
  };
  try {
    discoveryResult = await discoverRssLink.discoverRssLink(
      query,
      undefined,
      {
        includeParsedFeed: true,
        inspectChallenge: requireDirectFeed,
        ...(requestAuthentication ? { authentication: requestAuthentication } : {}),
        userId,
        // Retains redirect evidence from the input request and accepted feed.
        onFetchOutcome: outcome => observedOutcomes.push(outcome),
        onParseFailure: (diagnostic, provenance) => {
          parseFailures.push({ diagnostic, provenance });
        }
      }
    );
  } catch (error) {
    if (error?.code === 'FEED_AUTHENTICATION_ORIGIN_CHANGED') throw new FeedManagementError(error.code, error.message);
    authenticationFailure();
    throw validationFailure(error);
  }

  if (requireDirectFeed && !requestAuthentication) {
    const directInputError = discoveryFailure(observedOutcomes, parseFailures, requireDirectFeed);
    if (directInputError.code === 'NON_FEED_CONTENT') throw directInputError;
  }

  // Rejects processing when cloudflare is available.
  if (discoveryResult?.cloudflare) {
    authenticationFailure();
    if (requireDirectFeed && observedOutcomes[0]) {
      observedOutcomes[0] = { ...observedOutcomes[0], botProtection: true };
      throw validationFailure();
    }
    throw new FeedManagementError(
      'CLOUDFLARE_BLOCKED',
      'Feed discovery was blocked by Cloudflare',
      { feedUrl: discoveryResult.url, upstreamStatus: observedOutcomes[0]?.response?.status }
    );
  }

  // Selects the discovered url based on whether discovery result is string.
  const discoveredUrl = typeof discoveryResult === 'string'
    ? discoveryResult
    : discoveryResult?.url;
  // Rejects processing when discovered url is unavailable.
  if (!discoveredUrl) {
    authenticationFailure();
    throw validationFailure();
  }

  // Normalizes the feed url before performing discover feed subscription.
  const feedUrl = normalizeFeedUrl(discoveredUrl);
  try {
    assertFeedAuthenticationOrigin(requestAuthentication, feedUrl);
  } catch (error) {
    throw new FeedManagementError(error.code, error.message);
  }
  const aliases = discoveryAliasCandidates({
    inputUrl,
    query,
    feedUrl,
    result: discoveryResult,
    observedOutcomes
  });
  let parsedFeed = discoveryResult?.parsedFeed;
  // Handles the case where parsed feed is unavailable.
  if (!parsedFeed) {
    try {
      parsedFeed = await parseFeed.process(feedUrl, ...(requestAuthentication ? [{ authentication: requestAuthentication }] : []));
    } catch (error) {
      if (requestAuthentication && [401, 403].includes(error.status)) {
        throw new FeedManagementError(error.status === 401 ? 'FEED_AUTHENTICATION_FAILED' : 'FEED_ACCESS_DENIED', error.message);
      }
      throw new FeedManagementError(
        'DISCOVERY_FAILED',
        'Unable to parse the discovered feed'
      );
    }
  }
  // Rejects processing when parsed feed is unavailable.
  if (!parsedFeed) {
    throw new FeedManagementError(
      'DISCOVERY_FAILED',
      'The discovered feed has no metadata'
    );
  }
  parsedFeed = sanitizeFeedPersistenceMetadata(parsedFeed);

  // Selects the existing feed based on whether user id is available.
  const existingFeed = userId
    ? await findExistingFeedForUrls({ userId, candidates: aliases })
    : null;

  return {
    query,
    feedUrl,
    feedName: parsedFeed.title || null,
    feedDesc: parsedFeed.description || null,
    feedType: parsedFeed.format || null,
    favicon: parsedFeed.faviconUrl || null,
    parsedFeed,
    existingFeed,
    aliases,
    publisherSelf: discoveryResult?.publisherSelf || null
  };
};

// Builds a subscription candidate from declared imported metadata without fetching it.
const importedFeedSubscription = inputUrl => {
  const query = normalizeFeedUrl(inputUrl);
  return {
    query,
    feedUrl: query,
    feedName: null,
    feedDesc: null,
    feedType: null,
    favicon: null,
    publisherSelf: null,
    aliases: discoveryAliasCandidates({
      inputUrl,
      query,
      feedUrl: query
    })
  };
};

// This function updates one feed and its category in a single transaction.
export const updateFeedSubscription = async ({
  userId,
  feedId,
  updates = {},
  categoryId,
  categoryName,
  removeCategoryName,
  transaction: externalTransaction,
  clock = () => new Date()
}) => {
  // Performs the operation operation.
  const operation = async transaction => {
    await lockUser(userId, transaction);
    // Loads the feed needed while performing operation.
    const feed = await Feed.findOne({
      where: { id: feedId, userId },
      attributes: { include: ['authenticationPassword'] },
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    // Rejects processing when feed is unavailable.
    if (!feed) {
      throw new FeedManagementError('FEED_NOT_FOUND', 'Feed not found');
    }

    const authentication = normalizeFeedAuthentication(updates, feed);
    let normalizedUpdates = { ...updates, ...authentication };
    if (authentication.authenticationType === 'basic' && !Object.hasOwn(authentication, 'authenticationPassword')) {
      delete normalizedUpdates.authenticationPassword;
    }
    let endpointChanged = false;
    if (updates.url !== undefined) {
      const nextUrl = normalizeFeedUrl(updates.url);
      endpointChanged = nextUrl !== normalizeFeedUrl(feed.url);
      const aliasOwner = await findFeedByUrlAlias({
        userId,
        url: nextUrl,
        transaction,
        lock: true
      });
      const exactOwner = await Feed.findOne({
        where: { userId, url: nextUrl },
        transaction,
        lock: transaction.LOCK.UPDATE
      });
      if (
        (aliasOwner && aliasOwner.feed.id !== feed.id) ||
        (exactOwner && exactOwner.id !== feed.id)
      ) {
        throw new FeedManagementError('FEED_EXISTS', 'Feed already exists');
      }

      await registerFeedUrlAliases({
        userId,
        feedId: feed.id,
        candidates: [
          { originalUrl: feed.url, aliasType: 'historical' },
          { originalUrl: nextUrl, aliasType: 'manual' }
        ],
        transaction
      });
      normalizedUpdates = { ...normalizedUpdates, url: nextUrl };
    }

    if (
      normalizedUpdates.updateIntervalMinutes !== undefined &&
      normalizedUpdates.updateIntervalMinutes !== feed.updateIntervalMinutes
    ) {
      normalizedUpdates = {
        ...normalizedUpdates,
        nextFetchAt: calculateIntervalChangeNextFetchAt({
          feedIdentity: feed.id ?? feed.url,
          previousUpdateIntervalMinutes: feed.updateIntervalMinutes,
          updateIntervalMinutes: normalizedUpdates.updateIntervalMinutes,
          lastPublishedAt: feed.lastPublishedAt,
          observedEntryIntervalMs: feed.observedEntryIntervalMs,
          cacheFreshUntil: feed.cacheFreshUntil,
          currentNextFetchAt: feed.nextFetchAt,
          lastFetchOutcome: feed.lastFetchOutcome,
          consecutiveFailures: feed.consecutiveFailures
        }, { clock })
      };
    }

    const authenticationChanged = authentication.authenticationType !== undefined && (
      authentication.authenticationType !== feed.authenticationType ||
      authentication.authenticationUsername !== feed.authenticationUsername ||
      typeof authentication.authenticationPassword === 'string'
    );
    // Validators, prior failures and active leases belong to the previous credential set.
    if (endpointChanged || authenticationChanged) {
      normalizedUpdates = {
        ...normalizedUpdates,
        ...buildEndpointReplacementState({
          feed,
          updates: normalizedUpdates,
          clock
        }),
        ...(!endpointChanged && feed.status === 'disabled' ? { status: 'disabled', nextFetchAt: null } : {})
      };
    }

    let targetCategory;
    // Handles the case where category id is not undefined and category id is not value.
    if (categoryId !== undefined && categoryId !== null) {
      targetCategory = await getOwnedCategory(
        categoryId,
        userId,
        transaction
      );
    // Handles the case where category name is available.
    } else if (categoryName) {
      // An added category deterministically wins when add and remove are both sent.
      targetCategory = await getOrCreateNamedCategory(
        categoryName,
        userId,
        transaction
      );
    } else if (removeCategoryName) {
      // Check the locked feed's current category so stale removals cannot undo a move.
      const currentCategory = await Category.findOne({
        where: { id: feed.categoryId, userId, name: removeCategoryName },
        transaction,
        lock: transaction.LOCK.UPDATE
      });
      if (currentCategory) {
        targetCategory = await getOrCreateNamedCategory(
          DEFAULT_FEED_CATEGORY_NAME,
          userId,
          transaction
        );
      }
    }

    // Selects the result based on whether target category is available.
    await feed.update({
      ...normalizedUpdates,
      ...(targetCategory && targetCategory.id !== feed.categoryId ? { categoryId: targetCategory.id, feedOrder: null } : {})
    }, { transaction, logging: false });

    return feed;
  };

  try {
    // Selects the result based on whether external transaction is available.
    return await (externalTransaction
      ? operation(externalTransaction)
      : sequelize.transaction(operation));
  } catch (error) {
    if (
      error instanceof FeedUrlAliasConflictError ||
      error?.name === 'SequelizeUniqueConstraintError'
    ) {
      throw new FeedManagementError('FEED_EXISTS', 'Feed already exists');
    }
    throw error;
  }
};

// This function discovers and creates one subscription through the shared feed flow.
export const addFeedSubscription = async ({
  userId,
  inputUrl,
  categoryId,
  categoryName,
  useDefaultCategory = false,
  title,
  description,
  status = 'active',
  crawlSince = '7d',
  allowExisting = false,
  updateExisting = false,
  skipDiscovery = false,
  manualSubscriptionToken,
  feedType = null,
  sourceConfig = null,
  authentication = {}
}) => {
  const authenticationValues = normalizeFeedAuthentication(authentication);
  const configuredInference = await isInferenceConfigured();
  const intelligentFeatures = configuredInference ? getDefaultFeedIntelligentFeatures(await getInferenceEnvironment()) : { applyAiAnalysis: false, generateEmbeddings: false };
  // Handles the case where category id is not undefined and category id is not value.
  if (categoryId !== undefined && categoryId !== null) {
    // Loads the owned category needed while performing add feed subscription.
    const ownedCategory = await Category.findOne({
      where: { id: categoryId, userId },
      attributes: ['id']
    });
    // Rejects processing when owned category is unavailable.
    if (!ownedCategory) {
      throw new FeedManagementError(
        'CATEGORY_NOT_FOUND',
        'Category not found'
      );
    }
  }

  let manual;
  if (manualSubscriptionToken !== undefined) {
    const url = normalizeFeedUrl(inputUrl);
    manual = verifyManualSubscriptionToken(manualSubscriptionToken, userId, url,
      buildFeedRequestAuthentication(url, authenticationValues));
    if (!manual) {
      throw new FeedManagementError('INVALID_MANUAL_SUBSCRIPTION', 'Please validate the feed again.');
    }
  }

  // Manual subscriptions and imports provide metadata without requiring another discovery request.
  const discovery = skipDiscovery || manual
    ? importedFeedSubscription(inputUrl)
    : await discoverFeedSubscription({ userId, inputUrl, authentication: authenticationValues });

  try {
    // Serializes alias assignment and feed creation within the user's identity namespace.
    const result = await sequelize.transaction(async transaction => {
      await lockUser(userId, transaction);
      // Rechecks every verified alias after locking to close discovery-time races.
      let existingFeed = await findExistingFeedForUrls({
        userId,
        candidates: discovery.aliases,
        transaction,
        lock: true
      });

      // Handles the case where existing feed is available.
      if (existingFeed) {
        await registerFeedUrlAliases({
          userId,
          feedId: existingFeed.id,
          candidates: discovery.aliases,
          transaction
        });
        if (discovery.publisherSelf) {
          await existingFeed.update(
            publisherSelfState(discovery.publisherSelf),
            { transaction }
          );
        }
        // Rejects processing when allow existing is unavailable.
        if (!allowExisting) {
          return {
            feed: existingFeed,
            created: false,
            query: discovery.query,
            discovery,
            rejectExisting: true
          };
        }

        // Handles the case where update existing is available and title is available or category id is not undefined or category name is available.
        if (
          updateExisting &&
          (title || categoryId !== undefined || categoryName)
        ) {
          // Selects the result based on whether title is available.
          existingFeed = await updateFeedSubscription({
            userId,
            feedId: existingFeed.id,
            updates: title ? { feedName: title } : {},
            categoryId,
            categoryName,
            transaction
          });
        }

        return {
          feed: existingFeed,
          created: false,
          query: discovery.query,
          discovery
        };
      }

      // Resolves the category while performing add feed subscription.
      const category = await resolveCategory({
        userId,
        categoryId,
        categoryName,
        useDefaultCategory,
        transaction
      });
      // Derives the feed name required while performing add feed subscription.
      const feedName = title ||
        discovery.feedName ||
        new URL(discovery.feedUrl).hostname ||
        discovery.feedUrl;

      // Performs the create operation while performing add feed subscription.
      const feed = await Feed.create({
        ...intelligentFeatures,
        ...authenticationValues,
        userId,
        categoryId: category.id,
        feedName,
        feedDesc: description ?? discovery.feedDesc,
        feedType: manual ? 'rss' : feedType || discovery.feedType,
        ...(manual?.retryAfter ? { nextFetchAt: new Date(manual.retryAfter) } : {}),
        sourceConfig,
        url: discovery.feedUrl,
        favicon: discovery.favicon,
        status,
        crawlSince: toCrawlSinceDate(crawlSince),
        ...publisherSelfState(discovery.publisherSelf)
      }, { transaction, logging: false });

      await registerFeedUrlAliases({
        userId,
        feedId: feed.id,
        candidates: discovery.aliases,
        transaction
      });

      return {
        feed,
        created: true,
        query: discovery.query,
        discovery
      };
    });
    if (result.rejectExisting) {
      throw new FeedManagementError(
        'FEED_EXISTS',
        'Feed already exists',
        { feed: result.feed }
      );
    }
    return result;
  } catch (error) {
    if (error instanceof FeedManagementError) throw error;
    if (
      error instanceof FeedUrlAliasConflictError ||
      error?.name === 'SequelizeUniqueConstraintError'
    ) {
      const existingFeed = error instanceof FeedUrlAliasConflictError
        ? await Feed.findOne({ where: { id: error.feedId, userId } })
        : await findExistingFeedForUrls({
          userId,
          candidates: discovery.aliases
        });
      if (existingFeed && allowExisting) {
        return {
          feed: existingFeed,
          created: false,
          query: discovery.query,
          discovery
        };
      }
      throw new FeedManagementError('FEED_EXISTS', 'Feed already exists');
    }
    throw error;
  }
};

// This function removes one owned feed and its articles atomically.
export const removeFeedSubscription = async ({ userId, feedId }) =>
  sequelize.transaction(async transaction => {
    // Loads the feed needed while performing remove feed subscription.
    const feed = await Feed.findOne({
      where: { id: feedId, userId },
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    // Returns no result when feed is unavailable.
    if (!feed) return null;

    //delete all articles
    await prepareArticleEventRemoval(userId, { feedId: feed.id }, transaction);
    await Article.destroy({
      where: { feedId: feed.id, userId },
      transaction
    });
    //delete feed
    await feed.destroy({ transaction });
    return feed;
  });
