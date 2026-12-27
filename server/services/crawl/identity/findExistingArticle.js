import { Op, QueryTypes } from 'sequelize';
import db from '../../../models/index.js';
import { normalizeTitleKey } from './articleDuplicateCache.js';

// Provides the shared dependencies used by this service.
const { Article, sequelize } = db;

// Keep each indexed lookup bounded. The matcher interleaves these results with
// cache hits in identity priority order. Filtered URLs still identify a Feed item.
export const findDuplicateHashIds = identity => sequelize.query(`
  SELECT
    (SELECT id FROM articles WHERE "userId" = :userId AND "contentTextHash" = :textHash
      AND "filteredInd" = false LIMIT 1) AS "contentTextHash",
    (SELECT id FROM articles WHERE "userId" = :userId AND "contentSourceHash" = :sourceHash
      AND "filteredInd" = false LIMIT 1) AS "contentSourceHash",
    (SELECT id FROM articles WHERE "userId" = :userId AND "feedId" = :feedId
      AND "normalizedUrlHash" = :normalizedUrlHash LIMIT 1) AS "normalizedUrlHash",
    (SELECT id FROM articles WHERE "userId" = :userId AND "feedId" = :feedId
      AND "urlHash" = :urlHash LIMIT 1) AS "urlHash"
`, {
  replacements: {
    userId: identity.userId,
    feedId: identity.feedId,
    textHash: identity.contentTextHash || null,
    sourceHash: identity.contentSourceHash || null,
    normalizedUrlHash: identity.normalizedUrlHash || null,
    urlHash: identity.urlHash || null
  },
  type: QueryTypes.SELECT,
  plain: true
});

// This function finds exact title candidates near the candidate publish date in one feed.
export async function findFeedTitleCandidates(identity, windowDays) {
  // Returns an empty result when identity title is unavailable or identity published at is unavailable or window days is unavailable.
  if (!identity.title || !identity.publishedAt || !windowDays) return [];

  // Normalizes the published at used while finding feed title candidates.
  const publishedAt = new Date(identity.publishedAt);
  // Returns an empty result when get time is na n.
  if (Number.isNaN(publishedAt.getTime())) return [];

  // Resolves the window ms that governs finding feed title candidates.
  const windowMs = windowDays * 24 * 60 * 60 * 1000;
  // Normalizes the title key before finding feed title candidates.
  const titleKey = normalizeTitleKey(identity.title);
  // Returns an empty result when title key is unavailable.
  if (!titleKey) return [];

  return Article.findAll({
    attributes: ['id', 'publishedAt'],
    raw: true,
    where: {
      userId: identity.userId,
      feedId: identity.feedId,
      filteredInd: false,
      [Op.and]: sequelize.where(
        sequelize.fn('LOWER', sequelize.fn('TRIM', sequelize.col('title'))),
        titleKey
      ),
      publishedAt: {
        [Op.between]: [
          new Date(publishedAt.getTime() - windowMs),
          new Date(publishedAt.getTime() + windowMs)
        ]
      }
    },
    order: [['publishedAt', 'DESC'], ['id', 'DESC']],
    limit: 1
  });
}
