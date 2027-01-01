import { Op } from 'sequelize';
import db from '../../models/index.js';
import { unfilteredCanonicalArticleWhere } from '../duplicates/articleDuplicates.js';
import { ISLAND_INACTIVITY_DAYS, islandBehaviorTime, islandReactivationBoundary } from '../islands/islandDeadline.js';
import { createRequestPersonalization } from './requestPersonalization.js';

const BATCH_SIZE = 200;

// Keep one evidence clock for the job, but retain only one page of evaluations.
export async function refreshExpiredLibraryInterests(userId, assertLease) {
  // All Feeds includes the read archive. Keep unread work first on a busy worker.
  const personalization = createRequestPersonalization(userId);
  for (const status of ['unread', 'read']) {
    await refreshStatus(userId, status, assertLease, personalization);
  }
}

async function refreshStatus(userId, status, assertLease, personalization) {
  let afterId = 0;
  for (;;) {
    await assertLease();
    const articles = await db.Article.findAll({
      where: { userId, status, ...unfilteredCanonicalArticleWhere(), id: { [Op.gt]: afterId } },
      attributes: ['id', 'interestScoredAt'], order: [['id', 'ASC']], limit: BATCH_SIZE, raw: true
    });
    if (!articles.length) return;
    await refreshExpiredArticleInterests(userId, articles, personalization.now, personalization, { backgroundStatus: status });
    if (articles.length < BATCH_SIZE) return;
    afterId = articles.at(-1).id;
  }
}

// Cached scores cannot outlive their supporting Islands. Refresh only evaluations
// that cross a lifecycle boundary and record them so later reads can reuse them.
export async function refreshExpiredArticleInterests(userId, articles, now = Date.now(),
  personalization = createRequestPersonalization(userId, now), { backgroundStatus = null } = {}) {
  personalization.assertUser(userId);
  now = personalization.now;
  if (!articles.length) return;
  const evaluatedAt = new Date(now);
  const evaluationTime = article => islandBehaviorTime(article.interestScoredAt, now) ?? 0;
  const evaluationValues = result => ({
    interestScore: result.score,
    semanticAffinityScore: result.semanticAffinityScore,
    interestScoredAt: evaluatedAt
  });
  const applyValues = (article, values) => {
    if (typeof article.setDataValue === 'function') {
      for (const [field, value] of Object.entries(values)) article.setDataValue(field, value);
    } else Object.assign(article, values);
  };

  // Ranking and reloaded details retain the request's evidence even after another
  // request or worker updates the persisted scores. Reuse never writes them again.
  const cached = articles.filter(article => personalization.hasEvaluation(article.id));
  if (cached.length) {
    const { results } = await personalization.explain([]);
    for (const article of cached) applyValues(article, evaluationValues(results.get(String(article.id))));
  }
  const pending = articles.filter(article => !personalization.hasEvaluation(article.id));
  if (!pending.length) return;
  const oldest = pending.reduce((oldest, article) => Math.min(oldest, evaluationTime(article)), now);
  const inactivityMs = ISLAND_INACTIVITY_DAYS * 86400000;
  const changedAt = { [Op.between]: [new Date(oldest), new Date(now)] };
  const islands = await db.Island.findAll({
    where: { userId, [Op.or]: [
      { lastBehaviorAt: { [Op.between]: [new Date(oldest - inactivityMs), new Date(now - inactivityMs)] } },
      { archivedInd: true, archivedAt: changedAt },
      { archivedInd: false, updatedAt: changedAt, [Op.or]: [
        { lastBehaviorAt: null }, { lastBehaviorAt: { [Op.gt]: new Date(now) } }
      ] },
      { archivedInd: true, updatedAt: changedAt, [Op.or]: [
        { archivedAt: null }, { archivedAt: { [Op.gt]: new Date(now) } }
      ] }
    ] }, attributes: ['lastBehaviorAt', 'archivedInd', 'archivedAt', 'updatedAt'], raw: true
  });
  const boundary = islands.reduce((latest, island) => {
    const unknownBoundary = island.archivedInd
      ? islandBehaviorTime(island.archivedAt, now) == null
      : islandBehaviorTime(island.lastBehaviorAt, now) == null;
    // updatedAt only invalidates malformed lifecycle state; it never grants activity.
    const time = unknownBoundary ? islandBehaviorTime(island.updatedAt, now) : islandReactivationBoundary(island, now);
    return time == null ? latest : Math.max(latest ?? time, time);
  }, null);
  if (boundary == null) return;
  // Equality stays conservative because persisted lifecycle clocks have second precision.
  const stale = pending.filter(article => evaluationTime(article) <= boundary);
  if (!stale.length) return;
  await personalization.explain([]);

  for (let start = 0; start < stale.length; start += BATCH_SIZE) {
    const batch = stale.slice(start, start + BATCH_SIZE);
    const valuesById = await db.sequelize.transaction({}, async transaction => {
      const where = { userId, ...unfilteredCanonicalArticleWhere(), ...(backgroundStatus ? { status: backgroundStatus } : {}) };
      const rows = await db.Article.findAll({
        where: { ...where, id: batch.map(article => article.id) },
        attributes: ['id', 'interestScore', 'semanticAffinityScore', 'interestScoredAt'],
        raw: true, transaction, lock: transaction.LOCK.UPDATE, skipLocked: Boolean(backgroundStatus)
      });
      // Recheck after locking so a competing refresh can spare us the vector transfer.
      const staleIds = rows.filter(row => evaluationTime(row) <= boundary).map(row => row.id);
      const candidates = staleIds.length ? await db.Article.findAll({
        where: { ...where, id: staleIds },
        attributes: ['id', 'title', 'description', 'articleVector', 'embedding_model',
          'advertisementScore', 'aiAnalysisCompletedAt', 'advertisementScoreActionOverrideInd'],
        raw: true, transaction
      }) : [];
      const { results } = await personalization.explain(candidates);
      const updates = [];
      const values = new Map();
      for (const row of rows) {
        const result = results.get(String(row.id));
        if (!result) {
          values.set(String(row.id), {
            interestScore: row.interestScore,
            semanticAffinityScore: row.semanticAffinityScore,
            interestScoredAt: row.interestScoredAt == null ? null : new Date(row.interestScoredAt)
          });
          continue;
        }
        // Behavioral contributions decay continuously. Leave even non-winning
        // qualifying signals for the request's own evidence clock.
        if (backgroundStatus && (result.diagnostics.qualifyingFallbackSignals || result.diagnostics.qualifyingImplicitSignals)) continue;
        const refreshed = evaluationValues(result);
        values.set(String(row.id), refreshed);
        // Never overwrite a newer evaluation, including ambiguous same-second writes.
        if (row.interestScoredAt != null && new Date(row.interestScoredAt).getTime() >= evaluatedAt.getTime()) continue;
        updates.push({ id: row.id, interest: refreshed.interestScore, affinity: refreshed.semanticAffinityScore });
      }
      if (updates.length) {
        // Keep the locked batch in one statement even when every score pair differs.
        await db.sequelize.query(`UPDATE "articles" AS a
          SET "interestScore" = scores.interest, "semanticAffinityScore" = scores.affinity,
              "interestScoredAt" = $evaluatedAt
          FROM json_to_recordset($updates::json) AS scores(id integer, interest double precision, affinity double precision)
          WHERE a.id = scores.id AND a."userId" = $userId
            AND a."duplicateOfArticleId" IS NULL AND a."filteredInd" = false`, {
          bind: { updates: JSON.stringify(updates), evaluatedAt, userId },
          type: db.Sequelize.QueryTypes.UPDATE,
          transaction
        });
      }
      if (backgroundStatus) results.clear();
      return values;
    });
    for (const article of batch) {
      const values = valuesById.get(String(article.id));
      if (values) applyValues(article, values);
    }
  }
}
