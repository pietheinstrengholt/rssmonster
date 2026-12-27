import { Op } from 'sequelize';
import db from '../../../models/index.js';
import { logFeedDebug } from '../../feeds/feedLogging.js';
import createArticleDuplicateCache, {
  addSharedUserArticleHashes,
  createSharedUserArticleHashIds
} from '../identity/articleDuplicateCache.js';
import createHotlinkCountCache from './hotlinkCountCache.js';

const { Article, Hotlink } = db;
const parsedDuplicateCacheDays = Number.parseInt(process.env.CRAWL_DUPLICATE_CACHE_DAYS, 10);
const DUPLICATE_CACHE_DAYS = Number.isInteger(parsedDuplicateCacheDays) && parsedDuplicateCacheDays > 0
  ? parsedDuplicateCacheDays
  : 30;

// This function fails cache initialization when a seed query omits article filter state.
const assertDuplicateCacheSeedFilterState = article => {
  if (article.filteredInd === undefined || article.filteredInd === null) {
    throw new Error('Duplicate cache seed article is missing filteredInd.');
  }
};

const loadArticleCaches = async ({ id: feedId, userId }, since) => {
  logFeedDebug(`[Crawl] Building duplicate cache for articles published in the last ${DUPLICATE_CACHE_DAYS} days.`);
  const publishedAt = { [Op.gte]: since };
  const [feedArticles, activeHashes, hotlinks] = await Promise.all([
    Article.findAll({
      attributes: [
        'id', 'filteredInd', 'urlHash', 'normalizedUrlHash', 'title', 'publishedAt',
        'contentTextHash', 'contentSourceHash'
      ],
      where: { userId, feedId, publishedAt },
      raw: true
    }),
    Article.findAll({
      attributes: ['id', 'filteredInd', 'contentTextHash', 'contentSourceHash'],
      where: {
        userId,
        filteredInd: false,
        publishedAt,
        [Op.or]: [
          { contentTextHash: { [Op.not]: null } },
          { contentSourceHash: { [Op.not]: null } }
        ]
      },
      raw: true
    }),
    Hotlink.findAll({
      attributes: ['feedId', 'url'],
      where: { userId, feedId: { [Op.ne]: feedId } },
      raw: true
    })
  ]);

  const hashes = createSharedUserArticleHashIds();
  for (const article of activeHashes) {
    assertDuplicateCacheSeedFilterState(article);
    addSharedUserArticleHashes(hashes, article);
  }
  feedArticles.forEach(assertDuplicateCacheSeedFilterState);
  return {
    duplicateCache: createArticleDuplicateCache(feedArticles, hashes),
    hotlinkCountCache: createHotlinkCountCache(hotlinks)
  };
};

// Bind the cutoff to the resolved Feed. A later Feed must see newly committed
// revisions, filtering changes and Hotlinks, even in a parallel crawl.
export default function createArticleCacheLoader(feed) {
  const since = new Date(Date.now() - DUPLICATE_CACHE_DAYS * 24 * 60 * 60 * 1000);
  let caches;
  return () => caches ??= loadArticleCaches(feed, since);
}
