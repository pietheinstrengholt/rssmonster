// Transition tables let bulk writes invalidate each affected account once per
// statement. Ignore observations and other updates that cannot affect counts.
const inputs = {
  articles: [
    'feedId', 'eventId', 'publishedAt', 'status', 'filteredInd', 'duplicateOfArticleId',
    'interestScore', 'savedInd', 'hotInd', 'openedOriginalCount', 'aiAnalysisStatus',
    'advertisementScore', 'toneScore', 'qualityScore', 'advertisementScoreActionOverrideInd',
    'qualityScoreActionOverrideInd'
  ],
  events: ['representativeArticleId', 'developingArticleId', 'articleCount'],
  feeds: ['categoryId'],
  user_settings: ['minAdvertisementScore', 'minToneScore', 'minQualityScore', 'minOverallQualityScore'],
  briefing_preferences: [
    'selectionPeriod', 'includeHotArticles', 'includeOnlyUnreadArticles', 'markAsReadOnScroll',
    'minDistinctSources', 'prioritizeHighTrust', 'showOnlyInterestMatchedArticles',
    'showOnlyDevelopingEventArticles'
  ]
};

const triggers = ([table, fields]) => {
  const values = alias => ['userId', ...fields].map(field => `${alias}."${field}"`).join(', ');
  return `
CREATE TRIGGER overview_insert AFTER INSERT ON ${table}
  REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION invalidate_overview();
CREATE TRIGGER overview_delete AFTER DELETE ON ${table}
  REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION invalidate_overview();

CREATE FUNCTION invalidate_${table}_overview() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE overview_revisions SET revision = gen_random_uuid()
  WHERE "userId" IN (
    SELECT unnest(ARRAY[o."userId", n."userId"])
    FROM old_rows o FULL JOIN new_rows n USING (id)
    WHERE ROW(${values('o')}) IS DISTINCT FROM ROW(${values('n')})
  );
  RETURN NULL;
END $$;
CREATE TRIGGER overview_update AFTER UPDATE ON ${table}
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION invalidate_${table}_overview();
`;
};

export const sql = `
-- Cleanup and synchronization lock users before selecting Articles. A separate
-- row lets concurrent Article saves complete while those locks are held.
CREATE TABLE overview_revisions (
  "userId" integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  revision uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO overview_revisions ("userId") SELECT id FROM users;

CREATE FUNCTION initialize_overview() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO overview_revisions ("userId") VALUES (NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER overview_account AFTER INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION initialize_overview();

CREATE FUNCTION invalidate_overview() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE overview_revisions SET revision = gen_random_uuid()
  WHERE "userId" IN (SELECT "userId" FROM changed);
  RETURN NULL;
END $$;
${Object.entries(inputs).map(triggers).join('')}
`;
