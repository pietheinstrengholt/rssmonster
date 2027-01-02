# RSSMonster for iPhone and iPad

Open `RSSMonster.xcodeproj` in Xcode, choose the RSSMonster scheme and an iOS 18+
simulator, and press Run. For a physical device, select your signing team and
an available bundle identifier.

Enter the RSSMonster site URL (for example `https://rss.example.org`, with or
without a trailing `/api`) and your local RSSMonster username and password. The simulator can
also use HTTP on localhost or 127.0.0.1 with the server port. On a device,
localhost refers to the device itself.

The app remembers the URL and username. It requests a remembered session
and stores the token and account UUID in this device’s Keychain. It never
stores the password. Sign-out removes the session. A rejected session
returns you to sign-in.
Sign out from Library → Settings to change servers. On a narrow iPad window, use the
sidebar button to show Categories and Feeds.

Choose All Feeds for the full library, Unread for unfinished Articles, or
Saved for bookmarks regardless of read state. Select a single Feed to browse
only that source. Each selection requests 20 Articles at a time. The list
requests previews and starts the next page when five Articles remain below
a visible row. Opening a preview fetches the full Article. Pull down to
reload stored results. Category and Feed counts follow Event grouping and the
developing coverage preference. They do not reflect temporary list filters.
Swipe right to mark read or unread, or left to save or unsave. The Reader
toolbar offers the same actions. Opening an Article leaves it unread unless you enable Mark as read on open.
Online, the app applies the confirmed server state and refreshes counts.
Offline, it queues changes locally until the next successful sync.
Undo is available for seven seconds for the latest
read or save action. It reverses only the changes applied by that action.

## 0.6 · Discovery

Open **Daily Briefing** in the Library. The sliders beside the title change
the selection period, sources, unread filter and other preferences for your
account. The morning summary appears when the server supplies one.

Long-press a headline or open **Article info** in the Reader to see why it
was recommended, choose **More like this** or **Not interested**, or mute a
Feed for seven days. Muting pauses new arrivals and keeps existing Articles.
Use **Settings → Muted feeds** to resume early. **Your Interests** shows the
Articles behind a topic and lets you switch between Automatic and Muted.

Expand **Key points** in the Reader for the server's summary. Change previews
under **Settings → Article List**. **Story timeline** shows coverage of the
same Event. **Related articles** opens other stories. The inspector separates
Article quality from the Feed's trust score. These discovery features depend
on the server's AI settings and available analysis.

Use **Library → Tags** to find tagged Articles. Edit Tags on an Article, add
Tags to a selection, or choose a Tag in a Smart Folder. Tag edits, feedback,
briefing preferences and interest controls require a connection.

**Your Interests → Reading activity → Personalize from reading** is off by
default per account and device. When enabled, the Reader counts visible
seconds and uses scroll depth locally to count engaged seconds. Timing pauses
after 30 seconds without interaction or when the app is inactive. Sync sends
the Article ID and durations in batches of 25. Up to 500 Articles can wait
offline, keeping the longest durations per Article. Turning the option off
clears pending activity on this device. It does not erase server history.

## 0.5 · Offline & Sync

Choose **Downloads** to read and search on this device. Configure automatic
downloads in **Settings → Sync & Offline**. See [sync behavior and limits](#offline--sync-05).

## 0.4 · Reading Experience & Accessibility

- Start an empty library with **Add Feed** or **Import OPML**.
- The Unread badge identifies whether Events are grouped or Articles counted
  individually. Change grouping in **Filter & Sort**.
- At accessibility text sizes and on compact-height screens, the Search
  scope menu replaces the All, Unread and Saved segments. **Filter & Sort**
  stays in the toolbar.
- After Next or Previous, Back returns to the current Article in the list.
  If it left the list, the app looks for the next visible Article, then the previous one.
- Marking a selection or range read asks for confirmation. In Events mode,
  the app uses `POST /api/articles/markasread/preview` to count unread
  coverage and confirms only those Article IDs. With an older server the
  dialog warns that more coverage may be included without an exact total.

## Notifications and Home Screen badge

Open **Settings → Notifications & Badges** and enable **New article alerts**,
**Unread app badge**, or both. These preferences are per account on this device.
The system permission prompt appears when you opt in. If permission is denied,
use the link in the app to change notification settings. A tap opens Unread.
The badge uses individual visible unread Articles, including grouped coverage.
On an older server without the individual total it falls back to the Library count.

For remote delivery enable Push Notifications on the Apple App ID and use a
matching provisioning profile. Debug builds register for sandbox delivery and
Release builds for production. Match the signing environment when distributing.
For local-only testing with a profile that lacks push, override
`CODE_SIGN_ENTITLEMENTS=` when building. The badge still updates during sync.
Apply the [database migration](../server/migrations/README.md) and configure the
[API and crawl worker](../server/services/push/README.md#apple-push-notification-service-apns)
before enabling remote delivery. The server signs APNs requests separately
from browser Web Push.

With the disposable reader journey setup below, run
`bash Tests/run-reader-journeys.sh --notifications` on two booted simulators.
The test grants permission, records the badge, injects a simulated banner,
opens Unread and turns off both switches. It uses port 18762 unless you set
`RSS_TEST_PORT`. This checks the client without contacting Apple’s provider
API. Live delivery requires a signed device build and server credentials.

## Startup and ranked pages

After Keychain restoration the app can show a protected preview of the last
ordinary list for up to 24 hours. It stores the overview and up to 20 headline
rows per server and account. Searches, Smart Folders and temporary filters
do not replace this preview. Refresh starts while the preview is visible.
Opening an Article fetches its body. Automatic read actions and edits wait
for fresh rows. Signing out clears the preview. A server restart or expired
ranking resets pagination to the first page.

## 0.2 · Intelligent Reading

Open **Filter & Sort** from the list toolbar or tap the reading order above
the list. The iPhone uses a sheet and the iPad uses an anchored popover.
The app reads server capabilities and initial preferences on sign-in or
relaunch. Without AI support it offers Newest first and Oldest first.
With AI support it also offers the following options.

- **Recommended**, **Top Stories** and **Quality & source trust** use the
  server's order. Ranked pages contain 20 Articles. Older servers return
  all ordered IDs with the first page. On an empty list after four seconds,
  **Show newest first** lets you
  switch to chronological loading without overwriting your saved order.
  Date headings are limited to chronological lists.
- **Events** groups coverage. Enable developing coverage to surface an
  eligible update when the representative Article has been read. Tap the
  coverage count for all Articles or just other sources. Open any result
  in the Reader.
- Marking an Event read also marks its unread coverage, including Articles
  outside the current list. Undo restores only the Articles changed by the
  action. Saving and explicitly marking unread apply to individual Articles.
  Choose **All articles** for individual read actions.
- **Quality filters** set minimum overall, writing, tone and advertising
  scores for this list. Changing lists restores the server thresholds.
  Sorting, grouping and developing coverage are remembered per account on
  this device. Prioritizing trusted Feeds updates the account on the server.

## Everyday reading

- Choose **List options → Select articles** to mark multiple Articles read,
  unread, saved or unsaved. Long press an Article for actions on that row.
  Deleting an Article requires confirmation and is permanent.
- **Mark all as read** counts unread Articles across the current filtered
  selection, including unloaded pages. Long press a row and choose **Mark
  as read** for above, below, or older. Above and below follow list order.
  Older compares publication times. The chosen row is excluded from all three.
  The server applies batches of up to 50. If a batch fails, previous changes
  remain applied and Undo covers confirmed changes.
- In a Category or Feed, turn on **Unread only** under Filter & Sort.
  Use **Search here** to narrow a list. Tap the search icon to switch between
  all text, title and author. All text passes the query through to RSSMonster.
- **Mark as read while scrolling** in Settings is off by default. Rows that
  pass the top during a user scroll are marked when scrolling stops. They
  remain in place until the list is refreshed. An explicit unread choice
  protects the Article from automatic marking in the current session.
- Swipe left or right inside the Reader for the next or previous Article.
  Open original records an original visit separately from read state.
  The last open Article and scroll offsets are stored locally per account.
- While active, the app checks for changes every 20 seconds. New unread
  arrivals appear in a banner outside Saved. Tap it to load the latest
  results. Long lists refresh displayed rows and the open Article in place.
  Pull down to reload the loaded pages. No background service is required.

The list shows Feed favicons, Article thumbnails and local publication dates.
Images load directly from HTTPS sources or the loopback test server. Missing
favicons use an RSS symbol. Missing thumbnails leave the headline full width.
Reader displays sanitized Article HTML, then description HTML, then escaped
plain text. JavaScript is disabled. HTTPS images can load from publishers,
and links open in the browser by default. Choose In-app in Settings for Safari inside RSSMonster.

## Design and reading

Use the local, gitignored `ios/References/Design/` gallery as the primary design
reference. Its Concepts folder contains the seven iPhone and iPad boards.
The app uses the project's own mascot, native system controls, Dynamic Type
and a system serif Reader with an optional sans serif face.

Tap a Category to read all its Feeds or its chevron to expand it. Search
Articles across All, Unread or Saved. Filter & Sort changes the current list.
Trusted feed priority is an account setting and also affects the web client.
Library remembers the selected view and expanded Categories per account.
Article List settings control density, preview length, thumbnails, icons,
unread dots and date grouping.

In the Reader, use Aa for size, face, theme and spacing. iPad also offers
reading width and a focus button. Use J/K for next/previous, M to toggle
read, S for Saved and V to open the original when available.
When a change removes the current Article from a filtered view, it stays
open until you move on.

## 0.3 · Subscriptions and library management

Open **Settings → Manage feeds** to search subscriptions, filter by **Needs attention**, change a name, URL or Category and unsubscribe. Tap a Feed’s health status for recent checks and retry. The iPad keeps the directory and editor together when space permits.
Choose **New Category** in Add Feed to create and select a Category. The
Category is saved immediately, even if you cancel the subscription.

**Categories** supports creating, renaming, reordering and deleting Categories.
Select Feeds to move them together. The server moves each Feed individually.
An interrupted move reports progress. Deleting a Category deletes its Feeds
and their Articles after confirmation.

**Smart Folders** edits the account’s saved expressions. Filter by Category,
read or saved status, publication period and additional query terms. Select the
sort, Event grouping and limit. Preview up to 20 results and open the saved
folder from the Library to read subsequent pages. Category scope requires
the matching server and web editor update. A saved `category:42` token tracks
the Category by ID even if it is renamed. Deleted Categories match no Feeds.
The server detects conflicting saves from another device.

**Import & Export OPML** lets you review a file (up to 1 MB) or pasted OPML,
exclude subscriptions and check duplicates. Export to Files or the share sheet.
Only share OPML with trusted parties because Feed URLs can contain private tokens.

## Offline & Sync (0.5)

Use **Settings → Sync & Offline** with an updated server (migration 0011).
By default the app keeps up to 500 recent Articles from the last 14 days
plus up to 1,000 Saved Articles. Saved Articles take priority within the
512 MB default budget for Article payloads and images. Database overhead is
separate. Adjust the limits and tap **Sync Now** to apply them immediately.
Wi-Fi downloads only also allows Ethernet and does not block small state updates.

**Downloads** in the Library switches to local reading until **Reconnect**.
If the network fails, an existing local Library also works automatically.
Offline counts, searches and bulk actions cover individual downloaded Articles,
newest first. Recommended, Event grouping and Smart Folders need the server.
Thumbnails and Feed icons can be cached. External links and embedded web
resources are not mirrored. The older read-only snapshot of 20 Saved Articles
remains available under **Sync details → Saved snapshot**.

Each server and account has its own SwiftData store. A saved overview and
first page can appear before the network responds. On sync the app compares
IDs and versions from the bounded offline manifest, removes missing entries
and fetches changed bodies in batches of 20. Automatic sync is throttled for
five minutes when online with no pending changes. Background refresh requests
a slot at least 30 minutes ahead. iOS determines if and when it runs.

Read, unread, save and unsave changes persist locally and replay in order with
stable action IDs. A retry uses the server's current state for acknowledged
actions. Unavailable Articles are removed and counted in Sync details. Reader
position uses a fraction of scrollable height, with the newest timestamp winning.
Explicit sign-out removes local downloads and prompts before discarding pending changes.

## Simulator test

From this directory, run `node fixture.mjs` and use Product → Test in Xcode
with an iPhone or iPad simulator. Stop the fixture with Control-C afterward.
The test uses a loopback server and exercises local login, Category and Feed
counts, Keychain restoration, All Feeds, Unread, Saved, pagination, HTML
rendering, read and save actions, and sign-out. To browse the same sample
manually, connect to `http://127.0.0.1:18761` with username `reader` and
password `fixture`.


The UI test also has two opt-in walkthroughs for the existing isolated
loopback test account on port 18762. Set the test runner environment
`RSS_TEST_DATABASE=1` for the Reader walkthrough, which toggles and restores
read and Saved state on the test Article. Add `RSS_LIST_TEST=1` for the
Library, search and settings walkthrough. These expect the isolated
Science and Observatory dataset. Use disposable simulator profiles for
the walkthroughs. They change local preferences and the offline copy.
The walkthroughs attach named screenshots to the Xcode test result.


The additional EverydayTests walkthrough is opt-in. Set RSS_DAILY_TEST=1
only with a disposable loopback backend on port 18762. It uses separate
dailyphone and dailypad users with the simulator fixture password. Each
needs an expanded Observatory Feed with unread “Earth’s thin blue atmosphere”
and “A field guide to the winter sky” at the top, a read “Why the northern
lights change colour”, and enough additional unread Articles to scroll.
Use more than 50 unread Articles to exercise batching. The walkthrough
changes read state, exercises Undo and cancels the delete confirmation.


## Intelligent Reading integration checks

Use disposable irphone and irpad accounts on the isolated loopback backend
on port 18762 with the simulator fixture password and AI enabled. These
checks expect the astronomy test library with more than 40 grouped unread
results and one developing Event headed by “The long shadow of Saturn’s
rings”. Its six Feeds include “Rings in the light of a distant sun” as the
read representative. Enable developing coverage and use zero minimum scores.

From ios/ run the read-only pagination and filter checks before the UI test.

```sh
swiftc RSSMonster/API.swift RSSMonster/IntelligentReading.swift Tests/IntelligentReadingChecks.swift -o /tmp/rssmonster-reading-checks
/tmp/rssmonster-reading-checks
```

To check ranked cursors and local cache isolation with the updated backend,
serve those disposable accounts on port 18765. Run the following in ios/
and set RSS_TEST_PORT=18765 for the UI tests.

```sh
swiftc -O RSSMonster/API.swift RSSMonster/IntelligentReading.swift RSSMonster/FirstPage.swift Tests/FirstPageChecks.swift -o /tmp/rssmonster-preview-checks
/tmp/rssmonster-preview-checks
```

Set RSS_INTELLIGENT_TEST=1 in the UI test runner and run IntelligentTests
on each simulator. The test changes local preferences, marks the Event
read, performs Undo, and attaches screenshots to the Xcode test result.


## Device Hub reader journeys

For 0.6, use the disposable setup below and run
`bash Tests/run-reader-journeys.sh --discovery`. Override the local API port
with `RSS_TEST_PORT` when needed. The two new test accounts use sample
astronomy Articles, Events, summaries, scores and interest evidence. The
test exercises the local API without running model inference. For pictures
serve the PIA JPEGs named in `Tests/discoveryLibrary.mjs` on 127.0.0.1
port 18763. The runner captures both devices, verifies database changes,
then exercises unmuting and Tag removal against the same accounts.

Run `bash Tests/run-reader-journeys.sh --scroll-undo` with the same disposable setup
to check two consecutive scroll passes and a single Undo on both devices. The UI
test checks the cumulative notice and the restored Library total. The fixture
then verifies all 206 Articles are unread in PostgreSQL for each account.

With the disposable setup below, run `bash Tests/run-reader-journeys.sh --offline`
to check local read and bookmark actions, relaunch, search, Saved and reconciliation
on both devices. The script verifies all four action receipts per account, including unsave and mark unread, in PostgreSQL.
It selects offline mode in the UI. To also simulate an outage, pause the disposable
API after both Ready attachments and restore it after both LocalSearch attachments.
Use `RSS_TEST_PORT` to override the default loopback port 18762.

For the CI smoke test, run `bash Tests/run-simulator-ci.sh iPhone` and then
`bash Tests/run-simulator-ci.sh iPad` from ios/ on a Mac with Xcode, installed
simulators and Node.js 22. Each run creates and removes its own simulator,
uses the local fixture on port 18761 and prints the path to the Xcode results.
The database-backed journeys below exercise additional failure and recovery paths.

The native scenarios adapt the [browser suite](../docs/prompt/end-to-end-testing.md),
[iOS PWA suite](../docs/prompt/ios-pwa-end-to-end-testing.md) and
[settings suite](../docs/prompt/settings-end-to-end-testing.md). Run from ios/
on a Mac with two disposable simulators. Both must be available to Xcode.

Use an isolated PostgreSQL 18 database named rssmonstertest with the server's
test schema and dependencies already installed. Use the same environment as
the test API, including NODE_ENV=test, DB_DATABASE, DB_DIALECT, DB_HOSTNAME
(localhost or 127.0.0.1), DB_PORT, DB_USERNAME and DB_PASSWORD. The API must
be listening on 127.0.0.1 port 18762 with local sign-in and AI features
enabled. Keep background crawls and database resets stopped for this run.
Feed discovery needs outbound access to the Docker and NASA feeds.

```sh
xcrun simctl list devices available
export PHONE_UDID='your disposable iPhone simulator UDID'
export PAD_UDID='your disposable iPad simulator UDID'
bash Tests/run-reader-journeys.sh
```

The runner creates four new users per run with the local fixture password.
It leaves them in the disposable database for inspection. It prints a run ID
and output directory containing logs, Xcode result bundles and screenshots.
Use `node Tests/readerLibrary.mjs RUN_ID verify` with that ID to repeat the
database checks. Avoid pointing the test API at an account library you use.

| Journey | What to check |
| --- | --- |
| Connect | Confirm the configured /api URL and isolated username, enter the password, reconnect after termination and sign out. |
| Subscribe | Create Technology and Space in Add Feed. Subscribe to Docker and NASA. Check that the duplicate is rejected and the correct Category owns each Feed after relaunch. |
| Reading | Save and read an Article. Find it again under Saved and search. Check Unread excludes it, then check an empty search and an author query. |
| Offline copy | Download Saved, open the cached Article, then relaunch, unsave it and explicitly mark it unread. This checks local rendering with the server running. |
| Scroll | With scroll marking off, swipe in one Feed and check counts. Enable it and swipe forward through the Category, cross page boundaries and reverse. Inspect the other Feed. |
| Database | Check a consecutive range of reads, the explicitly protected first Article, the final unread Article, the control Feed and removal of the bookmark. |

The opt-in EverydayTests and IntelligentTests above cover bulk actions,
Undo, Reader position, Event grouping and ranked lists on separate libraries.
The simulator journeys do not test physical-device background delivery,
live APNs delivery, publisher crawl endurance or service workers.

For a live publisher pass use `RSS_CRAWL_TEST_FEEDS=1 bash Tests/run-reader-journeys.sh`.
After verification, the runner requests one scoped NASA crawl per subscription
account through the local API. It checks the signed-in account UUID and Feed
URL first. The additional UI pass opens an actual publisher Article, marks
it read, saves it, finds it in Saved and restores both flags. This run depends
on NASA providing at least one eligible item. The deterministic long list
and control Feed are in separate accounts.


### Management journeys

Use a test-only API from this checkout on `127.0.0.1:18764` backed by the same
loopback PostgreSQL 18 `rssmonstertest` database as the fixture scripts.
With both simulator UDIDs and the isolated DB variables configured as above,
run `bash Tests/run-reader-journeys.sh --management`. This creates new users
and captures iPhone and iPad flows. It uses the simulator clipboard for an
OPML fixture, checks two publisher URLs during preview, and exercises a single
test Feed refresh. The illustrative thumbnails are optional and use a local
image server on port 18763. The test verifies persisted Feed moves and
subscriptions, then uses a separate account to check Category ordering,
Smart Folder revision conflicts, duplicate detection, refresh and deletion.
