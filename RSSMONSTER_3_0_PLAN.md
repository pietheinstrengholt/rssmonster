# RSSMonster 3.0 release checklist

Review the [release notes](RELEASE_NOTES_v3.0.0.md) and complete the checks
below before promotion. Block release on data loss, isolation failures,
broken fresh installs or unexplained correctness regressions.

## Device and notification checks

- Complete the [PWA checklist](client/PWA_TESTING.md) in both browser and
  installed modes on physical Android Chrome and iOS/iPadOS Safari devices.
  Check offline cold launch, queued changes across restart, foreground
  reconnect, storage pressure, tablet layout, keyboard, touch and both themes.
- Verify real push subscription, delivery and notification taps. Check
  revocation, account switching and logout.

## Release steps

- Publish a breaking-change notice before promotion. Explain server requirements, Electron retirement, OPML limitations, old image pinning, backups and the absence of an in-place upgrade. Recommend a new origin for side-by-side testing.
- Produce a versioned candidate from the reviewed revision. Rehearse installation, OPML import, crawl, search, offline reconnect, notifications, optional inference and restore using the candidate images.
- After release approval, tag 3.0.0, promote the tested image digests, publish release notes and verify the documented download and install paths. Make changing latest and deploying production explicit decisions.
- Monitor startup, migration errors, worker backlog, search latency and synchronization failures. On a release blocker, stop promotion and preserve the 3.0 database. Restore service from the previous isolated installation and its matching data if needed. Changes made in 3.0 cannot be replayed into 2.x automatically.

## Validation matrix

Use the repository scripts from the listed directories. Follow the [CI workflow](.github/workflows/ci.yml) and workspace instructions for affected code. Never run resets or seeds against development or production.

| Scope | Checks |
|---|---|
| Server | Run focused Vitest tests first, then `bash scripts/test-postgres-candidate.sh --ci` from the root for isolated PostgreSQL installation, smoke tests and server coverage. Run `npm run lint` and `npm run check:vector-artifacts` from server. |
| Client | `npm run test:coverage`, `npm run lint`, `npm run build` and `npm run verify:build`. Run `npm run test:offline-browser`, `npm run test:reading-browser` and `npm run test:article-browser` with their browser prerequisites. |
| Inference | From inference run `npm run lint` and `npm run test:coverage`. Verify image build and optional service startup. |
| Deployment | Validate Compose configurations, build and boot images, check readiness, restart, backup and restore. Verify a failed migration prevents worker startup. |
| Final review | Inspect git diff and git status. Check staged paths, lockfiles, generated files and secrets. Retain test evidence outside production artifacts. |

### Semantic comparison protocol

Follow [service invariants](server/services/AGENTS.md) and the [required workflow](server/tests/semantic/README.md#required-beforeafter-workflow-for-semantic-changes) for every semantic change, including configuration, embeddings, fixtures and runner changes. Run `npm run test:semantic-trace` from server before implementation and after the final change. Preserve both logs, exit codes, batch reports and input fingerprints separately before the runner overwrites them.

Hold corpus, dates, feedback, model and vectors constant. Compare initial and final metrics, memberships, candidate decisions, held-out results, failures and runtime. Explain deltas and unavailable baselines. Never weaken thresholds. Keep generated vectors and reports local and ignored. Keep model-backed evaluation out of CI and retain ordinary service tests in CI.
