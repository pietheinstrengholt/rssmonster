---
layout: page
title: Backup and Restore
parent: Administration
nav_order: 1
---

# Backup and Restore

These commands target PostgreSQL 18 and the 3.0 baseline including subsequent
migrations. A restore preserves account identifiers used to match offline
changes. A new installation with the same usernames has different identifiers. Restore provisional
3.0 backups only with the matching provisional application revision. Keep a separate backup of
the root `.env`, any SMTP secrets, proxy configuration and the exact application
revision. Keep encryption and Fever keys stable. Never publish a database dump
or include it in a Docker build context.

## Back up

From the repository root, choose a private destination outside the checkout.
The example uses the database owner from the PostgreSQL container environment.
A custom-format dump captures a consistent snapshot while the reader runs.

```bash
umask 077
backup="$HOME/rssmonster-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose exec -T postgres sh -ec 'pg_dump -U "$DB_USERNAME" -d "$DB_DATABASE" -Fc' > "$backup" &&
docker compose exec -T postgres pg_restore --list < "$backup" > /dev/null
```

Check the exit status. Copy verified backups to protected storage and rehearse
a restore. For a final cutover stop the API and workers before taking the dump
to prevent changes after the snapshot. Model caches and worker health files
can be recreated.

## Restore into an empty project

Use the matching application revision and saved credentials. Use a new Compose
project name and a free host port. Keep the original deployment untouched.
The destination must provide `pg_trgm`, included in the supplied image.
Start PostgreSQL alone so the migration service cannot populate the target first.

```bash
export COMPOSE_PROJECT_NAME="rssmonster-restore-$(openssl rand -hex 6)"
export RSSMONSTER_PORT=3100
docker compose up -d --wait postgres
docker compose exec -T postgres sh -ec 'pg_restore -U "$DB_USERNAME" -d "$DB_DATABASE" --no-owner --no-acl --exit-on-error' < "$backup"
docker compose run --rm --no-deps migrate node scripts/databaseStatus.js --json
```

Stop on any error. Verify the migration ledger and expected row counts.
A restored database can contain pending email, webhook and processing jobs.
Use an isolated network with outbound delivery blocked for rehearsals.
Before a real cutover stop the original workers to avoid duplicate deliveries.

```bash
docker compose up -d --wait --pull never --no-build
curl -fsS http://localhost:3100/api/health
docker compose ps -a
```

Sign in, verify Feed and Article state, inspect the job queue and test a sync.
Keep the old project until the replacement is verified. Unset the temporary
project and port variables before returning to the original deployment.
The repository's `bash scripts/test-compose.sh` exercises this sequence on
disposable data with a locally built image.
