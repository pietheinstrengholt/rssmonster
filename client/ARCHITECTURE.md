# RSSMonster client architecture

Start with the lifetime of the change. A rendered Article may disappear
during scrolling. Its collection survives that scroll, an account can own
several successive collections, and an acknowledged write can outlive
the tab that submitted it.

See the [client audit register](AUDIT.md) for phase ownership, acceptance
checks and browser verification results. The [2.4 MySQL baseline](tests/browser/2.4-baseline.md)
records the final browser, API and crawl measurements for the PostgreSQL transition.

## Session and collection recovery

The API client checks the authentication generation before reporting a global
network failure. Recent searches use the API origin, user ID and account UUID. On logout,
IndexedDB advances the account epoch once. Peers receiving a newer epoch clear
local state without rebroadcasting or removing a replacement cookie.

During reconnect, the shell restores overview settings and Smart Folder
definitions together. It waits for Vue watchers to settle before refreshing
the selected collection once. Count polling detects remote edits through the
definition revision, even when the previous list was empty. During rapid
switches, an old page can temporarily block the new collection. On release,
pagination retries only for the current collection if its sentinel is still
visible and armed.

## Interaction and asynchronous results

Article shortcuts respect handled events, input composition and open modals.
Settings, mobile Options and shared dialogs use `services/dialogFocus.js` to
wrap keyboard focus among enabled, visible controls. Mobile Category choices
are buttons and Escape returns focus to the opener.

The Assistant requires a nonempty `complete` event. Partial text is provisional.
An interrupted stream releases the input and shows a local error. That error
is excluded from subsequent conversation history.

Selection preferences cannot save fallback values after a failed load. Retry
loads the account values. Independent writes settle before the form unlocks.
Successful link and scrolling preferences take effect even if another save
fails. Score controls stay locked during submission, and late saves cannot
apply score thresholds to a replacement session.

## Where to make a change

Paths below are relative to [src](src/). The [glossary](../GLOSSARY.md)
defines Article, Feed, Category, Smart Folder and Event.

| Task | Start here | Keep this boundary | Relevant tests under `tests/` |
| --- | --- | --- | --- |
| Add a row or Reader control | [Article](src/components/articles/Article.vue), [Article actions](src/components/articles/helpers/articleActions.js) and [Reader](src/components/articles/ArticleReaderLayout.vue) | Keep input, focus and accessible feedback in the rendered view. Share persistent operations across layouts. | `article-feed-lifecycle`, `article-actions` |
| Change read, unread, saved or opened-original behavior | [Read state](src/components/articles/feed/readState.js), [Article API](src/api/articles.js), [Article state actions](src/services/articleStateActions.js) | Capture the originating Article and selection. Assign durable work to the account and apply its outcome once. | `article-feed-read-state`, `offline-interaction-api` |
| Fix a count | [Article counters](src/store/articleCounters.js), [overview](src/store/overview.js) | Reconcile changed IDs and displayed groups separately. Keep server membership and Smart Folder limits authoritative. | `data-store-overview-counts`, `countRequests` |
| Add a filter or change presentation | [Selection](src/store/selection.js), [ArticleFeed](src/components/articles/ArticleFeed.vue) | Change membership or sort through the collection key. A presentation-only change can keep the collection. | `view-mode-persistence`, `article-feed-loading-races` |
| Change pagination or completion | [Pagination](src/components/articles/feed/pagination.js), [collection](src/components/articles/feed/collection.js), [snapshot scope](src/services/articleCollectionState.js) | Validate a complete page before installing it. Decide completion and bulk scope from logical results. | `article-feed-collection`, `article-pagination-observer` |
| Change virtualization or scroll marking | [Article window](src/composables/useArticleWindow.js), [visibility](src/components/articles/feed/visibilityTracking.js), [observations](src/components/articles/feed/observations.js) | Keep layout geometry, evidence collection and read eligibility separate. | `article-virtualization`, `article-reading-time` |
| Change polling, retry, pull or reconnect | [AppShell](src/AppShell.vue), [overview](src/store/overview.js) | Choose a refresh path below. Only [Feed refresh](src/store/feedRefresh.js) starts a crawl from the shell. | `app-shell-recovery`, `mobile-pull-to-refresh`, `feed-refresh-store` |
| Change login, logout or account recovery | [App](src/App.vue), [auth](src/store/auth.js), [reading session](src/store/readingSession.js), [API client](src/api/client.js) | Fence late responses by the session that started them. | `auth-session-lifecycle`, `session-store-reset`, `offline-startup` |
| Change offline replay or cross-tab updates | [Synchronization](src/services/articleSynchronization.js), [offline database](src/services/offlineDatabase.js), [coordination](src/services/offlineCoordination.js), [reconciliation](src/components/articles/feed/reconciliation.js) | Separate durable action order, notification order and background count sharing. | `article-synchronization`, `offline-coordination`, `offline-rendering` |

## Shared presentation and transport

- [Toolbar selection](src/components/shell/toolbarSelection.js) keeps desktop
  and compact selection actions aligned. Layouts own their controls and labels.
- [Article layout](src/components/articles/articleLayout.js) shares collection
  inputs, progress, end-state inputs and command dispatch. Reader and the stream
  retain their different row sets and scroll behavior.
- [Webhooks](src/api/webhooks.js) unwraps the server's `webhooks` list and
  `webhook` detail responses. [Feed refresh](src/api/feedRefreshStream.js)
  sends bearer credentials in the request header and owns reconnect timing.
- [Server events](src/api/serverEvents.js) reads complete event blocks for
  Feed refresh and the [Assistant](src/api/agent.js). A new response starts
  with a fresh decoder. Closing a stream stops delivery even within a buffered
  chunk. Only Feed refresh uses server retry delays. The Assistant requires a
  final answer and never automatically replays a prompt.

## State ownership

Vue components render and translate user intent. Composables own reusable
reactive behavior. Pinia actions coordinate shared state. API wrappers own
transport and parameter normalization. Services implement operations that
need to survive row removal or can run independently of a component.
Express validates identity, visibility and persisted results. Check the
[Article routes](../server/routes/article.js) and [controller](../server/controllers/article.js)
before changing response assumptions.

- **Session.** The root accepts login, restored identity or offline startup
  through `activateSession`. Auth owns the token and authentication generation.
  Reading initialization binds the API origin, user ID and account UUID to the offline store
  and action queue. Clearing or replacing a session stops work and resets each
  store. The API client ignores stale 401s even if the same token returns.
  A durable account epoch protects replay across tabs.
- **Shared state.** Selection owns the query and presentation. Overview owns
  navigation structure, counts and resource failures. UI owns dialogs, drafts
  and fatal errors. Offline reading owns downloads and replay status.
  `readingSession.js` coordinates these stores without owning another copy.
  Selection and overview can consult one another inside actions or getters.
  Keep initialization independent. See the [store dependency table](src/store/README.md#store-dependencies).
- **Collection.** ArticleFeed owns the accepted selection, loaded IDs,
  displayed rows and request generation. Navigation clears the previous
  collection. A refresh retains it until replacement data validates.
  Cursor requests retain their original page size. Supplemental rows and
  Reader recommendations do not advance the cursor. Date-limited and
  new-only bulk actions restrict the matching IDs to the loaded snapshot.
- **Rendered window.** Stream rows and the Reader list use stable IDs and
  logical indexes. Reader detail owns reading evidence. Scrolling its list
  alone does not read Articles. An observer exit must belong to the current
  element. Unmounting alone cannot establish that an Article passed above
  the viewport. Keep keyboard targets, playback and focus alive during
  window changes. See [layout and virtualizer contracts](src/components/articles/README.md#tanstack-virtual-compatibility).

## Write and synchronization contract

1. **Classify the operation.** Exposure and attention can be batched in
   groups of up to 25 through `/api/articles/observations`. They cannot
   assign read state. A manual unread choice takes precedence over automatic
   reading. Operations requiring server resolution, including Event expansion,
   follow their specific API paths.
2. **Capture intent.** Queue eligible status and saved assignments in
   IndexedDB for the active account. Preserve the receipt identity of a
   dispatched action across retries. Opened-original clicks increment while
   explicit toggles assign. The action service serializes overlapping IDs
   and publishes authoritative opening counts even if the row has gone.
3. **Reconcile once.** The initiating control owns the optimistic count
   change. An empty `readArticles` means no transition. An Event can change
   multiple Articles but contribute one displayed group. Decrement the
   originating Smart Folder only while still selected with an unread filter.
   Refresh overlapping folders. Never infer membership from a visible row
   or decrement every folder. Hot and unread-in-Hot are different queries.
4. **Replay and notify.** An account lease coordinates writers. Replay
   validates the account using the [identity-only option](../docs/rssmonster-api.md)
   on `POST /api/auth/validate`. Reconnect and saved-session
   startup use the same check. See the [startup sequence](src/store/README.md)
   for the account check and the independent capability request.
   Replay sends up to 50 actions through
   `/api/articles/sync-actions`, acknowledges receipts and refreshes counts.
   After a short automatic batch, reads waiting for 600 ms can continue
   under the same lease. Younger reads wait out the remaining window
   even if a peer or poll requested replay during the write. A pending manual
   action can continue immediately. Explicit forced replay drains the queue.
   Retryable actions retain precedence. A failed count reconciliation can
   remain pending even after all writes were accepted. Peers apply account
   notifications in order, layer pending intent over the latest collection
   and refresh their scoped counts. Hidden tabs defer row reconciliation.
5. **Share only equivalent reads.** [Count requests](src/services/countRequests.js)
   can share background work through Web Locks and BroadcastChannel.
   Match account and request kind, including grouping and developing Event
   filters for overview counts. A missing participant or unavailable
   coordination falls back to a direct request. This mechanism neither
   serializes writes nor guarantees that every tab paints simultaneously.

## Choose a refresh path

| Intent | Entry point | Completion contract |
| --- | --- | --- |
| Poll or check arrivals | `getOverview`, `refreshNewArticles` | Refresh navigation and check the unread boundary without replacing a working list. Split loading can finish structure while counts load separately. Initial Briefing waits for count-dependent filters. |
| Retry or reload the shell | `forceReload` | Acquire the guard before synchronization. Observe the overview and Article refreshes together. Only current, applied results clear the overview error and resume polling. |
| Pull to refresh | `refreshArticlesFromDatabase` | Keep visible content during refresh. Complete the gesture with `success`, `cancelled` or `failed`. |
| Explicit mobile list reload | `reloadArticleListFromDatabase` | Rebuild with `fetchArticleIds` and refresh the overview. This can clear the existing list. |
| Reconnect | `recoverConnectivity` | Share one recovery promise, validate identity, synchronize, restore overview then refresh the mounted feed. Restore offline read-only mode on supersession during offline recovery. |
| Fetch new feed content | `refreshFeeds` → `feedRefresh.startRefresh` | Track a crawl job and handle completion in the shell. Reading stored results does not start a crawl. |

For a combined refresh, `refreshApplied` waits for every started request.
A rejected non-cancellation is a failure. Cancellation or a fulfilled
`false` prevents success. Synchronization separately returns `false` when
there is no work, so its result cannot serve as a refresh-success flag.
Guard both errors and cleanup against ownership changes. For example,
a failed older view-mode save must allow a newer choice in the same session
to persist. Processing failure groups, occurrences and details each need
their own request generation.

## Verification and accepted exceptions

From `client/`, run the focused Vitest files above with the `.test.js`
suffix, then `npm run test:coverage`, `npm run lint` and
`npm run verify:build`. Use the [browser workflow](tests/browser/README.md)
for geometry, navigation and count behavior and [PWA testing](PWA_TESTING.md)
for offline startup and recovery.

| Check | Target or guard | Interpretation |
| --- | --- | --- |
| Correctness | All IDs in order, no unintended writes, all settled counts correct | Compare with persisted state after pending writes, reloads and selection changes. Preserve capped Smart Folder results. |
| 5,000-Article rendering | At most 4,000 elements, 180 MiB after GC, 8 px drift and 40 ms backward p95 | Run layouts sequentially. Desktop Headlines at 39–45 ms was accepted. This exception is specific to that probe. |
| 1,000-Article scrolling | At least 55 moving FPS, at most 90 MiB sampled heap | Repeat under low contention before attributing a slowdown to rendering. |
| Real API matrix | At most 10% growth in traversal time or traffic, 2 s settling p95 and 3 s worst continuous recovery | Measure background identity checks separately from full startup validation. Record concurrent workloads and dependency availability. |
| Build | [Bundle budgets](bundle-size-budgets.json) and 1,420,000 bytes of precache | Enforced by `verify:build`. Keep essential startup dependencies available offline. Review [dependency findings](BUNDLE_SIZE.md#client-dependency-review-phase-5) before upgrades. |

Visible Articles can stay unread until scrolled past or explicitly marked.
[ArticleListView](src/components/articles/ArticleListView.vue) shows the end
panel for Expanded, Summarized and the Reader stream fallback. Desktop
Headlines uses the [sidebar](src/components/sidebar/README.md) for bulk
completion. Its default action covers the matching selection, including
unloaded Articles. A transient count difference during pending work is distinct from a
settled mismatch. The [measurement log](tests/browser/article-benchmark.md)
records the workloads and results separately from these targets.
