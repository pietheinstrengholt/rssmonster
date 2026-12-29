import { Op } from 'sequelize';
import db from '../../models/index.js';
import htmlToVisibleText from '../crawl/content/htmlToVisibleText.js';
import { unfilteredCanonicalArticleWhere } from '../duplicates/articleDuplicates.js';
import { updateArticleBehavior } from './updateArticleBehavior.js';
import { retryDatabaseWrite } from '../../utils/databaseRetry.js';

// Capture contract: visibleSeconds should contain eligible readable-content time,
// not headline exposure, hidden-tab time or time inferred from a read-state action.
// The frontend caps eligible intervals at its inactivity deadline and excludes hidden time.
// Compute the attention estimate from the submitted seconds and content length.
const attentionBucketFromSeconds = (visibleSeconds, wordCount) => {
  if (!visibleSeconds || visibleSeconds <= 0 || wordCount <= 0) {
    return 0; // no sufficient recorded attention; exposure may be unknown
  }

  // Expected reading time (seconds)
  // 200 wpm average, clamped
  const expectedSeconds = Math.max(
    15,
    Math.min(300, (wordCount / 200) * 60)
  );

  const ratio = visibleSeconds / expectedSeconds;

  // Map ratio → bucket (0–4)
  if (ratio < 0.05) return 0; // passed
  if (ratio < 0.25) return 1; // skimmed
  if (ratio < 0.75) return 2; // read
  if (ratio < 1.25) return 3; // deep read
  return 4; // highly engaged
};

export function observationBucket(article, visibleSeconds, readingWordCount, engagedSeconds = 0) {
  // Modern clients count normalized rendered text, including previews and summaries.
  // Older clients use the canonical body text or the existing HTML-to-text normalizer.
  const normalizedText = visibleSeconds > 0 && readingWordCount === undefined
    ? String(article.contentText || htmlToVisibleText(article.contentHtml || article.content || article.descriptionHtml || '') || article.description || '').trim()
    : '';
  const wordCount = readingWordCount ?? (normalizedText ? normalizedText.split(/\s+/u).length : 0);
  // Passive visibility can establish ordinary attention. Only time confirmed by
  // an Article interaction can qualify for either deep-read bucket.
  return Math.max(Math.min(2, attentionBucketFromSeconds(visibleSeconds, wordCount)),
    attentionBucketFromSeconds(engagedSeconds, wordCount));
}

export function validReadingMeasurement({ visibleSeconds, readingWordCount, engagedSeconds = 0 }) {
  return Number.isFinite(visibleSeconds) && visibleSeconds >= 0 &&
    Number.isFinite(engagedSeconds) && engagedSeconds >= 0 && engagedSeconds <= visibleSeconds &&
    (readingWordCount === undefined || (Number.isInteger(readingWordCount) &&
      readingWordCount >= 0 && readingWordCount <= 1000000));
}

export function validObservations(rows) {
  return Array.isArray(rows) && rows.length > 0 && rows.length <= 25 && rows.every(row =>
    Number.isSafeInteger(row?.articleId) && row.articleId > 0 &&
    Object.keys(row).every(key => ['articleId', 'visibleSeconds', 'readingWordCount', 'engagedSeconds'].includes(key)) &&
    validReadingMeasurement(row));
}

export async function recordObservations(userId, rows) {
  const where = { userId, id: rows.map(row => row.articleId), ...unfilteredCanonicalArticleWhere() };
  const fields = ['id', 'firstSeen', 'attentionBucket'];
  // A scroll batch often contains only first exposures. Update unseen rows once
  // and recover previously seen rows only when a delivery overlaps or retries.
  if (rows.every(row => row.visibleSeconds === 0)) {
    const ids = [...new Set(where.id)];
    const owned = {
      ...where,
      id: ids,
      feedId: { [Op.in]: db.sequelize.literal(
        `(SELECT id FROM feeds WHERE "userId" = ${db.sequelize.escape(userId)})`
      ) }
    };
    const [, updated] = await retryDatabaseWrite(() => db.Article.update({ firstSeen: new Date() }, {
      where: { ...owned, firstSeen: null }, returning: fields
    }));
    const result = updated.map(({ id, firstSeen, attentionBucket }) => ({ id, firstSeen, attentionBucket }));
    if (result.length === ids.length) return result;
    const changed = new Set(result.map(article => article.id));
    const previous = await db.Article.findAll({
      where: { ...owned, id: ids.filter(id => !changed.has(id)) }, attributes: fields, raw: true
    });
    return result.concat(previous);
  }

  const needsText = rows.some(row => row.visibleSeconds > 0 && row.readingWordCount === undefined);
  const articles = await db.Article.findAll({
    where,
    attributes: needsText ? [...fields, 'contentText', 'contentHtml', 'content', 'descriptionHtml', 'description'] : fields,
    include: [{ model: db.Feed, required: true, attributes: [], where: { userId } }]
  });
  const buckets = new Map();
  for (const article of articles) {
    const bucket = Math.max(...rows.filter(row => row.articleId === Number(article.id))
      .map(row => observationBucket(article, row.visibleSeconds, row.readingWordCount, row.engagedSeconds)));
    if (article.firstSeen && bucket <= article.attentionBucket && bucket < 3) continue;
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket).push(article.id);
  }

  // At most five bulk updates. SQL preserves stronger concurrent observations.
  for (const [bucket, ids] of buckets) {
    const now = new Date();
    const values = { firstSeen: db.sequelize.fn('COALESCE', db.sequelize.col('firstSeen'), now) };
    if (bucket > 0) values.attentionBucket = db.sequelize.literal(
      `CASE WHEN "attentionBucket" < ${bucket} THEN ${bucket} ELSE "attentionBucket" END`
    );
    if (bucket >= 3) values.lastMeaningfulReadAt = now;
    await retryDatabaseWrite(() => updateArticleBehavior(db.Article, values, { where: { ...where, id: ids } }));
  }
  return db.Article.findAll({
    where: { ...where, id: articles.map(article => article.id) }, attributes: fields, raw: true
  });
}
