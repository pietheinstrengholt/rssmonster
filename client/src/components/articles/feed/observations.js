export const MAX_SEEN_PERSISTENCE_ATTEMPTS = 3;
const SEEN_RETRY_BASE_DELAY_MS = 200;

// Waits with linear backoff before another automatic seen-state attempt.
const waitBeforeSeenRetry = attempt => new Promise(resolve => {
  window.setTimeout(resolve, SEEN_RETRY_BASE_DELAY_MS * attempt);
});

const isUnreadView = status => status === 'unread' || status === 'briefing';

export const allowsScrollObservation = (status, enabled) => !isUnreadView(status) || enabled !== false;

export const shouldReadOnScroll = ({ status, enabled, attentionOnly, keptUnread }) =>
  isUnreadView(status) && enabled === true && !attentionOnly && !keptUnread;

// A passive revisit must not refresh an earlier deep-read timestamp.
function engagementFields(engagement, savedMs = 0) {
  return engagement?.confirmedAt > savedMs ? { engagedSeconds: Math.round(engagement.total / 1000) } : {};
}

// Queued work holds its original selection and collection maps. Only the session
// check and the write action need access to live application state.
export function queueReadingTime({
  selection, durations, newExposures, visibleDuration, readingWordCounts, readingEngagement,
  pendingSeenArticleIds, previousQueue, exposureQueues, isCurrentSession, markArticleSeen
}) {
  const observations = [];
  const exposures = [];
  // Snapshot only unsaved seconds. Recheck inside the queue for overlapping flushes.
  for (const [id, ms] of visibleDuration) {
    if (durations.has(id) && Math.round(ms / 1000) <= Math.round(durations.get(id) / 1000)) continue;
    const observation = { id, ms, engagement: readingEngagement?.get(id), readingWordCount: readingWordCounts.get(id) };
    if (!ms && selection.grouping === 'none' && newExposures?.has(id) && !pendingSeenArticleIds?.has(id)) {
      exposures.push(observation);
    } else observations.push(observation);
  }
  if (!observations.length && !exposures.length) return previousQueue;
  const persist = async batch => {
    for (const { id, ms, readingWordCount, engagement } of batch) {
      if (durations.has(id) && Math.round(ms / 1000) <= Math.round(durations.get(id) / 1000)) continue;
      for (let attempt = 1; attempt <= MAX_SEEN_PERSISTENCE_ATTEMPTS; attempt++) {
        if (!isCurrentSession()) return;
        const saved = await markArticleSeen(id, Math.round(ms / 1000), {
          attentionOnly: true, selection,
          ...engagementFields(engagement, durations.get(id)),
          ...(readingWordCount !== undefined ? { readingWordCount } : {})
        });
        if (!isCurrentSession()) return;
        if (saved) {
          durations.set(id, ms);
          break;
        }
        if (attempt < MAX_SEEN_PERSISTENCE_ATTEMPTS) await waitBeforeSeenRetry(attempt);
      }
    }
  };
  // First exposures of different Articles cannot change read state. Allow two
  // in flight, then join the ordered queue before any later duration or read.
  const enqueue = (previous, batch) => previous
    ? previous.catch(() => {}).then(() => persist(batch))
    : persist(batch);
  let queuedPersistence = previousQueue;
  if (observations.length) queuedPersistence = enqueue(queuedPersistence, observations);
  for (const exposure of exposures) {
    const task = enqueue(exposureQueues.shift(), [exposure]);
    exposureQueues.push(task);
    queuedPersistence = Promise.all([queuedPersistence, task]).then(() => {});
  }
  return queuedPersistence;
}

export function queuePassedArticle({
  articleId, article, selection, markAsReadOnScroll, readingWordCount, ms, hasObservation, engagement,
  durations, pool, seenPersistenceAttempts, previousQueue, isCurrentSession, markArticleSeen
}) {
  const persist = async () => {
    let attempt = seenPersistenceAttempts.get(articleId) || 0;
    while (attempt < MAX_SEEN_PERSISTENCE_ATTEMPTS) {
      if (!isCurrentSession()) return;
      attempt += 1;
      seenPersistenceAttempts.set(articleId, attempt);

      const seconds = Math.round(ms / 1000);
      const visibleSeconds = seconds > Math.round((durations?.get(articleId) || 0) / 1000) ? seconds : 0;
      const persisted = await markArticleSeen(articleId, visibleSeconds, {
        article, selection, markAsReadOnScroll,
        ...engagementFields(engagement, durations?.get(articleId)),
        recordObservation: hasObservation && (visibleSeconds > 0 || !durations?.has(articleId)),
        ...(readingWordCount !== undefined ? { readingWordCount } : {})
      });
      if (!isCurrentSession()) return;
      if (persisted) {
        durations?.set(articleId, Math.max(ms, durations.get(articleId) || 0));
        pool.add(articleId);
        seenPersistenceAttempts.delete(articleId);
        return;
      }

      if (attempt < MAX_SEEN_PERSISTENCE_ATTEMPTS) {
        await waitBeforeSeenRetry(attempt);
      }
    }
  };
  return previousQueue
    ? previousQueue.catch(() => {}).then(persist)
    : persist();
}
