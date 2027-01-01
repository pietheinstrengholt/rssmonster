import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import db from '../../models/index.js';
import { getJwtSecret } from '../../config/auth.js';
import { synchronizeArticleActions } from '../../services/articles/syncActions.js';

let app;
beforeAll(async () => { process.env.DISABLE_LISTENER = 'true'; app = (await import('../../app.js')).default; }, 50000);
const fixture = async () => {
  const user = await db.User.create({ username: `sync-${randomUUID()}`, password: 'unused' });
  const category = await db.Category.create({ userId: user.id, name: 'Sync' });
  const feed = await db.Feed.create({ userId: user.id, categoryId: category.id, feedName: 'Sync', url: `https://${randomUUID()}.example/feed` });
  const article = await db.Article.create({ userId: user.id, feedId: feed.id, title: 'Offline article', publishedAt: new Date() });
  const token = jwt.sign({ userId: user.id, accountKey: user.accountKey }, getJwtSecret());
  const post = actions => request(app).post('/api/articles/sync-actions').set('Authorization', `Bearer ${token}`).send({ actions, accountKey: user.accountKey });
  return { user, article, feed, post, token };
};
const action = (article, kind = 'set-status', value = 'read') => ({ actionId: randomUUID(), articleId: article.id, kind, value });

describe('receipt-backed article synchronization', () => {
  it('applies a full scroll batch in order within a bounded SQL budget', async () => {
    const { user, article, feed, post } = await fixture();
    const others = await db.Article.bulkCreate(Array.from({ length: 49 }, (_, i) => ({
      userId: user.id, feedId: feed.id, title: `Scroll row ${i}`
    })));
    const actions = [article, ...others.reverse()].map(row => action(row));
    let queries = 0;
    db.sequelize.addHook('beforeQuery', 'scroll-batch', () => { queries++; });
    try {
      const { body } = await post(actions).expect(200);
      expect(body.results).toEqual(actions.map(({ actionId }) => ({ actionId, outcome: 'applied' })));
      expect(body.articles).toHaveLength(50);
      expect(body.articles.every(row => row.status === 'read' && row.readAt)).toBe(true);
      // Include authentication, transaction control and the final current-state read.
      expect(queries).toBeLessThan(20);
    } finally {
      db.sequelize.removeHook('beforeQuery', 'scroll-batch');
    }
  });

  it('streams count invalidations only for the authenticated account after successful writes', async () => {
    const owner = await fixture();
    const other = await fixture();
    const path = '/api/manager/overview-events';
    await request(app).get(path).expect(401);
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const controller = new AbortController();
    try {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        headers: { Authorization: `Bearer ${owner.token}` },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
      });
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      const next = reader.read();
      const assignment = action(owner.article, 'set-saved', true);
      await other.post([action(other.article)]).expect(200);
      await owner.post([action(other.article)]).expect(200);
      await owner.post([action(owner.article, 'set-status', 'unread')]).expect(200);
      expect(await Promise.race([next, Promise.resolve('quiet')])).toBe('quiet');
      await owner.post([assignment]).expect(200);
      expect((await next).value).toBe('event: counts-changed\ndata: {}\n\n');

      const bulk = reader.read();
      await owner.post([assignment]).expect(200);
      await owner.post([]).expect(400);
      expect(await Promise.race([bulk, Promise.resolve('quiet')])).toBe('quiet');
      await request(app).post('/api/articles/markasread').set('Authorization', `Bearer ${owner.token}`)
        .send({ articleIds: [owner.article.id] }).expect(200);
      expect((await bulk).value).toBe('event: counts-changed\ndata: {}\n\n');
    } finally {
      controller.abort();
      server.closeAllConnections();
      server.close();
    }
  });

  it('rejects legacy and replaced accounts even with the same signed numeric ID', async () => {
    const { user, article } = await fixture();
    for (const accountKey of [undefined, randomUUID()]) {
      const token = jwt.sign({ userId: user.id, accountKey }, getJwtSecret());
      const response = await request(app).post('/api/articles/sync-actions')
        .set('Authorization', `Bearer ${token}`).send({ actions: [action(article)] });
      expect(response.status).toBe(401);
    }
    expect((await article.reload()).status).toBe('unread');
  });

  it('rejects an unscoped or stale queue even after a fresh login', async () => {
    const { user, article } = await fixture();
    const token = jwt.sign({ userId: user.id, accountKey: user.accountKey }, getJwtSecret());
    for (const accountKey of [undefined, randomUUID()]) {
      await request(app).post('/api/articles/sync-actions').set('Authorization', `Bearer ${token}`)
        .send({ actions: [action(article)], accountKey }).expect(401);
    }
    expect((await article.reload()).status).toBe('unread');
  });

  it('rejects obsolete save kinds and replays canonical assignments without a second effect', async () => {
    const { article, post } = await fixture();
    const assignment = action(article, 'set-favorite', true);
    expect((await post([assignment])).status).toBe(400);
    expect(await db.ArticleSyncAction.count({ where: { actionId: assignment.actionId } })).toBe(0);
    assignment.kind = 'set-saved';
    expect((await post([assignment])).body.results[0].outcome).toBe('applied');
    expect((await post([assignment])).body.results[0].outcome).toBe('duplicate');
    expect((await article.reload()).savedInd).toBe(1);
    expect((await db.ArticleSyncAction.findOne({ where: { actionId: assignment.actionId } })).kind).toBe('set-saved');
  });

  it('exposes canonical HTTP routes and response properties only', async () => {
    const { article, post } = await fixture();
    await post([action(article, 'set-saved', true)]);
    const user = await db.User.findByPk(article.userId);
    const token = jwt.sign({ userId: user.id, accountKey: user.accountKey, role: 'user' }, getJwtSecret());
    const call = path => request(app).post(path).set('Authorization', `Bearer ${token}`);
    expect((await call(`/api/articles/markasfavorite/${article.id}`).send({ update: 'unmark' })).status).toBe(404);
    expect((await call(`/api/articles/mark-saved/${article.id}`).send({ update: 'mark' })).status).toBe(200);
    const opened = await call(`/api/articles/mark-opened-original/${article.id}`).send();
    expect(opened.status).toBe(200);
    expect(opened.body).toMatchObject({ openedOriginalCount: 1 });
    const legacyOpened = await call(`/api/articles/markclicked/${article.id}`).send();
    expect(legacyOpened.status).toBe(404);
    expect(opened.body).not.toHaveProperty('clickedAmount');
    const details = await request(app).get(`/api/articles/${article.id}`).set('Authorization', `Bearer ${token}`);
    expect(details.body.article).toMatchObject({ savedInd: 1, openedOriginalCount: 1 });
    for (const field of ['favoriteInd', 'favoritedAt', 'clickedAmount', 'lastClickedAt', 'sentimentScore']) expect(details.body.article).not.toHaveProperty(field);
  });
  it('applies read, unread, saved and unsaved independently without observation evidence or Event expansion', async () => {
    const { user, article, feed, post } = await fixture();
    const event = await db.Event.create({ userId: user.id, name: 'Event', representativeArticleId: article.id });
    await article.update({ eventId: event.id, firstSeen: new Date('2025-01-01'), attentionBucket: 3, lastMeaningfulReadAt: new Date('2025-01-01') });
    const sibling = await db.Article.create({ userId: user.id, feedId: feed.id, title: 'Sibling', eventId: event.id });
    const first = await post([action(article), action(article, 'set-saved', true)]);
    expect(first.status).toBe(200);
    expect(first.body.results.map(result => result.outcome)).toEqual(['applied', 'applied']);
    expect(first.body.articles[0]).toMatchObject({ status: 'read', savedInd: 1, feed: { categoryId: feed.categoryId } });
    await sibling.reload(); expect(sibling.status).toBe('unread');
    expect((await post([action(article, 'set-status', 'unread'), action(article, 'set-saved', false)])).status).toBe(200);
    await article.reload();
    expect(article.status).toBe('unread'); expect(article.readAt).toBeNull();
    expect(article.savedInd).toBe(0); expect(article.savedAt).toBeNull();
    expect(article.firstSeen.toISOString()).toBe('2025-01-01T00:00:00.000Z');
    expect(article.attentionBucket).toBe(3); expect(article.lastMeaningfulReadAt.toISOString()).toBe('2025-01-01T00:00:00.000Z');
    expect(article.openedOriginalCount).toBe(0);
  });
  it('retries an ambiguous committed request without refreshing clocks or requesting personalization twice', async () => {
    const { user, article, post } = await fixture();
    const actions = [action(article), action(article, 'set-saved', true)];
    expect((await post(actions)).status).toBe(200);
    await article.reload();
    const readAt = article.readAt; const savedAt = article.savedAt;
    const job = await db.ProcessingJob.findOne({ where: { userId: user.id, type: 'personalization_refresh' } });
    const requestId = job.payload.requestId;
    const replay = await post(actions);
    expect(replay.body.results.map(result => result.outcome)).toEqual(['duplicate', 'duplicate']);
    await article.reload(); await job.reload();
    expect(article.readAt).toEqual(readAt); expect(article.savedAt).toEqual(savedAt);
    expect(job.payload.requestId).toBe(requestId);
    expect(await db.ArticleSyncAction.count({ where: { userId: user.id } })).toBe(2);
    expect((await post([action(article), action(article, 'set-saved', true)])).body.results.map(result => result.outcome)).toEqual(['noop', 'noop']);
    await job.reload(); expect(job.payload.requestId).toBe(requestId);
  });
  it('rejects UUID reuse with another payload and returns current rather than historical state', async () => {
    const { article, post } = await fixture();
    const read = action(article);
    await post([read]);
    await post([action(article, 'set-status', 'unread')]);
    const replay = await post([read, { ...read, value: 'unread' }]);
    expect(replay.body.results).toEqual([{ actionId: read.actionId, outcome: 'duplicate' }, { actionId: read.actionId, outcome: 'rejected', errorCode: 'ACTION_ID_REUSED' }]);
    expect(replay.body.articles[0].status).toBe('unread');
  });
  it('handles unavailable and foreign articles without leaking their state or failing accessible actions', async () => {
    const own = await fixture(); const foreign = await fixture();
    const deleted = action({ id: 2147483647 });
    const filtered = await db.Article.create({ userId: own.user.id, feedId: own.feed.id, title: 'Filtered', filteredInd: true });
    const response = await own.post([action(foreign.article), deleted, action(filtered), action(own.article)]);
    expect(response.status).toBe(200);
    expect(response.body.results.map(result => result.outcome)).toEqual(['rejected', 'rejected', 'rejected', 'applied']);
    expect(response.body.results[0].errorCode).toBe('ARTICLE_UNAVAILABLE');
    expect(response.body.articles.map(article => article.id)).toEqual([own.article.id]);
    await foreign.article.reload(); expect(foreign.article.status).toBe('unread');
    expect((await own.post([deleted])).body.results[0].outcome).toBe('rejected');
  });
  it('validates the entire envelope before writing any action', async () => {
    const { user, article, post } = await fixture();
    for (const invalid of [[], Array.from({ length: 51 }, () => action(article)), [action(article), { ...action(article), value: true }], [{ ...action(article), articleId: '41' }], [{ ...action(article), actionId: 'invalid' }]]) {
      expect((await post(invalid)).status).toBe(400);
    }
    expect(await db.ArticleSyncAction.count({ where: { userId: user.id } })).toBe(0);
    await article.reload(); expect(article.status).toBe('unread');
  });
  it('serializes concurrent duplicate deliveries into one receipt and one effect', async () => {
    const { user, article, post } = await fixture();
    const saved = action(article, 'set-saved', true);
    const responses = await Promise.all([post([saved]), post([saved])]);
    expect(responses.map(response => response.body.results[0].outcome).sort()).toEqual(['applied', 'duplicate']);
    expect(await db.ArticleSyncAction.count({ where: { userId: user.id } })).toBe(1);
  });
  it('resolves repeated targets, case-insensitive UUIDs and direction changes in input order', async () => {
    const { article, post } = await fixture();
    const read = action(article);
    const actions = [
      read, action(article), { ...read, actionId: read.actionId.toUpperCase() },
      { ...read, articleId: article.id + 1 }, action(article, 'set-status', 'unread'),
      action(article, 'set-saved', true), read
    ];
    const { body } = await post(actions).expect(200);
    expect(body.results.map(result => result.outcome)).toEqual([
      'applied', 'noop', 'duplicate', 'rejected', 'applied', 'applied', 'duplicate'
    ]);
    expect(body.results[2].actionId).toBe(actions[2].actionId);
    expect(body.results[3].errorCode).toBe('ACTION_ID_REUSED');
    expect(body.articles[0]).toMatchObject({ status: 'unread', readAt: null, savedInd: 1 });
    const replay = await post(actions).expect(200);
    expect(replay.body.articles).toEqual(body.articles);
  });

  it('commits only the prefix before a failed receipt and resumes on retry', async () => {
    const { user, article, feed, post } = await fixture();
    const others = await db.Article.bulkCreate(['Second', 'Third'].map(title => ({
      userId: user.id, feedId: feed.id, title
    })));
    const actions = [article, ...others].map(row => action(row));
    const query = db.sequelize.getQueryInterface();
    const table = db.ArticleSyncAction.getTableName();
    const name = 'test_sync_receipt_failure';
    await query.addConstraint(table, {
      name, type: 'check', fields: ['actionId'], where: { actionId: { [db.Sequelize.Op.ne]: actions[1].actionId } }
    });
    try {
      const { body } = await post(actions).expect(200);
      expect(body.results).toEqual([
        { actionId: actions[0].actionId, outcome: 'applied' },
        { actionId: actions[1].actionId, outcome: 'retry', errorCode: 'SYNC_WRITE_FAILED' },
        { actionId: actions[2].actionId, outcome: 'retry', errorCode: 'PREVIOUS_ACTION_RETRY' }
      ]);
      expect(body.articles.filter(row => row.status === 'read').map(row => row.id)).toEqual([article.id]);
    } finally {
      await query.removeConstraint(table, name);
    }
    const { body } = await post(actions).expect(200);
    expect(body.results.map(result => result.outcome)).toEqual(['duplicate', 'applied', 'applied']);
    expect(body.articles.every(row => row.status === 'read')).toBe(true);
  });

  it('rolls back state and personalization if receipt persistence fails, and stops later assignments', async () => {
    const { user, article } = await fixture();
    const create = vi.spyOn(db.ArticleSyncAction, 'create').mockRejectedValueOnce(new Error('Receipt unavailable'));
    const response = await synchronizeArticleActions(user.id, [action(article, 'set-saved', true), action(article)]);
    create.mockRestore();
    expect(response.results.map(result => result.outcome)).toEqual(['retry', 'retry']);
    await article.reload(); expect(article.savedInd).toBe(0); expect(article.status).toBe('unread');
    expect(await db.ProcessingJob.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.ArticleSyncAction.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe('offline library and reading progress', () => {
  const send = (owner, route, body) => request(app).post('/api/articles/' + route)
    .set('Authorization', 'Bearer ' + owner.token).send({ accountKey: owner.user.accountKey, ...body });

  it('limits visible membership and retains older Saved Articles independently', async () => {
    const owner = await fixture();
    const peer = await fixture();
    const options = { limit: 1, days: 7, saved: true };
    const props = { userId: owner.user.id, feedId: owner.feed.id, title: 'Archived', savedInd: 1 };
    const saved = await db.Article.create({ ...props, publishedAt: new Date(0) });
    await db.Article.create({ ...props, filteredInd: true, publishedAt: new Date() });
    await send(owner, 'offline', { ...options, limit: 1001 }).expect(400);
    await send(owner, 'offline', { ...options, accountKey: peer.user.accountKey }).expect(401);
    const { body } = await send(owner, 'offline', options).expect(200);
    expect(body.items.map(row => row.id)).toEqual([saved.id, owner.article.id]);
    expect(body.items[0].updatedAt).toBeTruthy();
    expect((await send(owner, 'offline', { ...options, saved: false })).body.items).toHaveLength(1);
    await owner.article.destroy();
    expect((await send(owner, 'offline', options)).body.items.map(row => row.id)).toEqual([saved.id]);
  });

  it('isolates positions and rejects stale updates, even when scrolling back', async () => {
    const owner = await fixture();
    const peer = await fixture();
    const articleId = owner.article.id;
    const write = { articleId, progress: 6300, changedAt: Date.now() - 5000 };
    await send(peer, 'position', write).expect(404);
    await send(owner, 'position', { ...write, progress: 10001 }).expect(400);
    await send(owner, 'position', write).expect(200);
    await send(peer, 'position', { articleId }).expect(404);
    const newer = { progress: 1300, changedAt: write.changedAt + 1 };
    await send(owner, 'position', { articleId, ...newer }).expect(200, newer);
    await send(owner, 'position', write).expect(200, newer);
    await send(owner, 'position', { articleId }).expect(200, newer);
    await owner.article.destroy();
    expect(await db.ReadingPosition.count({ where: { articleId } })).toBe(0);
  });
});
