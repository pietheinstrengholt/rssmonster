# RSSMonster 3.0 iOS PWA end-to-end testing prompt

Run an iOS acceptance test of RSSMonster on the Mac mini using Xcode
Simulator, Safari and the installed Home Screen web app. Follow
`AGENTS.md` and `GLOSSARY.md`. Use Safari Web Inspector on macOS to
investigate failures. Use the real application, API and PostgreSQL for
acceptance. Record the exact revision and test profile in your report.

**Default to Release acceptance.** Start with Smoke and continue if the
environment works. If asked for a full baseline, run Release acceptance
followed by Extended endurance. Investigate and report findings with
reproduction steps and proposed fixes. Leave application code untouched.
Do not commit, push or deploy. Do not execute the database reset from
[the general end-to-end prompt](end-to-end-testing.md).

## Choose the scope

| Profile | Estimated hands-on time | Required coverage |
| --- | --- | --- |
| Smoke | 10-15 min | One standard iPhone, install and reopen, authenticate, pass 20 Articles, switch folders, download 100, relaunch offline, change read and saved state, reconnect and verify persistence |
| Release acceptance | 60-90 min plus setup and repeated runs | Phases 1-10 on the primary simulator, Smoke on the other available device/runtime combinations, physical-device checks where available |
| Extended endurance | 2-3 hours additional | Phase 11, including the 5,000-Article checks and a final cold restart |

Time estimates are planning aids. Record incomplete cases explicitly.
Use a standard iPhone such as iPhone 15 on the latest installed stable
runtime as the primary device. Include a small iPhone SE (3rd generation),
a large iPhone 16 Pro Max and an older supported runtime where available.
Record substitutes. Cover portrait, landscape, light and dark appearance.

## Prepare a safe baseline

1. Record the Git SHA, local changes, macOS, Xcode, iOS runtime, device
   model, viewport, display settings, origin, API target and service worker
   version. Use `xcrun simctl list devices available` to identify simulators.
   Confirm the active backend and workers use the intended isolated database.
2. Use a disposable restore of the verified RSSMonster PostgreSQL backup.
   Verify its checksum before restoring. Keep the original dump intact.
   Never overwrite a live database. Confirm the test account owns **Windows 11**
   and **Silksong**. Isolate outgoing email, webhooks and copied push
   subscriptions before starting workers. Use only a dedicated test device
   subscription for delivery tests. Stop before writes if isolation is uncertain.
3. Build the client with `npm run verify:build --prefix client` from the
   repository root. Serve the production assets and real API on a stable
   HTTPS origin trusted by the simulator. Verify the API hostname, manifest,
   icons, service worker scope and control after an online reload. Keep the
   same origin through upgrades. Do not bypass certificate warnings.
4. In macOS Safari enable developer features. Use **Develop** to inspect
   the simulator's Safari page and Home Screen app separately. Record
   console errors, requests, worker state, IndexedDB and Cache Storage.
   Repeat timing runs without the inspector attached. Keep sensitive
   screenshots, traces, URLs, credentials and database extracts private.
5. Record starting preferences, account totals, pending actions, folder
   expressions and limits. Pause unrelated ingestion in the test environment.
   Prepare a repeatable, ordered set of at least 500 eligible unread Articles,
   plus larger sets for stress tests. Include overlapping folders, multiple
   Feeds and Categories, saved and Hot Articles, grouped Events and long
   Articles with images. Use available real data and report shortfalls.
   Reuse identical IDs and initial states for comparisons. Reset only the
   disposable test data between independent cases after queues have drained.
6. Establish normal, delayed (add 220 ms per API request), intermittent
   and disconnected conditions. Record the method and measured latency.
   Scope faults to the test client or proxy. Check that offline requests
   really fail. Distinguish an unreachable API with a working network from
   a fully disconnected app where even the origin cannot be reached.

Optional automation can supplement the run. Label Playwright WebKit,
Chromium, iOS Simulator and physical iPhone results separately. The
[repository Playwright suite](../../client/tests/e2e/README.md) uses
Chromium and its own disposable `rssmonstertest` database. Keep it separate
from the restored acceptance database. Never count an emulated viewport
as an installed iOS PWA test.

## 1. Installation and standalone launch

Open the site in Safari, sign in, share and choose **Add to Home Screen**.
Enable **Open as Web App** if offered. Launch from the icon. Check the
name, icon, standalone presentation, launch colours, safe areas, status
bar and absence of repeated installation prompts. Open a publisher link
and return. Close, reopen, reboot the simulator and repeat. Compare session
and storage behaviour in Safari and the installed app without assuming
they share a session. Test removal and reinstallation only on the disposable
device after verifying pending changes have synchronized.

## 2. Startup and authentication

Measure fresh installation, cold launch after termination, warm resume,
offline cold launch, slow startup, API outage and session expiry. For the
release baseline collect ten samples each for cold, warm and offline
launches on the primary device. Record the first launch separately.
Measure from launch or resume to the first readable Article and first
responsive control. Record shell paint, count readiness, authentication
requests and time to recovery. Check for blank screens, false zero counts,
empty-state flashes, repeated login prompts and request loops. Expire a
test session in foreground, background and offline, then reconnect.

## 3. Reading, rapid scrolling and pagination

Start in **Unread**, all Categories, no Smart Folder, Newest, no Event
grouping, with scroll marking enabled. Inventory the layouts the iPhone
actually exposes. Repeat in each supported continuous layout, including
Expanded, Summarized and Headlines where offered. Record unavailable
desktop modes separately. Follow [Marking Articles Read](../marking-articles-read.md).

| Journey | Target unique Articles | Actions |
| --- | ---: | --- |
| Normal and steady reading | 200 each | Pause on long text and images, then scroll continuously |
| Rapid and momentum scrolling | 500 each | Repeated fast forward swipes, then long inertial passes |
| Reverse and interrupted scrolling | 200 each | Reverse direction, rotate, restore position, background and resume |
| Delayed and offline reading | 200 each | Pass page boundaries during slow requests and in a prepared offline collection |
| Long list | 1,000 | Navigate forward, back and past the previous high point |

For each pass record ordered loaded IDs, viewport boundaries before and
after the gesture, rendered IDs, actual exposure, expected transitions,
queued actions, acknowledgements and final database states. Derive expected
IDs independently from the ordered collection and viewport movement.
Capture a screen recording or trace for ambiguous jumps. If a stage cannot
be observed, identify the gap. A DOM sample alone cannot prove eligibility.

- During ordinary scrolling, check that a visible unread Article becomes
  read after passing above the reading viewport. Leave the final visible
  Article unread until it qualifies or the user explicitly acts.
- During intentional fast forward scrolling, moving from row 10 at the
  top to row 30 should read loaded rows 10-29, even across skipped frames.
  Check that never-displayed rows gain no `firstSeen` or reading time from
  that transition. Use rows without prior exposure for this check.
- Protect explicit unread choices, unloaded pages and matches outside the
  open folder list. Check reverse scrolling, restored positions, image
  reflow, resizing and layout or collection switches for unintended reads.
  Repeat with scroll marking disabled and in Read. Verify no automatic
  reads of unrelated unread Articles. Test grouped Event scope separately.
- Where Reader is available, scroll the list without changing selection.
  Then select 200 distinct unread Articles sequentially. Expect 199 prior
  selections read and the current Article unread, with either scroll setting.
- Compare every page against the expected order, including the last partial
  page. Distinguish virtualized remounts from duplicate IDs. Check for
  missing batches, premature end messages, jumps and pull-to-refresh
  during pending writes. Record residual unread IDs and explain each one.

## 4. Counts, Smart Folders and synchronization

At baseline, after each batch, halfway through a burst, immediately after
the last gesture, at settlement and after reload, compare toolbar, sidebar
or mobile menus, list, peer, API and PostgreSQL. Record exact and formatted
counts for Unread, Read, Saved, Hot, Categories, Feeds and every Smart
Folder. Apply account visibility, filters, grouping and each folder's own
expression and limit. Count overlapping matches independently. Compare
ungrouped Category totals with their Feed sums.

1. Repeat the 200-Article journey globally, in one Category and in a Feed
   with enough data. Verify unrelated scopes remain unchanged.
2. Open **Windows 11** in Unread. Scroll rapidly, pause at halfway, switch
   to **Silksong** during pending writes, return and explicitly mark several
   Articles unread. Background, resume and reload. Reverse folder order.
3. For limit L check L+1, L, L-1, 1 and 0 where attainable. Exactly 50
   matches at limit 50 still displays **50+**. With 88 matches, reading
   the first 50 should leave 38 and offer **Load more unread articles**
   after synchronization. Continue through overflow without duplicates.
4. Trigger one controlled crawl. Verify new arrivals and folder counts in
   both views. Test **Mark selection read** with unloaded matches and
   confirm the intended scope, peer list, Top Tags and counts after replay.
5. Compare two Safari tabs, the installed app and a desktop session.
   Record same-storage broadcasts separately from independent clients
   updating on foreground, polling or refresh. Measure automatic recovery
   before forcing a reload. Capture any count rebound with pending actions,
   accepted writes and actual new arrivals at that instant.

## 5. Offline reading and durable changes

Follow [Web app and notifications](../web-app-and-notifications.md).
In **Settings > Offline reading** prepare 100, 250, 1,000, 2,500 and
5,000 Articles in turn. Record count, duration, storage and failures.
Warm required reading modules online. Interrupt a replacement download
and verify the previous complete collection remains available.

Disconnect, terminate and launch offline. Expect loading or unavailable
indicators until counts resolve. Check downloaded text, metadata and tags.
Read, mark unread, save and unsave. Test an offline bulk read restricted
to downloaded IDs without Event expansion. Verify live-only features
are clearly unavailable. Relaunch and reboot while offline, then reconnect.
Check that changes survive, synchronize once in effect and preserve
independent saved and read state. Verify no offline attention is uploaded.

Interrupt replay before dispatch and after server acceptance but before
the response. Test backend outage, retry, session expiry and account
switching. Verify logout or expiry clears visible private data and downloads
while pending intent stays isolated until the same account returns.
Disabling offline reading should retain downloads. Clearing downloads
should retain queued changes. Test explicit discard only with throwaway
actions and verify confirmation. Never discard real pending changes.

## 6. Backgrounding and lifecycle

Repeat with 20-50 pending reads. Switch apps for 5 s, 30 s, 5 min and
30 min. Lock for 5 min, force-close during an API request and restart the
simulator. Change a different Article on desktop while suspended. Check
selection, scroll position, pending assignments, authentication, updated
counts, duplicate listeners, polling and recovery requests on return.
Record whether iOS resumed or relaunched the app. Include same-field
conflicts separately and compare against documented replay semantics.

## 7. Service worker and upgrades

Use two identifiable production builds A and B on the same isolated
origin. Install A, prepare downloads, queue changes and make B available
while A remains open. Check that A stays usable and B waits. Interrupt
the update, relaunch offline and reconnect. Verify replay, close all
controlled tabs and app windows, reopen online and confirm B activates.
Relaunch B offline. Inspect worker versions, missing chunks, mixed assets,
blank screens and cache growth across repeated updates.

If testing 2.x to 3.0, synchronize with the original installation first.
Verify sign-in, fresh downloads and notification setup. Version 3.0 uses
separate storage and cannot import pending 2.x changes or downloads.

## 8. Push notifications and badges

Use only the authorized test subscription. Verify Safari installation
guidance and that opening Options alone never prompts. In the installed
app use **Options > Notifications**. Exercise grant, deny, restore,
disable, sign-out, account change and reinstall. Trigger a controlled
arrival while foregrounded, backgrounded, locked and closed. Check delivery,
duplicates, tap-to-open or focus, badge updates after reading and clearing
at zero, and absence of previous-account notifications after logout.
Record server acceptance separately from device delivery. Require a real
iPhone for final delivery and badge sign-off.

## 9. Mobile UX and accessibility

Exercise authentication, navigation, Feed and Category management, Smart
Folders, search, Article details, Assistant, dialogs and settings. Rotate
with the keyboard open. Check safe areas, home indicator, focus return,
input zoom, keyboard dismissal, scrolling inside sheets, overscroll,
back gestures, pull-to-refresh, text selection and long presses. Repeat
with large text, reduced motion, increased contrast, dark mode and VoiceOver
where available. Check accessible names and that controls remain reachable.

## 10. Performance and resource use

Use these proposed local targets as investigation thresholds. Record
sample size, median, p95 and worst value where meaningful. Identify the
device, build, network profile, warm-up, tools and measurement overhead.
Compare like-for-like runs. Keep simulator and hardware timings separate.

| Measurement | Proposed target |
| --- | ---: |
| Cold launch to readable Article | <= 2 s |
| Warm resume to usable interface | <= 750 ms |
| Offline launch to downloaded Article | <= 1 s |
| First Article interaction to visible response | <= 100 ms |
| Smart Folder switch to usable results on local network | <= 500 ms |
| Last read gesture to settled same-storage counts, normal / delayed | <= 2 s / 5 s |
| Missing or duplicate page IDs, lost eligible reads, unintended reads, uncaught errors, unexpected reloads | 0 |

At 20, 100, 500, 1,000, 2,500 and 5,000 traversed Articles, as available,
record mounted rows, total DOM nodes, observable memory, long frames,
request counts and bytes, queue depth, retries and storage. Repeat a fixed
back-and-forth journey to distinguish bounded caching from retained growth.
Compare exit-to-queue, queue-to-send, API time and acknowledgement-to-peer
display where measurable. Report unavailable measurements explicitly.

## 11. Extended endurance

For two hours cycle rapid and normal reading, folder switches, search,
refresh, offline downloads, backgrounding, disconnection, reconnection
and controlled arrivals. Reach 5,000 Articles where possible. Every ten
minutes record resource checkpoints, errors, pending actions and database
agreement. Finish with a cold restart and a fresh count reconciliation.

## Report, cleanup and release decision

Preserve redacted evidence before retries. For each issue include severity,
device and build, minimal steps, expected and observed IDs or totals,
frequency, timing, relevant code paths, suspected cause, confidence,
proposed fix and regression test. Separate confirmed defects, simulator
limitations, infrastructure failures and unanswered questions.

| Scenario | Device / runtime / surface | Network | Expected | Observed | Result | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | Pass / Fail / Blocked / Not run | |

| Checkpoint / scope | Eligible IDs | Queued / acknowledged | UI / peer | API / SQL | Unexplained IDs | Settlement |
| --- | ---: | --- | --- | --- | --- | --- |
| | | | | | | |

| Metric | Samples | Median | p95 | Worst | Target | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| | | | | | | |

Restore network conditions, test preferences and controlled schedules.
Disable test subscriptions. Verify queue status and document remaining
changes. Keep the backup intact. Stop only processes started for this run.

Give separate **simulator** and **physical iPhone** verdicts. Phases 1-8
are P1 release checks. Treat UX, performance and endurance findings as P2
unless their impact warrants escalation. Require no lost or unintended
writes, unexplained count discrepancies, privacy leaks, broken upgrades,
persistent blank screens or unbounded resource growth. Confirm real touch
momentum, background suspension, memory pressure, offline recovery, Web
Push and badges on hardware. If required evidence is missing, report
**Incomplete** and list the smallest remaining checks. End with a release
recommendation and the three highest-impact findings, if any.
