import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchDuplicateArticles } from '../src/api/articles.js';
import { fetchEventArticles } from '../src/api/events.js';

import ArticleActionsMenu from '../src/components/articles/ArticleActionsMenu.vue';
import ArticleContent from '../src/components/articles/ArticleContent.vue';
import ArticleHeader from '../src/components/articles/ArticleHeader.vue';
import ArticleHeadlineRow from '../src/components/articles/ArticleHeadlineRow.vue';
import {
  articleExpansionMethods,
  createArticleExpansionState
} from '../src/components/articles/helpers/articleExpansion.js';
import { articleSignalComputed } from '../src/components/articles/helpers/articleSignals.js';
import {
  articleMobileSwipeComputed,
  articleMobileSwipeMethods,
  createArticleMobileSwipeState
} from '../src/components/articles/helpers/mobileSwipe.js';
import { notifyActionError } from '../src/services/actionNotifications.js';
import {
  normalizeArticleContent,
  safeDescriptionFallbackHtml,
  summarizeArticleContent,
  youtubeVideoIdFromUrl
} from '../src/services/articleContentService.js';
import { createFocusedStores } from './helpers/focusedStores.js';

vi.mock('../src/api/articles.js', () => ({
  fetchDuplicateArticles: vi.fn()
}));

vi.mock('../src/api/events.js', () => ({
  fetchEventArticles: vi.fn()
}));

vi.mock('../src/services/actionNotifications.js', () => ({
  notifyActionError: vi.fn()
}));

const BootstrapIconStub = {
  props: ['context', 'icon'],
  template: '<span class="bootstrap-icon-stub" :data-context="context" :data-icon="icon"></span>'
};

const ARTICLE_TYPOGRAPHY_FIXTURE = `
  <h1>Heading one</h1><h2>Heading two</h2><h3>Heading three</h3>
  <h4>Heading four</h4><h5>Heading five</h5><h6>Heading six</h6>
  <p>Paragraph with <strong>strong text</strong>, <em>emphasized text</em>, and
    <a href="https://example.com/a/very/long/publisher/path/that/must/wrap/without-breaking-the-reader">a long publisher URL</a>.</p>
  <ul><li>First item<ol><li>Nested item</li></ol></li></ul>
  <blockquote><p>Quoted publisher text.</p></blockquote>
  <p>Use <code>inlineCode()</code> in prose.</p>
  <pre><code>const example = "a deliberately wide block of publisher code";</code></pre>
  <table><caption>Publisher data</caption><thead><tr><th>Column</th><th>Value</th></tr></thead>
    <tbody><tr><td>Long cell</td><td>Value</td></tr></tbody></table>
  <figure><img src="https://example.com/figure.jpg" alt="Fixture image"><figcaption>Fixture caption</figcaption></figure>
  <hr><p><strong>Malformed ending <em>repaired by the browser parser.</p>
  <figure class="rssmonster-embed" data-provider="youtube" data-video-id="gZUDEBbZSp4"></figure>
`;

// Mounts article content with representative full-view defaults.
const mountArticleContent = (props = {}) => mount(ArticleContent, {
  props: {
    viewMode: 'expanded',
    content: '<p>Readable article content.</p>',
    ...props
  }
});

// Creates related-article expansion state for the requested grouping.
const createExpansionContext = (grouping = 'event') => {
  const stores = createFocusedStores({
    selection: {
      currentSelection: { grouping }
    }
  });
  return {
    ...stores,
    ...createArticleExpansionState(),
    id: 42,
    $emit: vi.fn()
  };
};

// Creates swipe state with reset behavior bound as Vue exposes it.
const createSwipeContext = (overrides = {}) => {
  const context = {
    ...createArticleMobileSwipeState(),
    isMobilePortrait: false,
    markAsSaved: vi.fn(),
    ...overrides
  };
  context.resetSwipe = vi.fn(clearSuppressClick =>
    articleMobileSwipeMethods.resetSwipe.call(context, clearSuppressClick));
  return context;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Article description fallback safety', () => {
  it('escapes executable markup while preserving readable paragraphs', () => {
    expect(safeDescriptionFallbackHtml(
      '<script>alert(1)</script> First paragraph.\n\n<img src=x onerror=alert(1)> Second.'
    )).toBe(
      '<p>&lt;script&gt;alert(1)&lt;/script&gt; First paragraph.</p>\n' +
      '<p>&lt;img src=x onerror=alert(1)&gt; Second.</p>'
    );
  });
});

describe('ArticleActionsMenu', () => {
  // Verifies every menu command preserves the parent-facing event contract.
  it('labels saved state and emits every available action', async () => {
    const wrapper = mount(ArticleActionsMenu, {
      props: { savedInd: 1 },
      global: { stubs: { BootstrapIcon: BootstrapIconStub } }
    });
    const trigger = wrapper.get('[aria-label="Article actions"]');
    expect(wrapper.find('[role="menuitem"]').exists()).toBe(false);
    await trigger.trigger('click');
    const items = wrapper.findAll('[role="menuitem"]');

    expect(items.map(item => item.text())).toEqual([
      'Remove from saved',
      'Mark original as opened',
      'Mark as read',
      'Add tags',
      'Manage tags',
      'More like this',
      'Not Interested',
      'Mute Feed for 7 Days',
      'Delete article'
    ]);
    expect(items[0].get('.recommendation-saved-icon').attributes('data-icon')).toBe('bookmark-fill');
    expect(items[0].get('.recommendation-saved-icon').attributes('data-context')).toBe('control');
    expect(items[1].get('.recommendation-opened-original-icon').attributes('data-icon')).toBe('arrow-up-right-square-fill');
    expect(items[6].get('.recommendation-negative-icon').attributes('data-icon')).toBe('hand-thumbs-down-fill');
    expect(items[7].get('.recommendation-mute-icon').attributes('data-icon')).toBe('slash-circle');
    expect(items[7].get('.recommendation-mute-icon').attributes('data-context')).toBe('control');
    expect(items[8].get('.recommendation-delete-icon').attributes('data-icon')).toBe('trash');
    expect(items.every(item => item.element.tagName === 'BUTTON')).toBe(true);
    expect(items.every(item => item.attributes('role') === 'menuitem')).toBe(true);

    for (const index of items.keys()) {
      if (index) await trigger.trigger('click');
      await wrapper.findAll('[role="menuitem"]')[index].trigger('click');
      expect(wrapper.find('[role="menuitem"]').exists()).toBe(false);
    }

    expect(wrapper.emitted('toggle-saved')).toEqual([[]]);
    expect(wrapper.emitted('toggle-opened-original')).toEqual([[]]);
    expect(wrapper.emitted('toggle-read-status')).toEqual([[]]);
    expect(wrapper.emitted('not-interested')).toEqual([[]]);
    expect(wrapper.emitted('more-like-this')).toEqual([[]]);
    expect(wrapper.emitted('mute-feed')).toEqual([[]]);
    expect(wrapper.emitted('delete-article')).toEqual([[]]);
    expect(wrapper.emitted('add-tags')).toEqual([[]]);
    expect(wrapper.emitted('manage-tags')).toEqual([[]]);
  });

  // Verifies an unsaved article uses the marking label.
  it('offers to mark an unsaved article', async () => {
    const wrapper = mount(ArticleActionsMenu, {
      global: { stubs: { BootstrapIcon: BootstrapIconStub } }
    });

    await wrapper.get('[aria-label="Article actions"]').trigger('click');
    const savedItem = wrapper.get('[role="menuitem"]');
    expect(savedItem.text()).toBe('Save article');
    expect(savedItem.get('.recommendation-saved-icon').attributes('data-icon')).toBe('bookmark');
  });

  it('offers to unmark a openedOriginal article', async () => {
    const wrapper = mount(ArticleActionsMenu, {
      props: { openedOriginalCount: 2 },
      global: { stubs: { BootstrapIcon: BootstrapIconStub } }
    });

    await wrapper.get('[aria-label="Article actions"]').trigger('click');
    expect(wrapper.findAll('[role="menuitem"]')[1].text()).toBe('Remove from opened originals');
  });

  // Every article menu offers the current read-state action.
  it.each([false, true])('offers a read-status toggle in reader mode %s', async isReaderMode => {
    const wrapper = mount(ArticleActionsMenu, {
      props: { savedInd: 1, isReaderMode, status: 'read' },
      global: { stubs: { BootstrapIcon: BootstrapIconStub } }
    });

    await wrapper.get('.article-actions__trigger').trigger('click');
    let items = wrapper.findAll('[role="menuitem"]');

    expect(items.map(item => item.text())).toEqual([
      'Remove from saved',
      'Mark original as opened',
      'Mark as unread',
      'Add tags',
      'Manage tags',
      'More like this',
      'Not Interested',
      'Mute Feed for 7 Days',
      'Delete article'
    ]);
    expect(items[2].get('.recommendation-status-icon').attributes('data-icon')).toBe('circle-fill');

    await items[2].trigger('click');
    expect(wrapper.emitted('toggle-read-status')).toEqual([[]]);

    await wrapper.setProps({ status: 'unread' });
    await wrapper.get('[aria-label="Article actions"]').trigger('click');
    items = wrapper.findAll('[role="menuitem"]');
    expect(items[2].text()).toBe('Mark as read');
    expect(items[2].get('.recommendation-status-icon').attributes('data-icon')).toBe('record-circle-fill');
  });

  // Verifies Reader menus expand leftward while other article menus retain start alignment.
  it('aligns the menu away from the Reader pane edge', async () => {
    const wrapper = mount(ArticleActionsMenu, {
      global: { stubs: { BootstrapIcon: BootstrapIconStub } }
    });

    await wrapper.get('.article-actions__trigger').trigger('click');
    expect(wrapper.get('.app-dropdown__menu').classes()).toContain('app-dropdown__menu--align-start');

    await wrapper.get('.article-actions__trigger').trigger('click');
    await wrapper.setProps({ isReaderMode: true });
    await wrapper.get('.article-actions__trigger').trigger('click');
    expect(wrapper.get('.app-dropdown__menu').classes()).toContain('app-dropdown__menu--align-end');
  });

});

describe('ArticleHeadlineRow state presentation', () => {
  it('keeps read state on typography and saved, hot, and developing states on icons', () => {
    const wrapper = mount(ArticleHeadlineRow, {
      props: {
        title: 'Combined article states',
        status: 'read',
        savedInd: 1,
        hotInd: 1,
        isDevelopingStory: true,
        hasArticlePreview: true
      },
      global: {
        stubs: {
          ArticleActionsMenu: true,
          BootstrapIcon: BootstrapIconStub
        }
      }
    });

    expect(wrapper.get('.article-list-row').classes()).toEqual([
      'article-list-row',
      'mobile-swipe-content',
      'is-read'
    ]);
    expect(wrapper.findAll('.bootstrap-icon-stub').map(icon => icon.attributes('data-icon')))
      .toEqual(expect.arrayContaining(['lightning-charge-fill', 'fire', 'bookmark-fill']));
  });
});

describe('ArticleContent presentation', () => {
  // Verifies the publisher typography fixture retains every supported semantic structure.
  it('renders the representative sanitized publisher typography fixture', () => {
    const wrapper = mountArticleContent({ content: ARTICLE_TYPOGRAPHY_FIXTURE });
    const content = wrapper.get('.article-full-content');

    expect(content.findAll('h1, h2, h3, h4, h5, h6')).toHaveLength(6);
    expect(content.findAll('ul > li > ol > li')).toHaveLength(1);
    expect(content.get('blockquote').text()).toBe('Quoted publisher text.');
    expect(content.get('p code').text()).toBe('inlineCode()');
    expect(content.get('pre code').text()).toContain('deliberately wide block');
    expect(content.get('table caption').text()).toBe('Publisher data');
    expect(content.get('figure figcaption').text()).toBe('Fixture caption');
    expect(content.get('img').attributes('loading')).toBe('lazy');
    expect(content.get('hr').exists()).toBe(true);
    expect(content.get('iframe.rssmonster-youtube-frame').attributes('src'))
      .toBe('https://www.youtube.com/embed/gZUDEBbZSp4');
    expect(content.text()).toContain('Malformed ending repaired by the browser parser.');
  });

  // Verifies summary modes limit their content and provide an empty fallback.
  it('renders summarized text and bounded summary bullets', async () => {
    const summarized = mountArticleContent({
      viewMode: 'summarized',
      content: '<p>Rendered HTML must not supply the summary.</p>',
      contentText: Array.from({ length: 105 }, (_, index) => `word${index}`).join(' ')
    });
    expect(summarized.get('p').text().split(' ')).toHaveLength(100);
    expect(summarized.get('p').text()).not.toContain('Rendered HTML');

    await summarized.setProps({
      viewMode: 'summaryBullets',
      contentSummaryBullets: ['First', 'Second', 'Third'],
      visibleBulletCount: 2
    });
    expect(summarized.findAll('li').map(item => item.text())).toEqual(['First', 'Second']);

    await summarized.setProps({ contentSummaryBullets: [] });
    expect(summarized.get('p').text()).toBe('No summary available.');

    await summarized.setProps({
      aiAnalysisStatus: 'pending',
      contentSummaryBullets: ['Stale summary']
    });
    expect(summarized.get('[role="status"]').text()).toBe('Analyzing…');
    expect(summarized.find('li').exists()).toBe(false);

    await summarized.setProps({ aiAnalysisStatus: 'failed' });
    expect(summarized.get('p').text()).toBe('No summary available.');

    await summarized.setProps({ aiAnalysisStatus: 'skipped' });
    expect(summarized.get('li').text()).toBe('Stale summary');

    await summarized.setProps({
      aiAnalysisStatus: 'complete',
      contentSummaryBullets: ['Completed summary']
    });
    expect(summarized.get('li').text()).toBe('Completed summary');
  });

  it('shows the lead image with summarized text even when it appears in the full body', async () => {
    const wrapper = mountArticleContent({
      viewMode: 'summarized',
      imageUrl: 'https://example.com/lead.jpg',
      content: '<p>Full body.</p><img src="https://example.com/lead.jpg">',
      contentText: 'Canonical summary text.'
    });

    expect(wrapper.findAll('img')).toHaveLength(1);
    expect(wrapper.get('img').attributes('src')).toBe('https://example.com/lead.jpg');
    expect(wrapper.get('img').attributes('loading')).toBe('lazy');
    expect(wrapper.text()).toBe('Canonical summary text.');

    await wrapper.get('img').trigger('error');
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.text()).toBe('Canonical summary text.');

    await wrapper.setProps({ imageUrl: 'https://example.com/next.jpg', content: '' });
    expect(wrapper.get('img').attributes('src')).toBe('https://example.com/next.jpg');

    await wrapper.setProps({ shouldShowImage: false });
    expect(wrapper.find('img').exists()).toBe(false);
    await wrapper.setProps({ shouldShowImage: true, imageUrl: '' });
    expect(wrapper.find('img').exists()).toBe(false);
  });

  it('summarizes canonical plain text without interpreting its contents', () => {
    expect(summarizeArticleContent(null)).toBe('');
    expect(summarizeArticleContent('  \n\t  ')).toBe('');
    expect(summarizeArticleContent('First paragraph.\n\nSecond\tparagraph.'))
      .toBe('First paragraph. Second paragraph.');
    expect(summarizeArticleContent('Comparison: 2 < 3 & 4 > 1.')).toBe(
      'Comparison: 2 < 3 & 4 > 1.'
    );
    expect(summarizeArticleContent('Fish &amp; chips')).toBe('Fish &amp; chips');

    const words = Array.from({ length: 101 }, (_, index) => `word${index}`);
    expect(summarizeArticleContent(words.join(' '))).toBe(words.slice(0, 100).join(' '));
  });

  // Verifies headlines content remains opt-in and null sentinel content stays hidden.
  it('honors headlines visibility and the null-content sentinel', async () => {
    const wrapper = mountArticleContent({
      viewMode: 'headlines',
      showHeadlinesContent: false
    });

    expect(wrapper.find('.article-content-wrapper').exists()).toBe(false);
    await wrapper.setProps({ showHeadlinesContent: true });
    expect(wrapper.get('.article-full-content').text()).toBe('Readable article content.');
    await wrapper.setProps({
      viewMode: 'expanded',
      content: '<html><head></head><body>null</body></html>'
    });
    expect(wrapper.find('.article-full-content').exists()).toBe(false);
  });

  // Verifies persisted dimensions select the intended lead-image layouts.
  it.each([
    [1200, 600, 'hero', false],
    [600, 900, 'portrait', true],
    [200, 160, 'thumbnail', true],
    [1, 1, 'hidden', false]
  ])('classifies a %sx%s lead image as %s', (width, height, mode, isInline) => {
    const wrapper = mountArticleContent({
      imageUrl: 'https://example.com/lead.jpg',
      imageWidth: width,
      imageHeight: height
    });

    expect(wrapper.vm.imageDisplayMode).toBe(mode);
    expect(wrapper.vm.isInlineLeadImage).toBe(isInline);
    expect(wrapper.find('.article-lead-image').exists()).toBe(mode !== 'hidden');
  });

  // Verifies unknown dimensions use a capped pending thumbnail.
  it('uses a pending thumbnail until natural dimensions are known', () => {
    const wrapper = mountArticleContent({
      imageUrl: 'https://example.com/lead.jpg'
    });

    expect(wrapper.vm.leadImageDimensions).toEqual({ width: 0, height: 0 });
    expect(wrapper.vm.imageDisplayMode).toBe('pending');
    expect(wrapper.get('.article-lead-image').attributes('style'))
      .toContain('--lead-thumbnail-width: 200px');
  });

  // Verifies image load and failure events update runtime presentation state.
  it('uses natural dimensions after load and hides a failed image', async () => {
    const wrapper = mountArticleContent({
      imageUrl: 'https://example.com/lead.jpg'
    });
    const image = wrapper.get('img');
    Object.defineProperty(image.element, 'naturalWidth', { value: 900 });
    Object.defineProperty(image.element, 'naturalHeight', { value: 450 });

    await image.trigger('load');
    expect(wrapper.vm.leadImageDimensions).toEqual({ width: 900, height: 450 });
    expect(wrapper.vm.imageDisplayMode).toBe('hero');

    await image.trigger('error');
    expect(wrapper.vm.imageDisplayMode).toBe('hidden');
    expect(wrapper.find('img').exists()).toBe(false);
  });

  // Verifies fallback images are suppressed for empty bodies and matching body media.
  it('does not duplicate an image already present in article content', async () => {
    const wrapper = mountArticleContent({
      imageUrl: 'https://example.com/image.jpg?size=large&amp;crop=1',
      imageWidth: 200,
      imageHeight: 200,
      content: '<picture><source srcset="https://example.com/other.jpg 1x, https://example.com/image.jpg?size=large&crop=1 2x"></picture><p>Text</p>'
    });

    expect(wrapper.vm.normalizedContent.containsFallbackImage).toBe(true);
    expect(wrapper.vm.shouldShowFallbackImage).toBe(false);

    await wrapper.setProps({ content: '<p>&nbsp;</p>' });
    expect(wrapper.vm.hasArticleContent).toBe(false);
    expect(wrapper.vm.shouldShowFallbackImage).toBe(false);
  });

  // Verifies malformed image URLs retain safe string-comparison behavior.
  it('normalizes trailing separators and malformed image URLs', async () => {
    const wrapper = mountArticleContent({
      imageUrl: 'https://example.com/image.jpg/',
      content: '<p>Text</p><img src="https://example.com/image.jpg">'
    });
    expect(wrapper.vm.normalizedContent.containsFallbackImage).toBe(true);

    await wrapper.setProps({
      imageUrl: '::invalid///',
      content: '<p>Text</p><img src="::invalid">'
    });
    expect(wrapper.vm.normalizedContent.containsFallbackImage).toBe(true);
  });
});

describe('ArticleContent compatibility markup', () => {
  // Verifies every supported YouTube URL format resolves to a validated id.
  it.each([
    ['https://youtube.com/watch?v=gZUDEBbZSp4', 'gZUDEBbZSp4'],
    ['https://youtube.com/embed/gZUDEBbZSp4', 'gZUDEBbZSp4'],
    ['https://youtube.com/shorts/gZUDEBbZSp4', 'gZUDEBbZSp4'],
    ['https://youtu.be/gZUDEBbZSp4', 'gZUDEBbZSp4'],
    ['https://example.com/watch?v=gZUDEBbZSp4', null],
    ['http://[invalid', null]
  ])('extracts the YouTube id from %s', (url, expected) => {
    expect(youtubeVideoIdFromUrl(url)).toBe(expected);
  });

  // Verifies unrelated Mastodon-like markup is preserved without normalization.
  it('leaves mixed-content and incomplete Mastodon links unchanged', () => {
    const wrapper = mountArticleContent({
      content: '<a href="#"><span class="invisible">https://</span>example.com</a>' +
        '<a href="#"><span>visible</span></a>'
    });

    expect(wrapper.get('.article-full-content').html()).toContain('class="invisible"');
  });

  // Verifies content can still pass through when DOM parsing is unavailable.
  it('returns original HTML without DOMParser support', () => {
    vi.stubGlobal('DOMParser', undefined);

    expect(normalizeArticleContent('<p>Original</p>')).toEqual({
      html: '<p>Original</p>',
      hasReadableContent: true,
      containsFallbackImage: false
    });
  });
});

describe('ArticleHeader actions', () => {
  // Verifies the Reader keeps menu actions alongside the direct read control.
  it('forwards reader status through the actions menu', async () => {
    const wrapper = mount(ArticleHeader, {
      props: {
        title: 'Article',
        url: 'https://example.com',
        viewMode: 'reader',
        readerDetail: true,
        status: 'read',
        openedOriginalCount: 1,
        savedInd: 1,
        hotInd: 1
      },
      global: {
        stubs: {
          BootstrapIcon: BootstrapIconStub,
          ArticleActionsMenu: {
            props: ['isReaderMode', 'status'],
            emits: ['toggle-saved', 'toggle-read-status', 'not-interested', 'more-like-this', 'mute-feed'],
            template: '<button class="actions-stub" :data-reader="isReaderMode" :data-status="status" @click="$emit(\'toggle-read-status\')"></button>'
          }
        }
      }
    });

    expect(wrapper.get('.article-reader-read').text()).toBe('Mark as unread');
    expect(wrapper.get('.actions-stub').attributes()).toMatchObject({
      'data-reader': 'true',
      'data-status': 'read'
    });
    expect(wrapper.findAll('.bootstrap-icon-stub').map(icon => icon.attributes('data-icon')))
      .toEqual(['fire', 'bookmark-fill', 'circle']);

    await wrapper.get('.article-link').trigger('click');
    await wrapper.get('.actions-stub').trigger('click');

    expect(wrapper.emitted('article-opened-original')).toEqual([[]]);
    expect(wrapper.emitted('toggle-read-status')).toEqual([[]]);
  });

  // Verifies unread reader state is passed to the dropdown contract.
  it('passes unread reader state to the actions menu', () => {
    const wrapper = mount(ArticleHeader, {
      props: { viewMode: 'reader', readerDetail: true, status: 'unread' },
      global: {
        stubs: {
          BootstrapIcon: BootstrapIconStub,
          ArticleActionsMenu: {
            props: ['isReaderMode', 'status'],
            template: '<span class="actions-stub" :data-reader="isReaderMode" :data-status="status"></span>'
          }
        }
      }
    });

    expect(wrapper.get('.article-reader-read').text()).toBe('Mark as read');
    expect(wrapper.get('.actions-stub').attributes()).toMatchObject({
      'data-reader': 'true',
      'data-status': 'unread'
    });
  });
});

describe('Article related-article expansion coverage', () => {
  // Verifies an expanded event collapses without another API request.
  it('collapses expanded event articles', () => {
    const context = createExpansionContext();
    context.eventExpanded = true;

    articleExpansionMethods.viewEventArticles.call(context, 9);

    expect(fetchEventArticles).not.toHaveBeenCalled();
    expect(context.eventExpanded).toBe(false);
    expect(context.$emit).toHaveBeenCalledWith('event-articles-collapsed', { articleId: 42 });
  });

  // Verifies event results default missing article arrays to an empty list.
  it('loads event articles with an empty response fallback', async () => {
    fetchEventArticles.mockResolvedValue({ data: {} });
    const context = createExpansionContext();

    articleExpansionMethods.viewEventArticles.call(context, 9);
    await flushPromises();

    expect(fetchEventArticles).toHaveBeenCalledWith(9, 42);
    expect(context.$emit).toHaveBeenCalledWith('event-articles-loaded', {
      articleId: 42,
      eventId: 9,
      articles: []
    });
  });

  // Verifies related-article failures remain visible to the user.
  it('reports event expansion failures', async () => {
    const error = new Error('event failed');
    fetchEventArticles.mockRejectedValue(error);
    const context = createExpansionContext('event');

    articleExpansionMethods.viewEventArticles.call(context, 9);
    await flushPromises();

    expect(notifyActionError).toHaveBeenCalledWith(
      'Could not load related articles. Please try again.',
      error
    );
  });

  // Verifies duplicate results and failures share the established event contract.
  it('loads duplicate articles and reports later failures', async () => {
    fetchDuplicateArticles.mockResolvedValueOnce({ data: { articles: [{ id: 43 }] } });
    const context = createExpansionContext();

    articleExpansionMethods.viewDuplicateArticles.call(context);
    await flushPromises();
    expect(context.$emit).toHaveBeenCalledWith('duplicate-articles-loaded', {
      articleId: 42,
      articles: [{ id: 43 }]
    });

    context.duplicatesExpanded = false;
    const error = new Error('duplicates failed');
    fetchDuplicateArticles.mockRejectedValueOnce(error);
    articleExpansionMethods.viewDuplicateArticles.call(context);
    await flushPromises();
    expect(notifyActionError).toHaveBeenCalledWith(
      'Could not load duplicate articles. Please try again.',
      error
    );
  });
});

describe('Article relevance signal coverage', () => {
  // Evaluates a computed signal against a plain article-shaped context.
  const evaluate = (name, context) => articleSignalComputed[name].call(context);

  // Verifies threshold, labeling, and invalid-metadata boundaries.
  it('computes individual relevance signal boundaries', () => {
    expect(evaluate('hasHighQualitySignal', {
      quality: 0.91,
      recommendationScore: 0
    })).toBe(true);
    expect(evaluate('hasHighQualitySignal', {
      quality: 0,
      recommendationScore: 0.91
    })).toBe(false);
    expect(evaluate('hasHighQualitySignal', {
      quality: 0.91,
      recommendationScore: 0
    })).toBe(true);
    expect(evaluate('hasHighQualitySignal', {
      quality: 'invalid',
      recommendationScore: 0
    })).toBe(false);
    expect(evaluate('hasOfficialSourceSignal', { isOfficialSource: true })).toBe(true);
    expect(evaluate('officialSourceLabel', { officialOrganization: '' })).toBe('Official source');
    expect(evaluate('hasTrustedSourceSignal', { feed: { feedTrust: 'invalid' } })).toBe(false);
    expect(evaluate('trustedSourceLabel', {
      author: 'Reporter',
      feed: { feedName: 'Daily News' }
    })).toBe('Trusted source (Daily News)');
    expect(evaluate('trustedSourceLabel', { author: '', feed: {} })).toBe('Trusted source');
    expect(evaluate('eventSourceScore', { event: { sourceCount: 'invalid' } })).toBe(0);
    expect(evaluate('hasTrendingSignal', { event: { sourceCount: 5 } })).toBe(true);
    expect(evaluate('hasMajorEventSignal', { event: { sourceCount: 7 } })).toBe(true);
  });

  // Verifies aggregate signals select trending and trusted-source fallbacks.
  it('builds trending and trusted-source signals', () => {
    expect(evaluate('articleSignals', {
      author: '',
      event: { sourceCount: 5 },
      feed: { feedTrust: 0.9 },
      isOfficialSource: false,
      officialOrganization: '',
      quality: 0,
      recommendationScore: 0
    })).toEqual([
      { label: 'Trending', icon: 'graph-up-arrow' },
      { label: 'Trusted source', icon: 'shield-fill-check' }
    ]);
  });
});

describe('Article mobile swipe coverage', () => {
  // Verifies invalid touch starts and multi-touch moves cancel tracking.
  it('rejects invalid touch gestures', () => {
    const context = createSwipeContext({ isMobilePortrait: false });

    articleMobileSwipeMethods.onSwipeTouchStart.call(context, { touches: [] });
    expect(context.resetSwipe).toHaveBeenCalledOnce();

    context.isMobilePortrait = true;
    context.swipeTracking = true;
    articleMobileSwipeMethods.onSwipeTouchMove.call(context, { touches: [] });
    expect(context.resetSwipe).toHaveBeenCalledTimes(2);
  });

  // Verifies leftward and short rightward gestures never toggle saved.
  it('handles leftward and below-threshold swipe movement', () => {
    const context = createSwipeContext({ isMobilePortrait: true });
    articleMobileSwipeMethods.onSwipeTouchStart.call(context, {
      touches: [{ clientX: 50, clientY: 20 }]
    });

    articleMobileSwipeMethods.onSwipeTouchMove.call(context, {
      touches: [{ clientX: 30, clientY: 20 }],
      cancelable: false
    });
    expect(context.swipeTranslateX).toBe(0);

    articleMobileSwipeMethods.onSwipeTouchMove.call(context, {
      touches: [{ clientX: 100, clientY: 20 }],
      cancelable: false
    });
    articleMobileSwipeMethods.onSwipeTouchEnd.call(context);
    expect(context.markAsSaved).not.toHaveBeenCalled();
  });

  // Verifies inactive gestures and reset options preserve suppression semantics.
  it('ignores inactive touch end and optionally preserves click suppression', () => {
    const context = createSwipeContext({ swipeSuppressClick: true });

    articleMobileSwipeMethods.onSwipeTouchEnd.call(context);
    expect(context.resetSwipe).not.toHaveBeenCalled();

    articleMobileSwipeMethods.resetSwipe.call(context, false);
    expect(context.swipeSuppressClick).toBe(true);
    articleMobileSwipeMethods.resetSwipe.call(context);
    expect(context.swipeSuppressClick).toBe(false);
  });

  // Verifies swipe styles cover inactive, active, and settling states.
  it('computes swipe transform styles', () => {
    expect(articleMobileSwipeComputed.isSwipeReady.call({ swipeTranslateX: 85 })).toBe(false);
    expect(articleMobileSwipeComputed.isSwipeReady.call({ swipeTranslateX: 86 })).toBe(true);
    expect(articleMobileSwipeComputed.mobileSwipeStyle.call({
      isMobilePortrait: false,
      swipeTranslateX: 0
    })).toEqual({});
    expect(articleMobileSwipeComputed.mobileSwipeStyle.call({
      isMobilePortrait: true,
      swipeTranslateX: 20,
      swipeTracking: true
    })).toEqual({
      transform: 'translateX(20px)',
      transition: 'none'
    });
    expect(articleMobileSwipeComputed.mobileSwipeStyle.call({
      isMobilePortrait: true,
      swipeTranslateX: 0,
      swipeTracking: false
    }).transition).toBe('transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)');
    expect(articleMobileSwipeComputed.mobileSwipeStyle.call({
      isMobilePortrait: true,
      swipeTranslateX: 0,
      swipeTracking: false
    }).transform).toBe('none');
  });
});
