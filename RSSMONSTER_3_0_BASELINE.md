# RSSMonster 3.0 · Phase 0 evidence

Recorded 26 December 2026 for the [implementation plan](RSSMONSTER_3_0_PLAN.md). This is a local rehearsal. No remote branch, image, deployment or existing database was changed.

## Source and recovery

The local branch `rssmonster-3.0` starts at `f87f29be9348196c0681f615dbf64cee334262d8` on main. That documentation commit records the [2.4 reading benchmark](client/tests/browser/2.4-baseline.md) at `c4fb9e18`. Preserve the account, authentication, offline, push and Smart Folder fixes in `cd85134a` and the reading preferences and audit work in `c4fb9e18`. Only the implementation plan was untracked at branch creation. Local master and main diverged. Review their differences before merging. Do not reset either branch.

The local baseline had no published `sha-f87f29b` tags when checked. Docker Hub returned the following **separate** 2.4.0 pair for `sha-2973456` and then-current `latest`. Both amd64 revision labels pointed to `29734567b02a7007d73ee2ca04a62c328177d789`. These are reference images, not proof of what any installation is running.

| Image | Manifest digest |
| --- | --- |
| rssmonster/rssmonster | `sha256:c2a303bb2cadc3402904abdef5332cd9698a844f00c4af731a6488140299688c` |
| rssmonster/rssmonster-inference | `sha256:37159da3ba6726d39558b593c323ebb5488598fbb5aa6466b98770c81e08d963` |

1. Before switching, record the actual deployed source, Compose configuration, project name, volume names and image digests. Preserve secrets privately with a verified database backup. Export OPML for the new installation.
2. Rehearse the [2.x restore procedure](docs/backup-restore.md) with the matching 2.x code and database engine on an isolated host. The old Compose files specify fixed container names. A different project name alone is insufficient. Pin the original images using `RSSMONSTER_IMAGE` and, where applicable, `RSSMONSTER_INFERENCE_IMAGE` with repository@digest values.
3. Verify sign-in, subscriptions, Article history and read/save state before routing traffic. Keep 3.0 data separate. For rollback, stop new traffic to 3.0, preserve its data and return to the verified 2.x instance. No downgrade or cross-engine restore is supported.

## Promotion boundary

- Pushes and pull requests targeting master or rssmonster-3.0 run [CI](.github/workflows/ci.yml) subject to its path filters. CI alone cannot publish either application image or run the production deployment in this branch.
- Manually dispatch [Docker Publish](.github/workflows/docker-publish.yml) against either branch with the exact full SHA. [Deploy](.github/workflows/deploy.yml) accepts master only. A mismatched input skips the jobs. Each dispatch reruns CI for the selected revision. Only a successful run unlocks the dependent job. Neither workflow is required to exercise local tests.
- Docker publishes only `candidate-<full SHA>` for the application and inference. No release or latest tag is assigned. Production uses the tested deploy script from a separate checkout. It checks the deployment branch and fetched master SHA before resetting to that exact commit. The production environment remains in place. Configure approvals on GitHub separately if desired.
- The remote default branch still controls its existing automation. Land the safeguards separately before merging application changes to master. Do not create a version tag during development. The 2.x desktop workflow still listens for version tags until Phase 3.
- Reserve a distinct HTTPS origin such as `https://rssmonster-3.example.test` and independent signing, encryption, push and database credentials. Do not point existing clients or workers at the candidate. Phase 0 published no host port. The Phase 1 test harness now uses a random loopback-only port.

## PostgreSQL target

- From the repository root run `bash scripts/test-postgres-candidate.sh`. CI uses the same [Compose file](docker-compose.postgres.yml). Each invocation generates its own password and project name, starts a pinned PostgreSQL 18.6 instance, authenticates over TCP and checks the major and empty public schema, then removes only its project and volume. The smoke check passed on Linux amd64. That Phase 0 check exercised no application schema or driver. [Phase 1](server/migrations/README.md) extends the same script with PostgreSQL migration and model tests.
- Retain Linux amd64 and arm64. Registry inspection with `docker buildx imagetools inspect postgres:18.6` and `docker buildx imagetools inspect pgvector/pgvector:pg18` showed both architectures. Arm64 execution remains unverified. The pgvector tag is a compatibility probe only. Its database patch version differed from the pinned standard image. Select and test a matching extension build in Phase 5.
- Approved Phase 1 driver set for Node 22 and Sequelize 6 is `pg` 8 and `pg-hstore` 2. Check [Sequelize's PostgreSQL requirements](https://sequelize.org/docs/v6/other-topics/dialect-specific-things/), [node-postgres compatibility](https://node-postgres.com/) and [pgvector](https://github.com/pgvector/pgvector). Installation is approved for Phase 1. Pin exact versions in the lockfile then. Keep inference optional.
- Use an application role without cluster administration rights, separate migration privileges and a persistent volume mounted at `/var/lib/postgresql` for the selected image. The disposable smoke test uses the bootstrap role only. Verify authenticated application connections and migrations in Phase 1–2.

## Regression evidence

Use the [recorded fixtures, timing matrix and replay instructions](client/tests/browser/2.4-baseline.md#environment-and-replay) for the browser comparison. These measurements were inherited from 2.4. No live accounts or external publishers are needed.

| Probe | Required comparison |
| --- | --- |
| Search | The first descending ungrouped page of `title:Report unread:true` returns the IDs of Report 0 through 19 in order. Resolve IDs from each fixture, since sequences differ. |
| Synchronization | Read control sends zero assignments. Unread and Mixed finish with zero unread in Expanded and mobile. Reader retains Report 239. Category retains all odd Reports and additionally Report 478 in Reader. Check again after reload. |
| Repeated crawl | Six Feeds with 80, 82 and 82 items each produce 480, 12 and 0 additions. Total and unread remain 492 on the last pass. Preserve IDs and state. The original separate crawl probe was manual. Use the linked integration tests for automated coverage. |
| Claims | Four deliveries yield four distinct claims across two workers with limit three. A live heartbeat prevents reclaim. A worker losing its lease cannot persist a terminal result. |

### Local validation

Use Node 22.23.2 and the workspace commands in [CI](.github/workflows/ci.yml). Run server suites sequentially. For MySQL use a fresh isolated MySQL 8.0 container on loopback with an ephemeral port, the CI fixture credentials and database `rssmonstertest`. Export DB_PORT explicitly. The [test setup](server/tests/setup/database.js) overrides user, password and database. A first attempt with a different password stopped before tests. For SQLite use separate fresh absolute DB_STORAGE paths for seed verification and compatibility tests.

Record migration and seed success separately from test totals. The [MySQL reset helper](server/tests/helpers/resetDb.js) drops test tables and calls Sequelize sync. A passing model-backed suite alone cannot prove a fresh migration produced the intended schema. Phase 2 must run its smoke flows directly against the migrated database before any reset.

| Local check | Result |
| --- | --- |
| Client | 2,710 tests across 195 files passed. Lint and production build passed. Repeated build and coverage with the CI Vite variables. |
| Inference | 430 tests across 41 files passed. Lint passed. |
| Release automation | actionlint passed for CI, Docker Publish and Deploy. Bash syntax, existing Compose configuration and candidate smoke checks passed. Exercised the revision guard in isolation with matching master, stale master and a candidate branch. |
| MySQL 8.0.46 | Migration, seed, vector artifact check and lint passed. `npm run test:ci` passed 4,581 tests in 424 files in 735.24 s. The two existing Google Reader TODOs concern null publication dates and stored HTML serialization. |
| SQLite | Migration and seed smoke passed. On a second fresh database `npm run test:sqlite` passed 703 tests in 116 files with 8 skips in 70.05 s. |

These runs used installed dependencies and disposable test databases. They exclude remote Actions, coverage uploads, publishing, production deployment and a live restore. The model-backed semantic trace must be captured immediately before the first change affecting semantic behavior and repeated afterward. Phase 0 changed no semantic behavior.
