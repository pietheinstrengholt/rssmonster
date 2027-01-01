import { randomUUID } from 'node:crypto';
import db from '../../models/index.js';
import { ISLAND_INACTIVITY_DAYS } from '../islands/islandDeadline.js';
import { searchArticles } from './articleSearch.service.js';
import {
  ArticleSearchCursorError, createArticleSearchCursor, fingerprintArticleSearch, parseArticleSearchCursor
} from './articleSearchCursor.service.js';

const REUSE_MS = 60_000;
const SNAPSHOT_MS = 30 * 60_000;
const MAX_IDS = 1_000_000;
const MAX_SNAPSHOTS = 128;

// Overview revisions alone miss changes such as Feed trust, rule tags and
// silent affinity updates. Check row versions without reading text or vectors.
const inputs = ['articles', 'feeds', 'events', 'tags', 'islands', 'user_settings'];
const revisionSQL = `SELECT revision, ${inputs.map(table => `
  (SELECT bit_xor(hashtextextended(xmin::text, id)) FROM ${table} WHERE "userId" = $userId) AS ${table}`).join(',')},
  (SELECT count(*) FROM islands WHERE "userId" = $userId AND NOT "archivedInd"
    AND "lastBehaviorAt" > $deadline AND "lastBehaviorAt" <= $now) AS active
  FROM overview_revisions WHERE "userId" = $userId`;

async function revisionFor(userId, now) {
  const [row] = await db.sequelize.query(revisionSQL, {
    type: db.Sequelize.QueryTypes.SELECT,
    bind: { userId, now: new Date(now), deadline: new Date(now - ISLAND_INACTIVITY_DAYS * 86400000) }
  });
  return row && JSON.stringify(row);
}

function store(cache, id, entry) {
  let size = entry.result.itemIds.length;
  for (const value of cache.values()) size += value.result.itemIds.length;
  for (const [key, value] of cache) {
    if (size <= MAX_IDS && cache.size < MAX_SNAPSHOTS) break;
    size -= value.result.itemIds.length;
    cache.delete(key);
  }
  cache.set(id, entry);
}

// New requests validate the ordering. Continuations keep their original order
// as the reader marks Articles read. The controller rechecks visibility on every page.
export async function rankedPage(cache, options) {
  const { pagination: { cursor, pageSize }, personalization, ...criteria } = options;
  const { userId, sort } = criteria;
  const queryHash = fingerprintArticleSearch({
    ...criteria, pageSize, pagination: 'ranked'
  });
  const now = personalization.now;
  const scope = { userId, sort, queryHash, now };
  const parsed = cursor && parseArticleSearchCursor(cursor, scope);
  let id = parsed?.position.rankingId;
  let entry = cache.get(id);
  if (parsed && (!entry || entry.expiresAt <= now)) {
    throw new ArticleSearchCursorError('CURSOR_EXPIRED', 'The ranked list has expired.', 410);
  }
  if (!parsed) {
    // Expressions can have relative dates and dynamic eligibility.
    const revision = !criteria.search && !criteria.includeDiagnostics && !criteria.persistSettings
      && criteria.status !== 'briefing' && await revisionFor(userId, now);
    if (revision) {
      for (const [key, candidate] of cache) {
        if (candidate.queryHash === queryHash && candidate.revision === revision && candidate.reuseUntil > now) {
          id = key;
          entry = candidate;
          break;
        }
      }
    }
    if (!entry) {
      const result = await searchArticles({ ...criteria, personalization });
      if (result.itemIds.length > MAX_IDS) {
        throw new ArticleSearchCursorError('RANKING_TOO_LARGE', 'Use a narrower ranked search.', 422);
      }
      id = randomUUID();
      entry = { queryHash, revision, result, reuseUntil: now + REUSE_MS, expiresAt: Date.now() + SNAPSHOT_MS };
      store(cache, id, entry);
    }
  }

  const { itemIds, snapshot, sourceCount = 0, ...metadata } = entry.result;
  const start = parsed?.consumedCount ?? 0;
  const ids = itemIds.slice(start, start + pageSize);
  const consumedCount = start + ids.length;
  const totalCount = itemIds.length;
  const hasMore = consumedCount < totalCount;
  const nextCursor = hasMore ? createArticleSearchCursor({
    ...scope, snapshotMaxArticleId: snapshot.snapshotMaxArticleId, position: { rankingId: id },
    consumedCount, totalCount, sourceCount, ttlMs: entry.expiresAt - now
  }) : null;
  return {
    ...metadata, paginationVersion: 1, totalCount, sourceCount,
    snapshot: snapshot && { ...snapshot, expiresAt: new Date(entry.expiresAt).toISOString() },
    page: { itemIds: ids, hasMore, nextCursor }
  };
}
