export const sql = `
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "actions_userId_idx" ON actions ("userId");
CREATE INDEX "actions_actionType_idx" ON actions ("actionType");

CREATE UNIQUE INDEX "archiving_settings_userId_unique" ON archiving_settings ("userId");

CREATE UNIQUE INDEX "article_sync_actions_user_action_unique" ON article_sync_actions ("userId", "actionId");

CREATE UNIQUE INDEX "articles_feedId_normalizedUrlHash_unique" ON articles ("feedId", "normalizedUrlHash");
CREATE UNIQUE INDEX "articles_feedId_urlHash_unique" ON articles ("feedId", "urlHash");
CREATE INDEX "articles_feedId_idx" ON articles ("feedId");
CREATE INDEX "articles_userId_idx" ON articles ("userId");
CREATE INDEX "articles_userId_published_idx" ON articles ("userId", "publishedAt");
CREATE INDEX "articles_status_idx" ON articles ("status");
CREATE INDEX "articles_openedOriginalCount_idx" ON articles ("openedOriginalCount");
CREATE INDEX "articles_eventId_idx" ON articles ("eventId");
CREATE INDEX "articles_userId_eventId_published_idx" ON articles ("userId", "eventId", "publishedAt");
CREATE INDEX "articles_userId_status_published_idx" ON articles ("userId", "status", "publishedAt");
CREATE INDEX "articles_userId_feedId_status_published_idx" ON articles ("userId", "feedId", "status", "publishedAt");
CREATE INDEX "articles_userId_feedId_published_idx" ON articles ("userId", "feedId", "publishedAt");
CREATE INDEX "articles_userId_status_feedId_published_idx" ON articles ("userId", "status", "feedId", "publishedAt");
CREATE INDEX "articles_userId_feedId_status_advertisementScore_idx" ON articles ("userId", "feedId", "status", "advertisementScore");
CREATE INDEX "articles_userId_feedId_status_toneScore_idx" ON articles ("userId", "feedId", "status", "toneScore");
CREATE INDEX "articles_userId_feedId_status_qualityScore_idx" ON articles ("userId", "feedId", "status", "qualityScore");
CREATE INDEX "articles_feedId_userId_fkey" ON articles ("feedId", "userId");
CREATE INDEX "articles_user_feed_urlhash_crawl_idx" ON articles ("userId", "feedId", "urlHash");
CREATE INDEX "articles_user_feed_url_crawl_idx" ON articles ("userId", "feedId", left("url", 255));
CREATE INDEX "articles_user_feed_title_crawl_idx" ON articles ("userId", "feedId", left("title", 255));
CREATE INDEX "articles_savedInd_idx" ON articles ("savedInd");
CREATE INDEX "articles_userId_savedInd_published_idx" ON articles ("userId", "savedInd", "publishedAt");
CREATE INDEX "articles_duplicateOfArticleId_idx" ON articles ("duplicateOfArticleId");
CREATE INDEX "articles_userId_duplicateOfArticleId_published_idx" ON articles ("userId", "duplicateOfArticleId", "publishedAt");
CREATE INDEX "articles_userId_isOfficialSource_published_idx" ON articles ("userId", "isOfficialSource", "publishedAt");
CREATE INDEX "articles_contentSourceHash_idx" ON articles ("contentSourceHash");
CREATE INDEX "articles_userId_contentTextHash_idx" ON articles ("userId", "contentTextHash");
CREATE INDEX "articles_userId_contentSourceHash_idx" ON articles ("userId", "contentSourceHash");
CREATE INDEX "articles_userId_aiAnalysisStatus_idx" ON articles ("userId", "aiAnalysisStatus");
CREATE INDEX "articles_behavior_read_idx" ON articles ("userId", "positiveInd", "negativeInd", "savedInd", "filteredInd", "duplicateOfArticleId", "lastMeaningfulReadAt", "attentionBucket");
CREATE INDEX "articles_user_status_visible_event_idx" ON articles ("userId", "status", "filteredInd", "duplicateOfArticleId", "eventId", "id");
CREATE INDEX "articles_user_visible_created_idx" ON articles ("userId", "filteredInd", "duplicateOfArticleId", "createdAt");
CREATE INDEX "articles_user_feed_identity_crawl_idx" ON articles ("userId", "feedId", "externalIdType", left("externalId", 255));

-- Match the two ciLike expressions without changing substring search semantics.
CREATE INDEX articles_title_trgm_idx ON articles USING gin (lower(title) gin_trgm_ops);
CREATE INDEX articles_content_text_trgm_idx ON articles USING gin (lower("contentText") gin_trgm_ops);

CREATE UNIQUE INDEX "briefing_preferences_userId_unique" ON briefing_preferences ("userId");

CREATE UNIQUE INDEX "categories_id_userId_unique" ON categories ("id", "userId");
CREATE INDEX "categories_userId_order_name_idx" ON categories ("userId", "categoryOrder", "name");

CREATE UNIQUE INDEX "crawl_runs_active_user_unique" ON crawl_runs ("userId") WHERE "status" = 'running';
CREATE INDEX "crawl_runs_userId_idx" ON crawl_runs ("userId");
CREATE INDEX "crawl_runs_userId_startedAt_idx" ON crawl_runs ("userId", "startedAt");
CREATE INDEX "crawl_runs_status_heartbeatAt_idx" ON crawl_runs ("status", "heartbeatAt");

CREATE UNIQUE INDEX "email_deliveries_user_type_dedupe_unique" ON email_deliveries ("userId", "messageType", "dedupeKey");
CREATE INDEX "email_deliveries_claim_idx" ON email_deliveries ("status", "availableAt", "leaseUntil", "id");
CREATE INDEX "email_deliveries_user_status_idx" ON email_deliveries ("userId", "status", "scheduledAt");

CREATE UNIQUE INDEX "email_verification_tokens_hash_unique" ON email_verification_tokens ("tokenHash");
CREATE INDEX "email_verification_tokens_user_expiry_idx" ON email_verification_tokens ("userId", "expiresAt");

CREATE INDEX "representativeArticleId" ON events ("representativeArticleId");
CREATE INDEX "events_userId_idx" ON events ("userId");
CREATE INDEX "events_status_idx" ON events ("status");
CREATE INDEX "events_userId_updatedAt_idx" ON events ("userId", "updatedAt");
CREATE INDEX "events_developingArticleId_fkey" ON events ("developingArticleId");

CREATE INDEX "feed_crawl_results_run_feed_idx" ON feed_crawl_results ("crawlRunId", "feedId");
CREATE INDEX "feed_crawl_results_feed_created_idx" ON feed_crawl_results ("feedId", "createdAt");
CREATE INDEX "feed_crawl_results_user_created_idx" ON feed_crawl_results ("userId", "createdAt");
CREATE INDEX "feed_crawl_results_run_status_idx" ON feed_crawl_results ("crawlRunId", "status");
CREATE INDEX "feed_crawl_results_category_created_idx" ON feed_crawl_results ("errorCategory", "createdAt");
CREATE INDEX "feed_crawl_results_feed_completed_idx" ON feed_crawl_results ("feedId", "completedAt");

CREATE UNIQUE INDEX "feed_url_aliases_user_hash_unique" ON feed_url_aliases ("userId", "normalizedUrlHash");
CREATE INDEX "feed_url_aliases_user_feed_idx" ON feed_url_aliases ("userId", "feedId");
CREATE INDEX "feed_url_aliases_feed_idx" ON feed_url_aliases ("feedId");
CREATE INDEX "feed_url_aliases_user_type_idx" ON feed_url_aliases ("userId", "aliasType");
CREATE INDEX "feed_url_aliases_feedId_userId_fkey" ON feed_url_aliases ("feedId", "userId");

CREATE UNIQUE INDEX "feeds_id_userId_unique" ON feeds ("id", "userId");
CREATE UNIQUE INDEX "feeds_userId_url_unique" ON feeds ("userId", "url");
CREATE INDEX "feeds_userId_idx" ON feeds ("userId");
CREATE INDEX "feeds_userId_feedName_idx" ON feeds ("userId", "feedName");
CREATE INDEX "feeds_categoryId_idx" ON feeds ("categoryId");
CREATE INDEX "feeds_userId_categoryId_idx" ON feeds ("userId", "categoryId");
CREATE INDEX "feeds_categoryId_userId_fkey" ON feeds ("categoryId", "userId");
CREATE INDEX "feeds_due_claim_idx" ON feeds ("status", "nextFetchAt", "leaseUntil", "id");
CREATE INDEX "feeds_user_due_claim_idx" ON feeds ("userId", "status", "nextFetchAt", "leaseUntil", "id");
CREATE INDEX "feeds_lease_owner_idx" ON feeds ("leaseOwner");

CREATE UNIQUE INDEX "generated_feeds_token_unique" ON generated_feeds ("token");
CREATE INDEX "generated_feeds_userId_idx" ON generated_feeds ("userId");

CREATE INDEX "hotlinks_userId_url_idx" ON hotlinks ("userId", left("url", 255));
CREATE INDEX "hotlinks_feedId_idx" ON hotlinks ("feedId");
CREATE INDEX "hotlinks_userId_feedId_url_idx" ON hotlinks ("userId", "feedId", left("url", 255));
CREATE INDEX "hotlinks_sourceArticleId_idx" ON hotlinks ("sourceArticleId");
CREATE INDEX "hotlinks_userId_createdAt_idx" ON hotlinks ("userId", "createdAt");

CREATE UNIQUE INDEX "island_taxonomy_identity_unique" ON island_taxonomy ("identity");
CREATE INDEX "island_taxonomy_category_idx" ON island_taxonomy ("categoryName");
CREATE INDEX "island_taxonomy_status_idx" ON island_taxonomy ("status");

CREATE INDEX "islands_userId_idx" ON islands ("userId");
CREATE INDEX "islands_user_weight_idx" ON islands ("userId", "weight");
CREATE INDEX "islands_user_archived_idx" ON islands ("userId", "archivedInd");
CREATE INDEX "islands_user_active_behavior_idx" ON islands ("userId", "archivedInd", "lastBehaviorAt");

CREATE UNIQUE INDEX "official_sources_userId_domain_unique" ON official_sources ("userId", "domain");
CREATE INDEX "official_sources_userId_idx" ON official_sources ("userId");
CREATE INDEX "official_sources_userId_entity_idx" ON official_sources ("userId", "entity");

CREATE INDEX "oidc_identities_user_id" ON oidc_identities ("userId");

CREATE UNIQUE INDEX "oidc_transactions_exchangeHash_unique" ON oidc_transactions ("exchangeHash");
CREATE INDEX "linkUserId" ON oidc_transactions ("linkUserId");
CREATE INDEX "oidc_transactions_userId_idx" ON oidc_transactions ("userId");
CREATE INDEX "oidc_transactions_expires_at" ON oidc_transactions ("expiresAt");

CREATE UNIQUE INDEX "password_reset_tokens_hash_unique" ON password_reset_tokens ("tokenHash");
CREATE INDEX "password_reset_tokens_user_expiry_idx" ON password_reset_tokens ("userId", "expiresAt");

CREATE INDEX "processing_failures_user_occurred_idx" ON processing_failures ("userId", "occurredAt");
CREATE INDEX "processing_failures_crawl_occurred_idx" ON processing_failures ("crawlRunId", "occurredAt");
CREATE INDEX "processing_failures_user_stage_occurred_idx" ON processing_failures ("userId", "stage", "occurredAt");
CREATE INDEX "processing_failures_user_type_occurred_idx" ON processing_failures ("userId", "failureType", "occurredAt");
CREATE INDEX "processing_failures_fingerprint_occurred_idx" ON processing_failures ("fingerprint", "occurredAt");
CREATE INDEX "processing_failures_feed_occurred_idx" ON processing_failures ("feedId", "occurredAt");

CREATE UNIQUE INDEX "processing_jobs_user_type_dedupe_unique" ON processing_jobs ("userId", "type", "dedupeKey");
CREATE INDEX "articleId" ON processing_jobs ("articleId");
CREATE INDEX "processing_jobs_claim_idx" ON processing_jobs ("status", "priority", "createdAt", "availableAt", "id");
CREATE INDEX "processing_jobs_lease_recovery_idx" ON processing_jobs ("status", "leaseUntil", "id");
CREATE INDEX "processing_jobs_user_status_available_idx" ON processing_jobs ("userId", "status", "availableAt");
CREATE INDEX "processing_jobs_user_article_status_idx" ON processing_jobs ("userId", "articleId", "status");

CREATE UNIQUE INDEX "push_subscriptions_endpointHash_unique" ON push_subscriptions ("endpointHash");
CREATE INDEX "push_subscriptions_userId_idx" ON push_subscriptions ("userId");

CREATE UNIQUE INDEX "sidebar_settings_userId_unique" ON sidebar_settings ("userId");

CREATE INDEX "smart_folders_userId_idx" ON smart_folders ("userId");
CREATE INDEX "smart_folders_userId_name_idx" ON smart_folders ("userId", "name");

CREATE UNIQUE INDEX "tags_articleId_name_unique" ON tags ("articleId", "name");
CREATE INDEX "tags_userId_name_idx" ON tags ("userId", "name");
CREATE INDEX "tags_name_idx" ON tags ("name");
CREATE INDEX "tags_user_article_name_idx" ON tags ("userId", "articleId", "name");

CREATE UNIQUE INDEX "user_settings_userId_unique" ON user_settings ("userId");

CREATE UNIQUE INDEX "users_username_unique" ON users ("username");
CREATE UNIQUE INDEX "users_feverCredentialHash_unique" ON users ("feverCredentialHash");
CREATE UNIQUE INDEX "users_bootstrap_admin_claim_unique" ON users ("bootstrapAdminClaim");
CREATE UNIQUE INDEX "users_email_unique" ON users ("email");
CREATE INDEX "users_personalization_refreshed_at_id" ON users ("personalizationRefreshedAt", "id");

CREATE INDEX "webhook_conditions_webhookId_idx" ON webhook_conditions ("webhookId");

CREATE UNIQUE INDEX "webhook_deliveries_webhook_article_unique" ON webhook_deliveries ("webhookId", "articleId");
CREATE INDEX "webhook_deliveries_articleId_idx" ON webhook_deliveries ("articleId");
CREATE INDEX "webhook_deliveries_status_nextAttemptAt_idx" ON webhook_deliveries ("status", "nextAttemptAt", "id");

CREATE INDEX "webhooks_userId_idx" ON webhooks ("userId");

CREATE INDEX "worker_leases_expiry_idx" ON worker_leases ("leaseUntil");

-- Create both sides of the Article/Event cycle before enforcing references.
ALTER TABLE "actions" ADD CONSTRAINT "actions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "archiving_settings" ADD CONSTRAINT "archiving_settings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "article_sync_actions" ADD CONSTRAINT "article_sync_actions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "articles" ADD CONSTRAINT "articles_duplicateOfArticleId_foreign_idx" FOREIGN KEY ("duplicateOfArticleId") REFERENCES "articles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "articles" ADD CONSTRAINT "articles_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "articles" ADD CONSTRAINT "articles_feedId_userId_fkey" FOREIGN KEY ("feedId", "userId") REFERENCES "feeds" ("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "articles" ADD CONSTRAINT "articles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "articles" ADD CONSTRAINT "articles_feedId_fkey" FOREIGN KEY ("feedId") REFERENCES "feeds" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "briefing_preferences" ADD CONSTRAINT "briefing_preferences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "categories" ADD CONSTRAINT "categories_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crawl_runs" ADD CONSTRAINT "crawl_runs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "events" ADD CONSTRAINT "events_developingArticleId_fkey" FOREIGN KEY ("developingArticleId") REFERENCES "articles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "events" ADD CONSTRAINT "events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "events" ADD CONSTRAINT "events_representativeArticleId_fkey" FOREIGN KEY ("representativeArticleId") REFERENCES "articles" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "feed_crawl_results" ADD CONSTRAINT "feed_crawl_results_crawlRunId_fkey" FOREIGN KEY ("crawlRunId") REFERENCES "crawl_runs" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "feed_crawl_results" ADD CONSTRAINT "feed_crawl_results_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "feed_crawl_results" ADD CONSTRAINT "feed_crawl_results_feedId_fkey" FOREIGN KEY ("feedId") REFERENCES "feeds" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "feed_url_aliases" ADD CONSTRAINT "feed_url_aliases_feedId_userId_fkey" FOREIGN KEY ("feedId", "userId") REFERENCES "feeds" ("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "feed_url_aliases" ADD CONSTRAINT "feed_url_aliases_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "feed_url_aliases" ADD CONSTRAINT "feed_url_aliases_feedId_fkey" FOREIGN KEY ("feedId") REFERENCES "feeds" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "feeds" ADD CONSTRAINT "feeds_categoryId_userId_fkey" FOREIGN KEY ("categoryId", "userId") REFERENCES "categories" ("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "feeds" ADD CONSTRAINT "feeds_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "feeds" ADD CONSTRAINT "feeds_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "categories" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "generated_feeds" ADD CONSTRAINT "generated_feeds_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hotlinks" ADD CONSTRAINT "hotlinks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hotlinks" ADD CONSTRAINT "hotlinks_feedId_fkey" FOREIGN KEY ("feedId") REFERENCES "feeds" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hotlinks" ADD CONSTRAINT "hotlinks_sourceArticleId_foreign_idx" FOREIGN KEY ("sourceArticleId") REFERENCES "articles" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "islands" ADD CONSTRAINT "islands_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "official_sources" ADD CONSTRAINT "official_sources_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "oidc_identities" ADD CONSTRAINT "oidc_identities_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "oidc_transactions" ADD CONSTRAINT "oidc_transactions_linkUserId_fkey" FOREIGN KEY ("linkUserId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "oidc_transactions" ADD CONSTRAINT "oidc_transactions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "processing_failures" ADD CONSTRAINT "processing_failures_crawlRunId_fkey" FOREIGN KEY ("crawlRunId") REFERENCES "crawl_runs" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "processing_failures" ADD CONSTRAINT "processing_failures_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "processing_jobs" ADD CONSTRAINT "processing_jobs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "processing_jobs" ADD CONSTRAINT "processing_jobs_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "articles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sidebar_settings" ADD CONSTRAINT "sidebar_settings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "smart_folders" ADD CONSTRAINT "smart_folders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tags" ADD CONSTRAINT "tags_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "articles" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tags" ADD CONSTRAINT "tags_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "webhook_conditions" ADD CONSTRAINT "webhook_conditions_webhookId_fkey" FOREIGN KEY ("webhookId") REFERENCES "webhooks" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_webhookId_fkey" FOREIGN KEY ("webhookId") REFERENCES "webhooks" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "articles" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "webhooks" ADD CONSTRAINT "webhooks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
`;
