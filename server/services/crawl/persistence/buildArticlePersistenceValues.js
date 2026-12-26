import { createHash } from 'node:crypto';

import normalizeUrl from '../content/normalizeUrl.js';
import { hashOriginalContent, hashVisibleText } from '../../../utils/articleContentHashes.js';

// Defines the mutable article source fields enforced by this service.
const MUTABLE_ARTICLE_SOURCE_FIELDS = [
  'media',
  'url',
  'imageUrl',
  'imageWidth',
  'imageHeight',
  'imageMimeType',
  'imageSource',
  'title',
  'author',
  'authors',
  'originalSource',
  'description',
  'descriptionHtml',
  'descriptionText',
  'contentOriginal',
  'contentHtml',
  'contentText',
  'language',
  'publishedAt',
  'publishedSource',
  'publishInferred',
  'urlHash',
  'normalizedUrl',
  'normalizedUrlHash',
  'contentTextHash',
  'contentSourceHash'
];

// This function returns the stable SHA-256 identity for an article URL.
export const hashArticleUrl = value => value
  ? createHash('sha256').update(value).digest('hex')
  : null;

// Compare publisher timestamps at the same whole-second precision across revisions.
export const normalizeArticleDate = value => {
  // Returns no result when value is value or value is undefined or value is value.
  if (value === null || value === undefined || value === '') return null;

  // Normalizes the date used while normalizing article date.
  const date = new Date(value);
  // Returns early when get time is na n.
  if (Number.isNaN(date.getTime())) return value;

  date.setUTCMilliseconds(0);
  return date;
};

// This function normalizes string and object lead-image inputs into persisted metadata.
const normalizeLeadImage = data => {
  // Returns early when data is string.
  if (typeof data.leadImage === 'string') return { url: data.leadImage };
  // Returns early when data lead image is available.
  if (data.leadImage) return data.leadImage;

  return {
    url: data.imageUrl,
    width: data.imageWidth,
    height: data.imageHeight,
    mimeType: data.imageMimeType,
    source: data.imageSource
  };
};

// This function builds the canonical database values for one processed article.
export default function buildArticlePersistenceValues(feed, data = {}) {
  // Derives the url required while building article persistence values.
  const url = data.link || data.url || null;
  // Selects the normalized url based on whether url is available.
  const normalizedUrl = data.normalizedUrl || (url ? normalizeUrl(url) : null);
  // Normalizes the lead image before building article persistence values.
  const leadImage = normalizeLeadImage(data);
  // Derives the content original required while building article persistence values.
  const contentOriginal = data.contentOriginal ?? null;
  // Selects the content text based on whether data is string and trim succeeds.
  const contentText = typeof data.contentText === 'string' && data.contentText.trim()
    ? data.contentText
    : null;

  // Selects the result based on whether content text is available.
  return {
    externalId: data.externalId || null,
    externalIdType: data.externalIdType || null,
    userId: feed?.userId ?? data.userId ?? null,
    feedId: feed?.id ?? data.feedId ?? null,
    status: data.status,
    filteredInd: Boolean(data.filteredInd),
    savedAt: data.savedAt,
    lastOpenedOriginalAt: data.lastOpenedOriginalAt,
    savedInd: Number(data.savedInd ?? 0),
    openedOriginalCount: data.openedOriginalCount,
    hotInd: Number(data.hotInd ?? data.hotlinkInd ?? 0),
    hotlinks: data.hotlinks ?? data.hotlinkCount,
    url,
    urlHash: hashArticleUrl(url),
    normalizedUrl,
    normalizedUrlHash: hashArticleUrl(normalizedUrl),
    imageUrl: leadImage?.url || null,
    imageWidth: leadImage?.width ?? null,
    imageHeight: leadImage?.height ?? null,
    imageMimeType: leadImage?.mimeType || null,
    imageSource: leadImage?.source || null,
    media: data.media || null,
    title: data.title,
    author: Array.isArray(data.authors)
      ? data.authors.map(person => person.name).filter(Boolean).join(', ') || null
      : data.author ?? null,
    authors: data.authors ?? null,
    originalSource: data.originalSource ?? null,
    description: data.description ?? null,
    descriptionHtml: data.descriptionHtml ?? null,
    descriptionText: data.descriptionText ?? null,
    contentOriginal,
    contentHtml: data.contentHtml ?? null,
    contentText,
    contentTextHash: data.contentTextHash || (
      contentText ? hashVisibleText(contentText) : null
    ),
    contentSummaryBullets: data.contentSummaryBullets ?? [],
    aiAnalysisStatus: data.aiAnalysisStatus,
    aiAnalysisCompletedAt: data.aiAnalysisCompletedAt,
    contentSourceHash: data.contentSourceHash || (
      contentOriginal ? hashOriginalContent(contentOriginal) : null
    ),
    isOfficialSource: Boolean(data.isOfficialSource),
    officialOrganization: data.officialOrganization || null,
    language: data.language,
    embedding_model: data.embedding_model || null,
    advertisementScore: data.advertisementScore,
    advertisementScoreActionOverrideInd: Boolean(data.advertisementScoreActionOverrideInd),
    toneScore: data.toneScore,
    qualityScore: data.qualityScore,
    qualityScoreActionOverrideInd: Boolean(data.qualityScoreActionOverrideInd),
    publishedAt: normalizeArticleDate(data.publishedAt),
    modifiedAt: normalizeArticleDate(data.modifiedAt),
    publishedSource: normalizeArticleDate(data.publishedSource),
    publishInferred: Boolean(data.publishInferred)
  };
}

// This function applies the mutable-source update policy to canonical persistence values.
export const selectMutableArticleSourceValues = values => Object.fromEntries(
  MUTABLE_ARTICLE_SOURCE_FIELDS.map(field => [field, values[field]])
);

export { MUTABLE_ARTICLE_SOURCE_FIELDS };
