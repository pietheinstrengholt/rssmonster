#!/usr/bin/env bash
set -euo pipefail

# A unique project keeps cleanup scoped to this invocation, including on failure.
project="rssmonster-3-smoke-$(openssl rand -hex 8)"
RSSMONSTER_CANDIDATE_PASSWORD="$(openssl rand -hex 24)"
export RSSMONSTER_CANDIDATE_PASSWORD
compose=(docker compose --env-file /dev/null -p "$project" -f "$PWD/docker-compose.postgres.yml")
trap '"${compose[@]}" down -v' EXIT
"${compose[@]}" up -d --wait postgres
"${compose[@]}" exec -T -e PGPASSWORD="$RSSMONSTER_CANDIDATE_PASSWORD" postgres psql -h 127.0.0.1 -X -v ON_ERROR_STOP=1 -U postgres -d rssmonster_candidate <<'SQL'
SELECT version();
DO $$
BEGIN
  IF current_setting('server_version_num')::int / 10000 <> 18
     OR EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public') THEN
    RAISE EXCEPTION 'Expected an empty PostgreSQL 18 database';
  END IF;
END $$;
\getenv app_password POSTGRES_PASSWORD
CREATE ROLE rssmonster LOGIN PASSWORD :'app_password';
CREATE DATABASE rssmonstertest OWNER rssmonster;
SQL

# The migration role owns its test database and has no cluster privileges.
export NODE_ENV=test DB_DIALECT=postgres DB_HOSTNAME=127.0.0.1
export DB_DATABASE=rssmonstertest DB_USERNAME=rssmonster DB_PASSWORD="$RSSMONSTER_CANDIDATE_PASSWORD"
address=$("${compose[@]}" port postgres 5432)
export DB_PORT="${address##*:}"
cd server

if [[ ${1:-} == --benchmark ]]; then
  export ARTICLE_CURSOR_SECRET="$(openssl rand -hex 32)"
  for rows in 2000 40000; do
    for variant in baseline fulltext trigram; do
      export DB_DATABASE="bench_${rows}_$variant"
      "${compose[@]}" exec -T postgres createdb -U postgres -O rssmonster "$DB_DATABASE"
      npm run db
      node scripts/benchmarkPostgres.js "$rows" "$variant"
    done
  done
  exit
fi

# The application role has CONNECT but no CREATE permission in the admin-owned database.
if denied=$(DB_DATABASE=rssmonster_candidate npm run db 2>&1) ||
    ! grep -q 'permission denied for schema public' <<< "$denied"; then
  echo 'Expected migration to fail without CREATE permission on the public schema.' >&2
  exit 1
fi
DB_DATABASE=rssmonster_candidate npm run db:status -- --json | grep -F '"applied":0,"pending":11'

RSSMONSTER_TEST_MIGRATIONS=1 npm test -- tests/migrations/postgres.test.js
npm run db
npm run db
npm run db:status -- --json
RSSMONSTER_TEST_MIGRATIONS=1 npm test -- tests/app/postgres.smoke.test.js
if [[ ${1:-} == --ci ]]; then
  npm run test:ci
fi
npm run seed:island-taxonomy
npm run db

# Append only to a private copy. The test database is discarded after this check.
(
  fixture=$(mktemp -d)
  trap 'rm -rf -- "$fixture"' EXIT
  mkdir "$fixture"/{config,migrations,scripts}
  ln -s "$PWD/node_modules" "$fixture/node_modules"
  cp package.json "$fixture/"
  cp config/{config.cjs,migrateDatabase.js} "$fixture/config/"
  cp scripts/{databaseStatus,migrateDatabase}.js "$fixture/scripts/"
  # Verify the real forward migration against populated, frozen 3.0 tables.
  cp migrations/000[123]-*.mjs "$fixture/migrations/"
  (
    export DB_DATABASE=rssmonster_upgrade
    "${compose[@]}" exec -T postgres createdb -U postgres -O rssmonster "$DB_DATABASE"
    node "$fixture/scripts/migrateDatabase.js"
    psql_upgrade() {
      "${compose[@]}" exec -T postgres psql -XAt -U rssmonster -d "$DB_DATABASE" -v ON_ERROR_STOP=1 "$@"
    }
    psql_upgrade <<'SQL'
INSERT INTO users (username, "lastLogin", "createdAt", "updatedAt")
VALUES ('one', now(), now(), now()), ('two', now(), now(), now());
INSERT INTO categories ("userId", name, "createdAt", "updatedAt") VALUES (1, 'News', now(), now());
INSERT INTO feeds ("userId", "categoryId", "feedName", url, "feedTags", "createdAt", "updatedAt")
VALUES (1, 1, 'Source', 'https://example.test/feed', '[]', now(), now());
INSERT INTO articles ("userId", "feedId", title, "publishedAt", "createdAt", "updatedAt")
VALUES (1, 1, 'Existing Article', now(), now(), now());
SQL
    cp migrations/*.mjs "$fixture/migrations/"
    node "$fixture/scripts/migrateDatabase.js"
    psql_upgrade -c 'SELECT count(DISTINCT "accountKey") FROM users' | grep -Fx 2
    psql_upgrade -c "SELECT 'articles_visible_overview_idx'::regclass" | grep -Fx articles_visible_overview_idx
    psql_upgrade -c "SELECT title FROM articles WHERE status = 'unread'" | grep -Fx 'Existing Article'
    psql_upgrade -c 'SELECT count(*) FROM feeds WHERE "feedOrder" IS NULL' | grep -Fx 1
    psql_upgrade -c 'SELECT count(*) FROM deleted_articles' | grep -Fx 0
    keys=$(psql_upgrade -c 'SELECT "accountKey" FROM users ORDER BY id')
    node "$fixture/scripts/migrateDatabase.js"
    test "$keys" = "$(psql_upgrade -c 'SELECT "accountKey" FROM users ORDER BY id')"
  )
  echo 'export const sql = "CREATE TABLE forward_probe (id integer PRIMARY KEY)";' > "$fixture/migrations/9999-test-only.mjs"
  node "$fixture/scripts/databaseStatus.js" --json | grep -F '"applied":11,"pending":1'
  node "$fixture/scripts/migrateDatabase.js"
  node "$fixture/scripts/migrateDatabase.js"
  node "$fixture/scripts/databaseStatus.js" --json | grep -F '"applied":12,"pending":0'
)
