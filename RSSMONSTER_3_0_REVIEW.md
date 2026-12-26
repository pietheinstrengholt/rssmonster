# RSSMonster 3.0 release review

## Verdict

**NOT GOOD TO GO** for release. Local validation passed on native Linux amd64 and emulated Linux arm64. Physical mobile and end-to-end push checks remain open.

Reviewed 2026-12-26 on `rssmonster-3.0` through `7212e61e7cb1e81d2d542316e0f62246690808c2`. The client tests and image builds used the verified Git tree `366d805476c852fc94a8225f05f836492457a989`. No image was published or deployed.

## Scope of the 3.0.0 candidate

The [3.0.0 release notes](RELEASE_NOTES_v3.0.0.md) cover the client architecture
work as well as the PostgreSQL and PWA changes. The release branch inherits all
14 commits from GitHub main at `877b1399` through local main at `f87f29be`.
That range includes reading session isolation, collection and observation
handling, count reconciliation, startup improvements and the client audit.
The [2.4 benchmark](client/tests/browser/2.4-baseline.md) records the database
used for comparison. Its client changes ship with 3.0.0.

The candidate also includes the subsequent cursor precision, exposure batching,
cross-tab synchronization and limited Smart Folder fixes. The image digests
below apply only to the earlier reviewed tree. Rebuild and rehearse the final
candidate before promotion.

## Blocking

- **Physical devices.** No Android or Apple device was available. Complete the [PWA checklist](client/PWA_TESTING.md#phase-7-follow-up) on Android Chrome and iOS/iPadOS Safari in installed and browser modes. Record OS and browser versions, offline cold launch, queued changes across restart, foreground reconnect, storage pressure, tablet layout, keyboard, touch and both themes.
- **Push delivery.** Exercise real subscription, delivery and notification taps on the devices, including revocation, account switch and logout. Chromium automation supplied a push event locally and used an isolated notification service. It did not contact a push provider.

No confirmed data loss, cross-account exposure or installation failure surfaced in the tested paths.

## Should fix

Chromium aborted an offline download with a blank `QuotaExceededError` message. The previous snapshot survived, but Settings displayed no error. Commit `7212e61e` adds actionable feedback and a retry regression test. No local correctness finding remains unresolved.

This pass replaced MySQL in the dev container and reading benchmark, removed obsolete Travis and MySQL guidance, corrected deleted migration references and reconciled push, setup and restore instructions. Three repository links that failed on the rendered site now point to GitHub.

## Acceptable trade-offs

- A new PostgreSQL 18 database is required. Restore from the matching 3.0 revision preserves account UUIDs. Recreating usernames cannot reconnect old offline queues.
- The [search measurements](server/services/articleSearch/postgres-performance.md#40000-articles) show warm keyword p95 dropping from 127.7 to 11.2 ms at 40,000 Articles. Article indexes grew from 31.98 to 43.45 MiB. Short terms can still scan.
- Keep bounded exact Reader scoring. The [pgvector comparison](server/services/recommendations/reader-retrieval.md#pgvector-decision) reduced sample p95 but lost a match at 0.64. The prior semantic traces and corpus comparison remain the evidence for that decision. Phase 8 changed no semantic behavior or fixtures.

## Future improvements

Repeat the paired startup timings on handheld devices. The [desktop measurements](client/PWA_TESTING.md#phase-7-follow-up) overlap and do not establish an online speedup.

## Validation

### Ownership and recovery

- [Search](server/services/articleSearch/articleSearch.service.js) requires the account ID and scopes Feed selection, tags and pagination. [Reader candidates](server/services/recommendations/articleRecommendations.js) apply ownership, canonical visibility, model and vector dimensions before the limit.
- [Session validation](server/middleware/users.js) checks the signed account UUID against the database. Push registration and offline replay require that key. The [push client](client/src/services/pushAccount.js) retires previous subscriptions. Server status and removal use the account ID and endpoint hash.
- [Replay](client/src/services/articleSynchronization.js) checks account identity before dispatch and coordinates tabs with a lease. The [server](server/services/articles/syncActions.js) locks the user, scopes receipts and Article updates to that user and commits each action with its receipt. [Settings](client/src/components/settings/SettingsOfflineReading.vue) uses live status and named native controls for retry and discard.
- The [migration runner](server/config/migrateDatabase.js) takes a session lock and rejects unknown history and drift. The [Compose test](scripts/test-compose.sh) verified failure gating, worker restart, volume persistence and independent restore. Reviewed the manual publish and deploy triggers, lockfile changes and tracked paths. Test secrets and generated files stayed outside the patch.

### Local runs

Node 22.23.2, PostgreSQL 18.6, Chromium 159.0.8154.6. Disposable checkouts and Docker projects used separate test data.

| Scope | Result |
| --- | --- |
| Server | `bash scripts/test-postgres-candidate.sh --ci` passed with 4,403 ordinary tests. All 10 skipped by ordinary coverage ran separately and passed (9 migration and 1 smoke). Two existing Google Reader TODOs concern null publication dates and re-sanitization. Lint and the vector artifact check passed. |
| Clean install | Ran `npm ci` in all three workspaces on `04e33742`. The full PostgreSQL candidate suite covered four migrations, populated account identity, repeated migration and a test-only fifth migration. The subsequent quota fix changed only a client store and its test. Repeated the clean client install, coverage, lint, builds and browser checks for that fix. |
| Client and inference | 2,718 client and 430 inference tests passed with coverage. Both lints, production build, build budgets and 7 root benchmark tests passed. |
| Browser | All three client browser scripts passed, including offline updates, account isolation, two-tab recovery, viewport clipping and Reader navigation. Article frame p95 was 16.7 ms. Repeated the [installed desktop checks](client/PWA_TESTING.md#phase-7-follow-up) with a fresh Chromium profile. |
| Dev container | Workspace image built. The database ran with a non-superuser owner. Against disposable `rssmonstertest` the real API benchmark traversed 240 Articles each in Expanded/read and Reader/unread and verified counts after reload. |
| Deployment | Built application and inference images. Rehearsed [setup](docs/getting-started.md) with a unique project, private secrets and ephemeral loopback port. API health reported no missing tables. The local AI profile returned HTTP 200 on `/ready` with placeholder OpenAI-compatible endpoints. No model calls or downloads were tested. |
| Documentation | Ruby 3.3 and Jekyll rendered 64 pages. Checked 6,986 local references including fragments with zero failures. Theme Sass deprecation warnings remain. |

### PWA checks on the final client

Used disposable Chromium profiles and controlled API fixtures. The rollout, quota and desktop notification probes were local extensions of the [offline browser script](client/scripts/test-offline-browser.js).

- **Update and interruption.** Served production builds of `332c5d7d` and `7212e61e` at one origin. Twelve precached JS files changed. With two tabs open, reloaded offline, changed read and saved state, reconnected and observed two receipts. Activation waited for the last tab to close. The replacement pruned old chunks and reloaded offline. Repeated with HTTP 503 for one new chunk. The old build remained usable until a successful update retry.
- **Storage.** Set an origin quota before first navigation, then requested a 6.1 MB snapshot with 256 KiB free. A real IndexedDB transaction aborted with an empty `QuotaExceededError` message. Settings displayed the warning, the previous Article opened offline and a retry succeeded after increasing quota and reconnecting.
- **Interaction.** Verified Article body, menu and keyboard dismissal at 390, 820 and 1100 CSS pixels in light and dark modes. Used touch at the smaller widths and keyboard activation at desktop width. The installed desktop app opened offline, retained a change across reload and replayed it once.
- **Notification.** Chromium delivered a local DevTools push to the production service worker. An isolated D-Bus service observed the notification and its removal at logout. Dispatching a delayed click with that notification left the browser signed out without Article content.

### Image evidence

The [Compose suite](scripts/test-compose.sh) passed migration gating, restart, persistence and independent restore on both architectures at `04e33742`. Both application images were rebuilt after the quota fix and booted with fresh PostgreSQL volumes. All workers became healthy and both APIs reported zero missing tables. The server, inference, migrations and deployment files are identical across those two commits. Inference readiness passed on both architectures with placeholder providers.

These are local Docker repository digests. ARM64 ran under QEMU. Record registry digests from the [publishing workflow](.github/workflows/docker-publish.yml) and recheck the [matrix](RSSMONSTER_3_0_PLAN.md#validation-matrix) if the release inputs change.

| Image | Platform | Local digest |
| --- | --- | --- |
| Application | amd64 | `sha256:807fc34f31b25b69fcb39f51cb8e22e1efbd1e7f836e1df36c58c41706b48eda` |
| Application | arm64 | `sha256:c4b3fdb21c0fe0a674fd34089aab223e9cc65fc3a1fe3a2db8c0f4c8bd12e2f6` |
| Inference | amd64 | `sha256:ab5262801aa2aa347aacfa7881413d9543522f4def64ecea36f7a495b6692ff5` |
| Inference | arm64 | `sha256:8776b271590226d3f1fc34f3895947abb38c993b7fda692467370073986d3dcd` |

## Final assessment

The implementation matches the PostgreSQL-only and PWA design. Automated coverage is sufficient for the local cleanup. No additional code fix is required by these results. Keep promotion on hold until the device and push checks above are complete. [Phase 9](RSSMONSTER_3_0_PLAN.md#9-release-30) still requires a breaking-change notice, release rehearsal and approval.

**Final verdict: NOT GOOD TO GO**
