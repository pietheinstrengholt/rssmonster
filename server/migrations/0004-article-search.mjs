// Match ciLike expressions exactly. A lexeme prefilter would lose substring matches.
export const sql = `
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX articles_title_trgm_idx ON articles USING gin (lower(title) gin_trgm_ops);
CREATE INDEX articles_content_text_trgm_idx ON articles USING gin (lower("contentText") gin_trgm_ops);
`;
