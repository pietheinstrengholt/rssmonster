const TAU_HOURS = 48; // tune this globally

// Ranking rows and the Article virtual must use the same publication-time decay.
export function computeArticleFreshness(publishedAt, now = Date.now()) {
  if (!publishedAt) return 0;
  const ageHours = (now - new Date(publishedAt).getTime()) / (1000 * 60 * 60);
  return Math.exp(-ageHours / TAU_HOURS);
}
