# Client audit register

Baseline commit `6d40e1c6`. Priority describes impact. Phase identifies the work
that owns the fix. Close a finding individually when its acceptance check passes.
All 15 findings are closed across five phases.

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
| P1.4 Article retrieval and preferences | 3 | Closed | A late Article response preserves newer preferences. |
| P2.4 Interrupted Assistant | 4 | Closed | Interrupting a request leaves the Assistant usable. |
| P2.6 Keyboard and modal focus | 4 | Closed | Article commands stay inactive behind dialogs. Tab stays inside and Escape returns focus to the opener. |
| P3.3 Asynchronous settings | 4 | Closed | Block saves after failed loads, wait for pending writes, reconcile partial success and ignore obsolete completions. |
| P3.1 Shell consolidation | 5 | Closed | Both toolbars apply the same selection rules and close on Feed changes while keeping layout-specific controls. |
| P3.2 Reader and stream | 5 | Closed | Reader and stream share progress and command handling. Navigation targets only selectable rows. |
| P3.4 Distributed API contracts | 5 | Closed | Webhook and Feed refresh transport live in the API layer. Feed refresh and Assistant consume one event reader. |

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

## Phase 3 and 4 verification

Starting from `cd85134a`, run the same CI and browser checks described above.
For the following checks, use a production build and the same throttling and
isolated Express API setup. The mobile and tablet cases use Chromium viewports.

| Finding | Regression coverage | Browser evidence |
| --- | --- | --- |
| P1.4 | Article API contracts, view-mode persistence and server cursor integration | Delay the first Category request until the second choice is saved. Release it and reload. Expanded, Reader, mobile and tablet restored the second Category. |
| P2.4 | Assistant stream contract and mounted chat | Truncate the first real API stream before completion. Desktop and mobile showed an error and accepted the next answer. The inference provider was a deterministic fixture. |
| P2.6 | Keyboard commands and mounted dialogs | Open Settings or Options. Read and reload shortcuts and search leave focus inside. Tab and Shift+Tab stay inside. Escape restores the opener in all four layouts. |
| P3.3 | Selection, Briefing and score settings | Hold the Article link preference response for 1.5 seconds. The form stayed locked through Escape and showed the saved value on reopening in all four layouts. |

The tests also cover failed-load retry, successful sibling writes during partial
failure, replacement sessions, and leaving a Smart Folder via All Categories
or filter reset. The last-used selection check applies to the updated client.
Legacy callers that omit `persistSettings=false` retain the older API behavior.

In dark mode on desktop and mobile, dropping the settings response blocked
saving until Retry succeeded. Dropping one PATCH response while delaying
another kept the dialog open until settlement and allowed a successful retry.
The repeated two-tab checks matched the Phase 1 and 2 Unread totals in all
three layouts. Pagination, cold offline recovery and remote edits passed again.

## Phase 5 verification

Phase 5 used the local Phase 3 and 4 implementation as its starting point.
The existing backend routes and Smart Folder result limits are unchanged.

| Finding | Regression coverage | Browser verification |
| --- | --- | --- |
| P3.1 | Both status menus close on a same-Category Feed change. Existing toolbar tests cover presentation locks and reselecting a status. | Open and dismiss the status dropdown across mobile, hybrid and desktop widths. |
| P3.2 | Reader keyboard navigation skips related Articles and recommendations. Stream tests cover selection, focus and list boundaries. | Move forward and backward in Reader, resize through the stream fallback, and check pagination and unread totals under throttling. |
| P3.4 | Webhook wrappers preserve response shapes. Stream tests cover split frames, multiline data, retry, cancellation during a chunk and interrupted Assistant responses. | Open Webhooks, observe a running Feed refresh through completion and interrupt a chat before retrying. |

Chromium exercised widths of 390, 767, 768, 879, 880, 1023, 1024, 1180 and
1440 pixels. The isolated Express API served a real Webhook list and attached
to a test job with controlled progress events. No external crawl or Webhook
delivery was required. The Assistant used the same deterministic inference
fixture as Phase 4.
