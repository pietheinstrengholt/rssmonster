// One cache per user and pass, bounded to the default duplicate scan size.
export const MAX_CACHED_ARTICLE_VECTORS = 1000;

// PostgreSQL changes the tuple version on each update, including replacements
// that keep the same embedding model. Never reuse a vector by Article ID alone.
export function rememberArticleVector(cache, article) {
  const version = article.get('xmin') + ':' + article.get('ctid');
  const previous = cache.get(article.id);
  if (article.articleVector === null && previous?.version === version) {
    article.setDataValue('articleVector', previous.vector);
  } else if (Array.isArray(article.articleVector) && (previous || cache.size < MAX_CACHED_ARTICLE_VECTORS)) {
    cache.set(article.id, { version, vector: article.articleVector });
  }
}

export function vectorVersions(cache) {
  return JSON.stringify(Object.fromEntries(Array.from(cache, ([id, entry]) => [id, entry.version])));
}

// Keep the eligibility query authoritative and transfer only cache misses.
export function vectorProjection(alias = '') {
  return `CASE WHEN ($versions::jsonb ->> ${alias}id::text) =
    (${alias}xmin::text || ':' || ${alias}ctid::text)
    THEN NULL ELSE ${alias}"articleVector" END`;
}
