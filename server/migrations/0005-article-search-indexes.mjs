export const sql = `
-- Cursor snapshots include all of the owner's Articles, even hidden ones.
CREATE INDEX articles_user_snapshot_idx ON articles ("userId", id);

CREATE INDEX articles_visible_unread_page_idx ON articles ("userId", "publishedAt" DESC, id DESC)
  WHERE status = 'unread' AND NOT "filteredInd" AND "duplicateOfArticleId" IS NULL;
CREATE INDEX articles_visible_saved_page_idx ON articles ("userId", "publishedAt" DESC, id DESC)
  WHERE "savedInd" = 1 AND NOT "filteredInd" AND "duplicateOfArticleId" IS NULL;
`;
