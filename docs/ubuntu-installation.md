---
layout: page
title: Ubuntu Installation
parent: Getting Started
nav_order: 3.1
---

# RSSMonster Ubuntu Installation

This guide installs RSSMonster from source on Ubuntu with Node.js 24, PostgreSQL 18,
and PM2. It assumes a fresh installation, Bash, and a regular user account
with `sudo` access. Run the steps as that user, using `sudo` only where shown.

The initial setup provides the web reader and scheduled feed crawling. Local
inference and AI processing can be added after the reader is running.

## 1. Install System Dependencies

```bash
sudo apt update
sudo apt install -y git curl ca-certificates build-essential python3 openssl
```

Install PostgreSQL 18 from a package repository that provides it for your
Ubuntu release. Start the cluster and verify the server version with
`sudo -u postgres psql -c 'SHOW server_version'`.

## 2. Create the Database and User

```bash
sudo -u postgres createuser --pwprompt rssmonster
sudo -u postgres createdb -O rssmonster rssmonster
psql -h localhost -U rssmonster -d rssmonster -c 'SELECT current_user'
```

## 3. Install Node.js 24 with nvm

Install [nvm](https://github.com/nvm-sh/nvm/tree/v0.40.3) for your user account:

```bash
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | PROFILE="$HOME/.bashrc" bash
source ~/.bashrc
nvm install 24
nvm alias default 24
nvm use 24
```

Verify the installation:

```bash
node --version
npm --version
```

Node should report `v24.x.x`. npm is included. This guide uses nvm to manage
Node.js; no NodeSource setup is needed. Install npm packages as your regular
user, including global packages such as PM2.

## 4. Clone RSSMonster

```bash
mkdir -p ~/Projects
cd ~/Projects
git clone --branch rssmonster-3.0 https://github.com/pietheinstrengholt/rssmonster.git
cd rssmonster
```

The remaining steps use `~/Projects/rssmonster`. Adjust the paths if you clone
into another directory.

## 5. Install Application Dependencies

Install the versions recorded in the repository's lockfiles:

```bash
cd ~/Projects/rssmonster/server
npm ci
cd ../client
npm ci
cd ..
```

Create the environment files:

```bash
cp server/.env.example server/.env
cp client/.env.example client/.env
chmod 600 server/.env
```

## 6. Configure RSSMonster

Edit `server/.env` created in step 5.
Use `DB_DIALECT=postgres`, `DB_HOSTNAME=localhost`, `DB_PORT=5432`,
`DB_DATABASE=rssmonster`, `DB_USERNAME=rssmonster` and the password from step 2.
Generate separate `JWT_SECRET` and `FEVER_CREDENTIAL_SECRET` values with
`openssl rand -hex 32` and `ENCRYPTION_KEY` with `openssl rand -base64 32`.
Leave inference unconfigured for the standard reader.

## 7. Initialize the Database

```bash
cd ~/Projects/rssmonster/server
npm run db
npm run db:status -- --json
```

Continue only after the schema check succeeds.

## 8. Build the Web Client

```bash
cd ~/Projects/rssmonster/client
npm run build
cp -R dist ../server/dist
cd ..
```

On this fresh installation, the copy creates `server/dist`, which the backend
serves directly. For subsequent builds, follow the build replacement commands
in [manual production deployment]({% link getting-started.md %}#manual-installation).
Changes to `client/.env` require rebuilding and replacing these assets.

## 9. Start RSSMonster with PM2

Install PM2 using your nvm-managed Node.js:

```bash
npm install -g pm2
cd ~/Projects/rssmonster
pm2 start ecosystem.config.cjs --only rssmonster-web,rssmonster-worker,rssmonster-ai-worker,rssmonster-webhook-worker --env production
pm2 status
```

The supplied configuration starts the web application through `server/bootstrap.js`
and runs the dedicated crawl, processing and webhook workers. All four processes should
show `online`.

Open [http://localhost:3000](http://localhost:3000) on the Ubuntu machine, or
your configured domain. Create the initial administrator with the local setup
command, then sign in and add feeds or import an OPML file; see
[First Login]({% link first-login.md %}).

Inspect startup or crawl errors with:

```bash
pm2 logs rssmonster-web --lines 50
pm2 logs rssmonster-worker --lines 50
```

Each log command follows output until you press `Ctrl+C`; this leaves the
application running.

## 10. Start Automatically After Reboot

Save the process list and generate the systemd startup command for your account:

```bash
pm2 save
pm2 startup systemd -u "$(whoami)" --hp "$HOME"
```

PM2 prints a command beginning with `sudo env PATH=...`. Run that exact command
to register the startup service with the correct nvm Node.js path. See
[PM2 startup documentation](https://pm2.keymetrics.io/docs/usage/startup/).

Verify the service:

```bash
systemctl status "pm2-$(whoami)" --no-pager
```

After changing the Node.js installation, regenerate the PM2 startup service
using `pm2 unstartup` followed by the startup command above, running the commands
PM2 prints. Save the process list again with `pm2 save`.

## Optional: Enable Local Inference and AI Processing

Install and configure the inference service using the
[inference guide]({% link inference.md %}#pm2-production-setup) and
[model usage guide]({% link model-usage.md %}). These cover dependencies, model
downloads, readiness checks, server capability flags, and the full five-process
PM2 configuration, including `rssmonster-ai-worker`.

Enable the corresponding flags in `server/.env` after configuring inference.
Local model processing needs no OpenAI API key. The optional assistant requires
separate configuration, with provider credentials in `inference/.env`.

## Optional: Development Mode

For frontend and backend development, stop the PM2 processes first:

```bash
pm2 stop rssmonster-web rssmonster-worker rssmonster-ai-worker rssmonster-webhook-worker
```

Set `NODE_ENV=development` in `server/.env` and use
`VITE_APP_HOSTNAME=http://localhost:3000` in `client/.env`. Then run the following
in separate terminals:

```bash
# Terminal 1: backend
cd ~/Projects/rssmonster/server
npm run dev
```

```bash
# Terminal 2: frontend
cd ~/Projects/rssmonster/client
npm run dev
```

Open [http://localhost:8080](http://localhost:8080). See
[Contributing]({% link contributing.md %}) for development workers and tests.
