# Authenticated reading regressions

Run these Playwright tests against a **disposable PostgreSQL 18 database named
`rssmonstertest`**. Each case creates a new account with its own Articles,
Categories, Feeds and Smart Folders. The runner leaves those rows in the test
database for diagnosis. Discard the isolated instance after testing. Never
run a resetting suite against the same database while these tests run.

## Run

Use the repository's Node and npm versions and installed client and server
dependencies. As in the [browser tests](../browser/README.md), use an existing
Playwright installation and Chromium. If necessary set `PLAYWRIGHT_MODULE`
to the installed module's ESM file URL and `READING_BROWSER_EXECUTABLE` to
the browser executable. Node's test runner runs the cases sequentially.

From the repository root, export `DB_PORT`, `DB_USERNAME` and `DB_PASSWORD`
for the isolated database owner through your local environment. Verify that
the port belongs to the disposable instance before applying migrations.

```sh
export NODE_ENV=test DB_DIALECT=postgres DB_HOSTNAME=127.0.0.1 DB_DATABASE=rssmonstertest
npm run db --prefix server
cd client
VITE_APP_HOSTNAME='' npm run build
npm run test:e2e
```

The empty hostname keeps the built client on the temporary server's origin.
Rebuild after client changes. No running application or development login is
needed. The runner rejects other database names, hosts and major versions
before inserting fixtures. It uses ephemeral signing secrets, loopback ports,
a fresh browser context and two authenticated tabs per case. Only offline
and notification tests enable the service worker. The offline test reloads
online once under worker control to cache optional Article modules before
disconnecting. The test server enables registration for account isolation. Browser requests outside the application origin are blocked.
Inference discovery uses a local capability fixture. No worker, hosted model,
vector generation or semantic evaluation is involved.

For focused runs from `client/` with the same environment and build:

```sh
node --test --test-name-pattern='folder|overflow|Briefing|briefing' tests/e2e/reading.js
node --test --test-name-pattern='bulk|visible|relative|Event scope' tests/e2e/reading.js
E2E_LONG=true node --test --test-name-pattern=traversal tests/e2e/reading.js
```

## Phases and release runs

| Command | Scope |
| --- | --- |
| `npm run test:e2e` | All three standard suites, one file at a time |
| `npm run test:e2e:counts` | Phases 1–4 in [reading.js](reading.js) |
| `npm run test:e2e:journeys` | Phases 5–6 in [journeys.js](journeys.js), including recovery, search, Reader navigation and offline replay |
| `npm run test:e2e:management` | Phase 7 in [management.js](management.js), including account isolation and Settings |
| `npm run test:e2e:performance` | Phase 8 mixed session in [performance.js](performance.js), 30 minutes by default |
| `npm run test:e2e:release` | Isolated release checks with the 200-row matrix followed by the mixed session |

The release command keeps the same database guards. Run the separate
[release investigation](../../../docs/prompt/end-to-end-testing.md) only
with its required authorization. No npm command here accesses the development
account or schedules a crawl.

For a short performance smoke run use `E2E_MINUTES=1 npm run test:e2e:performance`.
For a sustained run set `E2E_MINUTES` to 30–60. Each cycle scrolls, saves,
reads, restores unread, unsaves, changes folders, searches, selects Categories,
foregrounds the peer and switches viewport size without reloading. The test
checks exact counts and a drained queue. Diagnostic JSON reports elapsed time,
cumulative API requests across both tabs, active-page heap bytes, DOM nodes,
rendered rows, cumulative task time and save-to-reconciliation latency.
Compare cycles on the same host and browser. A short run cannot establish
long-term stability.

The arrivals cases insert real Articles for the test account and advance
the browser clock through the overview and Smart Folder polling intervals.
Network recovery tests interrupt real requests. The cursor restart case sends
a different sort on one continuation so PostgreSQL-backed search rejects it
and the client must restart. Service worker replay checks durable pending
intent before and after reload, then checks the exact persisted IDs.

## Count checks

[Session setup](session.js) creates known overlapping populations. The first
two Articles in Event cases belong to different Feeds and Categories but
share an Event. The first is its representative. Recent Hot Articles qualify
for the unread-only Briefing. The two folder-exclusive Articles let the
tests detect accidental changes to unrelated matches.

[Count checks](counts.js) derive expected IDs from the fixture and the
requested action. They check every account Article's read, saved and opened
state in PostgreSQL, the durable pending queue, desktop sidebar badges,
the compact active count where applicable, overview totals, each Category
and Feed, and both Smart Folder count responses. Grouped counts use the
representative while persistence checks include individual siblings.
A ten-second polling deadline bounds asynchronous convergence. The release
prompt measures the separate two-second responsiveness target.

[Reading tests](reading.js) run eight viewport/layout combinations with
Newest / None and Recommended / Events. Standard traversals pass 21 rows
to cross a 20-row page. The long option passes 200 with intermediate checks
every 25. Reader changes selection. Other layouts scroll actual rows.
The rapid-scroll cases use wheel input. Portrait and landscape use Chromium
viewport sizes and do not establish physical-device touch behavior.

## Release coverage

The table maps the [release investigation](../../../docs/prompt/end-to-end-testing.md)
to the suites above. **Automated** means an executable assertion,
**Partially automated** means only the listed paths are exercised,
**Manual release validation** uses the actual account and services, and
**Not implemented** identifies remaining browser automation. Existing fixture
tests are listed separately in the [browser test guide](../browser/README.md).

| Section | Automated or partially automated cases | Remaining coverage |
| --- | --- | --- |
| 1. Crawl, embeddings and Interest Islands | Manual release validation | Real crawls, identity, revisions, jobs, embedding and calibration measurements |
| 2. Search and PostgreSQL performance | Partially automated — search replacement, malformed and empty results, exact phrases, bulk age cutoff and Tag | Query combinations, timing distributions and SQL plans |
| 3. Offline reading and notifications | Partially automated — download, offline reload, read/save replay, peer recovery, denied notification permission | Real push delivery, opt-in and device installation are manual |
| 4. Count integrity and continuous scrolling | Automated — traversal matrix, rapid scroll, disabled scroll, manual unread, last unread, compact counts, hidden zero, delayed peer overview | Manual release validation of real populations, throttling, touch, scroll restoration and performance |
| 5. Windows 11 and Silksong | Automated — folder cases for both pairs, 51/50/49, overlap and switching. Retry and disabled scroll controls. Overflow completes Windows 11 and loads the next snapshot | Mobile folder traversal and exhausting subsequent snapshots are not implemented |
| 6. Daily Briefing | Automated — desktop and mobile selection, independent scroll settings, preference persistence, overview failure, completion and reload | Real story highlights, periods, coverage filters and arrivals during completion |
| 7. Concurrent tabs | Partially automated — lost acknowledgement with UUID and receipt checks, writer closure, peer restore, delayed overview and reload | Simultaneous conflicting edits from disconnected devices and closing every tab are not implemented |
| 8. Bulk-read scope | Automated — Category, Feed switch, Smart Folder, search, Tag, age cutoff, relative Reader actions, visible sidebar and menu actions, empty visible scope, retry | Loading selections and calendar boundary combinations need additional browser coverage |
| 9. Arrivals and pagination | Automated — arrivals, dismissal, new-only marking, initial and continuation retry, cursor restart, stale Category responses | Real crawl during traversal, deletion during pagination |
| 10. Events, Saved and identity | Partially automated — Event scope, hidden siblings, saved and opened state, Tag changes, explicit feedback | Developing waves, revisions and model-backed reranking |
| 11. Layouts and preferences | Partially automated — Reader shortcuts with both scroll settings, theme, logout and second-account login, Category lifecycle, Feed move/disable/delete, OPML preview, Smart Folder conflicts, Action preview/save, Generated Feed output | Live Feed discovery, OPML import writes, Action execution on ingestion and external integrations |
| 12. Sustained use | Automated separately — mixed use, heap, DOM, latency and count drift | Manual review of long-run trends, frame stalls and device-specific behavior |
| 13. Mark all as read | Automated — global bulk includes unloaded matches, pending scroll reads and reload | Final account reconciliation and restoration on the approved development account are manual |

## Sidebar timing

`npm run test:e2e:journeys` includes the [timed sidebar route](../../../docs/prompt/end-to-end-testing.md#timed-sidebar-navigation).
The isolated case starts with Daily briefing and runs all nine clicks once in
Summarized view with Recommended sorting. It emits a JSON diagnostic per click.
`waitMs` measures browser click to the first matching rendered result,
`apiMs` measures the Article request through response completion, and
`loaded` and `total` describe the first page and full selection. Timings are
observations, with no machine-specific pass threshold.

## Chat

With the same isolated database and client build, plus installed inference
dependencies, run `npm run test:e2e:assistant`. This standalone test starts
inference on loopback and uses a deterministic model with the real Agents SDK.
It checks linked results, switching from desktop to phone, pagination and Clear.

For a paid replay of those two prompts using GPT-6 Luna, run
`RSSMONSTER_LIVE_ASSISTANT=1 npm run test:e2e:assistant`. Only this mode reads
the assistant key and base URL from `inference/.env` and sends synthetic test
data to the configured provider. Keep it outside CI.
