# Reading evidence acceptance tests

The acceptance coverage reuses the production visibility helper, ArticleFeed
navigation handler, read-state API adapter and backend controller.

| Area | Coverage |
| --- | --- |
| Timing | `article-reading-time.test.js`: stationary reading, hidden-tab exclusion, timer expiry at 120 seconds, activity renewal, retry and cleanup |
| Layout/navigation | Same suite: Headlines exposure/opening, Reader switching, Expanded single-article attribution and boundary stability |
| State/settings | Same suite: all three layouts × read/unread × automatic mark-read enabled/disabled |
| Persistence | `article-feed-read-state.test.js` and server `articleInteractionTime.test.js`: independent observation/state requests, bucket boundaries, preserved timestamps, grouped and bulk reads |
| Browser geometry | `scripts/test-reading-browser.js`: real nested clipping and scrolling, stationary time, Reader navigation through the production handler |

Run from `client/`:

```sh
npm test -- --run tests/article-reading-time.test.js tests/article-feed-read-state.test.js
```

Run from `server/`, using the repository's isolated test database configuration:

```sh
npm test -- --run tests/controllers/articleInteractionTime.test.js
```

For the browser check, start `npm run dev -- --host 127.0.0.1 --port 5173` in
one terminal, then run `npm run test:reading-browser` in another. It requires an
existing Playwright installation and Chromium browser; the runner does not install
or download either. If they are outside normal module/browser discovery, set:

- `PLAYWRIGHT_MODULE`: module specifier or file URL to the installed Playwright ESM entry.
- `READING_BROWSER_EXECUTABLE`: path to Chromium, Chrome or Edge.
- `READING_TEST_BASE_URL`: optional Vite URL (default `http://localhost:5173`).

The browser fixture uses actual layout, DOM events and IntersectionObserver, with
Playwright's controllable clock. Persistence is captured locally; it does not
connect to a user account or write article data. It exercises the production
navigation handler in a small fixture, not the full authenticated application.
It is separate from Vitest's jsdom suite and is not silently skipped when a
browser is missing. Headless Edge is the validated browser for this change.

These tests establish measurement and persistence correctness. Whether a bucket
matches a person's perceived engagement still requires a short manual trial.

## Large unread collection benchmark

See the [December 2026 multi-tab measurements](article-benchmark.md) for the real API runs.

With the existing Playwright setup described above, run from `client/`:

```sh
npm run build
npm run test:article-browser
npm run test:article-browser -- --continuous
npm run test:article-browser -- --mobile-refresh
```

The mobile refresh regression leaves two earlier Articles unread among
the first 219 positions, reloads at 390 × 844 and visits all 30 remaining
Articles across a cursor boundary. Only the last visible Article stays
unread. For real API traversals, find the next target by ID in the fresh
unread list and visit the retained prefix in order. Never derive a new
row index by subtracting positions in the original list. Skipped Articles
can be separated by any number of read Articles.

The script starts a Vite preview of the production build and launches an isolated
Chromium profile. It uses `PLAYWRIGHT_MODULE` and `READING_BROWSER_EXECUTABLE`
when set. All API requests use fixtures, including refresh completion and delayed
read acknowledgements. No account or running backend is needed.

The run starts empty, opens the full list after a simulated refresh, and scrolls
through 247 Articles at a target interval of 125 ms. The last page has seven
Articles. A second tab selects the Category to expose its feed. Both tabs check
Unread, Category and capped Smart Folder counts during scrolling, at completion
and after the first tab reloads. The peer also checks the feed. The test verifies
ordered IDs, the exact remaining unread IDs after reload, synchronization batches,
the Hot end message, empty seen requests and browser errors. It requires
observation batches of 1–25 rows and at least 75% fewer observation requests
than one request per Article. It then returns
to Unread and scrolls the last card past the viewport, checking zero counts in
both tabs. Reader revisits the Read collection, first by scrolling the list and
then by selecting each row. The final recommendation must load while rapid
navigation avoids a request for every intermediate row.

The continuous pass advances every 50 ms without waiting for counts to settle.
Every 20 Articles it samples Unread and an overlapping Smart Folder in the
active tab and its peer alongside the fixture count. It reports the largest gap
across those values and the time to recover after scrolling. A gap of four
pages (80 Articles) fails this fixture. Both passes require exact agreement at
the end and after reload.

Compare request totals, elapsed time, DOM size and the 95th percentile frame
interval on the same machine and browser. Timing is diagnostic and has no fixed
pass threshold. For end-to-end testing, separately exercise real crawl, count
and read routes against an isolated database, including multiple tabs, pending
writes during polling and a reload after reaching the final page.

For long-session comparisons, use the same isolated copy of at least 1,000
unread Articles per run. Compare desktop and mobile widths separately. Keep
the fixture, browser, scroll interval, write delay and number of tabs fixed.
Record the visible IDs, remaining unread IDs, count convergence, request totals
by endpoint, frame intervals, DOM elements and sampled JS heap. On mobile,
monitor feed counts in desktop peers while the sidebar is closed. Check compact
counts such as 1K against exact API totals. Record the last visible Articles
before resizing, since scrolling only marks Articles once they pass the top.

## Offline Article writes

With the client dev server running, run the following from `client/` using
the installed Playwright and Chromium. Set `READING_TEST_BASE_URL` if the server
uses a different address.

```sh
READING_TEST_BASE_URL=http://localhost:8080 OFFLINE_BENCHMARK=1 npm run test:offline-browser
```

The two-tab check keeps a writer active, verifies exclusion, reloads its
tab and verifies immediate takeover. An unexpired lease from an older
client must still block takeover.

The optional benchmark uses disposable IndexedDB snapshots of 1,000 and 5,000
synthetic Articles. It measures a changed observation, an unchanged repeat,
and queuing and acknowledging a read action. The table shows median elapsed
milliseconds and total Article writes across three runs per operation, excluding
setup and cleanup. Each change should write one Article and each unchanged
repeat should write none. Only the write counts and resulting state are
asserted because timings vary by machine.

## Long collection rendering

Run against the same production build with one benchmark active at a time.
The arguments after `--scale` are collection size (200, 1000 or 5000), stored
view mode and viewport width.

```sh
npm run test:article-browser -- --scale 5000 expanded 1366
npm run test:article-browser -- --scale 5000 headlines 1366
npm run test:article-browser -- --scale 5000 reader 1366
npm run test:article-browser -- --scale 1000 summarized 390
npm run test:article-browser -- --scale 1000 summaryBullets 390
```

This fixture disables automatic scroll marking, jumps one cursor page at a
time, verifies the final ID and returns to the start in 80 jumps. It reports
sampled document element count, post-GC JS heap in MiB, cumulative browser
task time and p95 backward frame latency in milliseconds. It also grows and
collapses the row above the reading line by inserting a 175 px block. More
than 4,000 elements, a missing page, an anchor shift over 8 px or a page
error fails the run. Check timing separately on an idle host.

Use `data-index` and `data-article-id` to locate mounted rows. The list's
`data-loaded-count` tracks logical rows, including offscreen rows. Keep
the cursor, Reader selection, bulk scopes and Smart Folder limits independent
of the mounted count. Reader excludes related cluster members and temporary
recommendations from its middle pane. Its detail view owns reading evidence.

### Mounted lifecycle regressions

Run `npx vitest run tests/article-feed-lifecycle.test.js` from `client/`.
The suite mounts the real feed, layouts and menus with Pinia. It delays HTTP
responses using `tests/helpers/deferred.js`, switches Smart Folders or
replaces a mounted view and checks the rendered result. A previous page
must never replace the active selection or its unread baseline. An
account-scoped action must still reach a replacement row for the same
Article. Reader recommendations belong to their original selection.

Use these tests for response ordering. Use Chromium for actual row geometry,
scroll restoration and the [virtualizer compatibility checks](../../src/components/articles/README.md#tanstack-virtual-compatibility).

## Article menu overlap

With Vite running, execute `node scripts/test-article-menu-browser.js` from
`client/`. It uses the same Playwright, browser executable and base URL variables
above; alternatively, `ARTICLE_MENU_BROWSER_CDP` connects to an existing browser's
debugging endpoint.

The fixture renders real Article components with local data. It checks that all
menu actions are exposed above neighboring articles in Expanded and Headlines
modes at phone and portrait-tablet sizes, in light and dark themes. It also checks
Headlines read-state selection and Escape dismissal without writing to a user account.

## Unread context row height

With Vite running, execute `node scripts/test-unread-context-browser.js` from
`client/`, using the same `PLAYWRIGHT_MODULE`, `READING_BROWSER_EXECUTABLE` and
`READING_TEST_BASE_URL` overrides described above. The fixture mounts the real
context bar with application styles and checks both themes, search-action
visibility, date visibility and filter alignment around the 1250px viewport breakpoint,
mobile summary visibility at the 767px breakpoint, and narrow content widths.
On mobile, filters align left and the three-dot menu stays on the right.
From 320px upward the bar must remain 54px tall with controls on one row; smaller widths must still avoid horizontal overflow.

The same fixture checks the new-articles banner: the visit-context suffix is
visible from 882px upward and hidden below it, the banner remains 50px tall from
304px upward with compact spacing below 460px, and narrower widths wrap without horizontal overflow.

## Reading-mode contract migration

`reading-modes.html` mounts the real selection store, desktop/mobile selectors,
article list, and Reader layout. Run `node scripts/test-reading-modes-browser.js`
from `client/` with Vite running on its configured port. The script uses
`READING_TEST_BASE_URL`, `PLAYWRIGHT_MODULE`, and `READING_BROWSER_EXECUTABLE` when
an external browser runtime is needed.

The fixture restores canonical `expanded`/`headlines` preferences and verifies
labels, API saves, content rendering, and Headlines expansion at 390, 768, 900, and
1440 pixels in light and dark themes. API responses are intercepted; this is
component/browser contract validation rather than an authenticated deployment test.
The same runner verifies that the complete Briefing label fits above its global
count at 320, 390, and 768 pixels and that its dropdown and Escape dismissal work.
