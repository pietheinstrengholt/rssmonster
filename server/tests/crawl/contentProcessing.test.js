import { describe, expect, it, vi } from 'vitest';
import language from '../../utils/language.js';
import buildArticleCandidate from '../../services/crawl/orchestration/buildArticleCandidate.js';
import { extractHtmlCandidates } from '../../services/crawl/media/detectArticleImage.js';
import { load } from 'cheerio';
import normalizeHtmlUrls from '../../services/crawl/content/normalizeHtmlUrls.js';

describe('crawl content processing', () => {
  it.each(['text', 'html'])('uses declared language without classifying the %s body', async contentKind => {
    const detect = vi.spyOn(language, 'get').mockReturnValue('eng');
    try {
      const feed = { id: 1, userId: 1 };
      const entry = {
        url: 'https://example.test/article',
        contentKind,
        content: 'This is a body long enough for language detection.',
        languageHint: 'nl-NL'
      };
      const declared = await buildArticleCandidate({ feed, entry });
      expect(declared.articleData.language).toBe('nl-NL');
      expect(detect).not.toHaveBeenCalled();
      const inferred = await buildArticleCandidate({ feed, entry: { ...entry, languageHint: null } });
      expect(inferred.articleData.language).toBe('eng');
      expect(detect).toHaveBeenCalledTimes(1);
    } finally {
      detect.mockRestore();
    }
  });

  it('retains legacy image markup and mixed-case attributes', () => {
    const images = extractHtmlCandidates('<IMAGE SRC="/a.png"><IMG src="/b.png">', 'https://example.test', 'raw-content');
    expect(images.map(image => image.url)).toEqual(['https://example.test/a.png', 'https://example.test/b.png']);
  });

  it('normalizes multiple attributes on each element with the original URL rules', () => {
    const $ = load('<img src="pic" longdesc="desc" srcset="sm 1x, lg 2x"><a href="#x">link</a><video poster="p" src="v"></video>');
    normalizeHtmlUrls($, 'https://example.test/');
    expect($('img').attr()).toMatchObject({
      src: 'https://example.test/pic', longdesc: 'https://example.test/desc',
      srcset: 'https://example.test/sm 1x, https://example.test/lg 2x'
    });
    expect($('a').attr('href')).toBe('#x');
    expect($('video').attr()).toMatchObject({ src: 'https://example.test/v', poster: 'https://example.test/p' });
  });
});
