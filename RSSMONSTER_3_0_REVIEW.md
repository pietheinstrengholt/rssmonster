# RSSMonster 3.0 release review

## Verdict

**NOT GOOD TO GO** for release. Local validation passed on Linux amd64. The final candidate still needs device coverage and validation tied to its exact commit.

Reviewed 2026-12-26 on `rssmonster-3.0` from `c4fb9e18` through `a5ceb5a5` with the Phase 8 working changes. Application code and the four migrations are unchanged from `a5ceb5a5`. No image was published or deployed.

## Blocking

- **Candidate identity.** This review includes uncommitted changes. Before promotion, run the [validation matrix](RSSMONSTER_3_0_PLAN.md#validation-matrix) on the final SHA and record both architecture results and image digests. The [publishing workflow](.github/workflows/docker-publish.yml) selects amd64 and arm64. Only amd64 ran locally.
- **Device coverage.** The [PWA checklist](client/PWA_TESTING.md#phase-7-follow-up) still lacks physical Android Chrome and iOS/iPadOS Safari results. In installed and browser modes, verify offline cold launch, queued changes across restart, foreground reconnect, storage pressure and notification clicks after logout. Record OS and browser versions, touch and keyboard use, tablet layout and both themes. Rehearse a deployment changing multiple cached chunks with another tab open. The automated test replaces one hashed stylesheet.

No confirmed data loss, cross-account exposure or installation failure surfaced in the tested paths.

## Should fix

None outstanding from the local checks. This pass replaced MySQL in the dev container and reading benchmark, removed obsolete Travis and MySQL guidance, corrected deleted migration references and reconciled push, setup and restore instructions. Three repository links that failed on the rendered site now point to GitHub.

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
| Clean install | `npm ci` succeeded for server, client and inference. Full server coverage used existing dependencies in a clean clone. The installed dependency lock matched the clean install byte for byte. Repeated the candidate script without coverage and server lint on the fresh install. Four migrations applied with zero pending, populated account IDs survived reruns and a test-only fifth migration succeeded. |
| Client and inference | 2,717 client and 430 inference tests passed with coverage. Both lints, production build, build budgets and 7 root benchmark tests passed. |
| Browser | All three client browser scripts passed, including offline updates, account isolation, two-tab recovery, viewport clipping and Reader navigation. Article frame p95 was 16.7 ms. The [installed desktop checks](client/PWA_TESTING.md#phase-7-follow-up) are prior Phase 7 evidence. |
| Dev container | Workspace image built. The database ran with a non-superuser owner. Against disposable `rssmonstertest` the real API benchmark traversed 240 Articles each in Expanded/read and Reader/unread and verified counts after reload. |
| Deployment | Built application and inference images. Rehearsed [setup](docs/getting-started.md) with a unique project, private secrets and ephemeral loopback port. API health reported no missing tables. The local AI profile returned HTTP 200 on `/ready` with placeholder OpenAI-compatible endpoints. No model calls or downloads were tested. |
| Documentation | Ruby 3.3 and Jekyll rendered 64 pages. Checked 6,986 local references including fragments with zero failures. Theme Sass deprecation warnings remain. |

## Final assessment

The implementation matches the PostgreSQL-only and PWA design. Automated coverage is sufficient for the local cleanup. No additional code fix is required by these results. Keep promotion on hold until the candidate and device checks above are complete. [Phase 9](RSSMONSTER_3_0_PLAN.md#9-release-30) still requires a breaking-change notice, release rehearsal and approval.

**Final verdict: NOT GOOD TO GO**
