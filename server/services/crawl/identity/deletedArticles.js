import { literal, QueryTypes } from 'sequelize';
import db from '../../../models/index.js';
import normalizeUrl from '../content/normalizeUrl.js';
import articleIdentityResolver from '../extraction/articleIdentityResolver.js';
import { hashArticleUrl } from '../persistence/buildArticlePersistenceValues.js';

// Use the same Feed-scoped publisher IDs and full URL hashes as ingestion.
// A shared legacy URL suffix, title or similar content cannot prove identity.
const matchesDeletion = (userId, feedId) => `EXISTS (
  SELECT 1 FROM deleted_articles d
  WHERE d."userId" = ${userId} AND d."feedId" = ${feedId} AND (
    (d."externalIdType" = item."externalIdType" AND d."externalIdType" <> 'url-suffix-hash'
      AND left(d."externalId", 255) = left(item."externalId", 255)
      AND d."externalId" = item."externalId")
    OR d."normalizedUrlHash" = item."normalizedUrlHash"
    OR d."urlHash" = item."urlHash"
  )
)`;

const fields = '"externalIdType" text, "externalId" text, "normalizedUrlHash" text, "urlHash" text';

export const rememberDeletedArticle = (article, transaction) => {
  const { userId, feedId, externalIdType, externalId, url, normalizedUrl } = article;
  const urlHash = article.urlHash || hashArticleUrl(url);
  const normalizedUrlHash = article.normalizedUrlHash || hashArticleUrl(normalizedUrl || (url && normalizeUrl(url)));
  if (!urlHash && !normalizedUrlHash && !(externalIdType && externalId)) return;
  return db.DeletedArticle.create({
    userId, feedId, externalIdType, externalId, normalizedUrlHash, urlHash
  }, { transaction });
};

export const deletedEntries = async (feed, entries) => {
  const deleted = new Set();
  for (let start = 0; start < entries.length; start += 100) {
    const batch = entries.slice(start, start + 100).map((entry, offset) => {
      const normalizedUrl = entry.url ? normalizeUrl(entry.url) : null;
      return {
        position: start + offset,
        ...articleIdentityResolver({ ...entry, normalizedUrl }),
        normalizedUrlHash: hashArticleUrl(normalizedUrl),
        urlHash: hashArticleUrl(entry.url)
      };
    });
    const rows = await db.sequelize.query(`
      SELECT item.position FROM jsonb_to_recordset(CAST(:batch AS jsonb)) AS item(position integer, ${fields})
      WHERE ${matchesDeletion(':userId', ':feedId')}`, {
      replacements: { batch: JSON.stringify(batch), userId: feed.userId, feedId: feed.id },
      type: QueryTypes.SELECT
    });
    for (const row of rows) deleted.add(entries[row.position]);
  }
  return deleted;
};

// Recheck a stale batch at the Feed lease lock without another round trip.
export const deletionGuard = ({ externalIdType, externalId, normalizedUrlHash, urlHash }) => {
  const item = db.sequelize.escape(JSON.stringify({ externalIdType, externalId, normalizedUrlHash, urlHash }));
  const predicate = matchesDeletion('"feeds"."userId"', '"feeds"."id"');
  return [literal(`(SELECT ${predicate} FROM jsonb_to_record(CAST(${item} AS jsonb)) AS item(${fields}))`), 'wasDeleted'];
};
