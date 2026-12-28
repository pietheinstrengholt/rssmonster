# Sidebar

## Purpose

The sidebar is the primary desktop navigation and management surface for RSSMonster. It combines global feed actions, article collection filters, category and feed navigation, and context-sensitive management actions in one content-first column.

The sidebar reflects one shared selection at a time. That selection can identify an article status, smart folder, tag, category, or individual feed. Selected rows receive a distinct visual state, and changing one navigation dimension clears incompatible dimensions so the article list always has an unambiguous scope.

## Layout and behavior

At `768px+`, the sidebar occupies the first column of the application shell grid. It remains in flow and uses sticky positioning rather than a fixed position with a matching content offset. The sidebar and main pane scroll independently within the shell viewport.

The sidebar uses a native 6-pixel scrollbar with a transparent track and theme-aware thumb. Its thumb is transparent at rest—including initial load—and appears on hover or keyboard focus. Visibility is CSS-owned; do not add scroll timers, `.is-scrolling` classes, or DOM mutation merely to reveal the native scrollbar.

### Brand and primary actions

The top of the sidebar displays the RSSMonster logo and name, followed by three primary actions:

- **Fetch new articles** asks the application feed-refresh store to start a feed crawl. While it runs, the sidebar projects shared live progress, including the current feed, processed feeds, new articles, errors, and recent status messages. A standard refresh is used if live progress is unavailable. Completing the refresh reloads the overview and article list even if the Sidebar is not mounted.
- **Add new feed** opens the feed-creation flow.
- **Mark selection read** is the default and marks all matching articles, including unloaded articles, before reloading the overview and article list.
- Enabling **Mark only visible articles as read** in Sidebar configuration changes that same button to **Mark all visible as read**. It marks only on-screen article cards, respecting the viewport and enclosing scroll panes. Reader includes visible list items and the open article; supplemental recommendations remain outside the collection bulk action. This mode updates article state and counts without reloading the list or marking hidden Event members.

These actions remain part of the sidebar's global control area. The read-scope preference is saved per user as `markReadVisibleOnly`, defaults to false for existing and new users, and requires migration `20260929000000-add-sidebar-mark-read-scope.mjs`.

### Smart folders

Smart folders are saved query-based collections. The section appears only when at least one smart folder exists.

Selecting a smart folder replaces category, feed, and tag filtering with the folder's query. The expression owns sorting and grouping, and those toolbar controls remain disabled while the folder is active. Older expressions without presentation tokens use Newest and None. Leaving the folder restores the user's ordinary presentation preferences.

Smart Folder counts show the number of matching Articles up to each folder's result limit. A folder limited to 50 can still show 50 after a read if at least 50 Articles still match.

Marking an Article read or unread refreshes all Smart Folder counts, even when reading outside a folder. This includes scrolling when **Mark as read on scroll** is enabled. For changes confirmed directly by the server, individual reads share a refresh 500 ms after the last change and bulk reads refresh immediately. Queued changes refresh counts after synchronization, including when a connection failure requires a retry. Simply scrolling without marking an Article read or changing selections does not trigger a count refresh.

### All feeds

All feeds provides the global article-status views:

- Daily briefing, when AI features are enabled
- Unread
- Read
- Saved
- Hot
- OpenedOriginal

Each count represents the selected status across all feeds. The Daily briefing count represents the currently configured briefing period and preferences.

These are live application counts. They can increase or decrease as articles arrive, are read or restored to unread, are saved or unsaved, become hot, or have their originals opened. Article actions reconcile applicable counts immediately, while overview refreshes restore the authoritative server totals. The overview also refreshes periodically and after explicit reload operations.

After background overview refreshes, the article list checks for unread arrivals since its loaded snapshot. Unread status is mandatory regardless of the selected view or read/unread search tokens. Source, tag, text search, score, grouping, and result-limit rules remain dynamic. Global unread-count changes alone do not show the row. Selecting it rechecks for matching unread arrivals and reloads only the article list if matches remain, preserving the current selection and saved startup settings. Loading a replacement collection clears the alert and establishes a new snapshot.

Selecting a status changes the meaning of the counts shown for All, categories, and feeds. For example, choosing Saved makes those rows show saved totals, while choosing OpenedOriginal makes them show openedOriginal totals. Selecting the already active status normally preserves the current view; it also exits an active smart folder when necessary.

### Top tags

The tags section shows up to five of the most frequent tags in the active article-status collection and appears only when tag data is available. Its heading names that scope, such as **Top tags in Daily briefing**, **Top tags in Unread**, or **Top tags in Saved**, and tag labels are normalized for display.

Selecting a tag scopes articles across all categories and feeds. Selecting the active tag again clears that tag selection.

Each tag count represents matching canonical articles in the active Daily Briefing, Unread, Read, Saved, Hot, or OpenedOriginal collection. Event grouping may collapse those articles visually, but does not change the article count. Switching status requests a new ranked tag snapshot, and tags without matches in that status do not appear. Daily Briefing tag membership follows its saved period, unread-only, score-threshold, source-diversity, interest-match, and developing-event preferences.

Tag counts are fetched snapshots. They do not change merely because the user scrolls or opens articles; they change when tag data is explicitly fetched again.

### Categories and feeds

The category area is the hierarchical view of the user's subscriptions. It contains:

- **Load all categories**, which removes category and feed scoping while retaining the active article status.
- An ordered list of categories.
- The feeds belonging to the currently selected category.

A category count is the aggregate of the corresponding counts for its underlying feeds. Selecting a category expands that category and scopes the article list to all of its feeds. Selecting an individual feed narrows the scope further. Only the selected category is expanded.

Category and feed counts use the active All feeds status. The supported count dimensions are read, unread, saved, hot, and openedOriginal. Counts must remain consistent at all three levels:

1. The global All feeds total.
2. The category aggregate.
3. The individual feed total.

These counts are dynamic. Reading an article, restoring it to unread, changing saved state, clicking an article, receiving new articles, marking a selection as read, or refreshing overview data can change the relevant global, category, and feed totals.

Category aggregation is also dynamic when subscriptions are managed. Adding or removing a feed must add or remove its contribution. Moving a feed between categories must subtract every applicable count from the source category and add it to the destination category without changing the global totals. Removing a category or feed must also reconcile the affected aggregates. Authoritative overview refreshes recalculate the hierarchy from server data.

Categories can be reordered by selecting **Reorder** and dragging them into place. Selecting **Done** returns to normal navigation. Drag-and-drop support is loaded only when reorder mode is opened, and each new order is reflected immediately and persisted for future sessions.

With **Manual order** selected, expand a Category with at least two visible Feeds and select **Reorder** beside its name. Drag a Feed or focus it and use the up and down arrow keys. Each move saves within that Category. Select **Done** to resume navigation. Hidden Feeds retain their positions. Feeds without a saved position follow the ordered Feeds by subscription ID. Automatic sorting leaves the manual order intact.

Feed rows use the feed favicon when available and otherwise use an RSS icon. Error and disabled feeds retain health-state styling while still participating in selection and count display.

The category area remains available for the Hot view. Its All, category, and feed rows use the authoritative Hot counts from the overview hierarchy, allowing Hot articles to be scoped without deriving totals from the partially loaded article list.

### Contextual actions

The bottom action area changes according to the current category and feed selection:

- **Add category** is available throughout the category area.
- Selecting a category, but not one of its feeds, reveals actions to delete or edit that category.
- Selecting an individual feed reveals actions to delete or edit that feed.
- Selecting all categories and all feeds reveals cleanup and logout actions.

The footer also links to the RSSMonster project and displays the current application version.

## Selection rules

The sidebar keeps filters mutually coherent:

- A category selection clears the selected feed, tag, search, and smart folder.
- A feed selection retains its parent category and clears tag, search, and smart-folder filtering.
- A tag selection clears category, feed, search, and smart-folder filtering.
- A smart-folder selection clears category, feed, and tag filtering and applies the folder's saved query.
- A status selection clears the smart-folder context and any status-specific search when appropriate.
- Loading all categories clears category and feed scoping but preserves the active status.

The action buttons, selected styling, expanded category, displayed counts, and article list are all projections of this shared selection.

## Count expectations

Counts fall into two intentionally different groups:

| Area | Count model | Expected updates |
| --- | --- | --- |
| Smart folders | Fetched snapshot | Refreshes after read and unread changes, including bulk reads, and folder management |
| Top tags | Status-scoped fetched snapshot | Changes when the article status or tag data is refreshed |
| All feeds | Live overview state | Changes through article actions, feed refreshes, explicit reloads, and periodic overview refreshes |
| Categories | Live aggregate of child feeds | Tracks the active status and reconciles article and feed-management changes |
| Feeds | Live per-feed state | Tracks the active status and reconciles article changes |

Scrolling affects read counts only when it marks Articles read. Navigation changes which live count dimension is displayed, but it does not itself create or remove articles. Large values are abbreviated with a compact `K` suffix to keep the column stable.

Future changes should preserve the distinction between snapshot counts and live overview counts, and should update global, category, and feed values as one consistent hierarchy whenever a mutation affects article membership.

Daily briefing has hover text explaining the view and its count. The sidebar shows
the number without a **global** label. The count covers matching articles across
the user's subscriptions for the configured Briefing period and eligibility
preferences, rather than the number of stories in the summary. Category, feed, and
tag filters can narrow the displayed article list without changing that count.
