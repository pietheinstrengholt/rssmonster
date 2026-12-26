# RSSMonster v3.0.0

**Breaking release · Fresh installation required**

RSSMonster 3.0 moves to PostgreSQL 18 and replaces the Electron desktop app
with an installable progressive web app (PWA). The reader renders long lists
in smaller windows, keeps counts in sync across tabs and lets you mark
downloaded articles as read or saved while offline.

## Before you switch from 2.4.0

**There is no in-place upgrade or data converter.** MySQL, MariaDB and
server-side SQLite are no longer supported. The 3.0 installer also rejects
provisional 3.0 database layouts.

1. **Keep 2.4 running separately.** Pin the exact image tag or digest you
   already use. Back up the database, configuration, secrets and any Desktop
   data. Keep the matching application version for recovery.
2. **Export subscriptions for each account.** [OPML](docs/opml.md) carries
   categories, feed names, URLs and available descriptions. It leaves out
   accounts, credentials, articles, read and saved state, tags, Smart Folders,
   settings and learned preferences. In the import preview, check nested
   folders. RSSMonster uses the innermost name, so `Science / News` and
   `Technology / News` can end up in the same category.
3. **Install 3.0 in a new project** with an empty PostgreSQL 18 database,
   new volumes and preferably a separate origin. Never point it at the old
   installation’s data. Follow the [installation guide](docs/getting-started.md).
4. **Create accounts and import subscriptions.** Re-enter private feed
   credentials, restore your preferred settings and check that feeds refresh.
   Sign in on each device, prepare new offline downloads and enable
   notifications again. Browser sessions, downloads and pending changes from
   earlier versions cannot be imported.

To roll back, return to the original installation and its matching data.
Changes made in 3.0 cannot be replayed automatically into 2.x.
See [Backup and Restore](docs/backup-restore.md) for 3.0 backups.

## Reading and navigation

- **Long lists stay responsive.** The Reader list and article streams render
  a window around the reading position. Scrolling past an article, selecting
  it and marking it read remain separate actions. Keyboard navigation skips
  non-selectable rows.
- **Scrolling keeps articles in order.** Newest-first and oldest-first
  lists preserve PostgreSQL timestamp precision between pages, so articles
  published within the same millisecond no longer get skipped at page
  boundaries.
- **Reading preferences survive rapid navigation.** Late article responses
  no longer overwrite newer choices. Switching feeds or layouts preserves
  pending changes, and pagination resumes if an earlier request was blocking
  the new list. Date filters remain available in empty Reader views.
- **Counts follow what you selected.** Unread, Hot, grouped Event and Smart
  Folder counts reconcile across tabs and after bulk actions. Reading an
  Event can affect several articles while changing only one displayed group.
  Overlapping Smart Folders refresh independently.
- **Limited Smart Folders show when more matches may exist.** A badge of
  `50+` means at least 50 articles match a folder limited to 50. The badge
  waits for a refreshed count below the limit before counting down. When
  you finish an unread-only list, **Load more unread articles** opens the
  remaining matches without marking them read.
- **Smart Folders recover after reconnect.** The reader restores definitions
  before applying counts and detects changes made in another tab, including
  edits that keep the same folder ID.
- **Delete an individual article** from its actions menu after confirmation.
  RSSMonster updates Event membership and chooses a new representative when
  necessary. Read and saved changes also preserve Event information.
- **Daily Briefing and mobile controls** distinguish global and filtered
  results, rolling time windows, article totals and grouped coverage.
  Briefing actions sit alongside the current selection. Empty context bars
  and unnecessary separators disappear on small screens.
- **Reading modes** use consistent names across settings and integrations.
  Reader, Expanded, Summarized, Summary bullets and Headlines are available.
  New accounts start in Expanded mode.
- **Settings and dialogs** keep keyboard focus inside the active dialog,
  return it on Escape and prevent background article shortcuts. Settings
  block saves after a failed load and keep track of which changes succeeded
  when only part of a save completes.
- Labels and help now distinguish fetching new articles from reloading
  stored results, publication time from first discovery, and article quality
  from source trust. Quality scores retain fractional precision.

## Installable app and offline reading

The Electron installers, portable Windows build, tray controls, local desktop
database and bundled inference process have been retired. Install RSSMonster
from a supported browser for a standalone window. The server handles scheduled
feed refreshes and optional AI processing while the app is closed.

- **Offline reading now supports changes.** In **Settings → Offline reading**,
  download 100, 250, 1,000, 2,500 or 5,000 recent articles. Read downloaded
  text and tags, mark articles read or unread, and save or unsave them.
  Offline bulk actions apply only to downloaded articles in the selection.
- **Changes survive a restart.** The app stores each change locally before
  displaying it. On reconnect, the server acknowledges individual actions so
  retries can safely resume. A delayed change can replace a newer value for
  the same field on another device. Read and saved state sync independently.
- **Recovery is visible.** Settings shows pending and failed changes, the last
  successful sync, retry controls and a separate confirmation for discarding
  changes. Shareable diagnostics help troubleshoot synchronization failures.
- **Downloads survive interrupted updates.** A failed refresh keeps the last
  complete download available. The app retries transient Safari storage reads
  and explains when more storage is needed. Clearing browser data or browser
  eviction can still remove downloads and unsynced changes.
- **Accounts stay separate.** A persistent account identifier protects local
  data even when a server URL and numeric user ID are reused. Signing out or
  losing a session clears downloaded content and pauses pending changes until
  the same account signs back in. Recent searches and push subscriptions also
  respect account boundaries.
- **App updates wait for open tabs to close.** An update can download while
  you read without forcing a reload. Returning to a disconnected tab triggers
  recovery even if the browser missed the online event.

Initial sign-in, server search, live rankings, tag editing and external media
still require a connection. See [Web App and Notifications](docs/web-app-and-notifications.md).

## Client architecture and performance

The Vue client now separates the lifetime of a reading session, an article
collection and the rows currently on screen. An article can scroll out of
view without losing an unfinished action.

- A shared reading session coordinates sign-in, startup, reconnection and
  store resets. Requests from an old session cannot mark a new session
  offline or clear a replacement login.
- Article collection, visibility tracking, reading observations and state
  changes have separate responsibilities. Reader and stream layouts share
  progress and command handling. Mobile and desktop toolbars share selection
  rules while keeping their layout-specific controls.
- The client batches automatic read changes and reading observations
  separately. Manual actions can proceed promptly. Hidden tabs defer list
  updates, and tabs can share equivalent background count requests.
  During continuous scrolling, acknowledgements no longer split an active
  batch, and a second tab gives the reading tab time to send its changes.
- The server records first exposure for several articles in one update
  while preserving existing reading time and attention history.
- Feed refresh and Assistant responses use a common streaming reader.
  Webhook and feed refresh requests now live in the API layer. An interrupted
  Assistant response releases the input so you can try again.
- Saved sessions can start reading before optional capability checks finish.
  Compressed scripts and styles, screen-specific preloads and a bounded
  offline cache reduce startup work. In a throttled portrait PWA benchmark,
  median time to the first article fell from 2.04 to 1.50 seconds during
  the startup optimization work. Results depend on device and network.

See the [client architecture](client/ARCHITECTURE.md), [client audit](client/AUDIT.md)
and [browser measurements](client/tests/browser/article-benchmark.md).

## Search, recommendations and article processing

- [Search](docs/search.md) distinguishes saved articles from articles whose
  original page you opened. For example, `saved:true openedOriginal:false`
  finds saved articles you have yet to open at the publisher. Text matching
  ignores case and preserves accents. The `quality:>0.7` filter uses article
  quality alone, while `sort:quality` also considers source trust.
- PostgreSQL trigram indexes accelerate title and article text searches while
  preserving substring and phrase matching. In a [40,000-article benchmark](server/services/articleSearch/postgres-performance.md),
  warm keyword search latency at the 95th percentile fell from 128 ms to
  11 ms. Short or common terms can still require a scan.
- Reader recommendations check the embedding model and vector dimensions
  before filling the candidate list. Incompatible articles can no longer
  crowd out eligible matches. RSSMonster retains exact similarity scoring
  and requires no pgvector installation.
- Recommended ranking now separates signed interest from semantic affinity
  to the strongest positive Interest Island. An eligible article with no
  matching interest still receives a score. The experimental multi-Island
  score has been retired. See [Scoring](docs/scoring.md).
- New Events respect category clustering thresholds. The crawler looks up
  article identity more efficiently and reschedules unfinished enrichment
  when a revision changes its inputs. Interest calculations avoid repeated
  refreshes and limit the evidence loaded for calibration.

## Server, deployment and integrations

- **PostgreSQL 18 is required.** Enable `pg_trgm` or allow the database owner
  to create it. The [migration runner](server/migrations/README.md) replaces
  the 2.x scripts with a clean schema baseline and an account identity
  migration. It checks migration history and schema drift, prevents concurrent
  runs and rolls back failed changes. For manual installations, use
  `DB_DIALECT=postgres`. The default port is 5432.
  Run `npm run db` from `server/` and check `npm run db:status -- --json`.
  See [Configuration](docs/configuration.md) for role and secret settings.
- **Docker Compose** serves the client and API together on the same origin.
  The migration service must succeed before the API, crawl worker, AI worker
  and webhook worker start. Worker health checks, persistent PostgreSQL
  storage and a separate optional inference profile support Linux amd64 and
  arm64 deployments. The development container also uses PostgreSQL.
- **Inference remains optional.** The inference service now coordinates
  Assistant requests. Local model execution has bounded queues, CPU controls
  and isolated workers. Cancelled requests release queued work, shutdown
  waits for active native work and temporary outages preserve retries.
  Review [inference configuration](docs/inference.md) before enabling AI.
- **Account recovery** now includes a command-line password reset for
  administrators. The sign-in screen offers email recovery when configured.
  See [email and password recovery](docs/email-configuration.md).
- **API clients** should use the current [reading mode values](docs/reading-mode-migration.md),
  `savedInd`, `openedOriginalCount`, `toneScore` and `minToneScore`.
  Article synchronization and push registration require the validated
  `accountKey`. Integrations can use `POST /api/articles/sync-actions` for
  read and saved updates and `DELETE /api/articles/:articleId` for deletion.
  Google Reader compatibility now normalizes action tokens.
  See the [API reference](docs/rssmonster-api.md).
