# PWA and notification testing

Service workers are disabled during ordinary `npm run dev` sessions. Use a
production build and preview server when testing install, offline, update, or
notification behavior.

## Production and development servers

Run the production workflow:

```bash
npm run build
npm run preview -- --port 4173
```

Open `http://localhost:4173` in a clean Chrome profile. A normal clean profile
is required for the installability check because Chrome reports applications
opened in an Incognito context as non-installable.

To compare ordinary development behavior without a port conflict, run this in
a second terminal:

```bash
npm run dev -- --port 8081
```

At `http://localhost:8081`, Application > Service Workers must show no
registration. Production and development use different origins, so registrations
cannot be confused.

## Install and offline behavior

1. Open Application > Service Workers at the production origin.
2. Confirm there is exactly one registration, its active worker is `sw.js`, and
   the page is controlled.
3. Open Application > Manifest and confirm Chrome reports no installability
   errors.
4. Load the application once while online.
5. Enable Offline in the Network panel and reload.
6. Confirm the cached RSSMonster application shell still opens. Backend requests
   can fail while offline; those network errors are expected.
7. Repeat the offline reload at desktop and mobile widths. Confirm the sidebar,
   applicable toolbar, mobile menu overlay, and saved reader mode have no missing
   static chunk failures.
8. Disable Offline and retry or reload. Confirm normal application content
   recovers and no new service-worker registration is created.

Settings, management screens, dialogs, the assistant, and sidebar drag-and-drop
are intentionally excluded from first-visit offline coverage. Open an optional
feature online once to place its content-hashed JavaScript and CSS in the bounded
`rssmonster-optional-hashed-assets-v1` runtime cache; subsequent visits can reuse
those responses. API, authentication, article-data, and settings-data requests
remain network-only under this static-asset policy.

The following console expressions provide concise evidence:

```js
await navigator.serviceWorker.getRegistrations()
navigator.serviceWorker.controller?.scriptURL
await caches.keys()
```

## Application updates

The first worker claims open pages. Updates wait for existing tabs to close.
Deferred registration does not force a reload or present a refresh prompt.
After `npm run verify:build`, run `OFFLINE_WORKER_UPDATE=1 OFFLINE_BENCHMARK=1 npm run test:offline-browser`
with the [browser test prerequisites](src/store/README.md#offline-reading-and-synchronization).
This serves a revised stylesheet, HTML and worker manifest from memory. It
checks that the first stylesheet remains active through offline reading and
replay, waits for activation and removal of the old stylesheet after all
windows close, then checks the new style and sign-in image offline.

1. Keep the production page open after the first build.
2. Make a temporary, identifiable change to a precached asset and run
   `npm run build` again. Vite preview serves the updated `dist` directory
   without needing a second registration mechanism.
3. Return to the open application. Reload, navigate, or use the Service Workers
   **Update** action to cause the browser to check for the new worker.
4. Confirm the new worker is waiting and the open tab keeps its controller
   and reading position. Close all controlled tabs and installed windows.
   Reopen RSSMonster and verify one registration with the new worker active.
5. Confirm the changed asset is present in the current Workbox precache.
6. In Application > Cache Storage, confirm old Workbox precache names and
   entries that are not part of the current manifest have been removed.
7. Revert the temporary asset change and create the final production build.

## Notification permission

The server must provide `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and
`VAPID_SUBJECT`. The subject must be a `mailto:` address or an HTTPS URL. Apply
the `push_subscriptions` migration before testing subscriptions. The production
service worker imports `push-sw.js`, which displays background pushes and opens
RSSMonster when a notification is selected.

On iOS/iPadOS, first open RSSMonster in an ordinary browser tab and confirm the
Options sheet says **Home Screen app required** and explains how to add it to
the Home Screen. Then add and launch the app from the Home Screen before
continuing with the permission checks below.

Use a mobile viewport so the Options sheet is available.

1. Reset notification permission for the preview origin to the browser default.
2. Load RSSMonster and confirm no permission prompt appears during startup.
3. Open Options. The button must read **Enable notifications**.
4. Press the button, grant permission, and confirm it changes to
   **Disable notifications**.
5. Deny permission in browser settings, reopen Options, and confirm it reads
   **Notifications blocked in browser**.
6. Reset permission to the default state, reopen Options, and confirm it again
   reads **Enable notifications**.
7. The unsupported state cannot be produced in ordinary Chrome. Cover it with a
   browser capability simulation or the focused component test and confirm the
   button reads **Notifications unavailable**.
8. With permission granted, close the app, trigger a crawl that persists new
   articles, and confirm the operating-system notification is displayed.
9. Select the notification and confirm the installed app opens or its existing
   window receives focus.
10. Reopen Options, press **Disable notifications**, and confirm a later crawl
    does not deliver another notification to that browser.

## Phase 7 browser comparison

On 2026-12-26, headless Chromium 159.0.8154.6 in Linux ran the production preview with disposable profiles and intercepted API responses. The comparison used the same measurement hooks on `8a0e7911` and the Phase 7 build. The first five measurements are medians from three fresh contexts per build. The browser used the same one-Article fixture and two queued assignments. Recovery includes validation, replay, count reconciliation and snapshot replacement.

| Measurement | Phase 6 | Phase 7 |
| --- | ---: | ---: |
| Navigation to readable Article body | 283 ms | 334 ms |
| Offline reload to readable body | 138 ms | 148 ms |
| Reconnect to refreshed snapshot | 160 ms | 182 ms |
| Snapshot response, uncompressed JSON | 501 B | 501 B |
| Browser origin storage estimate | 2,687,807 B | 2,689,391 B |
| Expanded scroll frame p95 | 16.8 ms | 16.7 ms |
| Reader click to selected frame p95 | 34.3 ms | 22.5 ms |
| Workbox precache, 33 entries | 1,315.05 KiB | 1,315.77 KiB |

Run `OFFLINE_BENCHMARK=1 npm run test:article-browser` for the 247-Article scroll and navigation run, `npm run test:article-browser -- --mobile-refresh` for mobile refresh and `npm run test:reading-browser` for Reader visibility. Use the same browser prerequisites as the offline test. Both builds reported 247 selected frames. The database benchmark checks that writes stay bounded at 1,000 and 5,000 Articles. The production bundle and precache checks passed.

Startup and recovery medians increased in this sample. Online startup ranged from 264–347 ms before and 275–368 ms after. Server tests shared the host in this first run.

After both suites finished, a second run alternated the preview builds in five pairs of fresh browser contexts using the same offline fixture through recovery. Median online startup went from 237 to 270 ms, offline startup from 137 to 151 ms and recovery from 141 to 154 ms. All three ranges overlapped. Recheck these increases on representative devices before release.

The offline fixture exercises 1100×800 desktop, 820×1024 tablet and 390×844 mobile viewports, keyboard dismissal, touch input and light and dark settings. It checks expiry, a replacement account with reused IDs, the old tab clearing its content, and resumption by the original account only. It also simulates a backend outage while the browser remains online. A visibility event must restore the live collection with no pending edits or browser reconnect event.

### Phase 7 follow-up

Five additional pairs alternated `332c5d7d` and the follow-up build in fresh Chromium contexts on the same host after coverage finished. The fixture used the same two queued changes and a 501-byte Article page. The startup path now reads the session epoch with the queue and profile, and skips initial replay when no work remains.

| Median | `332c5d7d` | Follow-up |
| --- | ---: | ---: |
| Navigation to readable body | 233 ms | 245 ms |
| Offline reload to body | 158 ms | 138 ms |
| Reconnect to refreshed snapshot | 167 ms | 154 ms |
| Origin storage estimate | 2,689,391 B | 2,710,538 B |

All timing ranges overlapped. These runs do not establish an online speedup. The shell now includes both WebP sizes used by the sign-in and reading UI. The precache is 35 entries and 1,338.31 KiB, within the original limits.

Desktop Chrome 159.0.8154.6 on Linux ran in a virtual display with temporary profiles and intercepted API responses. The manifest reported no installability errors. To repeat the installed-window check, prepare a download online, install the app, select standalone window mode and close the original tab. Disconnect, launch `/?source=pwa` from the installed app and confirm standalone display mode, offline status and the downloaded body. Mark the Article as read, wait until the menu offers **Mark as unread**, reload offline and check again. Reconnect and verify one receipt.

Three consecutive fresh profiles passed that sequence. An earlier installed launch timed out waiting for the body and another probe reloaded before checking the saved state. The initial timeout was not reproduced in the final runs. Offline Chrome also requested uncached 16 px and 32 px favicons. The shell and Article body remained usable.

Still open for candidate review are physical Android Chrome and iOS/iPadOS Safari, storage pressure on devices, actual notification delivery and clicks after logout, and a real deployment replacing multiple chunks. The automated update test changes a hashed stylesheet on a local preview.

## Historical pre-3.0 browser record

Validated on 2026-07-30 with installed Chrome in clean persistent and isolated
browser contexts. The real production preview assets and service worker were
used. API responses were locally intercepted only to enter the authenticated
AppShell and exercise its Options UI; no production PWA responses were mocked.

- Production registered exactly one activated `sw.js`, and it controlled the
  page.
- Development registered no worker and created no cache.
- A clean persistent profile reported no manifest or installability errors.
- The production shell reloaded offline and recovered after returning online.
- Two subsequent builds each produced one `controllerchange`; the new worker
  activated with no waiting worker or refresh prompt.
- A deliberately outdated Workbox precache was removed during activation.
- Startup notification request count remained zero while permission was
  `default`.
- Clicking **Enable notifications** changed the request count from zero to one.
- Default, granted, denied, and simulated-unsupported labels matched the states
  documented above.
- No unexpected browser console errors occurred online. Offline mode produced
  only expected `ERR_INTERNET_DISCONNECTED` resource errors.

This record is automated real-browser evidence. The checklist sections above
remain the manual DevTools procedure for release testing, including the final
operating-system notification delivery check that requires a working backend.
