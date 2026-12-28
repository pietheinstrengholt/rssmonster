# RSSMonster v3.0.0

RSSMonster 3.0 focuses on **stability and performance**. The reader keeps
the same familiar interface and reading modes. Most of the work went into
how RSSMonster loads articles, keeps your reading state in sync and
refreshes feeds in the background.

**A fresh installation is required.** RSSMonster 3.0 runs on PostgreSQL 18.
The installable web app replaces the Electron desktop app.
[Read the migration steps](#switching-from-2x) before switching.

## What improves in everyday use

- **Faster startup and navigation.** RSSMonster loads the first articles
  sooner by fetching sidebar counts in parallel and waiting to load full
  article text until the reading mode needs it.
- **Smoother scrolling.** Reader and stream layouts render only the rows
  near your reading position. Long lists stay responsive, and scrolling
  an article out of view no longer interrupts pending changes.
- **More reliable synchronization.** Read and saved changes survive rapid
  navigation and reconnects. Unread counts and Smart Folder totals stay
  in sync across tabs and devices after bulk actions and feed refreshes.
- **Faster search and sorting.** New PostgreSQL indexes speed up searches
  across titles and article text. Recommended lists reuse existing scores
  and refresh expired scores in the background.
- **More dependable offline reading.** Interrupted downloads leave the last
  complete copy available. You can mark downloaded articles as read or
  saved offline, then sync those changes when you reconnect.

## What changed under the hood

The reader now manages your session, the article list and the rows on
screen separately. Switching feeds or layouts can update the view while
the reader finishes saving your changes. The client also batches read
updates and shares background requests across tabs to reduce server load.

Feed refreshes reuse parser workers and combine database lookups. A
problem with one feed is easier to isolate and retry. RSSMonster also
handles large archives and publisher revisions more reliably and keeps
manually deleted articles from reappearing on later refreshes.

After a refresh, RSSMonster skips unnecessary processing, reuses previous
results and groups related database writes. Optional AI processing batches
requests and limits concurrent work to keep CPU use under control.

## Other fixes and improvements since v2.3.0

This summary covers the work leading up to 2.4 and the fixes that followed,
including the 3.0 branch.

- **Reading and navigation.** Bulk actions respect the current selection,
  date filters remain available in empty lists, and opening an article in
  Headlines preserves your place. Touch scrolling and zooming work together
  more reliably on mobile.
- **Feeds and articles.** RSSMonster handles missing publication dates,
  private feeds and publisher outages more reliably. You can tag articles,
  save a search as a Smart Folder and control how long articles are kept.
- **Events and recommendations.** Articles about the same event stay
  grouped when you mark them as read or saved. Grouping respects category
  settings, and recommendations take reading time and feedback into account.
- **Accounts and integrations.** Administrators can manage registration,
  configure OpenID Connect and reset passwords from the command line.
  Webhooks can notify other services, and Google Reader clients handle
  read and saved actions more reliably.
- **Recovery and testing.** Sync diagnostics make failed changes easier
  to investigate. Expanded automated tests cover reading across tabs,
  article counts, feed processing and recommendation quality.

## Switching from 2.x

**There is no in-place upgrade or data converter.** MySQL, MariaDB,
server-side SQLite and provisional 3.0 databases are no longer supported.

1. **Keep your existing installation intact.** Pin the version you use
   and back up the database, configuration, secrets and any desktop data.
2. **Export subscriptions for each account.** [OPML](docs/opml.md) transfers
   feeds and categories. It leaves out accounts, credentials, articles,
   read and saved state, tags, Smart Folders, settings and learned preferences.
3. **Follow the [installation guide](docs/getting-started.md).** Use a
   separate project, new volumes and an empty PostgreSQL 18 database with
   `pg_trgm` available. Never point 3.0 at your existing data.
4. **Create accounts and import subscriptions.** Check nested categories
   in the import preview, re-enter private feed credentials and verify that
   feeds refresh. Restore your settings and set up [the web app, offline
   downloads and notifications](docs/web-app-and-notifications.md) on each device.

To roll back, return to the original installation and its matching data.
Changes made in 3.0 cannot be replayed automatically into 2.x.
See [Backup and Restore](docs/backup-restore.md) for 3.0 backups.

If you maintain an integration, review the [API reference](docs/rssmonster-api.md)
and [reading mode values](docs/reading-mode-migration.md) before switching.
