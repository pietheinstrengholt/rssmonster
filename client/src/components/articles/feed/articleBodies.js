import { fetchArticleBodies } from '../../../api/articles.js';
import { isReaderListArticle } from '../../../composables/useArticleWindow.js';

const READER_LOOKAHEAD = 4;

// Batch the mounted window on layout changes. Only update the original rows,
// so a late response cannot replace a new collection or undo a read action.
export function createArticleBodyLoader(articles) {
  const pending = new WeakMap();
  let batch;

  function enqueue(article) {
    if (!article?.bodyDeferred) return;
    if (pending.has(article)) return pending.get(article);
    if (!batch) {
      const rows = [];
      const done = Promise.resolve().then(async () => {
        batch = null;
        try {
          const { data } = await fetchArticleBodies(rows.map(row => row.id));
          const bodies = new Map(data.map(body => [body.id, body]));
          for (const row of rows) {
            const body = bodies.get(row.id);
            if (body) Object.assign(row, body, { bodyDeferred: false });
          }
        } catch {
          // Leave missing bodies deferred so the selected Article can be retried.
        } finally {
          for (const row of rows) pending.delete(row);
        }
      });
      batch = { rows, done };
    }
    batch.rows.push(article);
    pending.set(article, batch.done);
    return batch.done;
  }

  return async (id, reader) => {
    const rows = articles();
    const index = rows.findIndex(row => row.id === id);
    if (index < 0) return false;
    const current = rows[index];
    const request = enqueue(current);
    if (reader) {
      // Refill only when the immediate successor needs a body.
      let ahead = 0;
      for (let i = index + 1; i < rows.length && ahead < READER_LOOKAHEAD; i++) {
        const row = rows[i];
        if (!isReaderListArticle(row)) continue;
        if (!ahead && (!row.bodyDeferred || pending.has(row))) break;
        enqueue(row);
        ahead++;
      }
    }
    await request;
    return !current.bodyDeferred;
  };
}
