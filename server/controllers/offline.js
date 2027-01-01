import { Op } from 'sequelize';
import db from '../models/index.js';
import { buildVisibleArticleWhere } from '../services/articles/visibleArticleScope.js';

const { Article, Feed, ReadingPosition } = db;
const source = userId => [{ model: Feed, attributes: [], required: true, where: { userId } }];

// Return membership as well as versions. A missing ID can mean a deletion,
// changed filters or an expired download, even if no new Article arrived.
export const offlineManifest = async (req, res) => {
  const { userId } = req.userData;
  if (!userId) return res.sendStatus(401);
  const { limit, days, saved } = req.body;
  if (!Number.isInteger(limit) || limit < 0 || limit > 1000 ||
      !Number.isInteger(days) || days < 1 || days > 90 || typeof saved !== 'boolean') {
    return res.sendStatus(400);
  }
  const scope = await buildVisibleArticleWhere(userId);
  const list = (filter, size) => Article.findAll({
    where: { [Op.and]: [scope, filter] }, include: source(userId),
    attributes: ['id', 'updatedAt', 'status', 'savedInd'],
    order: [['publishedAt', 'DESC NULLS LAST'], ['id', 'DESC']], limit: size, raw: true
  });
  const [recent, bookmarks] = await Promise.all([
    limit ? list({ publishedAt: { [Op.gte]: new Date(Date.now() - days * 86400000) } }, limit) : [],
    saved ? list({ savedInd: 1 }, 1001) : []
  ]);
  const items = new Map([...bookmarks.slice(0, 1000), ...recent].map(item => [item.id, item]));
  res.json({ items: [...items.values()], moreSaved: bookmarks.length > 1000 });
};

export const readingPosition = async (req, res) => {
  const { userId } = req.userData;
  if (!userId) return res.sendStatus(401);
  const { articleId, progress, changedAt } = req.body;
  const writing = progress !== undefined || changedAt !== undefined;
  if (!Number.isSafeInteger(articleId) || articleId < 1 ||
      (writing && (!Number.isInteger(progress) || progress < 0 || progress > 10000 ||
        !Number.isSafeInteger(changedAt) || changedAt <= 0))) return res.sendStatus(400);
  const scope = await buildVisibleArticleWhere(userId);
  const article = await Article.findOne({
    where: { [Op.and]: [scope, { id: articleId }] }, include: source(userId), attributes: ['id']
  });
  if (!article) return res.sendStatus(404);
  if (writing) {
    // A delayed offline retry must not overwrite more recent reading on another device.
    await db.sequelize.query(`
      INSERT INTO reading_positions ("articleId", "userId", progress, "changedAt") VALUES ($1, $2, $3, $4)
      ON CONFLICT ("articleId") DO UPDATE SET progress = excluded.progress, "changedAt" = excluded."changedAt"
      WHERE reading_positions."userId" = excluded."userId" AND reading_positions."changedAt" < excluded."changedAt"
    `, { bind: [articleId, userId, progress, new Date(Math.min(changedAt, Date.now()))] });
  }
  const row = await ReadingPosition.findOne({ where: { userId, articleId } });
  res.json({ progress: row?.progress ?? 0, changedAt: row?.changedAt.getTime() ?? 0 });
};
