#!/usr/bin/env bash
# Run against a locally built application image. Both projects own disposable volumes.
set -euo pipefail
suffix=$(openssl rand -hex 8)
export RSSMONSTER_IMAGE=${RSSMONSTER_IMAGE:-rssmonster/rssmonster:3-dev}
export DB_DATABASE=rssmonster DB_USERNAME=rssmonster RSSMONSTER_PORT=0 RSSMONSTER_BIND_ADDRESS=127.0.0.1
export INFERENCE_BASE_URL='' INFERENCE_AI_ENABLED=false COMPOSE_PROFILES=''
for key in POSTGRES_PASSWORD DB_PASSWORD JWT_SECRET FEVER_CREDENTIAL_SECRET TEST_PASSWORD; do
  export "$key=$(openssl rand -hex 24)"
done

compose() {
  docker compose --env-file /dev/null -f docker-compose.yml -p "rss3-$1-$suffix" "${@:2}"
}
cleanup() {
  compose primary down -v
  compose restore down -v
}
trap cleanup EXIT

# Register and authenticate through HTTP. Keep the fixture Feed and job off live queues.
check_reader() {
  compose "$1" exec -T -e TEST_PASSWORD -e "CREATE=$2" rssmonster node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import db from './models/index.js';
import { enqueueProcessingJob } from './services/jobs/processingJobQueue.js';

const username = 'compose-reader';
const password = process.env.TEST_PASSWORD;
const endpoint = 'http://127.0.0.1:3000/api/';
const auth = (action, body) => fetch(endpoint + 'auth/' + action, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
});
try {
  if (process.env.CREATE === 'yes') {
    assert.equal((await auth('register', { username, password, password_repeat: password })).status, 201);
    const { id: userId } = await db.User.findOne({ where: { username } });
    const category = await db.Category.create({ userId, name: 'News' });
    const feed = await db.Feed.create({ userId, categoryId: category.id, feedName: 'Daily',
      url: 'https://example.test/daily.xml', nextFetchAt: null, updateIntervalMinutes: 0 });
    const article = await db.Article.create({ userId, feedId: feed.id, title: 'Stored article', savedInd: 1 });
    await enqueueProcessingJob({ userId, articleId: article.id, type: 'article_enrichment',
      dedupeKey: 'restore-check', availableAt: new Date(Date.now() + 86400000) });
  }
  const login = await auth('login', { username, password });
  assert.equal(login.status, 200);
  const job = await db.ProcessingJob.findOne({ where: { dedupeKey: 'restore-check' } });
  assert.equal(job.status, 'pending');
  const headers = { Authorization: 'Bearer ' + (await login.json()).token };
  const articleUrl = endpoint + 'articles/' + job.articleId;
  const response = await fetch(articleUrl, { headers });
  assert.equal(response.status, 200);
  const { article } = await response.json();
  assert.equal(article.title, 'Stored article');
  assert.equal(article.savedInd, 1);
  const related = await fetch(articleUrl + '/recommendations', { headers });
  assert.equal(related.status, 200);
  assert.deepEqual(await related.json(), { sourceArticleId: job.articleId, articles: [] });
} finally {
  await db.sequelize.close();
}
JS
}

compose primary config --quiet
compose primary --profile local-ai config --quiet
if compose primary run --rm --no-deps --pull never -e DB_HOSTNAME=127.0.0.1 migrate; then
  echo 'Migration unexpectedly succeeded without PostgreSQL' >&2
  exit 1
fi

# An unknown schema must block all four application processes.
compose primary up -d --wait postgres
compose primary exec -T postgres psql -U rssmonster -d rssmonster -v ON_ERROR_STOP=1 -c 'CREATE TABLE unrelated (id integer)'
if compose primary up --pull never -d --wait --wait-timeout 90; then
  echo 'Application started with an unknown schema' >&2
  exit 1
fi
compose primary logs migrate | grep -q 'cannot adopt'
test "$(compose primary ps --status running --services)" = postgres
compose primary down -v

compose primary up --pull never -d --wait --wait-timeout 120
check_reader primary yes
compose primary restart rssmonster-worker
compose primary up --pull never -d --wait --wait-timeout 120
compose primary down
compose primary up --pull never -d --wait --wait-timeout 120
check_reader primary no

compose restore up -d --wait postgres
compose primary exec -T postgres pg_dump -U rssmonster -d rssmonster -Fc |
  compose restore exec -T postgres pg_restore -U rssmonster -d rssmonster --no-owner --no-acl --exit-on-error
compose restore up --pull never -d --wait --wait-timeout 120
check_reader restore no
echo 'Verified migration gating, worker restart, volume persistence and independent restore.'
