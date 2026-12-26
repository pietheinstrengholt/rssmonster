---
layout: page
title: Smart Folders
parent: Using RSSMonster
nav_order: 11
---

## What Are Smart Folders?

Smart Folders are **declarative, dynamic views** built using search expressions.

They update automatically as new articles arrive.

![Screenshot](/rssmonster/assets/screenshot03.png)

---

## Editing in multiple tabs

Saving updates the collection in one transaction. Existing folders keep their IDs.
Enter a name before saving an open folder. To remove a folder, use **Delete**
and save the collection. Clearing the name leaves the saved folder intact.
Other tabs for the same account refresh their folders and counts. Editing an active
folder’s query updates its selection. Removing the active folder returns you to Unread.

If another tab saved changes first, Settings keeps your draft and shows a warning.
Copy any edits you want to keep, choose **Discard draft and reload**, then reapply
your edits to the latest folders. **Save current view** keeps the draft open so
you can retry against the latest collection.

After a successful live feed refresh, the initiating tab refreshes its overview
and sends a count invalidation to other tabs for the same account. Those tabs
refresh overview and Smart Folder counts without waiting for the normal poll
or replacing the current selection. Offline reading hides account counts
because downloaded Articles cover only part of the account.

If a count is unavailable, the last known value stays visible. On mobile a dash
means there is no previous value. Choose **Retry counts** in the Smart folders
menu or **Retry** in the desktop sidebar. A successful count of zero still follows
your **Hide zero-count items** preference.

The sidebar shows the current folder count. At the end of the list, **Mark as read**
counts only unread Articles in the loaded collection. The two counts can differ
when more matches become available while reading a limited folder. Related
Articles expanded outside the collection do not add to the button count.
If a page fails to load, retry it before marking the collection as read.

After fast scrolling, **Updating read status…** may appear while the last
automatic reads are saved on this device. The button then shows how many
Articles still need your attention. Other tabs can take a moment to catch up
as those changes synchronize.

When you edit a saved folder, unchanged rules keep their original comparisons,
precision and quoted phrases. For example, renaming a folder keeps
`quality:<0.74749` intact. Moving the quality slider replaces that rule with a
minimum. Review the generated expression before saving.

## How They Work
- Each Smart Folder stores a search expression (same syntax as the [Search Guide]({% link search.md %})).
- Results refresh continuously as new items match the query.
- Limit: each folder returns up to `limitCount` articles (default 50).
- Sorting respects the query (`sort:desc|asc`, `sort:topStories`, `sort:recommended`, and `sort:quality`).
- The editor exposes Newest, Oldest, Top Stories, Recommended, and Quality & source trust.

---

## Create a Smart Folder
1. Open **Smart Folders** in the app.
2. Add a name and a search expression.
3. (Optional) Set `limitCount` to cap results (50 by default).
4. Save. The folder updates itself as content changes.

The visual editor’s **Tag** field matches one tag. Tag names may contain spaces,
for example `machine learning`; they are serialized as `tag:"machine learning"`.
Article tag management supports multiple labels, but this field selects one tag
condition.

Use the same tokens as the search bar: status (`unread:true`, `saved:true`), tags (`tag:news`), dates (`@today`, `@"3 days ago"`), Overall quality (`quality:>0.7`), freshness (`freshness:>=0.5`), event grouping (`event:true`, `eventCount:>=3`), hot items (`hot:true`), and sorts.

## Overall quality and source-aware sorting

**Overall quality** measures the article alone: 50% Writing quality, 25% Tone,
and 25% Ad-free content. **Writing quality** is just one component.
The editor's slider uses 0–100, while the `quality` expression uses 0–1:
75/100 becomes `quality:>=0.75`. Preview chips identify this article-only filter
as **Overall quality** and show the threshold out of 100, preserving fractional
points: `quality:>=0.7475` appears as **Overall quality >= 74.75/100**. Trailing
zeros are omitted; the stored expression and comparison operator are unchanged.

**Quality & source trust** (`sort:quality`) combines 70% Overall quality and
30% FeedTrust to rank results. Source trust affects this ordering, not the
Overall quality filter. These labels preserve the existing expressions and formulas.

## Publication time and first seen

The editor's **Article timing → Time filter** separates two time bases:

| Choice | Expression | Meaning |
| --- | --- | --- |
| Published: last 24 hours | `@today` | Published within the rolling last 24 hours. |
| Published: yesterday | `@yesterday` | Published during yesterday's UTC calendar day. |
| Published: last 7 days | `@lastweek` | Published within the rolling last seven days. |
| First seen: last 7 days | `firstSeen:7d` | Never seen, or first shown on screen within the last seven days. |
| First seen: last 30 days | `firstSeen:30d` | Never seen, or first shown on screen within the last 30 days. |

**Custom first-seen window** accepts hours or days and uses the same exposure
rule. First seen records when an article first appears on screen, not when it was
published or whether it was read. Never-seen articles remain eligible regardless
of publication date. For example, a month-old article never shown on screen can
match `firstSeen:7d`, but it will not match `@lastweek`.

The Unread view's date and age controls filter publication time. Its calendar
ranges use local-day boundaries, whereas Smart Folder `@yesterday` uses UTC.
These label clarifications preserve existing expressions and saved folders.
Rule previews also identify publication windows and the never-seen inclusion.

## Save an existing search as a Smart Folder

You can save an existing search expression directly from its results, without
retyping it in Settings.

1. Enter and run a search expression in the search bar, such as `copilot` or
   `tag:ai unread:true sort:recommended`.
2. Open the collection's three-dot **More actions** menu and choose
   **Save as smart folder**.
3. In **Save current view**, enter a **Folder name** and review **Rules included**.
4. Select **Save smart folder**. The folder appears under **Smart Folders** in
   the sidebar, where you can open the saved search again.

![Saving a copilot search as a Smart Folder from the More actions menu, with a folder name and included rules]({{ '/assets/save-as-smart-folder.png' | relative_url }})

The screenshot shows a `copilot` search with **Unread**, **Recommended**, and
**Group by event** included alongside the search text. You can change the
suggested folder name before saving. To edit the saved expression later, open
**Settings → Smart Folders**.

The action is available across article views, including compact layouts; it is
hidden for non-search collections, an existing Smart Folder, or Daily Briefing.
The draft includes the current search expression, status, tag, sort, grouping,
and Overall quality threshold. The unread view's Today and Yesterday presets are included.
Feed/category selection and
publication-date controls without equivalent query rules are omitted; the
dialog flags that omission. The saved folder is a dynamic query, not a snapshot
of today's list: its results update as articles arrive or their state changes.

---

## Recipes
- Top stories today: `@today unread:true sort:topStories limit:100`
- High-quality long reads: `quality:>0.75 sort:quality unread:true`
- Consistently valuable articles and sources: `sort:quality unread:true limit:80`
- Hot right now: `hot:true sort:desc`
- Events with broad coverage: `event:true eventCount:>=3 sort:topStories`
- Subject by tag: `tag:ai unread:true sort:recommended`
- Yesterday's highlights: `@yesterday unread:true sort:recommended`

---

## Developing-story filters

The preview labels `developing:true` **Developing stories** and `developing:false`
**Not Developing stories**. The true filter requires an unread article selected
as its Event's developing article, distinct from the representative. The false
filter excludes articles matching that predicate.

This differs from **Include developing coverage** in Unread settings, which
includes new coverage for Events you have already seen, and **Include developing
coverage in the summary** in Briefing settings, which affects only the morning
summary. Neither inclusion setting means **Show only developing stories**.

## Tips
- Combine status with time to keep the list focused: `unread:true @today`.
- Use `quality:>=0.7` to filter after fetch; it can shrink the result set even if the limit is higher.
- Use `event:true` for a low-noise event view. Add `eventCount:>=3` when you only want events with broad coverage.
- If you omit status but include text, all statuses are searched; add `unread:true` or `read:true` if you want to constrain.

---

## AI Suggestions (Optional)
- When an OpenAI or Qwen generation provider is configured in the inference service, RSSMonster can propose Smart Folders from your reading patterns (feeds, tags, saved items).
- Suggestions follow the same search syntax and avoid duplicating your existing folders.
