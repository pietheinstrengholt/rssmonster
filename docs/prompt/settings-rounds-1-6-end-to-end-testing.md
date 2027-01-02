# RSSMonster full settings regression · rounds 1–6

Execute this prompt from the repository root. Read [AGENTS.md](../../AGENTS.md),
[GLOSSARY.md](../../GLOSSARY.md) and the [browser workflow](../../.agents/skills/rssmonster-browser/SKILL.md).
Investigate, reproduce and report. Do not fix, commit, push, deploy, install
dependencies or change an existing installation. Keep fixtures and logs outside the source tree.

**Playwright is mandatory.** Drive every web workflow through the rendered application.
If Playwright cannot run, mark web execution BLOCKED. Unit tests, API requests,
database inspection, screenshots and browser-agent observations cannot replace it.
Use real input, file selection, keyboard, touch emulation and browser lifecycle
events. No injected login tokens, direct mutation requests, database setup of
primary accounts or replay of previously captured sessions. Read-only inspection
may corroborate browser evidence. Run existing fixture-based Playwright suites
in a separate isolated database and count them separately. Swift screens require
supplementary XCUITest on disposable simulators. Never report WebKit as native Safari
or viewport emulation as hardware validation.

## Gate and coverage ledger

1. Record the revision, local differences, runtime, browser builds, timezone,
   screen dimensions, model versions and available services. Snapshot the build.
   Create fresh PostgreSQL 18 instances named rssmonstertest with unique roles
   or unique credentials, loopback ports and disposable storage. Check identities,
   isolation, zero row counts and actual worker connections before app writes.
   Apply required migrations only there. Use the production client, same-origin
   API, real workers, cached inference and ordinary limits. Never reset shared
   state. Do not run competing resets. Stop any branch with uncertain isolation.
2. Keep the publisher, SMTP inbox, webhook receiver and identity provider under
   test control. Restrict any internal-host exception to the exact fixture origin.
   Never send mail, hooks or notifications to real recipients. Preserve all network
   safeguards. Do not print secrets, private URLs, codes, cookies or vectors.
   Use test-generated credentials, private traces, redacted request summaries,
   screenshots, worker timing and a run-owned cleanup manifest.
3. Before execution create cases from every numbered group below. Inventory
   all controls, conditional branches and supported values in the actual build.
   Assign case IDs down to control/value/transition. Record account, scope,
   preconditions, steps, expected state, observed UI and independent effect,
   evidence, timings and status. Expand the matrix when controls appear.
   Distinguish unsupported actions, untested paths and genuine failures.
4. For every mutable setting test initial value, edit/cancel, valid A, reopen,
   reload, independent session, valid B, change back and restore. Test blanks,
   whitespace, Unicode, duplicate, min−1/min/max/max+1 and invalid forms where
   applicable. Test slow responses, repeated submit, 4xx/5xx, interruption,
   retained draft, retry and stale writes. Check keyboard operation, validation,
   persistence, effective behavior, scope and absence of effects on controls.
   Verify deletion, cancellation, recreation and restart where supported.
   Run every individual value and feasible pair, plus the exhaustive combinations
   specified in the linked plan. Record unsupported pairs and why. Never infer
   coverage from successful navigation or saving.
5. Use Chromium first. Bootstrap the disposable administrator with the supported
   server operator command only after verifying isolation. Pipe a fresh secret
   on standard input to `npm run setup:admin --prefix server -- OperatorQA`.
   Public registration creates regular users. Use separate contexts for an administrator, four readers
   with distinct interests and an empty control. Add throwaway users for
   privilege, deletion and cleanup cases. Preserve the last working administrator.
   Create Categories, then shared and unique manual Feeds and OPML subscriptions,
   then Smart Folders, Actions, Official Sources and Scores before publishing the
   main wave. Follow the [20-phase settings plan](settings-end-to-end-testing.md)
   for the complete corpus, volumes and visibility rules. Wait for imports and
   baseline ingestion separately. Maintain a ledger of publisher inputs,
   account/Feed/Article IDs, eligibility, revisions, jobs, recipients and expected
   results. Preserve evidence before retrying or cleaning up.

## Round 1 · Account, authentication, administration

- R1.1 Sign in as the bootstrapped admin. Register normal and disposable accounts. Check
  invalid names, case and whitespace variants, duplicate, mismatched passwords,
  registration disabled and restored, remember-me, wrong password, logout,
  back navigation, cookie expiry, reload and independent tabs. Verify account
  and server-wide settings remain separate.
- R1.2 Change supported sign-in details, test read-only fields, current-password
  requirements, password confirmation, old versus new login and existing sessions.
  Test email add/change/remove, malformed, duplicate, pending verification,
  successful confirmation, expired/reused links and resend cooldown. Verify
  identity-provider linking and conditional controls. Exercise every badge mode.
- R1.3 Inspect Manage Users as each role. Check search, list, pagination, editing,
  email changes, password reset and cancellation. Create through the supported
  path, promote and demote while another session is open. Verify authorization
  after reload, self-protection and deletion cancellation. Delete a disposable
  owner with subscriptions, settings and pending work. Check session revocation,
  ownership cleanup and unchanged peer records.
- R1.4 Exercise every public registration option, environment fallback and
  persistence after server restart. Verify the registration screen in a new
  context and existing user login. Retain a separate recovery session.

## Round 2 · Mail, identity, notifications, Webhooks

- R2.1 Test all SMTP fields, delivery enablement, public URL, implicit and required
  TLS, authentication, masked password retention, replacement and removal,
  sender and reply-to. Check local transport verification, refused connection,
  retry, outbox evidence, correct recipient and no leakage. Test Daily Briefing
  email enable/disable, time, timezone, DST edges, test message, actual scheduled
  send, deduplication, unsubscribe and account eligibility.
- R2.2 Use an isolated OIDC provider. Exercise issuer, client credentials,
  callback, frontend URL, scopes, provisioning and local login toggles. Test
  discovery failure, cancellation, successful redirect, mapped user, explicit
  linking, denied provisioning, invalid configuration, logout and return URL.
  Never disable the only working login method. Record missing provider as blocked.
- R2.3 Test Web Push overrides, generated test VAPID pair, malformed or partial
  keys, contact subject, replacement, clearing, restore and secret masking.
  Check default, denied and granted permission, dismissal, repeat subscribe,
  device isolation, account switch, unsubscribe, revoked endpoint, foreground
  and background receipt, click target, badge updates and sign-out. Require
  delivery evidence from an authorized test transport for a delivery pass.
- R2.4 Create disabled and enabled Webhooks. Exercise each actual operator and
  match mode, Feed and Category scope, multiple conditions, match/miss, malformed
  input, signing secret retention and rotation. Publish identifiable arrivals.
  Compare receiver bytes, header signature, delivery ID, payload and owner.
  Check duplicate/revised items, 2xx, rejected request, 429, 503, timeout,
  configured backoff, recovery, failed delivery history, deletion and cancellation.
  Never reduce retry delays to claim production timing.

## Round 3 · Offline reading and synchronization

- R3.1 Check support and status on desktop, tablet and phone. Toggle offline
  reading, exercise every article limit with fewer/equal/more eligible items,
  download progress, partial failure, cancellation, retry, capacity and eviction.
  Verify representation of bodies, media and unavailable Articles.
- R3.2 Wait for service-worker control. Warm supported screens, disconnect
  with Playwright, cold reload, open an Article, read, save, undo and navigate.
  Record disabled operations. Reconnect, wait for replay and verify exact state
  in an independent session. Compare read-only fallback and durable mutations.
- R3.3 Test overlapping edits, opposite edits on two devices, repeated reconnects,
  expired token, logout, another account, pending change discard and storage
  clear with cancellation. Verify no cross-account content. Check offline
  relaunch, reader position and synchronization in the native companion suite.

## Round 4 · Server, crawl, AI and diagnostics

- R4.1 Inventory every crawl override and supported range. Change schedule,
  request limits, concurrency, timeout, parser limits and related options.
  Confirm effective behavior using publisher timestamps, overlapping requests
  and worker logs. Restore environment defaults. Check manual-only, disabled,
  redirects, malformed XML, empty, slow, failed and recovered Feeds.
- R4.2 Exercise inference endpoint, masked credentials, capability refresh,
  AI and assistant permissions, classification, embedding and semantic label
  skips, timeouts, failure threshold and cooldown. Verify real processing,
  unavailable capabilities, recovery and restart. Keep semantic models constant.
- R4.3 Check AI Processing totals, per-type jobs and empty states, running,
  retries, dead and completed jobs. Verify requeue and clearing scope only on
  disposable data after preserving failures. Compare Refresh history dates,
  totals, filters, Feed detail and recent attempts against independent records.
- R4.4 Inspect Health & errors, worker status and grouped failures. Open details,
  confirm redaction, timestamps, stack/context and recovery. Cancel then confirm
  clearing disposable errors. Verify role visibility and unaffected peers.

## Round 5 · Cross-feature regression

Execute phases 1–20 of the linked plan in full, reusing verified prerequisites
from rounds 1–4. Report every omitted case explicitly. Add these regression gates.

- R5.1 Repeat consecutive Smart Folder saves without closing Settings, then a
  real two-tab conflict. Test Official Sources correction after invalid input
  and a one-shot 503. Check regular and privileged ownership independently.
- R5.2 Cover all Feed intervals, filters, HTML/XPath, Basic auth, duplicate
  variants, inline OPML changes, mixed valid/invalid import, Category moves,
  duplicate names and populated deletion. Run unchanged and revised crawl waves.
- R5.3 Reconcile every returned page and exact counts across searches, folders,
  tags, sidebar, Actions, Generated Feeds, Scores, Events and Daily Briefing.
  Repeat after new arrivals, score changes and cleanup. Check real RSS URLs
  using the owning browser context. Verify revocation and authorization.
- R5.4 Freeze a consistent comparison snapshot. Compare eligible IDs, finite
  Recommended scores, neutral controls, diversity-adjusted ordering, ties,
  evidence ownership and mute/refresh/unmute on the same Article. Distinguish
  delayed processing from incorrect ranking. Validate all briefing pairs and
  every 150-way presentation combination specified in the linked plan.
- R5.5 Use independent Cleanup cohorts, all eight protection masks, exact age
  edges, per-Feed versus total caps, equal timestamps across Feeds, protected
  overflow, repeat cleanup and recrawl. Preserve other owners' ID sets.
- R5.6 Combine concurrent configuration, crawling, offline replay, fault
  injection, interrupted saves, tab conflicts and fresh session validation.
  Record the first failure and rerun it in a fresh context.

## Round 6 · Portrait, responsive, browser and native

- R6.1 Use Playwright with service workers enabled for Chromium, Firefox and
  WebKit login, reload, settings, active editing and logout. Compare a blocked
  worker control if needed. Verify every Settings section in portrait and wide
  layouts, back navigation, nested editors, cancellation, long labels and errors.
- R6.2 Check the eleven dimensions in phase 20 of the linked plan in light and
  dark modes. Rotate during edits. Verify actual scroll containers, focus,
  keyboard shortcuts, accessible names, zoom, touch targets, sticky actions,
  clipping and restoration. Capture before/after screenshots.
- R6.3 Run the repository's Playwright reading and management suites with
  their own fixture database. Supplement with the current iOS journey harness
  on dedicated iPhone and iPad simulators. Test offline relaunch, reversed
  edits, subscriptions, navigation, reading progress, accessibility, notifications,
  badges and discovery where available. Check a real cross-device handoff.
  Keep simulated push, actual APNs, browser emulation and physical hardware
  results separate. Never modify a user's simulator, account or profile.

## Deliverables and shutdown

Return the prompt, reusable automation and fixture sources, coverage CSV,
per-round status totals, redacted run log, evidence paths and prioritized
findings. For each issue include build, environment, role, input, reproduction,
expected and actual outcome, persistence, control case, severity, evidence
and repeatability. Distinguish confirmed defects from limitations and hypotheses.
Use PASS, FAIL, BLOCKED, INCONCLUSIVE, NOT APPLICABLE and NOT RUN. Report
case and assertion counts separately and disclose any missing combinations,
skips or changed defaults. Never claim complete coverage with outstanding gaps.
Protect traces, remove only run-owned resources and check the working tree.
