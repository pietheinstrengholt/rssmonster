import db from '../../models/index.js';
import { EXPIRED_INTEREST_REFRESH_TYPE, PERSONALIZATION_REFRESH_TYPE, requestPersonalizationRefresh } from './personalizationRefresh.js';
import { enqueueProcessingJob } from './processingJobQueue.js';
import { ISLAND_INACTIVITY_DAYS } from '../islands/islandDeadline.js';

const { User, ProcessingJob, sequelize, Sequelize: { Op, Transaction } } = db;
export const PERSONALIZATION_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const PERSONALIZATION_REFRESH_CHECK_INTERVAL_MS = 60 * 60 * 1000;
export const PERSONALIZATION_REFRESH_BATCH_SIZE = 25;

// Keep empty accounts out, but include archived memory and stale scores needing clearing.
const hasPersonalization = sequelize.literal(`(
  EXISTS (SELECT 1 FROM islands WHERE islands."userId" = users.id)
  OR EXISTS (SELECT 1 FROM articles WHERE articles."userId" = users.id
    AND articles."filteredInd" = false AND articles."duplicateOfArticleId" IS NULL
    AND (articles."interestScore" <> 0 OR (articles."articleVector" IS NOT NULL
      AND (articles."positiveInd" = 1 OR articles."negativeInd" = 1 OR articles."savedInd" = 1
        OR articles."openedOriginalCount" > 0 OR articles."attentionBucket" >= 3))))
)`);
// Dead/cancelled work stays visible for operator recovery; the timer cannot reset retry budgets.
const noOutstandingRefresh = sequelize.literal(`NOT EXISTS (
  SELECT 1 FROM processing_jobs WHERE processing_jobs."userId" = users.id
    AND processing_jobs.type = 'personalization_refresh' AND processing_jobs."dedupeKey" = 'current'
    AND processing_jobs.status <> 'succeeded'
)`);

export async function enqueueDuePersonalizationRefreshes({
  now = new Date(),
  maxAgeMs = PERSONALIZATION_REFRESH_INTERVAL_MS,
  checkIntervalMs = PERSONALIZATION_REFRESH_CHECK_INTERVAL_MS,
  limit = PERSONALIZATION_REFRESH_BATCH_SIZE
} = {}) {
  if (![maxAgeMs, checkIntervalMs, limit].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new TypeError('Personalization schedule values must be positive safe integers');
  }
  const batchSize = Math.min(limit, 1000);
  const cutoff = new Date(now.getTime() - maxAgeMs);
  const due = { [Op.or]: [{ personalizationRefreshedAt: null }, { personalizationRefreshedAt: { [Op.lte]: cutoff } }] };
  const users = await User.findAll({
    where: { ...due, [Op.and]: [hasPersonalization, noOutstandingRefresh] },
    attributes: ['id'], order: [['personalizationRefreshedAt', 'ASC'], ['id', 'ASC']], limit: batchSize
  });
  const queuedUserIds = [];
  for (const candidate of users) {
    const queued = await sequelize.transaction(
      {}, async transaction => {
        // Use the same user → job lock order as behavior writes; recheck after acquiring it.
        const user = await User.findByPk(candidate.id, { transaction, lock: Transaction.LOCK.UPDATE });
        if (!user || (user.personalizationRefreshedAt && user.personalizationRefreshedAt > cutoff)) return false;
        const existing = await ProcessingJob.findOne({
          where: { userId: user.id, type: PERSONALIZATION_REFRESH_TYPE, dedupeKey: 'current' },
          transaction, lock: Transaction.LOCK.UPDATE
        });
        if (existing && existing.status !== 'succeeded') return false;
        const job = await requestPersonalizationRefresh(user.id, { transaction, triggerReasons: ['elapsed_time'] });
        // Spread each bounded batch across the check interval, retaining ordinary refresh priority.
        await job.update({ availableAt: new Date(now.getTime() + Math.floor(queuedUserIds.length * checkIntervalMs / batchSize)) }, { transaction });
        return true;
      });
    if (queued) queuedUserIds.push(candidate.id);
  }
  // Full calibrations take precedence. Spend only unused slots on deadlines
  // crossed since the last scan. Full calibration only covers unread Articles.
  const remaining = batchSize - users.length;
  const expired = remaining ? await enqueueExpiredInterests({ now, cutoff, remaining }) : [];
  return { checkedCount: users.length + expired.length, queuedUserIds: [...queuedUserIds, ...expired] };
}

async function enqueueExpiredInterests({ now, cutoff, remaining }) {
  return sequelize.transaction(async transaction => {
    const users = await sequelize.query(`SELECT u.id FROM users u
      LEFT JOIN processing_jobs j ON j."userId" = u.id AND j.type = $type AND j."dedupeKey" = 'current'
      CROSS JOIN LATERAL (
        SELECT MAX(deadline) AS latest FROM (
          SELECT LEAST(i."lastBehaviorAt" + $inactivityMs * INTERVAL '1 millisecond',
            CASE WHEN i."archivedInd" THEN i."archivedAt" END) AS deadline
          FROM islands i WHERE i."userId" = u.id
        ) deadlines WHERE deadline <= $now
      ) boundary
      WHERE u."personalizationRefreshedAt" > $cutoff AND u."personalizationRefreshedAt" <= $now
        AND (j.id IS NULL OR j.status = 'succeeded')
        AND NOT EXISTS (SELECT 1 FROM processing_jobs p WHERE p."userId" = u.id
          AND p.type = $full AND p.status <> 'succeeded')
        AND boundary.latest IS NOT NULL
        AND (j."startedAt" IS NULL OR j.payload->>'scope' IS DISTINCT FROM 'library' OR boundary.latest > j."startedAt")
        AND EXISTS (
          SELECT 1 FROM articles a WHERE a."userId" = u.id
            AND NOT a."filteredInd" AND a."duplicateOfArticleId" IS NULL
            AND ((a.status = 'unread' AND boundary.latest > u."personalizationRefreshedAt")
              OR (a.status = 'read' AND (a."interestScoredAt" IS NULL OR a."interestScoredAt" <= boundary.latest)))
        )
      ORDER BY u.id LIMIT $remaining FOR UPDATE OF u SKIP LOCKED`, {
      bind: { type: EXPIRED_INTEREST_REFRESH_TYPE, full: PERSONALIZATION_REFRESH_TYPE,
        inactivityMs: ISLAND_INACTIVITY_DAYS * 86400000, cutoff, now, remaining },
      type: db.Sequelize.QueryTypes.SELECT, transaction
    });
    const queued = [];
    for (const { id } of users) {
      const { created, reactivated } = await enqueueProcessingJob({
        userId: id, type: EXPIRED_INTEREST_REFRESH_TYPE, dedupeKey: 'current', availableAt: now, payload: { scope: 'library' }
      }, { transaction, reactivateTerminal: true });
      if (created || reactivated) queued.push(id);
    }
    return queued;
  });
}
