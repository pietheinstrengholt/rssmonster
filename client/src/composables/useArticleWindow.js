import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { defaultRangeExtractor, observeWindowOffset, observeWindowRect, useVirtualizer, windowScroll } from '@tanstack/vue-virtual';

// Measure after Vue has inserted the actual card, including late media and expanded content.
export const measureRow = {
  mounted(element, { value }) { value.measureElement(element); },
  updated(element, { value }) {
    if (value.elementsCache.get(value.options.getItemKey(Number(element.dataset.index))) !== element) {
      value.measureElement(element);
    }
  },
  unmounted(element, { value }) { value.measureElement(null); }
};

const SMALL_COLLECTION = 24;
export const isReaderListArticle = article => !article.clusterParentId && !article.readerRecommendationInd;

export function useArticleWindow(props, reader = false) {
  const surface = useTemplateRef(reader ? 'articleListScrollRef' : 'expandedArticleScrollRef');
  const marker = useTemplateRef('windowStart');
  const root = shallowRef(null);
  const margin = ref(0);
  const focused = ref(null);
  const playing = ref(new Set());
  const keyboardTarget = ref(null);
  const resizing = shallowRef(null);
  const articles = computed(() => reader
    ? props.articles.filter(isReaderListArticle)
    : props.articles);
  const keys = computed(() => articles.value.map(article => article.id));
  const keyFor = computed(() => {
    const ids = keys.value;
    return index => ids[index];
  });
  const extract = computed(() => {
    const pins = [focused.value, keyboardTarget.value, props.activeHeadlinesArticleId, ...playing.value].filter(id => id != null)
      .map(id => keys.value.findIndex(key => String(key) === String(id))).filter(index => index >= 0);
    const previous = resizing.value;
    if (!pins.length && !previous) return defaultRangeExtractor;
    return range => {
      const retained = previous?.filter(index => index < range.count) ?? [];
      return [...new Set([...defaultRangeExtractor(range), ...pins, ...retained])].sort((a, b) => a - b);
    };
  });
  // Reader item margin and the collapsed bottom margin of the stream divider.
  const gap = computed(() => reader ? 8 : props.viewMode === 'headlines' ? 0 : 12);
  const virtualizer = useVirtualizer(computed(() => {
    const target = root.value;
    const estimate = reader ? 120 : props.viewMode === 'headlines' ? 84 : 400;
    return {
      getScrollElement: () => target,
      count: articles.value.length,
      getItemKey: keyFor.value,
      estimateSize: () => estimate,
      // Recycling rows during resize delivery can trigger another resize in the same frame.
      useAnimationFrameWithResizeObserver: true,
      rangeExtractor: extract.value,
      gap: gap.value,
      // Compact rows fill the inset desktop pane. Shell scrolling needs
      // the extra row when a mobile toolbar changes the visible boundary.
      overscan: props.viewMode === 'headlines' && target === surface.value ? 1 : 2,
      scrollMargin: margin.value,
      ...(target === window ? {
        observeElementOffset: observeWindowOffset,
        observeElementRect: observeWindowRect,
        // A smooth document scroll would animate every measurement correction.
        scrollToFn: (offset, options, instance) => windowScroll(offset, { ...options, behavior: 'instant' }, instance)
      } : {})
    };
  }));

  // A sticky header and fractional heights can shift the actual reading edge
  // from its estimate. Compensate late changes only above the viewport.
  virtualizer.value.shouldAdjustScrollPositionOnItemSizeChange = (item, delta, instance) => {
    const element = instance.elementsCache.get(item.key);
    if (!element || !instance.itemSizeCache.has(item.key)) return item.start < instance.scrollOffset;
    const top = root.value === window ? 0 : root.value.getBoundingClientRect().top;
    const above = element.getBoundingClientRect().bottom - delta <= top + 1;
    // During collapse the size changes before the corrected scroll offset
    // arrives. Keep the existing rows alive across that single frame.
    if (above && delta < 0 && !resizing.value) {
      resizing.value = instance.getVirtualItems().map(row => row.index);
      window.requestAnimationFrame(() => { resizing.value = null; });
    }
    return above;
  };

  function updateRoot() {
    root.value = surface.value && ([surface.value, props.scrollRoot].find(node => node
      && ['auto', 'scroll', 'overlay'].includes(getComputedStyle(node).overflowY)) || window);
    const target = root.value;
    if (!target || !marker.value) return;
    margin.value = Math.round(marker.value.getBoundingClientRect().top + (target === window
      ? window.scrollY : target.scrollTop - target.getBoundingClientRect().top));
  }
  watch(() => props.articles.length, count => {
    if (!count) {
      playing.value.clear();
      virtualizer.value.measure();
    }
  });
  watch([surface, marker, () => props.scrollRoot], updateRoot, { flush: 'post' });
  onMounted(() => window.addEventListener('resize', updateRoot));
  onBeforeUnmount(() => window.removeEventListener('resize', updateRoot));

  // Keep normal flow for sticky bars and menus. A focused control can stay mounted
  // outside the contiguous range without retaining all the rows in between.
  const rows = computed(() => {
    const items = virtualizer.value.getVirtualItems();
    if (articles.value.length <= SMALL_COLLECTION || !items.length) {
      return articles.value.slice(0, SMALL_COLLECTION).map((article, index) => ({ article, index }));
    }
    let previous = margin.value;
    return items.map(({ index, start, end }) => {
      const space = start - previous;
      previous = end + gap.value;
      return { article: articles.value[index], index, space };
    });
  });
  const trailingSpace = computed(() => {
    const last = virtualizer.value.getVirtualItems().at(-1);
    return articles.value.length > SMALL_COLLECTION && last ? virtualizer.value.getTotalSize() - last.end + margin.value : 0;
  });
  function focusRow(event) {
    focused.value = event.target.closest('[data-index]')?.dataset.articleId;
  }
  function releaseRow() { focused.value = null; }
  function trackPlayback(event) {
    const id = event.target.closest('[data-index]')?.dataset.articleId;
    if (!id) return;
    if (event.type === 'play') playing.value.add(id);
    else playing.value.delete(id);
  }
  function ensureRow(index) {
    if (rows.value.some(row => row.index === index)) return;
    // Mount a distant shortcut target in time for nextTick focus/scrollIntoView.
    keyboardTarget.value = keys.value[index];
    window.requestAnimationFrame(() => { keyboardTarget.value = null; });
  }
  // Size changes alone do not require new visibility or sticky-date observers.
  const renderedArticles = computed(previous => {
    const next = rows.value.map(row => row.article);
    return previous?.length === next.length && next.every((article, i) => previous[i] === article) ? previous : next;
  });
  return { virtualizer, rows, trailingSpace, focusRow, releaseRow, trackPlayback, ensureRow, renderedArticles, readerArticles: articles };
}
