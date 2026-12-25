import { describe, expect, it, vi } from 'vitest';
import { cursorCollection, emptyCollection } from '../src/components/articles/feed/collection.js';
import { queueReadingTime, shouldReadOnScroll } from '../src/components/articles/feed/observations.js';
import { reconcileArticleChanges, restoreDiscardedChanges } from '../src/components/articles/feed/reconciliation.js';

describe('Article collection ownership', () => {
  it('appends ordered results once while preserving a separate Reader recommendation', () => {
    const related = { id: 2, clusterParentId: 1 };
    const recommendation = { id: 3, readerRecommendationInd: true };
    const current = { ...emptyCollection(), articles: [{ id: 1 }, related, recommendation], container: [1] };
    const next = cursorCollection({
      page: { itemIds: ['1', 3, 2, '2'], articles: [{ id: 2 }, { id: 3 }], hasMore: false }
    }, current);
    expect(next.container).toEqual([1, 3, 2]);
    expect(next.articles).toEqual([{ id: 1 }, recommendation, { id: 3 }, { id: 2 }]);
    expect(next.distance).toBe(3);
    expect(current.articles[1]).toBe(related);
    expect(current.container).toEqual([1]);
  });

  it('overlays pending actions on every copy and removes unavailable IDs from both lists', () => {
    const articles = [{ id: 1 }, { id: 2 }, { id: 2, readerRecommendationInd: true }];
    const changes = reconcileArticleChanges({ articles, container: [1, 2] },
      new Map([['2', { status: 'read', savedInd: 1 }]]), {
        sent: [{ actionId: 'removed', articleId: '1' }],
        results: [{ actionId: 'removed', errorCode: 'ARTICLE_UNAVAILABLE' }]
      }, [{ kind: 'set-status', articleId: 2, value: 'unread' }]);
    expect(changes.container).toEqual([2]);
    expect(changes.articles).toMatchObject([
      { id: 2, status: 'unread', savedInd: 1 },
      { id: 2, status: 'unread', savedInd: 1, readerRecommendationInd: true }
    ]);
    expect(articles).toEqual([{ id: 1 }, { id: 2 }, { id: 2, readerRecommendationInd: true }]);
    expect(reconcileArticleChanges(changes, new Map(), {}, [])).toEqual({});
  });

  it('restores discarded actions from the snapshot first and original values for missing rows', () => {
    const articles = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const restored = restoreDiscardedChanges(articles, [{ id: 1, status: 'read', savedInd: 1 }], [
      { articleId: 1, kind: 'set-status', baseValue: 'unread' },
      { articleId: 2, kind: 'set-saved', baseValue: 0 },
      { articleId: '2', kind: 'set-status', baseValue: 'unread' }
    ]);
    expect(restored).toEqual([{ id: 1, status: 'read', savedInd: 1 }, { id: 2, status: 'unread', savedInd: 0 }, { id: 3 }]);
    expect(restored[2]).toBe(articles[2]);
  });
});

describe('Reading observations', () => {
  it('records attention without permitting automatic reads in protected views', () => {
    const enabled = { status: 'unread', enabled: true };
    expect(shouldReadOnScroll(enabled)).toBe(true);
    for (const override of [{ attentionOnly: true }, { keptUnread: true }, { enabled: false }, { status: 'read' }]) {
      expect(shouldReadOnScroll({ ...enabled, ...override })).toBe(false);
    }
  });

  it('rechecks saved seconds when overlapping flushes drain and stops on a session change', async () => {
    const markArticleSeen = vi.fn().mockResolvedValue(true);
    const options = {
      selection: { grouping: 'none' }, durations: new Map(), visibleDuration: new Map([[1, 2100], [2, 3000]]),
      readingWordCounts: new Map(), isCurrentSession: () => true, markArticleSeen
    };
    const previousQueue = queueReadingTime(options);
    await queueReadingTime({ ...options, previousQueue });
    expect(markArticleSeen).toHaveBeenCalledTimes(2);
    expect(options.durations).toEqual(options.visibleDuration);

    let active = true;
    markArticleSeen.mockImplementationOnce(async () => { active = false; return true; });
    options.durations.clear();
    await queueReadingTime({ ...options, isCurrentSession: () => active });
    expect(markArticleSeen).toHaveBeenCalledTimes(3);
    expect(options.durations.size).toBe(0);
  });
});
