# RSSMonster

A modern, self-hosted RSS reader that turns information overload into organized, explainable reading.

[![Release](https://img.shields.io/github/v/release/pietheinstrengholt/rssmonster?style=flat)](https://github.com/pietheinstrengholt/rssmonster/releases) [![CI](https://github.com/pietheinstrengholt/rssmonster/actions/workflows/ci.yml/badge.svg)](https://github.com/pietheinstrengholt/rssmonster/actions/workflows/ci.yml) [![Docker pulls](https://img.shields.io/docker/pulls/rssmonster/rssmonster.svg?style=flat)](https://hub.docker.com/r/rssmonster/rssmonster) [![GitHub stars](https://img.shields.io/github/stars/pietheinstrengholt/rssmonster?style=flat)](https://github.com/pietheinstrengholt/rssmonster/stargazers) [![License: MIT](https://img.shields.io/badge/License-MIT-brightgreen.svg?style=flat)](https://opensource.org/licenses/MIT)

[Documentation](https://pietheinstrengholt.github.io/rssmonster/) · [Quick start](#docker-quick-start) · [Features](#main-capabilities) · [Choose a deployment](#choose-a-deployment)

![RSSMonster Reader Mode: navigation, article list, and selected article in a three-panel workspace](docs/assets/screenshot01.png)

## Why RSSMonster?

RSSMonster treats your feeds as a stream of signals rather than a pile of unread
items. Keep the familiar feed inbox, then use intelligent organization to decide
what deserves attention and how different reports fit together.

- **Follow a story without rereading every headline.** Semantic Events collect
  reporting about the same occurrence and let you expand its coverage. Duplicate
  handling separately identifies repeated content, preserving the distinction
  between a syndicated copy and another publisher's reporting.
- **Understand why something ranks highly.** Recommended emphasizes your personal
  interests; Top Stories surfaces current coverage with broad source support.
  Inspect the contributing signals, or choose chronological reading when you
  simply want to catch up.
- **Define your own reading views.** Declarative Smart Folders turn advanced
  search expressions into reusable selections. A project watchlist, today's
  unread articles, and a quality-focused research inbox can each have their own
  rules without moving articles between collections.
- **Read comfortably throughout the day.** A three-panel desktop Reader, spacious
  Expanded view, compact summaries, keyboard navigation, and mobile gestures
  support both quick scans and longer reading sessions.
- **Choose where to run inference.** Start with PostgreSQL and scheduled crawling.
  Connect a remote inference service or run the optional local models.

## See RSSMonster in action

The hero shows Reader Mode. These views show other ways to read and explore your
library, including features available with inference enabled. Click or tap a screenshot
to view it at full resolution. See [reading modes](docs/usability.md) for the
controls and layout differences.

### Scan or read in depth

<table>
  <tr>
    <td width="50%"><strong>Expanded Mode</strong><br><sub>Read article content and compare story sources.</sub></td>
    <td width="50%"><strong>Summarized Mode</strong><br><sub>Scan short previews in a compact stream.</sub></td>
  </tr>
  <tr>
    <td><a href="docs/assets/mode-expanded.png"><img src="docs/assets/mode-expanded.png" alt="RSSMonster Expanded Mode showing full articles in a reading stream"></a></td>
    <td><a href="docs/assets/mode-summarized.png"><img src="docs/assets/mode-summarized.png" alt="RSSMonster Summarized Mode showing short article previews"></a></td>
  </tr>
</table>

### Follow stories and interests

<table>
  <tr>
    <td width="50%"><strong>Events</strong><br><sub>Inspect story coverage and broader themes.</sub></td>
    <td width="50%"><strong>Interest Islands</strong><br><sub>Inspect recurring interests and mute those you do not want used for recommendations.</sub></td>
  </tr>
  <tr>
    <td><a href="docs/assets/events.png"><img src="docs/assets/events.png" alt="RSSMonster event insights dashboard"></a></td>
    <td><a href="docs/assets/interestislands.png"><img src="docs/assets/interestislands.png" alt="RSSMonster Settings Islands overview with Active interests and an open inspector"></a></td>
  </tr>
</table>

### Read across devices

<table>
  <tr>
    <td width="67%"><strong>Landscape</strong><br><sub>Keep navigation visible on wider screens.</sub></td>
    <td width="33%"><strong>Portrait</strong><br><sub>Read a focused stream with compact touch controls.</sub></td>
  </tr>
  <tr>
    <td><a href="docs/assets/mode-mobile-landscape.png"><img src="docs/assets/mode-mobile-landscape.png" alt="RSSMonster responsive landscape layout in dark mode"></a></td>
    <td><a href="docs/assets/mode-mobile-portrait.png"><img src="docs/assets/mode-mobile-portrait.png" alt="RSSMonster responsive portrait layout in dark mode"></a></td>
  </tr>
</table>

## Main capabilities

### Reading

Use **Reader**, **Expanded**, or **Summarized** mode; **Headlines** offers a denser
list, while **Summary bullets** displays generated summaries when analysis is
available. Bookmark articles, open original sources, and control when articles
are marked read. [Keyboard shortcuts](docs/keyboard-shortcuts.md), portrait
bookmark swipes, and light, dark, or system themes support everyday reading.

Desktop Reader includes a focused article toolbar for read state, bookmarks, and
opening the original. Choose **Small**, **Medium**, or **Large** text with **Aa**;
the size is remembered in your browser. The headphones button reads the rendered
article body using browser text-to-speech when supported, with pause/resume on
subsequent clicks. Expand the article to hide the middle list while keeping the
sidebar visible, then restore the normal layout with the same button. See the
[Reader implementation notes](client/src/components/articles/README.md#reader)
for layout, typography, and interaction details.

### Organization

Arrange subscriptions into categories, label articles with tags, and keep
saved articles for later. [Feed item filters](docs/feed-item-filters.md) accept or
exclude future entries per subscription. [Automated actions](docs/actions.md)
apply regular-expression rules to bookmark, mark read, tag, hide, or override
scores on matching incoming articles.

[Search](docs/search.md) combines words, dates, article state, tags, and supported
score or semantic filters. Save a query such as `@today unread:true sort:desc`
as a [Smart Folder](docs/smart-folders.md); new matches appear automatically.
Inference-backed score and semantic selections need the corresponding processing
to be enabled and available.

### Intelligence

[Events](docs/events.md) connect reports about an occurrence;
[Interest Islands](docs/interest-islands.md)
learn recurring personal interests from reading feedback. Related-article
recommendations use semantic evidence, while expandable story sources keep
alternative coverage accessible. Sparse evidence can legitimately produce no
recommendations.

Recommended remains available for every eligible article even without an
Island match: missing personal evidence is neutral. Interest uses confidence-aware
direct Island paths and bounded explicit feedback; semantic labels explain
results rather than establishing identity.

[Scoring and Ranking](docs/scoring.md) documents Recommended, Top Stories, and
Quality ordering. Article quality describes writing, tone, and promotional
content; [FeedTrust](docs/feedtrust.md) describes a subscribed source's recent
value. These remain separate signals, and neither is factual verification.

The optional [assistant](docs/assistant.md) supports conversational discovery and
source-based answers about stored articles. It uses an OpenAI provider and is
configured separately from local embeddings, summaries, tags, and scoring.

### Self-hosting and compatibility

Run with PostgreSQL 18 and keep accounts, subscriptions, and reading state
scoped to each user. Move subscriptions with [OPML import/export](docs/opml.md),
or expose saved selections as private, tokenized [generated RSS feeds](docs/generated-feeds.md).
[Fever](docs/fever-api.md) and [Google Reader](docs/google-reader-api.md) compatibility
connect supported client workflows; consult their documented contracts and
limitations when choosing a client.

## Choose a deployment

This branch is the **RSSMonster 3.0 development version**. Start with an empty
PostgreSQL 18 database with `pg_trgm` available. The supplied Docker image
includes this extension. Databases from 2.x and provisional 3.0 builds
cannot be upgraded. Keep the original installation and backups separate.

The standard reader runs scheduled crawls, processing jobs and webhooks.
Email delivery and daily briefings run in the API process. No model service
is required. To use AI, connect a remote inference service or enable the
[local inference profile](docs/getting-started.md#optional-inference).
Install the [PWA](docs/web-app-and-notifications.md) from your browser for
a standalone window and offline reading.

[RSSMonster Client](docs/desktop.md) connects to your server in a native Electron window and can run alongside Desktop 2.4.

## Docker quick start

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

Create the administrator using the [local setup command](docs/first-login.md#initial-administrator),
then sign in at [http://localhost:3000](http://localhost:3000). Public registration
creates regular users only. PostgreSQL persists in the project's
`postgres-data` volume. `docker compose down` preserves the data. Adding `-v`
deletes the volume. See [Getting Started](docs/getting-started.md) and
[Backup and Restore](docs/backup-restore.md).

## Documentation

Use the [documentation index](docs/index.md) to explore the complete guides.

| Topic | Guides |
| --- | --- |
| Installation and deployment | [Getting Started](docs/getting-started.md), [manual installation](docs/getting-started.md#manual-installation), [macOS](docs/osx-installation.md), [Ubuntu](docs/ubuntu-installation.md) |
| Configuration and storage | [Server settings UI](docs/server-settings.md), [Environment settings and reverse proxies](docs/configuration.md), [PostgreSQL](docs/configuration.md#database), [Backup and Restore](docs/backup-restore.md) |
| Local inference and models | [Inference administration](docs/inference.md), [Model Usage](docs/model-usage.md), [Assistant and MCP](docs/assistant.md) |
| Finding and organizing articles | [Search](docs/search.md), [Smart Folders](docs/smart-folders.md), [feed item filters](docs/feed-item-filters.md), [Actions](docs/actions.md), [Webhooks](docs/webhooks.md) |
| Semantic architecture and rankings | [How RSSMonster Works](docs/how-rssmonster-works.md), [implementation guide](docs/semantic-services-implementation.md), [Scoring](docs/scoring.md), [FeedTrust](docs/feedtrust.md) |
| Notifications and integrations | [Web Push](docs/web-app-and-notifications.md), [Fever API](docs/fever-api.md), [Google Reader API](docs/google-reader-api.md) |
| Development and maintenance | [Contributing](docs/contributing.md), [npm Commands](docs/npm-commands.md), [Server Jobs](docs/server-jobs.md) |

## Contributing

Bug reports, documentation improvements, tests, and focused feature contributions
are welcome. Read [Contributing](docs/contributing.md) for development setup, validation,
and pull requests. The [client architecture guide](client/ARCHITECTURE.md) maps
Article operations, refresh behavior, stores and rendering to their owners.
Describe reproducible issues and include your deployment
profile so others can investigate the same behavior.

## Credits and license

Created by Piethein Strengholt and contributors. Built with Node.js, Express,
Vue 3, Sequelize, PostgreSQL, Bootstrap Icons, and
[feedsmith](https://github.com/macieklamberski/feedsmith).

Copyright © 2026 Piethein Strengholt. Released under the [MIT License](LICENSE.md).
