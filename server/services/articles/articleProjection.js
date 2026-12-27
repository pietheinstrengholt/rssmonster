// Compact responses are opt-in. Keep legacy and media-only rows intact so their
// HTML, image and description fallbacks still use the normal renderer.
export function projectArticles(articles, projection, initialPage = false) {
  if (!['headlines', 'summarized', 'summaryBullets', 'reader'].includes(projection)) return articles;

  return articles.map((article, index) => {
    if (initialPage && projection === 'reader' && index === 0) return article;
    if (!article.contentHtml || !article.contentText?.trim()) return article;

    const row = article.toJSON();
    // Switching to Reader reuses loaded rows. Preserve its 150-character preview
    // and one character for ellipsis detection, or the full 100-word summary.
    const summary = row.contentText.trim().split(/\s+/, 100).join(' ');
    if (projection === 'summarized') row.previewText = summary;
    else row.readerPreview = summary.slice(0, 151);
    delete row.contentHtml;
    delete row.contentText;
    delete row.description;
    delete row.descriptionHtml;
    delete row.descriptionText;
    row.bodyDeferred = true;
    return row;
  });
}
