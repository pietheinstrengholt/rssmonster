export const sql = `
CREATE TABLE reading_positions (
  "articleId" integer PRIMARY KEY REFERENCES articles(id) ON UPDATE CASCADE ON DELETE CASCADE,
  "userId" integer NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  progress integer NOT NULL CHECK (progress BETWEEN 0 AND 10000),
  "changedAt" timestamptz NOT NULL
);
CREATE INDEX reading_positions_owner_idx ON reading_positions ("userId", "changedAt" DESC);
`;
