# Articles

## Purpose

The article area is the primary browsing and reading surface in RSSMonster. It turns the active feed, category, status, tag, search, briefing, or smart-folder selection into a navigable collection of articles.

The experience is designed for two related activities:

- Scanning many articles quickly to decide what deserves attention.
- Reading selected articles with enough context to understand their source, relevance, and relationship to other coverage.

The interface should feel calm, dense, and content-first. Titles and article content have priority over controls. Status, relevance, and organization are communicated with compact icons, labels, and subtle selection states rather than decorative cards or large interface elements.

## Shared collection behavior

[Article layout](articleLayout.js) defines the collection inputs for Reader and
the stream. Both use the same loading, count, Briefing and end-state rules and
dispatch the same keyboard commands. Each layout supplies its own selectable
rows, dismissal state and focus behavior.

Reader navigation skips related Articles and recommendations displayed in the
detail pane. Reader excludes recommendations from end-of-list unread checks.
The stream uses the active Headlines row or the Article nearest the viewport
when needed. With no selection, moving forward starts at the first row and
moving backward starts at the last. The shared code leaves scrolling and
virtual row mounting to the layout.

## Experience model

Expanded and Reader-detail metadata show publisher-declared “Original source”
attribution when available. Expanded also shows the combined date/feed provenance. Source links accept
only HTTP(S); title-only or ID-only attribution remains text. Attribution is not a
claim that the source is verified or that reports are independent.

Expanded and Reader-detail bylines render the ordered canonical authors list, linking each available
HTTP(S) profile separately. Missing profiles remain text; URL-only authors display
the profile hostname. Legacy articles retain their complete unsplit byline. Compact
and Reader-list labels use the joined compatibility byline. Reader detail omits the
repeated source header and combined date/feed badge; the middle list supplies that
context. Author and Original source badges remain available in Reader metadata.

The article area has three layers:

1. The collection, which represents the current selection and loads articles incrementally.
2. The layout, which determines how the collection is browsed and read.
3. The article presentation, which combines the title, context, signals, media, and content available for one article.

Changing the current selection starts a new collection. Results from an earlier selection must not replace the newer one if they arrive late. Related and duplicate articles can be temporarily inserted into the collection, but they remain visually and behaviorally connected to the article from which they were opened.

## Layouts and reading modes

### Expanded

Expanded presents complete articles one after another. It is intended for continuous reading and preserves the full header, metadata, relevance signals, media, and available article body.

Articles are separated with restrained dividers. Related articles inserted below a parent receive a distinct but subtle background so the grouping is visible without interrupting the reading flow.

### Summarized

Summarized keeps the same article context while displaying the first 100 words of canonical `contentText` as a plain-text preview. This preview does not require AI-generated content. It is intended for faster scanning when full source content would be too long.

### Summary bullets

The bullet-summary view presents extracted summary points instead of the full body. When no summary is available, that absence is stated directly.

For unread articles with a predicted reading affinity, the amount of summary detail can vary. Articles expected to deserve deeper attention show more detail, while skimmable items show less. Low-affinity items can suppress a lead image so visual weight follows expected relevance. This adaptation is a reading aid, not a permanent mutation of the article.

### Headlines

Headlines emphasizes article titles. Each row contains an explicit read-state control, the feed identity, title, concise metadata, time, saved control, and an overflow menu. Read rows are visually quieter than unread rows.

Selecting a row expands its available content beneath the headline. Opening another row closes the previous reading context and treats the previous article as reviewed. A compact row without usable preview content says so and provides a direct route to the original article.

Headlines is optimized for higher-volume browsing and therefore loads larger groups of articles than content-heavy modes.

### Reader

At desktop widths of at least 1024px, Reader uses an article-list pane and a
selected-article pane alongside the shell's left sidebar. `ArticleReaderLayout.vue`
owns both scroll surfaces and the grid: `minmax(340px, 38%) minmax(0, 1fr)`.
`ArticleFeed.vue` owns the existing responsive switch; below this width Reader
falls back to the article stream.

The list header keeps the collection title/count, date filter, **Details**, and
bulk menu on one row, with 6px gaps and 12px horizontal padding. Long collection
names and date labels truncate; date labels retain their full accessible name and
tooltip. Details opens unread/event/source totals and selectable top tags below
the header. The bulk menu offers visible-row read/save/opened actions and actions
relative to the selected article; visible actions use the on-screen list rows,
rather than all loaded articles.

The selected article has a sticky `ArticleReaderToolbar.vue` outside the article
body's touch handlers. Read/unread, save/unsave, and Open original actions sit on
the left. The right group contains **Aa**, headphones when speech is supported,
expand/restore, and the three-dot article menu. Related Reader articles retain
their own article controls without duplicating the selected article's toolbar.
All controls use the existing dropdown, icon, focus, and theme conventions.

- **Text size:** Aa uses `AppDropdown.vue` with Small, Medium, and Large radio-menu
  items. Selection applies immediately, closes the menu, and returns focus to Aa.
  `ArticleReaderLayout.vue` owns `readerTextSize` and passes it to selected and
  related Reader articles. `services/readerTextSize.js` validates and stores only
  `small`, `medium`, or `large` under `rssmonster.readerTextSize`. Initialization
  restores the saved value; missing, invalid, or inaccessible storage defaults to
  Medium. Storage failures do not prevent changing the current size.
- **Listen:** `composables/useArticleSpeech.js` uses `window.speechSynthesis` and
  `SpeechSynthesisUtterance`. The first click starts; further clicks pause/resume
  the same utterance. The active toolbar state indicates speaking. Unsupported
  browsers hide the button. `getRenderedArticleText` in `articleContentService.js`
  reads the current `[data-reading-content]` subtree, excluding controls,
  navigation, hidden content, embedded media, and known publisher ad wrappers.
  It excludes the article heading and metadata. Changing articles, leaving
  Reader, or unmounting cancels playback; queue ownership prevents overlapping
  Reader utterances and stale callbacks resetting a newer session. Audio is
  neither generated on the backend nor stored; voices and playback depend on the
  browser's speech implementation.
- **Expand:** `readerExpanded` is local to the Reader layout. The grid's list
  column transitions to zero over 180ms; the sidebar stays outside this change.
  The list becomes invisible and inert while both panes and the selected article
  remain mounted. Restore returns the normal grid sizing without resetting the
  selection, scroll surfaces, metadata interactions, or speech session. Reduced
  motion disables the transition. Keyboard navigation still selects articles,
  without attempting to focus the hidden list.

The feed favicon (or RSS fallback) leads the metadata bar below the title.
`ArticleReaderMetabar.vue` measures registered `ArticleReaderBadge.vue` instances
with ResizeObserver and MutationObserver. Badges that fit remain on one row;
only trailing badges that overflow move into the three-dot disclosure. The first
badge's label truncates at very narrow widths. The disclosure disappears when all
badges fit again. Vue Teleport moves the existing badge controls into their overflow
slots, preserving handlers and reactive state; outside press and Escape close the
panel. Expanded and Headlines modes retain their existing metadata presentation.

Changing the selected Reader article marks the previously selected unread article
as read. The first article is selected automatically for a new non-empty collection.
Text size and expansion do not change article read state or request new content.

Focused regression coverage includes `reader-article-toolbar.test.js`,
`article-reader-metabar.test.js`, `article-speech.test.js`, `reader-expand.test.js`,
`reader-text-size.test.js`, `unread-selection-context.test.js`, and
`reader-visible-bulk-actions.test.js`. Real-browser checks should also verify
centered toolbar contents, metadata overflow, list-header fit at the 340px list
minimum, both themes, reduced motion, scroll preservation, and computed typography.
Speech unit/browser UI checks can mock synthesis; audible voice quality and native
playback require verification in the target browser.

## Collection loading

Collections load incrementally. The initial response can include the first articles immediately, and more details are fetched as the user approaches the end of the rendered list. Loading begins before the exact boundary is reached to keep scrolling continuous.

Pagination observes the existing bottom sentinel relative to the active list scroller:
Reader's middle list, Expanded's scroll surface, the shell article pane, or the
browser viewport when mobile CSS leaves those surfaces unscrolled. The bottom-only
prefetch margin is centralized as `ARTICLE_PREFETCH_MARGIN` in
`feed/visibilityTracking.js` (currently `0px 0px 800px 0px`). Observation stays
attached across page appends; only a changed root or target reconnects it.

Each accepted entry consumes permission for one next-page request. Request
completion and observer recreation do not restore permission. An observed exit
and subsequent entry permit another automatic page. Short or empty rendered pages
with more results can be advanced explicitly with **Load more articles**; they do
not automatically fill the viewport. The next-page request lock survives collection
replacement, while the existing generation check rejects the old response.

A failed continuation keeps the loaded Articles visible and blocks completion in
both layouts. Retry uses the same cursor or legacy ID range after a network error.
A missing detail invalidates the page before any progress is recorded. Retry
reloads the collection for missing legacy IDs because a deleted ID may have
disappeared from the results. An empty terminal cursor page with no listed IDs
remains valid. The final action counts distinct unread collection members.

While automatic reads are still being saved locally, the last page shows
**Updating read status…** in place of completion. Both layouts and the action
handler use the pending set for the current collection. Switching folders
starts a fresh set. Earlier saves can finish without releasing the new guard.
A failed save leaves the Article unread after the bounded retries finish.

Expanded and Headlines retain the full list and its DOM positions for visibility
tracking. Vue reuses unchanged cards across unrelated status updates. Replace
the Article when changing its properties or include any new in-place field in
the card's memo dependencies. Keep keyboard selection and focus in that list.

When an empty unread snapshot gains arrivals, the banner and empty state both
offer a way to open the updated collection. A refresh preserves the existing
snapshot until the reader chooses to load the results.

Regression coverage lives in `article-pagination-observer.test.js` and
`article-feed-loading-races.test.js`. Unit tests exercise browser notifications and
pagination state; they cannot establish real clipping, scroll anchoring or network
lead time. Browser verification should check desktop, tablet, mobile, Reader and
Expanded roots; grouped/ungrouped events; search/filter replacements; all five
sorts; fast scrolling and a delayed response. Confirm requests start with positive
distance remaining to the list end, one request remains active, and a short append
that stays intersecting needs an explicit load or an exit/re-entry. Also resize
across layouts while a page is pending. Mobile Safari touch/viewport behavior and
latency against real feeds require device verification.

### Selection and replacement

[Article collection state](../../services/articleCollectionState.js) distinguishes
the accepted selection from the current navigation filters. The collection
`container` holds ordered, loaded IDs. Legacy pagination keeps the full ID list
separately. Supplemental Articles can appear on screen without joining the snapshot.

| Action | Selection and lifetime |
| --- | --- |
| Start a collection | Apply the current age and date filters. Retain the accepted selection for subsequent cursor pages. |
| Mark matching Articles read from the sidebar | Resolve the current filters at the click, before waiting for the account lease. Disable Event expansion for publication boundaries. |
| Complete the loaded collection | Capture the accepted selection and copy the loaded IDs before waiting. New-only and publication-bounded collections restrict local changes to those IDs and disable Event expansion. Keep the original grouping for reload. |
| Mark visible Articles read | Use the clipped viewport at the gesture. Exclude recommendations. Reader list actions also exclude inserted cluster members. |

Navigation resets visibility, read tracking, pending offline patches and pagination.
A content-preserving refresh first prepares the replacement, including any legacy
detail request, without writing into the displayed collection. Check the request
generation after asynchronous preparation and reset before installing results.
Only the owning request can release its loading flag. An earlier read can still
require count reconciliation after navigation, but cannot flush the new collection.

The server includes page size in the cursor query. Each cursor collection
keeps the size requested for its first page through layout changes. A fresh
collection or successful replacement uses the current layout's page size.

## Article header

The article header presents the title as a link to the original publication. Opening that link records that the article was opened original.

Original clicks increment the server count. Explicit menu actions mark or
unmark it. The session action orders overlapping single and bulk requests by
Article ID, including across Reader selection changes and row unmounts. Each
click is retained. Unrelated Articles can proceed independently.

The server returns `openedOriginalCount` for one Article or an array of
updated Articles. The existing account-scoped notification carries these
counts and invalidates membership once. Mounted feeds in the same tab and
other tabs patch matching loaded Articles without replaying read or saved
deltas. The pending menu state follows the Article across remounts in the
initiating tab. Ending the session detaches old requests and queued work.

Compact icons before the title explain the article type or why it may deserve attention. They can identify:

- Recognized social, publishing, development, or podcast sources.
- Video content.
- A developing story.
- Previous clicks.
- Saved or hot status.
- Recommendation relevance.
- Membership in a larger event.

Source-specific and media-specific icons take precedence where they explain the format more clearly than a generic relevance icon. The intent is to provide fast recognition without turning the header into a crowded badge row.

Article metadata uses **Positive learned preference** and **Negative learned
preference** badges, based on the stored `interestScore`, independently of the
overall recommendation score. The badges require nonzero, finite interest.
When ranking attribution is available, the badge opens **Why this article was
ranked**, including the preference direction and the existing ranking signals.
Without attribution it remains a static badge. Neutral or missing personal
interest does not receive a preference badge. No scoring or ranking
formula is computed in the client.

Reader detail keeps the title focused on the article. The selected article exposes
read/unread directly in the sticky toolbar and also in its article actions menu.

Event expansion is labeled **other articles in this event**, with the number of
other members. It fetches Event members and inserts them into the reading layout;
it is not a general similarity search. The **Same story, different sources**
source badge opens a popover of the same Event's coverage from other feeds.
Its count represents distinct feeds, which may share a publisher or reporting;
it does not establish reporting independence. The
**Developing story** icon opens other Event coverage from its developing article.
These controls differ from expanding deterministic duplicates.

## Article actions

The three-dot menu holds actions that should remain available without occupying the main reading surface. These include:

- Marking or unmarking a saved.
- Marking the article as read or unread in reader mode.
- Marking an article as not interesting.
- Asking for more content like the current article.
- Muting the feed for seven days after confirmation.

Marking an article as not interesting saves negative preference feedback without removing it from the current rendered collection. More like this, Not Interested, and source muting show dismissible success notices after the API succeeds; mute notices include the confirmed end date. Saved and openedOriginal changes are reflected in the article and in applicable collection counts. Repeated input is ignored while the same change is still being saved, preventing accidental double updates.

On mobile portrait screens, swiping an article to the right reveals a saved action. Crossing the action threshold toggles saved state; ordinary vertical scrolling must not trigger it. Links and controls inside the article remain independently usable.

## Metadata and labels

A horizontal metadata area follows the title. Reader detail uses the adaptive
single-row badge bar described above. Other layouts retain their existing wrapping
metadata area. Context includes:

- Relative publication time.
- Author or feed name, linked to the feed's origin.
- Number of distinct feeds covering an event, shown as sources.
- Similar-article count.
- Duplicate count.
- Rule-assigned tags.
- Category and regular tags.
- Quality, advertising, tone, and writing-quality assessments.

Category and tag labels are navigation controls. Selecting one changes the article collection to that context.

Assessment labels are shown when they provide information beyond the neutral baseline. On small portrait screens, some assessments become compact icons to protect space. Their meaning remains available through accessible labels or explanatory text.

## Relevance signals

An article can include a secondary signal bar for stronger relevance evidence. Current signals communicate:

- High overall or recommendation quality.
- Trending or major-event coverage.
- An official source.
- A trusted source.

**Official source** identifies an article URL matching a configured enabled
organization-domain rule; its hover text explains that it does not verify
provenance or independent reporting. Official and trusted-source labels identify
the organization or feed where available. A major-event signal takes precedence over the weaker trending signal. These signals explain why an article may matter; they should never compete visually with the title or body.

## Similar, event and duplicate articles

Similar-article labels are interactive when grouping is active. Selecting one reveals the other articles from the same event immediately below the parent article. Selecting it again collapses that group.

If a related article already exists elsewhere in the loaded collection, it is moved into the expanded group instead of being displayed twice. Server ordering is retained, and the parent article itself is not repeated among its children.

Duplicate labels behave similarly. They reveal duplicate versions directly after the canonical article and collapse them on a second selection.

Related and duplicate rows are supporting context. Their presentation should make the parent-child relationship understandable while still allowing each article to be read and acted on normally.

## Content and media

The article body is assembled from the best available content, with article text preferred and the feed description used as a fallback.

Presentation depends on the active reading mode and on whether meaningful text, images, summaries, or video metadata are available:

- Expanded and Reader modes render the available rich article content.
- Summarized mode presents the first 100 words of canonical `contentText`.
- Bullet mode presents the available summary points.
- Headlines reveals rich content only for the opened row.

If no usable preview exists, the interface does not leave an unexplained blank area. It states that no preview is available and offers the original article instead.

An empty tag-scoped collection names both the active state and tag, such as **No unread articles tagged Security**. The tag remains selected so the user can clear only that tag or switch to the complementary Read or Unread collection without losing the tag context.

### Images

An article image is used as a fallback lead image only when the article has readable text and that same image is not already present in the body. This prevents duplicate imagery.

Known or discovered image dimensions guide the presentation:

- Wide, substantial images can become lead images.
- Portrait images can sit beside opening text.
- Smaller or near-square images use a compact thumbnail treatment.
- Tracking pixels, extreme aspect ratios, very small images, and failed images are hidden.

Images remain constrained to the reading width and become single-column on small screens. Their original proportions should be respected.

### Video

Video articles use a poster-style presentation with a thumbnail when available, a clear play affordance, and optional provider and duration information. The poster opens the original media destination, falling back to the article itself when necessary.

Recognized embedded video references inside article content are presented as responsive players. Media navigation and image loading accept normal web destinations only.

### Structured media contract

The article API exposes one normalized `media` object. Video and audio use a primary `url` with
optional `mimeType`, `sources`, `tracks`, `thumbnailUrl`, and duration metadata. A single image uses
`type: image`; galleries use `type: gallery` with compact image `items`. The client accepts only
HTTP(S) destinations, uses native controls for direct browser-playable media without autoplay, and
keeps provider video cards on their established poster-link path. Gallery and image assets already
present in sanitized article HTML or selected as the lead image are omitted. Unknown attachment
types receive a safe open/download link when they expose a valid web URL.

## Viewport-aware reading state

Article exposure is tracked so the application can assist with read status without requiring constant manual input.

`feed/visibilityTracking.js` accumulates monotonic (`performance.now()`) reading time
for one active article while the document is visible and readable content overlaps
the actual reading viewport, clipped by enclosing scroll containers. Headline-only
rows and content placeholders do not qualify. Reader uses its selected article;
Expanded uses the article nearest the upper-middle reading line, with a small
stability margin when scrolling between cards, including gaps: another article must
be more than 24px closer before replacing the current visible article.

Headlines rows record exposure with zero seconds
and no read-state change. Opening Headlines content starts timing only when that content
enters the viewport. Existing firstSeen values are preserved. Exposure is deduplicated
locally per collection; hidden documents do not generate exposure writes.

Signed-in readers queue online observations separately from read assignments.
The first observation starts a two-second timer. A batch of 25, collection
change, backgrounding or unmount flushes the queue. Reader navigation closes
the previous Article’s timing interval without forcing a network request.
Event reads still use the ordered read path. Only the observed Article
receives attention evidence.

Attention is saved when the active article changes, including already-read articles
and when automatic mark-read-on-scroll is disabled. Read-state settings and the
passed-article pool do not gate attention tracking. Outbound links retain their existing
click recording; no external reading duration is inferred from those clicks.

Stationary reading counts toward ordinary attention until the inactivity grace
expires. Configure it with `VITE_READING_IDLE_GRACE_SECONDS` (positive seconds,
default 30). Hidden and unfocused windows pause timing. Late timer callbacks
cannot recover idle time.

Wheel, touch and keyboard scrolling in the active Article and selecting its text
confirm the preceding reading interval and renew the grace period. Deliberately
switching Articles in Reader or Headlines also confirms the previous interval
before the deadline. Opening an Article, sidebar activity and automatic scroll
corrections do not confirm reading. Only confirmed intervals contribute to
`engagedSeconds`. A passive revisit cannot refresh a prior deep read.

Intervals are finalized on hiding, article navigation, collection replacement,
layout changes and unmount. Resuming starts a fresh interval. Duration stays local
to the collection; attention-only summaries use `POST /api/articles/observations` without
requesting a read-state transition. Summaries have bounded retries, but delivery
on page exit is best effort. Queued summaries are compared in rounded seconds.
unchanged summaries are not resent. An ambiguous network failure may still duplicate
an observation because the endpoint has no request identifier.

The seen endpoint accepts independent `recordObservation` and `markRead` booleans.
When both are false, leaving the viewport completes locally without a request or
a retry. A first observation can still carry zero seconds. A later increase in
rounded reading time still sends an attention update.
Single-Article observation requests set the former and explicit read actions set only the latter
and send zero seconds. Previously accumulated eligible time remains available for its
own summary. Event siblings receive read-state changes only, never exposure or attention.
Legacy `selectedStatus` callers remain supported; a zero-second legacy mark-read is
state-only.

`readingWordCount` captures normalized rendered text for the reading presentation,
including summaries, without transmitting the text itself. The server validates the
count and retains its existing 200-wpm estimate, 15–300-second clamp and bucket thresholds.
Older callers fall back to canonical text or the existing HTML-to-visible-text helper.
Changing presentation saves the old duration/count before starting a new measurement,
so full-body time is not evaluated against a shorter summary. Empty displayed text
cannot qualify as a read.

In continuous stream modes and Headlines, scroll completion normally requires a visible Article to pass above the viewport. The [reading contract](../../../../docs/marking-articles-read.md#mark-as-read-while-scrolling) also requires intentional rapid forward scrolling to cover loaded Articles crossed between frames. For wheel, touch and keyboard scrolling, the feed compares the first previously visible row with the current reading edge. It queues passed Articles through the normal read path without creating exposure or attention for skipped rows. Temporary disappearance below the viewport does not imply completion. Saving the seen state is retried a limited number of times when a transient failure occurs, and local read state is reconciled with the saved result.

Headlines and Reader use deliberate selection changes as the completion signal. Opening another Headlines row or selecting another Reader article marks the previously open unread article as read.

Users can explicitly switch any article between read and unread with the available status control or keyboard action. Explicit choices take precedence over passive observation. Marking an article unread does not erase its historical first-seen value or captured viewing duration, and later viewport changes must not silently reverse the user's deliberate choice.

Bulk read actions are explicit and can update the loaded collection or a relative portion of the reader list. Collection counts are refreshed after these actions so navigation and article state remain consistent.

## Keyboard interaction

Keyboard navigation supports high-volume reading without requiring pointer movement:

- Down Arrow or `J` moves to the next article.
- Up Arrow or `K` moves to the previous article.
- Enter or `O` opens the selected original article.
- `M` or `R` toggles read status.
- `S` toggles saved status.
- Uppercase `R` refreshes the current collection.
- `/` moves focus to search.

Shortcuts do not run while the user is typing, editing content, using a modified key combination, or interacting with another control. Selected rows remain focusable and are kept within the visible area as keyboard navigation moves.

## Collection context

Daily briefing collections include briefing-specific context before their articles.

Unread collections provide date and age filters alongside collection context.
The stream context adapts to narrow screens; desktop Reader uses the compact
list-header controls described above, with collection totals under Details.

Smart folders have an overview that presents saved query-based collections as a responsive grid. Each folder shows its name and query and opens the corresponding article selection. When no smart folders exist, the overview explains their purpose rather than showing an empty grid.

## Loading, empty, and end states

The article area always explains what is happening:

- While a collection loads, a lightweight branded loading state and article-shaped placeholders preserve the expected layout.
- When no articles match, the empty state offers clear filters, refresh feeds, and explore smart folders as recovery paths.
- When every article has loaded, the end state confirms completion. Expanded and Reader only say
  "Everything is already read" when no loaded Article remains unread and the unread count is zero.
  Hot and other collections without a bulk action can still have unread Articles. In that case
  they show just the end heading.
- At the end of an unread collection, the prompt reports how many Articles remain unread. Users can mark those Articles as read or dismiss the suggestion.
- With scroll marking enabled, the final Expanded unread page reserves a viewport of space for completion. Scrolling past the last Article uses the normal visibility threshold. Loading the last page or stopping with the Article visible leaves it unread.
- The Reader list keeps its rows mounted and reuses unchanged previews. Scrolling the list alone preserves selection. Selection changes still flush reading time immediately. The first recommendation request loads immediately and subsequent navigation within the list waits 200 ms for selection to settle. Changing selection cancels obsolete work.
- Closed Article menus retain the associated menu element and mount actions only while open. This reduces the live DOM while preserving the trigger and keyboard navigation.
- If new unread articles arrive after completion, the collection offers an explicit refresh instead of changing position unexpectedly.

Motion in loading and completion states is restrained and respects reduced-motion preferences.

Mobile pull-to-refresh uses a separate content-preserving request path. Existing articles remain rendered until the refreshed ID list and first page are ready, and stale refresh responses cannot replace a newer selection. This database refresh does not crawl publisher feeds.

## Options API helper contracts

Article helpers remain grouped by behavior rather than merged back into `Article.vue` or `ArticleFeed.vue`. Their contracts are intentionally different:

| Helper | Contract | External component dependencies |
| --- | --- | --- |
| `feed/clusterInsertion.js` | Pure collection transforms with a thin Options API adapter | The adapter reads and replaces only `articles`; missing-parent reporting is an explicit pure-function input. |
| `helpers/articleSignals.js` | Pure presentation functions with thin computed adapters | The adapters read article props: quality and recommendation scores, official-source metadata, author, feed, and event. Pure callers pass these explicitly. |
| `feed/collection.js` | Collection state and page preparation | Accepts API data and the relevant arrays and offsets. Legacy responses without first-page details use the existing Article details API. |
| `feed/pagination.js` | Options API lifecycle adapter | Owns request generations, cursor and legacy requests, selection boundaries, installation, retry and observation after rendering. |
| `feed/visibilityTracking.js` | Options API observer adapter | Owns layout element lookup, viewport geometry, observer lifetime and monotonic visibility timing. |
| `feed/observations.js` | Reading eligibility and persistence queues | Takes the selection, timing and retry maps, previous work, a live session check and the write action. |
| `feed/readState.js` | Options API read actions | Applies manual choices, submits Article actions and reconciles local read state and overview counts. |
| `feed/reconciliation.js` | External changes and offline replay | The adapter orders account-scoped notifications. Collection transforms take the latest rows, loaded IDs, patches and pending actions or a downloaded snapshot. |
| `helpers/articleActions.js` | Options API action helper | Article identifiers and props, mutation guards, overview reconciliation, `$emit`, confirmation, and API-backed action methods. |
| `helpers/articleExpansion.js` | Options API action helper | Article identifier, expansion flags, selection grouping, and `$emit`. |
| `helpers/mobileSwipe.js` | Options API gesture helper | Component-owned swipe state, portrait eligibility, saved action, reset method, touch events, and the suppression timer. |

### Article collection lifetime

`ArticleFeed` holds one reactive collection. The ordered `container` contains loaded
result IDs. The displayed `articles` can also include related Articles and Reader
recommendations. Cursor appends preserve separate Reader recommendations while
replacing supplemental rows that become ordinary results. Legacy pagination
advances by requested IDs even when a row was already present.

Navigation clears the old selection immediately. Refresh keeps it visible until
the full replacement page validates. Both use the page size captured at request
time. Cursor continuations keep that size across layout changes. A superseded
request cannot start a fallback after a 422 response or reset scroll after
rendering. `resetCollectionState` clears queued changes and delegates to each
state owner. An in-flight continuation keeps its lock until it finishes.

Reading work retains its original selection and tracking maps. Ordered writes
recheck saved seconds before posting and stop when the session changes.
Exposure alone never marks an Article read. External patches apply to the live
collection after the pending-action lookup so pages appended during that lookup
survive. Local pending values take precedence. Discard restores downloaded
values where available and otherwise uses action base values. Replay leaves
optimistic count changes to the initiating control.

See `tests/article-feed-collection.test.js` for direct contracts and
`tests/article-feed-loading-races.test.js` for overlapping requests.

### TanStack Virtual compatibility

The client pins `@tanstack/vue-virtual` and locks `@tanstack/virtual-core` to
3.13.12. Keep virtualizer-specific assumptions in
[`useArticleWindow.js`](../../composables/useArticleWindow.js). Article IDs
are stable item keys. Each row's `data-index` addresses the current logical
list, which excludes cluster members and Reader recommendations in Reader.

- The measurement directive looks up `elementsCache` by item key. Vue can
  replace the DOM node without changing the Article ID. Measure a replacement
  and call `measureElement(null)` on unmount to release detached elements.
- The resize callback relies on the **private** `itemSizeCache.has(key)` to
  distinguish a first measurement from a change in measured height.
  Before measurement it falls back to the estimated position. Later it
  compares the previous row bottom with the viewport edge. On collapse above
  that edge it keeps the old visible range until the next animation frame.
- Forward scrolling uses `scrollDirection` to check departing rows before
  removal. Focused, playing and keyboard-target rows can remain mounted
  outside the ordinary range. Verify both window and element scroll roots.

Before upgrading, check those contracts against the installed core,
run `npx vitest run tests/article-virtualization.test.js tests/article-pagination-observer.test.js tests/article-feed-lifecycle.test.js`
and `npm run verify:build` from `client/`, then repeat the
[browser scale checks](../../../tests/browser/README.md#large-unread-collection-benchmark).
Check late growth, collapse, scroll restoration, keyboard navigation, Reader
selection and layout changes across the responsive boundaries. Check the
bundle and precache budgets even on patch updates.

## Responsive and visual intent

The article experience adapts rather than merely shrinking:

- Desktop reader mode becomes a single stream below its wide-screen breakpoint.
- Compact rows remove nonessential source decoration on narrow portrait screens.
- Metadata and scoring become denser on mobile.
- Lead images stop wrapping beside text when the screen is too narrow.
- The mobile toolbar hides while scrolling down and returns when scrolling up, keeping attention on content without removing navigation permanently.

Shell geometry remains outside the article collection. `.article-list-view__items` does not add toolbar padding, react to mobile search height, or clip vertical overflow. The active shell or view owns vertical scrolling, while horizontal swipe clipping remains local to `.mobile-swipe-shell`. Expanded and Reader presentations use their own styled native scroll surfaces where their layouts require them.

Light and dark themes must preserve the same hierarchy, selection clarity, readable contrast, and distinction between parent and related articles.

All controls need a meaningful accessible label. Selection and read state must not rely on color alone. Empty content, missing images, unavailable summaries, and failed requests should result in understandable fallbacks rather than broken or silent surfaces.

## Behavioral principles

Future changes should preserve these rules:

- Keep content and titles dominant over interface chrome.
- Make every collection state understandable and recoverable.
- Preserve the distinction between Expanded, Summarized, Summary bullets, Headlines, and Reader experiences.
- Load large collections incrementally without mixing responses from different selections.
- Explain article relevance with concise, secondary signals.
- Keep related and duplicate coverage next to its parent without duplicating rows.
- Adapt media to its usefulness and available dimensions.
- Record first-seen and visible-duration history once.
- Use passive observation only for the initial reading transition.
- Preserve explicit read, unread, saved, and filtering choices.
- Keep pointer, touch, and keyboard behavior consistent with the same article state.


## New unread arrivals

`ArticleFeed` owns arrivals state and actions; each layout renders `NewArticlesBanner`
in its scroll area immediately above the unread context, with matching horizontal insets. Polling
and completed crawls check for arrivals without replacing the visible collection.
The last full unread result's maximum ID is saved in browser storage per account
and scope, independently of the library-wide cursor snapshot. “Show new only”
adds a validated ID expression and explicit unread constraints to the existing
selection, retaining its sort and source filters through subsequent pages and
bulk read actions. “Show full list” removes that temporary constraint and updates
the baseline only after the replacement load succeeds. An empty new-only response
falls back to the full list. Baselines are never written to server settings.


## Unread selection context

The standard list and Reader list share a `UnreadSelectionContext` that scrolls
with the articles. The stream shows result/source counts, publication-date context,
date and age filters, and Save as smart folder for a search. Reader embeds the
compact date dropdown in its single-row list header; counts and Details belong to
`ArticleReaderLayout.vue`, and source/publication context stays in the list rows.
For a search, Reader offers Save as smart folder in a separate section of More
actions, using the same save popup. Empty Reader results retain the context-bar
save action because there is no bulk header. The date follows the first visible article below any sticky shell toolbar, including when
scrolling backwards. There are no separate date groups: existing article order is
preserved, including Recommended order. Both date labels use the same local calendar
day; missing publication dates omit the date section.

The bar uses native intersection observations of layout-owned article elements.
Resize observations account for sticky toolbars sharing the
scroll surface. It does not scan article geometry on scroll or change reading/read
tracking. Reader observes its list rows independently from the selected detail pane.
The component remains available on narrow screens, where its contents wrap naturally.

The age pills show three rolling `publishedAt` cutoffs chosen from the oldest article
in the complete matching result, plus All as the session default. The server returns
`oldestPublishedAt` before the age cutoff and independently of the current page.
Selection-store state stays in the browser session.
The existing collection request carries `publishedAfter`, fixed across cursor pages;
changing the cutoff resets pagination and invalidates older requests. Search, source,
Event grouping and new-only constraints remain intact. Age-limited subsets do not
advance the full unread baseline. Controls remain available when the cutoff returns
no articles so users can widen it again.

The calendar dropdown is an independent, session-only filter defaulting to All dates.
Today, Yesterday, This week (Monday start) and This month use browser-local calendar
boundaries; Custom date includes the entire selected end day. The shared dropdown
owns menu keyboard/outside-click handling, and custom dates use native date inputs.
Calendar bounds intersect the age cutoff and existing search filters. The query
keeps an inclusive `publishedAfter` and exclusive `publishedBefore` across pages.
Scrolling only changes the separate current-article date label, never the filter.


A refresh that needs a separate first-page detail request stages the results
until they are complete. Before resetting the displayed collection it checks
that the request still belongs to the active selection.

Offline read/unread and saved/unsaved controls persist via
`articleStateActions` before emitting visible updates. Bulk offline operations use
explicit loaded IDs; automatic offline reads omit observation evidence. Replay
broadcasts patch local collections with pending overlays, preserving scroll and
selection and avoiding a second optimistic count delta. Online Event/observation
requests keep their existing endpoint semantics and reconcile cached state.
