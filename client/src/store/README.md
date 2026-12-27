# Client Store

## Purpose

The client store is the shared state boundary between RSSMonster's API data, article-selection behavior, and application presentation. It keeps unrelated concerns in focused Pinia domains so components can depend only on the state they actually need.

The store is not a second database and is not the authority for persisted server records. It provides:

- A coherent in-memory view of the authenticated session
- One normalized article selection shared by desktop and mobile
- Cached navigation structure, counts, Smart Folders, and tags
- Immediate reconciliation after common article and subscription mutations
- Resource loading and failure state for recoverable UI
- Application-wide presentation flags and fatal-error state
- Protection against stale requests and data leaking between users

There is no monolithic compatibility store. Consumers should use the focused ownership domain appropriate to their task rather than recreating a global all-purpose state object.

## Ownership domains

| Domain | Owns | Does not own |
| --- | --- | --- |
| Authentication | Active token, user role and identifier, session-transition generation, and synchronization with the shared API client | Cookie persistence, login form state, or user profile data |
| Selection | Article status, navigation scope, query, tag, sorting, view mode, grouping, score thresholds, AI capability, developing-event choice, and briefing filter state | Category/feed records, counts, modal visibility, or the local search input draft |
| Overview | Category and feed hierarchy, global and hierarchical counts, Smart Folders, Top Tags, unread-arrival delta, and their resource states | The active selection, authentication, or dialog state |
| UI | Active dialog identifier, assistant visibility, mobile-search visibility, search input draft, selected theme mode, and fatal application error | Article query semantics, server resource collections, or authentication authority |
| Offline reading | Account-scoped downloads, replay, synchronization status and recovery | Which Articles are mounted |
| Feed refresh | Crawl progress and completion | Selection and Article pagination |

A small shared resource contract converts transport failures into stable diagnostics containing a message, optional error code, and optional HTTP status. This prevents UI surfaces from depending on raw client-library error shapes.

## Store dependencies

`readingSession.js` coordinates authentication, offline reading and overview
actions. It holds no state of its own. The offline store owns the local
profile, queue status and download operations. It imports neither the
authentication store nor the overview store.

| Caller | Direct store dependencies | Responsibility |
| --- | --- | --- |
| Reading session functions | Auth, offline reading, overview | Activate an account, attach replay, route account notifications and validate recovery |
| Auth | Offline reading, selection, overview, UI, Feed refresh | End the departing session before accepting another account |
| Overview | Offline reading, selection | Scope requests and interpret counts for the active selection |
| Selection | Overview, UI | Refresh Top Tags and grouping-dependent data and close the assistant on navigation |
| Offline reading, UI, Feed refresh | None | Reset local state and stop owned work |

Selection and overview retain a mutual dependency. Selection changes can
require new tags or counts, and server-owned Briefing filters and Smart
Folder updates can change the selection. Resolve these stores inside actions
or getters. Avoid reading the other store during state initialization.

## Initialization and lifetime

Pinia is installed before any stateful component mounts. Each focused domain is created from the same Pinia instance and remains independently mutable and observable.

Store state is in memory for the current browser session. No Pinia persistence plugin writes the stores wholesale to local storage. Persistence is deliberately handled elsewhere:

- The authentication token is stored in a cookie by the root flow and applied to the shared API client by the authentication store.
- User settings and domain records are persisted through their APIs.
- The theme preference is also mirrored through the theme service and browser storage.
- Article search requests may persist supported reading preferences on the server.

The root component validates a saved token or completes sign-in. If the
server is unreachable, a matching remembered identity and an active download
allow read-only startup. All three paths call `activateSession`. The shell
opens only after reading initialization settles for the current authentication
generation. A storage failure leaves online reading available. Replay runs
in the background and validates the account before sending pending changes.

The sidebar hides account badges during offline reading because downloads
cover only part of the account. Global, Category and Feed badges wait for
the first overview counts in a session. Later polls retain the last successful
counts, including genuine zeros. Session reset clears their availability.

The [production HTML hints](../../BUNDLE_SIZE.md#cold-startup-and-asset-delivery)
can start shell downloads before the root validates a saved token. This
changes only resource discovery. The shell still chooses which controls
to mount. The mobile toolbar, menu overlay and pull-to-refresh control
share one lazy import, so a touch layout using only pull-to-refresh also
downloads the other two controls.

For a saved token, the root starts identity validation and a startup settings
request in parallel with loading the shell. Login options load on logout or
failed validation. Guests, password resets and OIDC callbacks still wait for
login configuration. The settings request
uses its own bearer header. Only a validated session can hand the response
to the selection store, once, for the matching user ID. Failure or a
different ID falls back to the active session's settings request. Session
reset discards the handoff and invalidates outstanding responses.

A restored last-used selection can arrive before inference availability.
The optional capability request updates only AI and Assistant availability
for the current settings request. It cannot change the collection. New
accounts and the default startup view still get capability-dependent defaults.
After onboarding, successful settings allow the first Article page to load
alongside the overview. Briefing waits for overview filters. Unconfirmed
onboarding waits for Category data.

The shell owns browser listeners, polling and visible recovery state.
When a disconnected tab becomes visible with a session and network access,
the shell retries recovery even if no offline changes are queued. This also
covers a server returning while the browser stays online.
Recovery validates the active identity before synchronizing and loading
the overview. A notification from another account cannot initiate recovery.
Initial overview counts start once settings establish grouping. Smart Folder
counts start alongside folder definitions. Each count response waits for its
matching structure before updating badges. Optional capability discovery waits
for the initial overview structure request to settle.

## Authentication and session isolation

Authentication state contains the current token, role, and user identifier. The role drives administrator-only presentation, while server authorization remains authoritative.

Every authentication attempt belongs to a session generation. If an older validation or login response arrives after a newer attempt, logout, or user change, it is ignored.

Logout, expiry and account replacement use `auth.clearSession()`. Changing
either the token or the account identifier on an active session triggers
the same cleanup.

1. Invalidate authentication attempts and stop replay and Article mutations.
2. Reset offline state, invalidate the departing account's durable session and
   clear its download. Pending read and saved actions remain account-scoped.
3. Clear the remembered identity, API authorization and authentication state.
4. Reset selection, overview, UI and Feed refresh. Each domain invalidates its
   own pending requests and timers during reset. Callers need no separate
   invalidation step.

Request-generation counters survive the state reset at their newer values. This is essential: a late response from the previous user must never repopulate a cleared store or overwrite the next user's state.

The authentication store applies or clears the shared API authorization header whenever its session changes. The root authentication flow owns cookie persistence and delegates every accepted login, restored session, logout, and expiry transition to that store.

Axios snapshots the authentication generation when each request starts. Clearing
the token advances that generation even if the same token is installed again.
Only an eligible 401 from the current generation can expire the session.

## Refresh ownership

Manual reload acquires its guard before synchronizing pending actions. Pull and
manual refresh exclude one another. Connectivity recovery shares an in-flight
promise across triggers and restores read-only mode if an offline recovery is
superseded. Each path observes every refresh it starts, including simultaneous
overview and Article failures.

A superseded overview or Article refresh returns `false`. Cancellation and
supersession do not clear errors or restart polling. A current failure is
reported through the existing retry surface. Background counts keep their
independent loading and error state. Synchronization has a separate contract
and can return `false` when there is no work.

Settings retain the latest queued view mode after an earlier save fails.
Only a newer choice in the same session starts another save. Processing
failure groups, occurrences and details guard success, failure and loading
state against older responses, including reopening the same group.

## Article selection

The selection domain represents the complete input used to fetch and present an article collection.

The default selection is:

- AI features unavailable until settings say otherwise
- Unread status
- All categories and all feeds
- No free-text query, tag, or Smart Folder
- Zero score thresholds
- Newest-first sorting
- Expanded article presentation
- No semantic grouping
- Developing-event inclusion disabled
- No briefing revision

Category and feed identifiers are stored as strings in navigation state. A percent wildcard means all values. Overview records can contain numeric identifiers, so ownership lookups and structural mutations must tolerate numeric/string identifier equivalents.

Only supported settings fields are accepted when hydrating selection from a server response. Unknown response properties must not be copied into the selection simply because the endpoint returned them.

### Atomic transitions

Navigation transitions update all related fields together so watchers never observe an incoherent intermediate state.

| User intent | Resulting behavior |
| --- | --- |
| Clear article filters | Restores Unread, all categories and feeds, empty search/tag/Smart Folder, and zero score thresholds; preserves the current sort, grouping, view, and other preferences |
| Select a status | Keeps category, feed, tag, sort, grouping, and view; clears Smart Folder; replaces the active query with the briefing query for Daily Briefing or clears it for ordinary statuses |
| Select a category | Keeps status, sort, grouping, and view; selects all feeds in that category; clears tag, query, and Smart Folder |
| Select a feed | Keeps status, sort, grouping, and view; selects its parent category; clears tag, query, and Smart Folder |
| Select a tag | Keeps status, sort, grouping, and view; returns to all categories and feeds; clears query and Smart Folder |
| Enter a free-form search | Clears the tag and exits any Smart Folder; restores ordinary presentation, removing inherited folder presentation tokens unless explicitly changed in the new search. A nonempty search exits Daily Briefing into ordinary search with Newest sorting, no grouping, and developing-event inclusion disabled unless requested by the expression |
| Select a Smart Folder | Captures ordinary presentation on first entry; returns to all categories and feeds, uses Unread with expression overrides, clears tag, and applies explicit expression sorting/grouping and its result limit |
| Clear a Smart Folder through Smart Folder navigation | Returns to all categories and feeds with Unread and no saved query; restores ordinary sort, grouping, and developing-event preference |
| Change explicit sort | Normalizes unsupported values to Newest and removes any embedded sort instruction from the query |
| Change view mode | Changes presentation without changing article membership |
| Change grouping | Restricts grouping to none or event; invalidates any older tag request and refreshes overview data |

Leaving a Smart Folder through status, category, feed, tag, filter reset, or manual search restores the ordinary presentation captured before entry. Switching between folders retains that original snapshot. All client Article list and page requests disable settings persistence. Settings reloads preserve the active Smart Folder expression.

The selection store saves ordinary Category, Feed, status, sort and grouping
choices via `PATCH /api/setting/selection`. It keeps one write in flight and
replaces any queued choice with the most recent one. Entering a Smart Folder
leaves the queued ordinary choice intact. Settings responses that overlap a
write preserve local navigation. Resetting the session discards queued choices.
These writes are local to the tab and are skipped in offline read-only mode.
View mode, theme, score filters and scroll behavior keep separate save paths.

Most selection changes close the assistant because the article collection and assistant are alternative content contexts. Callers should not manually reproduce this side effect.

The local search input draft belongs to UI state and is separate from the active selection query. This allows validation and debouncing on desktop, but it also means clearing or changing one value does not automatically change the other unless the interaction explicitly applies it.

## Daily Briefing selection

The selection domain keeps the subset of briefing preferences needed to construct the active article query:

- A 24-hour or seven-day period, with seven days as the default
- Whether only unread articles are included
- Whether the legacy high-trust preference is enabled

When Daily Briefing is selected, these values produce the briefing marker, date filter, optional unread filter, and Recommended sort used by article search. Recommended never receives a separate raw FeedTrust boost; FeedTrust contributes only through Quality. The high-trust preference can change structured morning-summary ordering, so changing it while Briefing is active still rebuilds and refreshes the briefing.

Other briefing preferences are enforced by the server and may not appear in query text. A numeric briefing revision invalidates the active collection after those non-query preferences change, allowing consumers to reload without inventing a fake query term.

Briefing count data received with an overview also refreshes the selection-owned briefing filter snapshot. This keeps server preferences, sidebar count behavior, and future Briefing selections aligned.

## Overview and navigation data

The overview domain owns the shared navigation hierarchy and the counts projected into Sidebar and Shell:

- Categories and their feeds
- Daily Briefing, Unread, Read, Saved, Hot, and OpenedOriginal global totals
- Read, unread, saved, hot, and openedOriginal totals for categories and feeds when returned by the server
- Smart Folder definitions and result-count snapshots
- Top Tag snapshots for the active grouping
- The difference between the latest unread total and the previous overview total

Category and feed responses normalize read, unread, saved, and feed-error counters to finite nonnegative values, and missing feed collections become empty collections. Count-preserving structure refreshes also normalize the five displayed article-status dimensions while merging cached values.

Direct authoritative responses currently rely on the server to return valid Hot and OpenedOriginal category/feed values and valid global totals. Those fields are not all passed through the same client-side normalization as read, unread, and saved. Future changes should preserve the server contract or extend normalization consistently rather than assuming every incoming counter is already guarded by the client.

The selected category and feed are derived by combining selection-owned identifiers with overview-owned records. Wildcards or missing records produce no selected entity rather than a fabricated placeholder.

## Two-stage overview loading

The preferred overview path separates structure from expensive counts:

1. Persisted settings are loaded on initial entry.
2. A lightweight category/feed hierarchy is published quickly.
3. Existing successful counts are merged onto matching category and feed identifiers so navigation does not flash to zero.
4. Authoritative global, category, and feed counts load in the background.
5. The count response replaces the complete normalized count snapshot.

This separation keeps navigation responsive while protecting previously displayed counts. A structure-only response must not erase count fields. If a count request fails, the last successful counts remain visible and the count resource enters an error state that can be retried independently.

A complete overview path also exists for responses that contain structure and counts together. Both paths apply the same normalization, briefing synchronization, and unread-delta rules. Background overview updates leave the Assistant open so a response can continue streaming.

Initial and forced refreshes reset the unread-arrival delta to zero. Ordinary background overview updates compare the new global unread total with the previous total. Only positive increases are used for new-article prompts and notifications; a decrease is a count reconciliation, not a new-arrival event.

AppShell opens an authenticated Server-Sent Events stream for overview changes
across browsers. It combines nearby notifications into one background count
request using the current selection. The existing pending-write checks protect
optimistic counts. Returning to a visible tab, focusing a window, restoring a
cached page or reconnecting the stream also refreshes counts. These refreshes
leave the open Article list in place. Polling continues every 60 seconds while
visible and every 300 seconds while hidden, subject to browser throttling.

## Smart Folders and Top Tags

Smart Folder definitions and Smart Folder counts are separate resources. Definitions publish first, then counts refresh in the background. A failed calculation leaves the last known count for the same query and limit in place. Unknown counts are nullable. A partial response updates successful counts and exposes a retry without replaying acknowledged Article changes.

Settings retains the revision captured when the draft was loaded. The overview store publishes a successful save to tabs for the same account. Each receiving tab fetches the latest definitions, updates a changed active query or clears a deleted selection. These background fetches leave the editor's draft and revision intact.

Direct read, saved, opened-original, tag and deletion operations notify the current tab and other tabs for this account after success. The overview store combines bursts into a trailing refresh. These background count updates preserve the open Assistant and the unread-arrival delta. A first-seen transition schedules Smart Folder counts when a folder uses `seen` or `firstSeen`. Subsequent attention updates leave counts alone. Successful Feed and Category deletion use the same cross-tab notification as Article deletion. Feed refresh completion and mobile database reloads also schedule Smart Folder counts.

The online overview poll checks for stale Smart Folder counts every five minutes.
It skips empty folder lists, scheduled refreshes and in-flight requests. The usual
pending-status guard also applies. This covers changes from other clients and
time-based rules. Article reconciliation reads pending actions before applying
patches to the current list so pages appended during IndexedDB reads survive.

Top Tags are fetched for the active Daily Briefing, Unread, Read, Saved, Hot, or OpenedOriginal collection. Changing article status requests a new ranked snapshot whose counts represent matching articles, independent of event grouping. Daily Briefing preference changes refresh its snapshot so its period and eligibility rules remain aligned with the article collection. If selection context changes again before an older response arrives, only the newest response may update the store.

Individual read and unread changes confirmed directly by the server schedule a single Smart Folder count refresh after 500 ms of inactivity. Each change invalidates older count requests. A read immediately reduces the originating folder's displayed count by one only if that folder is still active and its expression requires unread Articles. The server refresh reconciles all folders, including overlapping matches and capped results. Server-confirmed bulk reads refresh counts immediately.

Read and unread changes assigned locally can be queued even while online. They cancel pending count refreshes and keep the local count until synchronization acknowledges the changes. Explicit reloads retain cached counts while retryable status changes remain in the queue. Synchronization refreshes counts once the queue clears. After successful synchronization, other tabs for the same account refresh their overview and Smart Folder counts. Discarding queued changes also records a pending count refresh, so the next successful synchronization replaces optimistic counts even when there are no actions left to send.

Top Tags remain snapshots and do not refresh on individual read changes.

## Resource-state contract

Settings, overview structure, overview counts, Smart Folder structure, Smart Folder counts, and Top Tags each have independent lifecycle state:

- **Idle** means no active result is being requested.
- **Loading** means a request is in flight while any cached data remains usable.
- **Success** means the latest applicable request completed.
- **Error** means the latest applicable request failed and a normalized diagnostic is available.

Starting a retry clears only that resource's prior error. Resource failures do not automatically clear cached successful data.

Primary startup resources report failures to the application shell so it can distinguish authentication, offline, timeout, and overview failures. Background enrichment resources contain their own failure, preserve the current snapshot, and expose retry state to their UI.

Resource errors are not the same as fatal application errors. A sidebar count or tag failure is recoverable in place. Fatal errors represent conditions that replace the main application content, such as an unreachable backend or unusable overview.

## Request ordering

Every asynchronous resource has a monotonically increasing request generation. Only the response belonging to the newest generation may update data, status, or error state.

This protects against:

- A slow older count response replacing newer totals
- A failed older request replacing a newer success state
- Old grouping tags replacing tags for the current grouping
- Older Smart Folder counts replacing a newer refresh
- Initial overview work continuing after an explicit reload begins
- Any previous user's response mutating the next user's session

Request ordering applies equally to successes and failures. Ignoring stale data while still allowing a stale promise to reject is acceptable as long as it cannot change current state.

### Article mutation lifetime

1. Capture the intended selection, Article IDs and originating Smart Folder before waiting. Preserve a newer manual unread choice when delayed scroll work finishes.
2. [Article state actions](../services/articleStateActions.js) choose durable assignment, observation or direct server work. The [API adapter](../api/articles.js) supplies the HTTP request. Online Event expansion and duplicate resolution require server handling. An observation alone never assigns read or saved state.
3. Check account identity across waits and the session epoch for durable writes. Publish local changes after enqueue succeeds. Apply server results with remaining queued intent overlaid. Cross-tab notifications belong to [offline coordination](../services/offlineCoordination.js).
4. Treat the account session and the [collection generation](../components/articles/README.md#selection-and-replacement) separately. Navigation can invalidate the display while a write is still valid for the account. A session change invalidates both.

## Immediate count reconciliation

The server overview is authoritative, but common mutations update cached counts immediately so navigation reacts without waiting for the next poll.

The [Article counter module](articleCounters.js) decides how a completed read operation affects the overview. The overview store owns reactive totals, hierarchical arithmetic, request invalidation and refresh timers.

- A confirmed single read counts each changed Article once. An empty `readArticles` list means no transition. A displayed Event contributes at most one local Briefing or active Smart Folder decrement.
- Queued or offline changes invalidate outstanding Smart Folder counts and defer the refresh until synchronization. A direct bulk read refreshes the overview and Smart Folder counts together.
- Only a matching originating unread-only folder below its result limit receives an immediate decrement. Overlapping folders still need authoritative counts after navigation. A missing count stays unknown.
- A count at the effective limit is a lower bound. For example, `50+` means at least 50 matches. Reading an Article can bring another match into the first 50, so the badge waits for the server to report a count below the limit before resuming immediate decrements.
- The open list retains its original IDs. Once that list is read, **Load more unread articles** reloads the same unread-only Smart Folder when its refreshed count is positive. This keeps the result limit and leaves unseen matches unread.
- The [shared query builder](../services/smartFolderQuery.js) serves Settings and saving the current view. [Expression parsing](../services/smartFolderPresentation.js) distinguishes explicit `unread:true` for the Settings API from the effective unread filter used by search, where `read` takes precedence. Neither rule changes the result limit.

Read-state transitions reconcile unread and read totals at three levels:

1. Global overview
2. Owning category
3. Owning feed

While an unread-only Daily Briefing is active, a scroll-reading transition also
decrements the global, owning-category, and owning-feed Briefing counters once
for the displayed event group. Briefings that include read articles leave these
counters unchanged.

Saved transitions reconcile the saved total across the same hierarchy. Deltas can represent one or several articles and are clamped at zero. A no-op transition must not change a count.

If the owning category or feed cannot be found, hierarchical reconciliation stops and a diagnostic is logged. The next authoritative overview refresh repairs any drift.

Subscription mutations keep the cached hierarchy coherent:

- New or updated categories are normalized and inserted or replaced by identifier.
- Category display fields can update without replacing their feeds and counts.
- Category ordering changes immediately while persistence remains the caller's responsibility.
- Feeds can be inserted, replaced, removed, or moved between categories.
- Moving a feed subtracts its contribution from the source category and adds it to the destination without changing global totals.
- Removing a category or feed subtracts its contribution from applicable global and category totals.

Current immediate organizational reconciliation covers read, unread, and saved counts. Hot and openedOriginal contributions are carried in authoritative overview snapshots but are not adjusted by local category/feed move or removal bookkeeping. Those dimensions rely on the next overview refresh after subscription changes. Future work should expand the local reconciliation deliberately if all five dimensions must update before that refresh.

## Feed refresh state

Feed refresh is application-domain state rather than Sidebar state. The feed-refresh store owns the current job identifier, running and completion state, progress metrics, bounded logs, fallback behavior, delayed completion presentation, and generation guards. Sidebar, mobile options, empty states, and AppShell consume this shared state without mounting one another to reach the refresh controller.

The streaming service owns authenticated SSE transport, wire-format parsing, reconnect timing, and connection teardown. The store interprets named domain events and decides how they affect refresh progress. Successful live completion increments a generation observed by AppShell, which then performs the existing overview and article reload. Session reset closes transport resources and invalidates startup, fallback, stream, and timer callbacks from the previous user.

## UI state

UI state contains ephemeral application presentation rather than content-domain data.

Globally routed dialogs share one active identifier. An empty identifier means no routed dialog. The application shell resolves supported identifiers to lazily loaded dialog content; arbitrary values must not cause arbitrary components to mount. The desktop Settings workspace owns its visibility locally and is separate from this routed-dialog slot.

Assistant visibility is shared so desktop, mobile, selection changes, and the application shell agree on whether articles or chat occupy the main area.

Mobile-search visibility allows article layouts to adjust while the mobile search panel is open. The search input draft is shared between desktop and mobile controls but remains distinct from the applied article query.

Theme mode records System, Light, or Dark presentation selected for the current session. Applying and persisting the theme remains the theme service and toolbar's responsibility.

Fatal error state is reserved for application-level replacement surfaces. Recoverable action notices and most local form errors remain owned by their initiating workflow rather than becoming global store state.

## Cross-domain coordination

Focused ownership does not mean the domains never coordinate. Coordination occurs only where a business transition crosses boundaries:

- Authentication reset invalidates and clears selection, overview, feed-refresh, and UI state.
- Loading persisted settings places theme in UI ownership and article filters in selection ownership.
- Overview responses synchronize briefing filter metadata into selection ownership.
- Status changes refresh status-scoped tags, while grouping changes refresh overview counts and invalidate any older tag request.
- Selection changes normally close the assistant through UI ownership.
- Briefing preference saves refresh authoritative overview counts.

Do not duplicate the same source of truth in multiple domains merely to avoid this coordination. When a cross-domain effect is required, keep the owning state in one place and make the transition explicit.

## Maintenance expectations

Future store changes should preserve:

- Focused domain ownership with no global compatibility bridge
- Options-style Pinia stores
- Atomic selection transitions
- The distinction between search draft and applied query
- Numeric/string identifier compatibility at API boundaries
- Nonnegative normalized counters where the client owns normalization, with explicit server contracts for the remaining authoritative fields
- Fast overview structure with protected background count loading
- Cached data retention during recoverable failures
- Independent resource status and retry behavior
- Latest-request-wins ordering for both success and failure
- Complete cross-user reset and stale-response invalidation
- Immediate global/category/feed reconciliation for supported mutation dimensions
- Authoritative overview refresh as the final repair mechanism

When adding state, first identify its owner. Authentication facts belong to authentication, article membership and presentation choices belong to selection, server navigation snapshots and counts belong to overview, and transient application chrome belongs to UI. If no existing domain clearly owns it, reconsider whether it should be component-local before creating another global concern.

## Offline reading and synchronization

The offline notice shows a loading message until the downloaded collection
resolves. A successful empty collection shows zero. A failed initial load
shows that downloads are unavailable.

Each IndexedDB operation keeps its own transaction and account checks.
One idle connection can be reused for up to one second between operations
during rapid reading. Failed transactions, version changes and unexpected
closes retire the connection.

A successful online bulk read signals other tabs for the same account.
Matching and snapshot operations can return totals without individual
Article updates. Online peers refresh Top Tags and reload the first page
of their own selection, preserving the new-only filter. Offline peers
keep their downloaded collection. Smart Folder result limits are unchanged.

`offlineReading.js` owns account/device configuration, snapshot progress, offline
presentation and synchronization status. Article collections remain component-local.
`services/offlineReading.js` downloads an independent bounded all-status selection
using cursor pagination. Activation and generation pruning commit together; failed
refreshes retain the previous active generation. Limits are 100, 250, 1,000, 2,500
and 5,000. No credentials are stored in IndexedDB.

`rssmonster-v3-offline` starts at version 1. It never adopts a 2.x database.
Profiles, Article snapshots, leases, pending changes and cross-tab messages use
the API origin, numeric user ID and server-issued account UUID together. A fresh
database at the same URL gets different UUIDs. The `rssmonster-v3-token` cookie
and identity marker are separate from 2.x. The two synchronization stores are

- `pendingActions`: auto-increment `localSequence`; account, account/order,
  unique account/UUID and account/article/field indexes. Records hold explicit
  desired state, UUID, creation time, dispatch state, attempts, next retry time,
  bounded error code and the baseline value used for local discard.
- `syncAccounts`: account key, session epoch, renewable lease owner/deadline,
  last successful synchronization and durable reconciliation flag.

`articleStateActions.js` atomically queues assignments and patches cached DTOs;
visible controls change only after commit. Unsent assignments to the same field
compact into a new UUID at the end of the queue. Dispatched actions remain immutable.
Hydration overlays ordered pending intent on both online responses and downloads.
Observations and queue changes look up affected Article IDs in the active and
staged generations and skip unchanged rows. Activation verifies the staged
Article count before switching generations in the same transaction. It keeps
updates received while the download was in progress.
The Article Feed captures the offline session ID before deferring read changes
or attention observations. A session change cancels queued work and retries
before they can use the next account. Changing folders within the same session
still allows earlier changes to finish.
On Unread reloads with pending status assignments, the sidebar and mobile
toolbar show an unavailable count until reconciliation provides totals. Passing
a hydrated read Article again in an ungrouped list does not decrement counts.
Ungrouped Reader exits queue canonical read assignments independently of
best-effort observations. Automatic read broadcasts include only ID and status.
Online read transitions, including Event reads, share the snapshot/replay lease.
Attention-only requests can run during synchronization. They check the account
epoch and apply only the Article ID, first-seen time and attention bucket, so a
delayed observation cannot replace a newer read or saved choice.
The session keeps the longest exposure per Article in memory, sends at most
25 observations per request and retains up to 500 pending Articles. A full
backlog evicts the oldest entry. Transient errors, including HTTP 429, permit
up to three attempts. A session change discards outstanding observations.
Before forward virtualization recycles rows, queued intersection records
for the current collection are processed. Unseen overscan alone never
qualifies an Article as read.
Online duplicate-row controls retain their legacy endpoints. If a canonical explicit
read request loses connectivity or receives a server failure before offline mode
activates, only its explicit read assignment is queued; observations and Event
expansion are never replayed. Authorization and validation failures do not queue.

Automatic reads eligible for the durable queue commit locally immediately.
Replay normally starts 600 ms after the first assignment. During rapid scrolling,
the tab waits for a 150 ms pause, with a deadline of 1,500 ms from the first
assignment. This groups writes and avoids refreshing overview and Smart Folder
counts for each short burst. A manual action can start replay sooner.
A peer waits for two seconds of silence after the last remote assignment
before taking over. Remote notifications never postpone the peer's own
local replay deadline. Session teardown cancels the timers. Duplicate
resolution and grouped Event reads keep their existing server contracts.

An automatic read carries a local queue flag. Replay sends only the existing
action ID, Article ID, kind and value. After acknowledging a short automatic
batch, replay counts time already spent waiting during the write toward
the next 600 ms window. If the oldest eligible automatic read has waited
that long, replay continues under the current lease. Otherwise the writer
releases the lease. A local timer already following the scroll pause and
maximum deadline keeps control of the next batch. Only reads without
that timer need a separate wake-up for the remaining delay. Full batches can
continue draining the backlog. Explicit replay and retry
deadlines keep their existing behavior.

During continuous scrolling, each tab schedules a progress refresh one second after
the first automatic acknowledgement. Later acknowledgements do not reset this
timer. Each tab uses its own selection for overview counts. A tab with pending
local read deltas keeps its optimistic overview and the Smart Folders it changed,
while other folders refresh from the server with their normal result limits.
Once those local reads are acknowledged the tab can refresh all counters, even
while another tab is scrolling. Manual pending status changes and retry backoff
block partial refreshes. Progress snapshots never complete synchronization.
Session changes cancel the timer and invalidate outstanding responses.

Background count requests use Web Locks and BroadcastChannel when available.
The key includes the API origin, user ID, account UUID and either Smart Folders or the exact
overview grouping and developing Event filters. The lock holder collects
participants for 45 ms before sending. Only those participants can accept its
response. A tab that misses dispatch, sees a failed request or waits 400 ms
without a response makes its own request. No response cache survives the
request. The existing account lease still controls queued state assignments.
Initialization and the writing tab’s final reconciliation fetch directly.

After initialization, overview polls preserve optimistic counters while a status
assignment awaits acknowledgement. A local transition invalidates an older
in-flight count response. Synchronization refreshes counts on the writing tab
and peers coalesce completion notifications on the next timer turn. The
writer already batched these assignments. Ordinary membership changes still
use a 500 ms delay. Acknowledgements skip
the arrival query unless an existing new-Article count needs reconciliation.
Crawl completion and periodic overview polling still check for arrivals.
A replay that finds the queue empty after acquiring the account lease rechecks
the durable reconciliation flag. If a peer already completed the refresh, the
waiting tab skips the redundant replay refresh. Peer views still refresh their
own scoped counts. Observation-only patches update firstSeen and attentionBucket
without reading pending status and saved actions or replacing unchanged Articles.

`articleSynchronization.js` validates the captured account/token, sends at most 50
ordered actions, acknowledges receipt outcomes atomically, preserves newer intent,
then refreshes authoritative overview and Smart Folder counts. Only successful
reconciliation with no remaining retryable actions advances `lastSync`. Ambiguous requests
retain their UUID and payload with exponential backoff/jitter (up to five minutes)
and server Retry-After guidance. A 429 during validation, replay or final
count reconciliation defers replay even if more Articles are read. Throttled
writes persist their retry deadline for other tabs. Concurrent count readers
share the same 429 guidance when they joined before dispatch.
Startup, local actions, reconnect/recovery,
foreground, existing polling and manual refresh trigger replay. An IndexedDB lease
and epoch fence serialize replay and snapshot activation across tabs.
Where Web Locks are available, the writer holds an exclusive lock for
the API origin and account during the lease. Reload or tab closure
releases that lock even if IndexedDB cleanup never ran. The next holder
can reclaim a lease only when its saved Web Lock owner matches the current
lease owner. Older clients and contexts without Web Locks retain the
60-second lease with renewal every 15 seconds. BroadcastChannel notifies
account-local collections and session invalidation. No Background Sync is
required. Terminal rejections remain visible for review or discard. They neither
contribute overlays nor trigger repeated reconciliation on their own. If another
tab holds the lease after the last acknowledgement, the durable reconciliation
flag keeps the count refresh eligible for retry even with an empty queue.

Each tab reads pending actions, reconciliation state and the download
profile in a single IndexedDB transaction when refreshing synchronization
status. Counts and the last sync time therefore refer to one queue snapshot.
Startup uses that same transaction for the session epoch. Pending changes
or an outstanding count reconciliation trigger initial replay.

The identity marker binds the validated account to the existing cookie's SHA-256
fingerprint. Network failure can unlock a prepared snapshot; invalid authentication
returns 401 and clears content/credentials without deleting the queue. Explicit
logout also clears content while retaining pending intent. Same-account reauthentication
resumes replay; another account never loads or sends it. Queue storage is independent
of cache enable/disable, configuration, generation replacement and download clearing.
Explicit discard invalidates in-flight local completions and cannot reverse already
accepted server effects. Browser eviction remains a durability limitation.

The production build groups the reading session and its static dependencies
in `reading-session-*.js`. Vendor and settings chunks remain separate. Verify
the shell import graph and existing size budgets with `npm run verify:build`.

Run `npm run test:coverage`, `npm run lint` and `npm run build` from `client/`.
Native IndexedDB coverage uses `npm run test:offline-browser` against Vite's configured
port 8080 (override `READING_TEST_BASE_URL`), with an existing Playwright module
(`PLAYWRIGHT_MODULE`) and Chromium (`READING_BROWSER_EXECUTABLE`). Nothing is downloaded.
Set `OFFLINE_PWA_BASE_URL` to a production preview to exercise service-worker-controlled
cold startup, durable controls across offline reload, replay and expired-session logout.
Set `OFFLINE_WORKER_UPDATE=1` to serve the built app on a disposable preview
port instead and test the worker lifecycle across two revisions. The Vite
development server is still needed for the native IndexedDB fixture.
`OFFLINE_BENCHMARK=1` adds timing, storage and fixture download measurements.

Offline implementation files:

- Added: `services/offlineDatabase.js`, `services/offlineReading.js`,
  `services/offlineIdentity.js`, `store/offlineReading.js`, `store/readingSession.js`,
  `components/settings/SettingsOfflineReading.vue`.
- Integrated: `App.vue`, `AppShell.vue`, `api/client.js`, `store/auth.js`,
  `components/articles/ArticleFeed.vue`, `components/articles/ArticleReaderLayout.vue`,
  `components/articles/feed/pagination.js`, `components/articles/feed/readState.js`,
  `components/articles/feed/visibilityTracking.js`, `components/settings/Settings.vue`,
  `components/settings/SettingsWelcome.vue`.
- Validation/documentation: `tests/offline-reading.test.js`,
  `tests/offline-startup.test.js`, `tests/offline-rendering.test.js`,
  `tests/settings-offline-reading.test.js`, `tests/auth-session-lifecycle.test.js`,
  `tests/settings-navigation.test.js`, `tests/high-impact-coverage.test.js`,
  `tests/browser/offline.html`, `scripts/test-offline-browser.js`, `package.json`,
  `store/README.md`, `components/settings/README.md`.
