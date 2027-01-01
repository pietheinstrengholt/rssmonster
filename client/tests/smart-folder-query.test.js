import { describe, expect, it } from 'vitest';
import { tokenizeSmartFolderQuery, hasExplicitUnreadFilter } from '../src/services/smartFolderPresentation.js';
import {
  buildSmartFolderQuery,
  createEmptySmartFolderConfig,
  normalizeSmartFolderTag,
  parseSmartFolderQuery,
  parseSmartFolderScoreToken,
  quoteSmartFolderValue,
  stripSmartFolderQuotes
} from '../src/services/smartFolderQuery.js';

describe('Smart Folder query domain', () => {
  it('keeps the Category ID across editor round trips', () => {
    const query = 'category:14 unread:true sort:desc grouping:none limit:50';
    expect(buildSmartFolderQuery(parseSmartFolderQuery(query))).toBe(query);
  });
  it('round-trips a complete multiword tag name', () => {
    const query = 'tag:"read later" sort:desc grouping:none limit:50';
    expect(parseSmartFolderQuery(query).content.tags).toBe('read later');
    expect(buildSmartFolderQuery(parseSmartFolderQuery(query))).toBe(query);
  });
  it('round-trips tag punctuation using one quoted label', () => {
    const config = createEmptySmartFolderConfig();
    config.content.tags = 'a,"b\\c';
    const query = buildSmartFolderQuery(config);
    expect(parseSmartFolderQuery(query).content.tags).toBe(config.content.tags);
  });
  it('round-trips an explicit grouping independently of event eligibility', () => {
    const query = 'event:true sort:recommended grouping:event limit:50';
    const config = parseSmartFolderQuery(query);
    expect(config.grouping).toBe('event');
    expect(buildSmartFolderQuery(config)).toBe(query);
  });
  it.each([
    ['security', 'security'],
    [' security, ai ', 'security, ai'],
    ['machine learning', 'machine learning'],
    ['', '']
  ])('normalizes the supported single tag from %j', (value, expected) => {
    expect(normalizeSmartFolderTag(value)).toBe(expected);
  });

  it.each([
    ['plain', 'plain'],
    ['Daily Brief', '"Daily Brief"'],
    ['Jane "JJ" Doe', '"Jane \\"JJ\\" Doe"']
  ])('quotes generated values without changing established output', (value, expected) => {
    expect(quoteSmartFolderValue(value)).toBe(expected);
    expect(stripSmartFolderQuotes(expected)).toBe(value);
  });

  it('tokenizes quoted field values and free text using the existing boundaries', () => {
    expect(tokenizeSmartFolderQuery(
      'tag:"machine learning" title:"Daily Brief" "free phrase" limit:20'
    )).toEqual([
      'tag:"machine learning"',
      'title:"Daily Brief"',
      '"free phrase"',
      'limit:20'
    ]);
  });

  it.each([
    ['unread:true tag:news', true],
    ['saved:true', false],
    ['unread:true unread:false', false],
    ['unread:false unread:true', true],
    ['"unread:true"', false]
  ])('identifies the effective unread filter in %j', (query, expected) => {
    expect(hasExplicitUnreadFilter(query)).toBe(expected);
  });

  it.each([
    ['quality:>=0.80', 0.8],
    ['freshness:>=.45', 0.45],
    ['quality:invalid', 0]
  ])('parses score token %j', (token, expected) => {
    expect(parseSmartFolderScoreToken(token)).toBe(expected);
  });

  it('parses every supported editor domain and keeps structured rules separate from free text', () => {
    const config = parseSmartFolderQuery(
      'read:true saved:true openedOriginal:true hot:true firstSeen:12h '
      + 'tag:"machine learning" title:"Daily Brief" author:Jane language:nl '
      + 'quality:>=0.80 freshness:>=.45 developing:true sort:asc '
      + 'limit:75 unknown:value "free phrase"'
    );

    expect(config).toMatchObject({
      limitCount: 75,
      status: {
        unread: false,
        read: true,
        saved: true,
        openedOriginal: true,
        hot: true
      },
      date: {
        useRelative: true,
        relativeAmount: 12,
        relativeUnit: 'h'
      },
      content: {
        tags: 'machine learning',
        title: 'Daily Brief',
        author: 'Jane',
        language: 'nl',
        text: 'free phrase'
      },
      scores: {
        quality: 0.8,
        freshness: 0.45
      },
      events: {
        isDeveloping: true,
        isNotDeveloping: false
      },
      sort: { field: 'published-asc' }
    });
  });

  it.each([
    ['@today', '@today'],
    ['@yesterday', '@yesterday'],
    ['@lastweek', '@lastweek'],
    ['@last7days', 'firstSeen:7d'],
    ['@last30days', 'firstSeen:30d']
  ])('preserves the established date mapping for %s', (preset, expectedToken) => {
    const config = createEmptySmartFolderConfig();
    config.date.preset = preset;

    expect(buildSmartFolderQuery(config)).toBe(`${expectedToken} sort:desc grouping:none limit:50`);
  });

  it('generates filters in the established order with the established aliases', () => {
    const config = createEmptySmartFolderConfig();
    Object.assign(config, {
      name: 'Configured',
      limitCount: 40,
      status: {
        unread: true,
        read: false,
        saved: true,
        openedOriginal: true,
        hot: true
      },
      date: {
        preset: '',
        useRelative: true,
        relativeAmount: 3,
        relativeUnit: 'd'
      },
      content: {
        tags: 'security',
        title: 'Daily Brief',
        author: 'Jane Doe',
        text: 'zero trust',
        language: 'en'
      },
      scores: { quality: 0.7, freshness: 0.5 },
      events: {
        isEvent: true,
        isNotEvent: false,
        useMinimumCount: true,
        minimumCount: 3
      },
      sort: { field: 'published-desc' }
    });

    expect(buildSmartFolderQuery(config)).toBe(
      'unread:true saved:true openedOriginal:true hot:true firstSeen:3d '
      + 'tag:security title:"Daily Brief" author:"Jane Doe" language:en '
      + '"zero trust" quality:>=0.70 freshness:>=0.50 event:true '
      + 'eventCount:>=3 sort:desc grouping:none limit:40'
    );
  });

  it('round-trips a representable query through the editor configuration', () => {
    const query = 'unread:true saved:true firstSeen:8h tag:security '
      + 'title:"Daily Brief" author:"Jane Doe" language:en "zero trust" '
      + 'quality:>=0.70 freshness:>=0.50 event:true sort:recommended grouping:none limit:40';

    expect(buildSmartFolderQuery(parseSmartFolderQuery(query))).toBe(query);
  });

  it.each(['trust', 'attention'])('uses newest when opening a folder with removed sort %s', sort => {
    const config = parseSmartFolderQuery(`unread:true sort:${sort} limit:50`);

    expect(config.sort.field).toBe('published-desc');
    expect(buildSmartFolderQuery(config)).toBe('unread:true sort:desc grouping:none limit:50');
  });

  it.each([
    ['topStories', 'topStories'],
    ['topstories', 'topStories'],
    ['TOPSTORIES', 'topStories']
  ])('canonicalizes the %s Top Stories sort token', (storedSort, expectedSort) => {
    const query = `unread:true sort:${storedSort} limit:50`;

    expect(buildSmartFolderQuery(parseSmartFolderQuery(query)))
      .toBe(`unread:true sort:${expectedSort} grouping:none limit:50`);
  });

  it.each(['developing:true', 'developing:false'])(
    'round-trips the developing story filter %s',
    developingFilter => {
      const query = `${developingFilter} sort:desc grouping:${developingFilter === 'developing:true' ? 'event' : 'none'} limit:50`;

      expect(buildSmartFolderQuery(parseSmartFolderQuery(query))).toBe(query);
    }
  );
});
