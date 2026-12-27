import db from '../../models/index.js';
import { unfilteredCanonicalArticleWhere } from '../duplicates/articleDuplicates.js';
import { updateArticleBehavior } from './updateArticleBehavior.js';
import { articleStateValues } from './articleInteractionState.js';
import { retryDatabaseTransaction } from '../../utils/databaseRetry.js';

const { Article, ArticleSyncAction, Feed, User, Sequelize: { Op } } = db;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const validSyncActions = body => Boolean(body && Array.isArray(body.actions) && body.actions.length > 0 && body.actions.length <= 50
  && body.actions.every(action => action && typeof action.actionId === 'string' && UUID.test(action.actionId)
    && Number.isSafeInteger(action.articleId) && action.articleId > 0
    && ((action.kind === 'set-status' && ['read', 'unread'].includes(action.value))
      || (action.kind === 'set-saved' && typeof action.value === 'boolean'))));

const replayResult = (action, receipt) => {
  if (Number(receipt.articleId) !== action.articleId || receipt.kind !== action.kind || receipt.value !== String(action.value)) {
    return { actionId: action.actionId, outcome: 'rejected', errorCode: 'ACTION_ID_REUSED' };
  }
  return { actionId: action.actionId, outcome: receipt.outcome === 'rejected' ? 'rejected' : 'duplicate',
    ...(receipt.errorCode ? { errorCode: receipt.errorCode } : {}) };
};

// Only consecutive assignments to the same read status share a write. Saved actions
// keep their own behavior clock and personalization request.
const applyGroup = (userId, actions) => retryDatabaseTransaction(db.sequelize, async transaction => {
  const { kind, value } = actions[0];
  const user = await User.findByPk(userId, { attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });
  if (!user) throw new Error('Synchronization user no longer exists');

  const receipts = await ArticleSyncAction.findAll({
    where: { userId, actionId: actions.map(action => action.actionId.toLowerCase()) }, transaction, raw: true
  });
  const byUuid = new Map(receipts.map(receipt => [receipt.actionId, receipt]));
  const pending = actions.filter(action => !byUuid.has(action.actionId.toLowerCase()));
  if (!pending.length) return actions.map(action => replayResult(action, byUuid.get(action.actionId.toLowerCase())));

  const articles = await Article.findAll({
    where: { userId, id: pending.map(action => action.articleId), ...unfilteredCanonicalArticleWhere() },
    attributes: ['id', 'userId', 'status', 'savedInd'],
    include: [{ model: Feed, required: true, attributes: [] }],
    order: [['id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE
  });
  const byId = new Map(articles.map(article => [article.id, article]));
  const changed = new Set();
  const inserts = [];
  const results = actions.map(action => {
    const actionId = action.actionId.toLowerCase();
    const receipt = byUuid.get(actionId);
    if (receipt) return replayResult(action, receipt);

    const { articleId } = action;
    const article = byId.get(articleId);
    let outcome = 'rejected';
    if (article) {
      const same = kind === 'set-status' ? article.status === value : Number(article.savedInd) === Number(value);
      outcome = same || changed.has(articleId) ? 'noop' : 'applied';
      if (outcome === 'applied') changed.add(articleId);
    }
    const errorCode = article ? null : 'ARTICLE_UNAVAILABLE';
    const entry = { userId, actionId, articleId, kind, value: String(value), outcome, errorCode };
    inserts.push(entry);
    byUuid.set(actionId, entry);
    return { actionId: action.actionId, outcome, ...(errorCode ? { errorCode } : {}) };
  });

  if (changed.size) {
    const values = articleStateValues(kind, value);
    if (kind === 'set-saved') {
      await updateArticleBehavior(byId.get(actions[0].articleId), values, { transaction });
    } else {
      await Article.update(values, { where: { userId, id: [...changed], ...unfilteredCanonicalArticleWhere() }, transaction });
    }
  }
  if (inserts.length === 1) await ArticleSyncAction.create(inserts[0], { transaction });
  else await ArticleSyncAction.bulkCreate(inserts, { transaction, returning: false });
  return results;
});

export const synchronizeArticleActions = async (userId, actions) => {
  const results = [];
  let batchStatus = true;
  while (results.length < actions.length) {
    const start = results.length;
    const first = actions[start];
    let end = start + 1;
    if (batchStatus && first.kind === 'set-status') {
      while (actions[end]?.kind === first.kind && actions[end].value === first.value) end++;
    }
    try {
      const outcomes = await applyGroup(userId, actions.slice(start, end));
      results.push(...outcomes);
    } catch (error) {
      // Replay a failed group individually so a bad row cannot block earlier
      // assignments. Receipts protect against a lost commit acknowledgement.
      if (end > start + 1) {
        batchStatus = false;
        continue;
      }
      console.error('Could not synchronize article action:', error);
      results.push({ actionId: first.actionId, outcome: 'retry', errorCode: 'SYNC_WRITE_FAILED' });
      for (const later of actions.slice(end)) {
        results.push({ actionId: later.actionId, outcome: 'retry', errorCode: 'PREVIOUS_ACTION_RETRY' });
      }
      break;
    }
  }
  // Return current state, never an old receipt's historical projection or foreign rows.
  const articles = await Article.findAll({
    where: { userId, id: { [Op.in]: [...new Set(actions.map(action => action.articleId))] }, ...unfilteredCanonicalArticleWhere() },
    attributes: ['id', 'status', 'savedInd', 'readAt', 'savedAt', 'feedId'],
    include: [{ model: Feed, required: true, attributes: ['id', 'categoryId'] }]
  });
  return { results, articles, serverTime: new Date().toISOString() };
};
