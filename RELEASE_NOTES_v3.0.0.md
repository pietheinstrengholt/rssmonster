# RSSMonster v3.0.0

RSSMonster 3.0 focuses on **stability and performance**. The reader keeps
the same familiar interface and reading modes. Most of the work went into
how RSSMonster loads articles, keeps your reading state in sync and
refreshes feeds in the background.

**The 3.0 server requires a fresh PostgreSQL 18 installation.** You can
connect through a browser, the installable web app, RSSMonster Client or
the native app for iPhone and iPad.
[Read the migration steps](#switching-from-2x) before switching.

## Desktop 3.0 · RSSMonster Client

**Desktop 2.4 could run your entire library locally. The new Electron app
connects to a running RSSMonster server.** On Windows, Linux and macOS,
RSSMonster Client opens the web reader in a desktop window. Your server
stores your library, refreshes feeds and runs optional AI processing.
Closing the app leaves those tasks running.

Enter the HTTPS address you use in your browser and sign in on your server.
The client saves the address once the reader opens. Use **Change server**
in the tray to switch servers. Each server has its own session and offline
downloads. Enable **Continue in tray** to hide the window when you close it.

You can install both versions side by side. The client leaves your 2.4
SQLite library in place and does not import it. Keep Desktop 2.4 to access
that library and use [OPML](docs/opml.md) to move subscriptions. The Windows
portable builds also keep separate profiles in `data` (2.4) and `client-data`
(3.0). See the [desktop guide](docs/desktop.md) for setup and sign-in options.

## Native app for iPhone and iPad

**RSSMonster Native 0.6** is available to build from source for iOS and
iPadOS 18 or later. Follow the [Xcode setup guide](ios/README.md), then
sign in with your server address and local RSSMonster account. The app
keeps the session token in the device Keychain and never stores your password.

- Browse Categories, Feeds, Tags and Smart Folders. Swipe right to mark an
  article read or unread, or left to save or unsave it. You can undo the
  latest change.
- Download articles to read and search offline. Read and saved changes
  sync when you reconnect. Reader position syncs across devices so you can
  pick up where you left off.
- Open Daily Briefing, follow an Event in **Story timeline** and see why
  an article was recommended. Key points and recommendations depend on
  the analysis available on your server.
- Enable the unread badge and new article alerts separately. Remote alerts
  require [Apple Push Notification service setup](server/services/push/README.md#apple-push-notification-service-apns).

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

## Fixes since 2.4

### Reading and navigation

- Switching Feeds or layouts quickly no longer lets a late response replace
  your latest selection or reading preferences. A request from the previous
  list can no longer block the next page.
- Newest and Oldest preserve the full publication timestamp between pages,
  so articles published within the same millisecond no longer get skipped.
- Scrolling immediately after opening a list keeps your place. Summarized
  and mobile lists stay put as read changes finish saving.
- Reader tracks articles during rapid scrolling and batches reading time
  during touch scrolling. A deep read requires confirmed reading time.
  Tracking stops when you sign out.
- Date filters remain available in an empty Reader view, so you can widen
  the range without leaving the selection.
- Dialogs keep keyboard focus inside, block background reading shortcuts
  and return focus when closed. Mobile views hide empty context bars and
  keep the Daily Briefing label and count together.

### Read state, counts and Smart Folders

- Bulk read respects the selection you confirmed, even if you navigate
  away. Pending reads in one list no longer affect another selection.
- Reloading a tab recovers queued reads without repeating completed ones.
  Tabs share retry deadlines when the server limits requests.
- Other tabs refresh their lists after bulk reads and update sidebar totals
  after feed refreshes and confirmed changes. Unavailable totals stay hidden.
- Unread, Hot and Daily Briefing counts account for grouped Events. Marking
  an article read or saved preserves its Event information.
- Overlapping Smart Folders refresh independently. A badge such as `50+`
  stays at the limit while more matches exist. **Load more unread articles**
  shows the next matches without marking them read.
- Smart Folder edits made in another tab appear after reconnecting. Saving
  twice in the same editor uses the latest version. Cancelling discards the
  draft even if you rotate the screen or switch layouts.

### Search and filters

- Searches containing both quoted phrases and individual words now check
  both. Case-insensitive searches handle Unicode consistently in the reader
  and through MCP.
- A base language filter includes regional variants. A regional filter
  stays specific to that region. Editing a saved search preserves the region.
- Quality filters exclude articles whose score is still unknown. The reader
  preserves fractional scores and distinguishes article quality from FeedTrust.
- The toolbar shows the sort specified in your search. Clearing the search
  restores your usual sort. Leaving a `developing:true` search restores your
  previous Event grouping and developing coverage settings.
- The MCP `articles_by_tag` tool includes the timestamp needed for sorting.
  Article and source totals stay consistent across pages of search results.
- Date filters distinguish publication time from when RSSMonster first saw
  an article. Daily Briefing makes the time window and selected sources clear.

### Offline reading and the installable web app

- An interrupted download keeps the last complete copy. The app distinguishes
  a download in progress from an empty one and explains when storage is full.
- Safari retries temporary storage failures. The sidebar is cached for
  offline startup, and mobile users can reach offline settings.
- Returning to a disconnected tab retries the session and syncs changes
  even if the browser missed the reconnect event. Hidden tabs wait until
  you return before updating the list.
- Downloads, pending changes, recent searches and push subscriptions stay
  separate by account. A late response from an old session cannot sign you
  out of a new one.
- Sync errors include shareable diagnostics and retry controls. Read and
  saved changes sync independently after a restart.
- WebKit sign-in no longer waits for a push subscription check before
  notification permission is granted. Supported Home Screen badges follow
  the unread count.
- App updates wait for open tabs to close. If part of the web app fails to
  load, the tab attempts one reload and avoids a reload loop.

### Feeds, publisher revisions and deletion

- Adding several subscriptions at once no longer causes database deadlocks.
  You can name an untitled Feed and save a subscription manually after a
  temporary connection failure. The server verifies the request for your account.
- **Add Feed** respects publisher cooldowns and retries rate-limited saves.
  A shorter User-Agent header avoids blocks from some publishers.
- A failed parser worker no longer interrupts unrelated Feeds. Refreshes
  retry failed Feeds, handle large archives and show work still pending.
- Reordering Feeds within a Category preserves hidden positions and counts.
  A rejected move restores the saved order.
- Separate entries with distinct publisher IDs can share a homepage link.
  A short description such as “Comments” no longer makes unrelated entries
  look like duplicates.
- PostgreSQL saves publisher revisions to the existing article. Manually
  deleted articles stay deleted on later refreshes, including revisions.
  Deleting an Event representative selects a replacement when one exists.

### Events, recommendations and AI processing

- New Events use the clustering thresholds configured for their Category.
  Reader checks the embedding model and dimensions before limiting related
  articles, so incompatible results cannot displace valid matches.
- Recommended refreshes expired interests for read and unread articles
  without repeatedly refreshing the same unread results. Articles with no
  matching interest still receive a score.
- Publisher revisions that change analysis inputs reschedule unfinished
  work. Missing summaries can be generated again. Embedding backfills
  respect each Feed’s settings.
- Temporary inference outages preserve retries. Cancelled requests release
  queued work, and shutdown waits for active model work to finish.
  CPU-only builds skip optional CUDA downloads.
- Without an explicit endpoint, RSSMonster uses the local inference service.
  The default request timeout is 120 seconds.
- RSSMonster queries Interest Island evidence one query at a time and
  saves Tags in batches to reduce database load.

### Accounts, settings and integrations

- Public registration always creates a regular account. Use the
  [server-side setup command](docs/first-login.md) to create the first
  administrator. **Forgot password?** appears only when local sign-in and
  registration email are enabled.
- Settings prevent saves after a failed load and track which changes
  succeeded after a partial save. Official Sources remain editable after
  a failed save. Mobile keyboards no longer capitalize usernames automatically.
- [OPML previews](docs/opml.md) limit file size, Feed count and concurrent
  work. Each account can run one preview at a time.
- [Webhooks](docs/webhooks.md) block private destinations by default, including
  hostnames that resolve to private addresses. Operators can allow specific
  internal hosts and ports.
- Docker deployments use the same origin for the web app and API by default.
  Google Reader action tokens are normalized for read and saved changes.
- An interrupted Assistant response releases the input so you can retry.
  Feed refreshes and reloading stored articles have distinct controls.
- Server and inference dependency updates address known vulnerabilities.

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
4. **Create accounts and import subscriptions.** Start with the
   [administrator setup](docs/first-login.md). Check nested categories in the
   import preview, re-enter private feed credentials and verify that Feeds
   refresh. Restore your settings and set up [the web app, offline
   downloads and notifications](docs/web-app-and-notifications.md) on each device.

To roll back, return to the original installation and its matching data.
Changes made in 3.0 cannot be replayed automatically into 2.x.
See [Backup and Restore](docs/backup-restore.md) for 3.0 backups.

If you maintain an integration, review the [API reference](docs/rssmonster-api.md)
and [reading mode values](docs/reading-mode-migration.md) before switching.
