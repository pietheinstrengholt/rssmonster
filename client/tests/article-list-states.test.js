import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import BootstrapIcon from '../src/components/shared/BootstrapIcon.vue';
import ArticleEmptyState from '../src/components/articles/ArticleEmptyState.vue';
import ArticleEndState from '../src/components/articles/ArticleEndState.vue';
import ArticleLoadingState from '../src/components/articles/ArticleLoadingState.vue';
import ArticleRefreshState from '../src/components/articles/ArticleRefreshState.vue';
import SmartFoldersGridOverview from '../src/components/articles/SmartFoldersGridOverview.vue';

describe('ArticleEmptyState', () => {
  it('shows the search illustration and tips only while searching', async () => {
    const wrapper = mount(ArticleEmptyState, {
      props: { searchQuery: 'zzzxxyy' },
      global: { components: { BootstrapIcon } }
    });
    const icons = () => wrapper.findAllComponents(BootstrapIcon).map(icon => icon.props('icon'));

    expect(icons()).toEqual(expect.arrayContaining(['image', 'search', 'lightbulb']));
    expect(icons()).not.toContain('send');
    expect(wrapper.text()).toContain('Search tips');
    expect(wrapper.findAll('li').map(item => item.text())).toEqual([
      'Check the spelling of your search terms',
      'Try more general keywords',
      'Use fewer or different words'
    ]);
    await wrapper.get('.article-empty-state-link').trigger('click');
    expect(wrapper.emitted('open-smart-folders')).toHaveLength(1);

    await wrapper.setProps({ searchQuery: '' });
    expect(icons()).toEqual(expect.arrayContaining(['newspaper', 'send']));
    expect(icons()).not.toContain('image');
    expect(wrapper.text()).not.toContain('Search tips');
  });

  it.each([
    { noFeeds: true },
    ...['unread', 'read', 'saved', 'hot', 'openedOriginal'].map(currentStatus => ({ currentStatus })),
    { selectedTag: 'security' },
    { currentStatus: 'briefing', searchQuery: 'unread:true' },
    { showingNewOnly: true, searchQuery: 'Science' }
  ])('preserves the generic illustration for %j', props => {
    const wrapper = mount(ArticleEmptyState, {
      props, global: { components: { BootstrapIcon } }
    });
    const icons = wrapper.findAllComponents(BootstrapIcon).map(icon => icon.props('icon'));
    expect(icons).toEqual(expect.arrayContaining(['newspaper', 'send']));
    expect(icons).not.toContain('image');
    expect(icons).not.toContain('lightbulb');
    expect(wrapper.text()).not.toContain('Search tips');
  });

  it.each(['unread', 'read', 'saved', 'openedOriginal', 'hot'])('offers search recovery for an empty %s search', async currentStatus => {
    const wrapper = mount(ArticleEmptyState, {
      props: { currentStatus, searchQuery: 'nonexistent term' }
    });

    expect(wrapper.get('h2').text()).toBe('No articles match “nonexistent term”');
    expect(wrapper.text()).not.toContain('You’re all caught up');
    expect(wrapper.get('.article-empty-state-primary').text()).toContain('Clear search');
    expect(wrapper.get('.article-empty-state-secondary').text()).toContain('Clear filters');
    expect(wrapper.text()).not.toContain('Fetch new articles');

    await wrapper.get('.article-empty-state-primary').trigger('click');
    await wrapper.get('.article-empty-state-secondary').trigger('click');

    expect(wrapper.emitted('clear-search')).toHaveLength(1);
    expect(wrapper.emitted('clear-filters')).toHaveLength(1);
  });

  it('offers recovery without claiming a different read scope for explicit query filters', async () => {
    const wrapper = mount(ArticleEmptyState, {
      props: { currentStatus: 'unread', searchQuery: 'unread:true title:Science', selectedTag: 'security' }
    });

    expect(wrapper.get('h2').text()).toBe('No articles match “unread:true title:Science”');
    expect(wrapper.text()).not.toContain('Search read articles');
    await wrapper.get('.article-empty-state-primary').trigger('click');
    expect(wrapper.emitted('clear-search')).toHaveLength(1);
    expect(wrapper.emitted('clear-tag')).toBeUndefined();
    await wrapper.get('.article-empty-state-secondary').trigger('click');
    expect(wrapper.emitted('clear-filters')).toHaveLength(1);
  });

  it('returns an empty new-only list to the full unread collection even with a search', async () => {
    const wrapper = mount(ArticleEmptyState, {
      props: { currentStatus: 'unread', searchQuery: 'title:Science', showingNewOnly: true }
    });

    expect(wrapper.get('h2').text()).toBe('No new unread articles');
    expect(wrapper.get('.article-empty-state-primary').text()).toContain('View unread articles');
    await wrapper.get('.article-empty-state-primary').trigger('click');
    expect(wrapper.emitted('view-tag-status')).toEqual([['unread']]);
  });

  it('offers the full unread list instead of claiming completion after a crawl finds arrivals', async () => {
    const wrapper = mount(ArticleEmptyState, { props: { newerArticleCount: 240 } });
    expect(wrapper.get('h2').text()).toBe('New articles are available');
    expect(wrapper.text()).not.toContain('There are no unread articles');
    await wrapper.get('.article-empty-state-primary').trigger('click');
    expect(wrapper.emitted('view-tag-status')).toEqual([['unread']]);
    await wrapper.setProps({ newerArticleCount: 0 });
    expect(wrapper.get('h2').text()).toBe('You’re all caught up');
  });

  it('renders its guidance and emits each available recovery action', async () => {
    const wrapper = mount(ArticleEmptyState);

    expect(wrapper.get('section').attributes('aria-labelledby')).toBe('article-empty-state-title');
    expect(wrapper.get('h2').text()).toBe('You’re all caught up');
    expect(wrapper.text()).toContain('There are no unread articles in this view.');
    expect(wrapper.get('.article-empty-state-primary').text()).toContain('Fetch new articles');
    expect(wrapper.get('.article-empty-state-secondary').text()).toContain('View unread articles');

    await wrapper.get('.article-empty-state-primary').trigger('click');
    await wrapper.get('.article-empty-state-secondary').trigger('click');
    await wrapper.get('.article-empty-state-link').trigger('click');

    expect(wrapper.emitted('refresh-feeds')).toHaveLength(1);
    expect(wrapper.emitted('view-tag-status')).toEqual([['unread']]);
    expect(wrapper.emitted('open-smart-folders')).toHaveLength(1);
  });

  it('routes an empty saved collection back to unread articles', async () => {
    const wrapper = mount(ArticleEmptyState, {
      props: { currentStatus: 'saved' }
    });

    expect(wrapper.get('h2').text()).toBe('No saved articles yet');
    expect(wrapper.get('.article-empty-state-primary').text()).toContain('View unread articles');
    expect(wrapper.get('.article-empty-state-secondary').text()).toContain('Fetch new articles');

    await wrapper.get('.article-empty-state-primary').trigger('click');
    expect(wrapper.emitted('view-tag-status')).toEqual([['unread']]);
  });

  it('explains saved articles and opened originals without conflating read status', async () => {
    const wrapper = mount(ArticleEmptyState, { props: { currentStatus: 'saved' } });
    expect(wrapper.get('h2').text()).toBe('No saved articles yet');
    expect(wrapper.text()).toContain('Save an article to find it here later');
    await wrapper.setProps({ currentStatus: 'openedOriginal' });
    expect(wrapper.get('h2').text()).toBe('No opened originals yet');
    expect(wrapper.text()).toContain('Articles opened on their original websites appear here, separately from read status.');
    await wrapper.setProps({ selectedTag: 'security' });
    expect(wrapper.get('h2').text()).toBe('No opened original articles tagged Security');
    wrapper.unmount();
  });

  it('preserves an empty tag selection and offers the complementary article state', async () => {
    const wrapper = mount(ArticleEmptyState, {
      props: {
        selectedTag: 'security',
        currentStatus: 'unread'
      }
    });

    expect(wrapper.get('h2').text()).toBe('No unread articles tagged Security');
    expect(wrapper.get('.article-empty-state-primary').text()).toContain('Clear tag');
    expect(wrapper.get('.article-empty-state-secondary').text()).toContain('View read articles');
    expect(wrapper.find('.article-empty-state-link').exists()).toBe(false);

    await wrapper.get('.article-empty-state-primary').trigger('click');
    await wrapper.get('.article-empty-state-secondary').trigger('click');

    expect(wrapper.emitted('clear-tag')).toHaveLength(1);
    expect(wrapper.emitted('view-tag-status')).toEqual([['read']]);
    expect(wrapper.emitted('clear-filters')).toBeUndefined();
  });

  it('shows shared feed-refresh progress beneath the generic mobile recovery actions', () => {
    const wrapper = mount(ArticleEmptyState, {
      props: {
        refreshProgress: {
          visible: true,
          currentFeedLabel: 'Example feed (1/2)',
          progressPercent: 50,
          totalFeeds: 2,
          processedFeeds: 1,
          newArticles: 3,
          errors: 0,
          logs: ['Refresh started.']
        }
      }
    });

    const progress = wrapper.get('.article-empty-state-refresh-progress');
    expect(progress.text()).toContain('Example feed (1/2)');
    expect(progress.text()).toContain('Processed: 1/2');
    expect(progress.text()).toContain('New: 3');
  });

  it('hides shared feed-refresh progress when the persistent sidebar owns it', () => {
    const wrapper = mount(ArticleEmptyState, {
      props: {
        showRefreshProgress: false,
        refreshProgress: {
          visible: true,
          currentFeedLabel: 'Example feed (1/2)',
          progressPercent: 50,
          totalFeeds: 2,
          processedFeeds: 1,
          newArticles: 3,
          errors: 0,
          logs: ['Refresh started.']
        }
      }
    });

    expect(wrapper.find('.article-empty-state-refresh-progress').exists()).toBe(false);
  });
});

describe('ArticleEndState', () => {
  it('ends a collection containing unread articles without implying they were read', () => {
    const wrapper = mount(ArticleEndState, {
      props: { unreadCount: 0, hasUnreadArticles: true, showActions: false }
    });

    expect(wrapper.text()).toContain("You've reached the end.");
    expect(wrapper.text()).not.toContain('Everything is already read.');
    expect(wrapper.find('button').exists()).toBe(false);
  });

  it('shows the already-read message without actions', () => {
    const wrapper = mount(ArticleEndState, {
      props: {
        unreadCount: 0,
        showActions: false
      }
    });

    expect(wrapper.get('.article-end-state-text').text()).toBe('Everything is already read.');
    expect(wrapper.find('.article-end-state-actions').exists()).toBe(false);
  });

  it('uses singular copy and emits both actions', async () => {
    const wrapper = mount(ArticleEndState, {
      props: {
        unreadCount: 1,
        showActions: true
      }
    });

    expect(wrapper.get('.article-end-state-text').text()).toBe('1 unread article remains in this collection.');
    expect(wrapper.get('.article-end-state-primary').text()).toContain('Mark 1 as read');

    await wrapper.get('.article-end-state-primary').trigger('click');
    await wrapper.get('.article-end-state-secondary').trigger('click');

    expect(wrapper.emitted('mark-all-read')).toHaveLength(1);
    expect(wrapper.emitted('dismiss')).toHaveLength(1);
  });

  it('uses plural copy for multiple unread articles', () => {
    const wrapper = mount(ArticleEndState, {
      props: {
        unreadCount: 4,
        showActions: true
      }
    });

    expect(wrapper.get('.article-end-state-text').text()).toBe('4 unread articles remain in this collection.');
  });

  it('hides the dismissal action when requested', () => {
    const wrapper = mount(ArticleEndState, {
      props: {
        unreadCount: 4,
        showActions: true,
        showDismiss: false
      }
    });

    expect(wrapper.find('.article-end-state-secondary').exists()).toBe(false);
    expect(wrapper.find('.article-end-state-primary').exists()).toBe(true);
  });
});

describe('ArticleRefreshState', () => {
  it('shows plural refresh copy and emits the refresh action', async () => {
    const wrapper = mount(ArticleRefreshState, {
      props: { unreadCount: 5 }
    });

    expect(wrapper.get('.article-refresh-state-title').text()).toBe('5 new unread articles');
    expect(wrapper.get('.article-refresh-state-action').text()).toBe('Reload articles to show them');
    expect(wrapper.get('button').attributes('aria-label')).toBe('5 new unread articles. Reload articles to show them.');

    await wrapper.get('button').trigger('click');

    expect(wrapper.emitted('refresh')).toHaveLength(1);
  });

  it('uses singular copy for one unread article', () => {
    const wrapper = mount(ArticleRefreshState, {
      props: { unreadCount: 1 }
    });

    expect(wrapper.get('.article-refresh-state-title').text()).toBe('1 new unread article');
    expect(wrapper.get('.article-refresh-state-action').text()).toBe('Reload articles to show it');
    expect(wrapper.get('button').attributes('aria-label')).toBe('1 new unread article. Reload articles to show it.');
  });
});

describe('ArticleLoadingState', () => {
  it('renders an accessible loading status and five article placeholders', () => {
    const wrapper = mount(ArticleLoadingState);
    const status = wrapper.get('.article-loading-state');

    expect(status.attributes()).toMatchObject({
      role: 'status',
      'aria-live': 'polite',
      'aria-label': 'Loading articles',
      'aria-busy': 'true'
    });
    expect(wrapper.get('.article-loading-state__mascot img').attributes()).toMatchObject({
      alt: '',
      width: '52',
      height: '52'
    });
    expect(wrapper.findAll('.article-loading-skeleton')).toHaveLength(5);
    expect(wrapper.findAll('.article-loading-state__dots span')).toHaveLength(3);
    expect(wrapper.get('.app-visually-hidden').text()).toBe('Loading articles');
  });
});

describe('SmartFoldersGridOverview', () => {
  it('renders the empty state with a zero total', () => {
    const wrapper = mount(SmartFoldersGridOverview);

    expect(wrapper.get('.smart-folder-grid-count').text()).toBe('Total 0');
    expect(wrapper.get('.smart-folder-grid-empty').text()).toContain('No smart folders yet');
    expect(wrapper.find('.smart-folder-grid').exists()).toBe(false);
  });

  it('renders normalized folder queries and emits the selected folder', async () => {
    const smartFolders = [
      { id: 12, name: 'AI Research', query: 'TAG:AI LIMIT:20' },
      { id: 13, name: 'Official news', query: 'OFFICIAL:TRUE' }
    ];
    const wrapper = mount(SmartFoldersGridOverview, {
      props: { smartFolders }
    });

    expect(wrapper.get('.smart-folder-grid-count').text()).toBe('Total 2');
    expect(wrapper.findAll('.smart-folder-card')).toHaveLength(2);
    expect(wrapper.findAll('.smart-folder-card-content small').map(node => node.text())).toEqual([
      'tag:ai limit:20',
      'official:true'
    ]);
    expect(wrapper.get('.smart-folder-card').attributes('aria-label')).toBe('Open smart folder AI Research');

    await wrapper.get('.smart-folder-card').trigger('click');

    expect(wrapper.emitted('selectSmartFolder')).toEqual([[smartFolders[0]]]);
  });
});
