export const sql = `
-- Cover the visibility gates, Event selection and counters without reading Article bodies.
CREATE INDEX articles_visible_overview_idx ON articles ("userId", "feedId")
  INCLUDE (id, "eventId", "publishedAt", "interestScore", "savedInd", "hotInd", "openedOriginalCount",
           "advertisementScore", "toneScore", "qualityScore", "advertisementScoreActionOverrideInd",
           "qualityScoreActionOverrideInd", status, "aiAnalysisStatus")
  WHERE NOT "filteredInd" AND "duplicateOfArticleId" IS NULL;
`;
