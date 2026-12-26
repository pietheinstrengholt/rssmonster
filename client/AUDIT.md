# Client audit register

Baseline commit `6d40e1c6`. Priority describes impact. Phase identifies the work
that owns the fix. Close a finding individually when its acceptance check passes.
Phases 1 and 2 closed eight findings. Seven remain open.

| Finding | Phase | Status | Acceptance check |
| --- | --- | --- | --- |
| P1.2 Late network errors | 1 | Closed | A failed request from the previous session leaves the new shell online. |
| P1.5 Recent searches | 1 | Closed | History stays within one API origin and user. Discard legacy history without an owner. |
| P2.3 Cross-tab logout | 1 | Closed | A current logout reaches its peer. Delayed logout leaves a replacement login and cookie intact. |
| P2.5 Push ownership | 1 | Closed | Checking an endpoint under another account reports false. Only explicit subscription can transfer it. |
| P1.1 Missing Smart Folders | 2 | Closed | A cold offline start followed by reconnect restores Smart Folder definitions and counts. |
| P1.3 Stalled pagination | 2 | Closed | A visible replacement collection requests its next page once when an obsolete page releases the lock. Leaving the sentinel cancels that retry. |
| P2.1 Duplicate recovery loads | 2 | Closed | Reconnect issues one foreground Article refresh per mounted feed after restoring settings and folders. |
| P2.2 Remote Smart Folder edits | 2 | Closed | A changed revision reloads definitions before applying counts, including same-ID changes and additions to an empty list. |
| P1.4 Article retrieval and preferences | 3 | Open | A late Article response preserves newer preferences. |
| P2.4 Interrupted Assistant | 4 | Open | Interrupting a request leaves the Assistant usable. |
| P2.6 Keyboard and modal focus | 4 | Open | Verify keyboard navigation and focus restoration across dialogs. |
| P3.3 Asynchronous settings | 4 | Open | Handle pending and failed settings changes consistently. |
| P3.1 Shell consolidation | 5 | Open | Consolidate shared shell behavior and verify layout differences. |
| P3.2 Reader and stream | 5 | Open | Share common reading behavior while preserving layout-specific interactions. |
| P3.4 Distributed API contracts | 5 | Open | Consolidate duplicated contract handling and verify callers against server responses. |

## Phase 1 and 2 verification

Run the client coverage, lint and production build checks, the reading and offline
browser suites, and server CI and lint. Regression coverage includes the API
interceptors, authentication lifecycle, search dropdown, push ownership,
offline startup, shell recovery, Article feed loading races and overview counts.

The additional Chromium checks used a production client, real Express routes
and isolated SQLite fixture copies. Server CI used isolated MySQL. Each layout
started with 492 Unread Articles. Throttling added 220 ms latency and limited
download to 1.5 MB/s and upload to 500 KB/s. Hold read responses for an extra
1.5 seconds, scroll and switch Smart Folders, then compare both tabs with
persisted counts and reload. The limited Smart Folder stayed at 50.

| Layout | Settled Unread | Replacement page requests after release | Foreground refreshes on reconnect |
| --- | ---: | ---: | ---: |
| Desktop Expanded | 479 | 1 | 1 |
| Desktop Reader | 487 | 1 | 1 |
| Mobile portrait | 480 | 1 | 1 |

Visible rows vary by layout. Each total matched its own database. For the page
race, hold the old continuation until the replacement sentinel is visible.
For reconnect, download 100 Articles and restart offline under the service
worker. Count background snapshot downloads separately.

Additional checks covered a rename from another browser context, a delayed
network failure after reauthentication, peer logout and replay of an old logout
event. Push checks used a synthetic endpoint against the real API. Delivery
through an external push service was outside this verification.
