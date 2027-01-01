---
layout: page
title: Getting Started
nav_order: 2
has_children: true
---

# Getting Started

```bash
git clone --branch rssmonster-3.0 https://github.com/pietheinstrengholt/rssmonster.git
cd rssmonster
```

## Choose a deployment

This branch is the **RSSMonster 3.0 development version**. Start with an empty
PostgreSQL 18 database. Databases from 2.x and provisional 3.0 builds
cannot be upgraded. Keep the original installation and backups separate.

The standard reader runs scheduled crawls, processing jobs and webhooks.
Email delivery and daily briefings run in the API process. No model service
is required. To use AI, connect a remote inference service or enable the
[local inference profile](#optional-inference).
Install the [PWA]({% link web-app-and-notifications.md %}) from your browser for
a standalone window and offline reading.

## Quick Start with Docker

From a clean checkout of this branch with Docker Compose 2.23.1 or newer,
create a private root `.env` **once**. Keep the keys stable for updates and restores.

```bash
(umask 077; set -eC; { for key in POSTGRES_PASSWORD DB_PASSWORD JWT_SECRET FEVER_CREDENTIAL_SECRET; do
  echo "$key=$(openssl rand -hex 32)"
done
echo "ENCRYPTION_KEY=$(openssl rand -base64 32)"
} > .env)
docker compose pull postgres
docker compose build rssmonster
docker compose up -d --wait --pull never --no-build
```

Open [http://localhost:3000](http://localhost:3000) and create the administrator
account before exposing the service. PostgreSQL persists in the project's
`postgres-data` volume. `docker compose down` preserves the data. Adding `-v`
deletes the volume. See [Backup and Restore]({% link backup-restore.md %}).

## Services and startup

| Process | Role |
|---|---|
| `postgres` | PostgreSQL 18 with a private network endpoint and persistent volume. First initialization creates a dedicated database owner without cluster privileges. |
| `migrate` | Runs once per Compose startup. A successful exit unlocks the API and workers. A failed migration blocks startup. |
| `rssmonster` | Browser client, API, email outbox and daily briefing scheduler. |
| `rssmonster-worker` | Scheduled crawling and nightly archiving. |
| `rssmonster-ai-worker` | Durable processing and personalization jobs, including work that does not require inference. |
| `rssmonster-webhook-worker` | Outbound webhook deliveries. |
| `inference` | Optional model service under the `local-ai` profile. |

Each of the four Node application processes uses its own Sequelize pool of up to
five connections by default. Allow up to 20 connections for one copy of each,
plus capacity for migration, maintenance and monitoring. Additional replicas
each need their own pool. Keep one scheduler. Inference uses HTTP.

Check `docker compose ps -a` and `docker compose logs migrate`. The migration
container should exit with code 0. Check `curl -fsS http://localhost:3000/api/health`.
Use `docker compose logs rssmonster-worker` to inspect crawl scheduling. Credentials
in the root `.env` initialize the database only on a new volume. Changing the file
alone does not rotate existing PostgreSQL passwords.

## Optional inference

For a separate RSSMonster inference service, set `INFERENCE_BASE_URL` to its
reachable URL and `INFERENCE_API_KEY` if it requires authentication. Run
`docker compose up -d --wait --pull never --no-build` to apply the change.
Provider-specific endpoints belong in the inference service configuration.

For local models add these lines to the root `.env`. Keep both settings when
recreating the deployment.

```dotenv
COMPOSE_PROFILES=local-ai
INFERENCE_BASE_URL=http://inference:3001
```

```bash
docker compose build inference
docker compose up -d --wait --wait-timeout 900 --pull never --no-build
docker compose logs inference
```

First startup downloads models into `inference-model-cache`. The reader can
start while models load. Model-backed work requires inference readiness.
See [Inference]({% link inference.md %}) for provider choices and resources.
To disable local inference remove both settings and run
`docker compose up -d --remove-orphans --wait --pull never --no-build`.

## Updating RSSMonster

Back up the database and secrets. Verify the target revision supports the
current schema before updating. The frozen 3.0 history starts with
`0001-v3-tables.mjs`. If the migration service reports a provisional history,
start with a new project name and empty volume. Keep the old project intact.
Stop the application with `docker compose down`, update the checkout, build the
enabled images with `docker compose build` and repeat the startup command.
Use `up` to apply new configuration and migrations. A simple `restart` does
not recreate containers with new settings.

## Manual Installation

Use Node.js 22.19 or newer, npm and an empty PostgreSQL 18 database owned by the
application role with `pg_trgm` available. Set up [server configuration]({% link configuration.md %}#database)
in `server/.env` using `server/.env.example`. Generate independent secrets and
leave inference unconfigured for a standard installation.

```bash
npm ci --prefix server
npm ci --prefix client
npm run db --prefix server
npm run build --prefix client
mkdir -p server/dist
cp -R client/dist/. server/dist/
```

Run `npm start`, `npm run start:worker`, `npm run start:ai-worker` and
`npm run start:webhook-worker` in separate processes from `server/` after
migration succeeds. For local inference install dependencies in `inference/`
and follow the [inference guide]({% link inference.md %}). The PM2 ecosystem
includes all four processes and the optional inference service. The production
`deploy.sh` workflow targets the full PM2 topology on a tested master revision.

## First Steps After Installation

### 1. Log In

Navigate to `http://localhost:8080` (development) or `http://localhost:3000` (production).
Create the initial administrator with the local setup command, then log in with
those credentials. See [First Login]({% link first-login.md %}) for setup and registration
and the optional development-login configuration.

### 2. Add Your First Feed

Click **"Add Feed"** and paste an RSS feed URL. RSSMonster will:
- Validate the feed
- Extract metadata (name, description, favicon)
- Let you assign it to a category

### 3. Import from OPML (Optional)

If you're migrating from another RSS reader:
1. Export your feeds as OPML from your old reader
2. Go to **Settings → Feeds** and choose **Import OPML**
3. Upload the file
4. Review the categories and subscriptions found in the file
5. Approve the preview to create the subscriptions, or discard it without making changes

See [OPML Import and Export]({% link opml.md %}) for preview statuses, duplicate handling,
category editing, and export details.

### 4. Check scheduled crawling

Use Settings to review crawl statistics or trigger a refresh. The scheduled
worker runs independently of the browser. Serve the reader through HTTPS outside
localhost for service worker and notification support.

## Optional Enhancements

### Enable AI Assistant

Follow [Assistant and MCP]({% link assistant.md %}) for the complete server and inference
configuration. Chat is optional and does not itself run background article
analysis or semantic jobs.

### Calculate Feed Trust Scores

Recalculate after significant changes in reading patterns or when reviewing
source value. From the repository root:

```bash
cd server
npm run feedtrust
```

This analyzes your feeds based on:
- **Article quality** — average usable article-quality scores
- **Engagement** — supporting evidence from meaningfully exposed articles
- **Originality** — actual duplicate relationships, not shared Event coverage
- **Negative feedback** — explicit negative actions among exposed articles

[Learn how FeedTrust works →]({% link feedtrust.md %})

### Maintain semantic organization

Normal enabled crawls run embedding, event and island processing in
order. Historical rebuilds are maintenance operations, not an installation step.
Back up the database and read [Server Jobs]({% link server-jobs.md %}) before selecting an
incremental, repair, or full rebuild command. There is no `npm run recluster`
script; use the documented commands appropriate to the intended operation.

---
