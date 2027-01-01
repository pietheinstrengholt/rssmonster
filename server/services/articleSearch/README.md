# Article Search

## Recommendation diagnostics

`GET /api/articles?sort=recommended&diagnostics=true&persistSettings=false`
returns an additive `diagnostics` object. Use `status=briefing` to measure the
Briefing view separately. This opt-in runs aggregate counts using snapshots of
the actual query predicates; ordinary requests do not incur those count queries.
Cursor pages and count-only arrival checks reject diagnostic mode with HTTP 400.

`databaseStages` reports owned articles, canonical/source scope, score/text/date/tag
filters, article-state/metadata filters, Briefing eligibility, Event-count filtering,
Event grouping and snapshot/arrival scope. Each stage includes total articles,
recorded interest evaluations, nonzero interest and exclusions from the preceding
stage. Briefing metadata identifies whether its union, interest-only or developing-only
policy applied; negative nonzero interest still qualifies under the existing contract.
These measurements do not treat missing Event or Island evidence as ranking rejection.

`runtimeStages` distinguishes a candidate execution ceiling, quality/freshness filters,
finite Recommended calculation and final result limits. Runtime exclusions include at
most 20 article IDs per stage. Recommended minimum/maximum/zero counts describe the
ranked candidates, including neutral-interest candidates. SQL counts are observations
rather than a transaction snapshot; concurrent writes can cause count differences.
The funnel measures selected IDs, not actual browser impressions. With `includeFirstPage=true`,
`delivery` distinguishes returned details, deferred pages and details that became unavailable.

`GET /api/articles/:articleId?diagnostics=true` explains current interest evidence for
one owned visible article, including zero reason, similarity threshold and pre-selection
Island match count. `storedScore`, `scoredAt` and `matchesStoredScore` distinguish
current recomputation from persisted scoring history; current reasons are not asserted
to explain a stale stored value. A stale evaluation may be corrected and recorded
after these diagnostic fields are captured.

When an Island expiry/archival boundary invalidates cached personalization, search
recomputes only affected Article evaluations before Recommended sorting and result
limits. Historical archived Islands do not invalidate scores evaluated after their
boundary. Unknown current lifecycle clocks use the Island update time for invalidation
only; technical timestamps never grant active participation.

Detail endpoints apply the same correction. Successful corrections persist only
`interestScore`, `semanticAffinityScore` and `interestScoredAt`, without changing Article `updatedAt`, user
behavior or Island state. Bounded transactions lock eligible owned targets and protect
newer evaluations, including ambiguous same-second writes. Later requests reuse the
recorded scores until another lifecycle boundary invalidates them. The diagnostic
fields above describe the stored history observed before this request's correction.
Morning-summary recommendation ordering uses the current interest evaluation already
loaded for its explanations.

Article collection requests share one lazy, user-scoped personalization context
across ranking, first-page details and Island attribution. Evidence and per-Article
evaluations use the same request clock and are discarded after delivery; standalone
detail requests create their own context. Attribution still checks the persisted
score before explaining it. No scoring weights, evidence bounds or expiry rules change.

### Ranked pagination

Use `pagination=ranked&pageSize=20&persistSettings=false` on GET /api/articles.
Keep the same parameters and add the returned signed cursor on subsequent
requests. The existing ranking runs before slicing. Only the requested page
is hydrated, with current ownership, visibility and Article state. The list
order remains stable during scrolling. Restart at page one on HTTP 410.

For up to one minute, ordinary first pages can reuse the same order if the
account revision, row version fingerprints and Island activity still agree.
Search expressions, diagnostics, settings writes and Briefing bypass reuse.
The application retains up to 128 snapshots and one million IDs in total.
Cursors expire after 30 minutes and need the same server process. A restart
or capacity eviction can end a snapshot early. Larger single lists return
422 so clients can fall back to the original ID contract.

Article recommendation presentation includes `interestEvaluation` with `scoredAt`,
`ageMs`, and `state` (`evaluated` or `untracked`). An evaluated zero is neutral,
not untouched. Null means untouched since instrumentation or unknown legacy history;
it must not be interpreted as proof that an older article was never evaluated.

Article search turns a compact expression into an ordered list of article IDs. An
expression can contain free text, structured filters, a date, a sort mode, and a
result limit. These parts can be combined in one query and, in general, all active
constraints must match.

For the architectural contract and boundaries, see `AGENTS.md` in this directory.
This README documents the search language implemented by the parser and executor.

## Quick examples

```text
AI agents unread:true @today sort:recommended
"climate policy" language:en quality:>=0.7
title:"OpenAI model" author:"Jane Smith" event:true eventCount:>=3
tag:security saved:true firstSeen:24h sort:desc limit:50
event:false freshness:>0.5
```

Structured tokens are removed from the free-text portion of the query. The
remaining words or quoted phrase become the article text search.

## Text search

### Unquoted terms

```text
AI agents
```

Every term must match, but each individual term may occur in either `title` or
`contentText`. The example is therefore equivalent to:

```text
(title contains "AI" OR content contains "AI")
AND
(title contains "agents" OR content contains "agents")
```

Matching uses case-insensitive SQL substring predicates. The body is visible
`contentText`, excluding raw publisher markup and description-only text.
A term can match inside a word. SQL pattern characters `%` and `_` retain
their wildcard behavior. See the [PostgreSQL search guide](postgres-performance.md)
for the index choice and replay procedure.

Commas and whitespace separate terms. Trailing
periods, commas, and semicolons are removed from tokens.

### Quoted phrase

```text
"AI agents"
```

The complete phrase must occur in either `title` or `contentText`. Only the
first ordinary quoted phrase is treated as the exact text phrase.

### Title filter

```text
title:OpenAI
title:"AI Safety"
```

The value must occur in the title. Despite the parser retaining `titleExact`
metadata for the quoted form, both forms currently use case-insensitive
substring matching.

A title filter can be combined with additional text:

```text
title:"AI Safety" regulation Europe
```

The title must contain `AI Safety`, and the article content must contain at least
one of the remaining terms (`regulation` or `Europe`). This differs from a query
without `title:`, where every remaining term must match title or content.

## Boolean filters

Boolean filters accept `true` or `false`, case-insensitively.

| Expression | Meaning |
| --- | --- |
| `saved:true` | Saved articles only. |
| `saved:false` | Non-saved articles only. |
| `unread:true` | Unread articles. |
| `unread:false` | Read articles. |
| `read:true` | Read articles. |
| `read:false` | Unread articles. |
| `openedOriginal:true` | Articles with one or more recorded clicks. |
| `openedOriginal:false` | Articles with zero recorded clicks. |
| `seen:true` | Articles whose `firstSeen` timestamp is present. |
| `seen:false` | Articles whose `firstSeen` timestamp is absent. |
| `hot:true` | Hot articles within the selected feed/category scope. |
| `hot:false` | Articles not marked hot. |
| `event:true` | Articles assigned to an event. |
| `event:false` | Articles not assigned to an event. |
| `briefing:true` | Hot articles, articles with a nonzero interest score, or articles belonging to an event containing more than one article. |
| `briefing:false` | Non-Hot articles with a zero interest score that do not belong to a multi-article event. |
| `developing:true` | Unread articles selected as their event's developing article, when that differs from its representative article. |
| `developing:false` | Articles that do not currently meet the developing-story conditions. |

Do not specify contradictory state filters such as `read:true unread:true`.
They target the same database field, and the later executor rule (`read`) wins
rather than producing a logical contradiction.

`developing:true` always uses event grouping with developing-event selection enabled.
This is required because the developing article deliberately replaces the event's
normal representative. The server enforces this presentation even when callers
send another grouping mode.

## Metadata filters

| Expression | Meaning |
| --- | --- |
| `tag:security` | Articles with the named tag. Tag lookup is scoped to the user. |
| `author:Jane` | Byline contains `Jane`, including secondary authors; case-insensitive under the configured database collation. |
| `author:"Jane Smith"` | Author contains the complete value `Jane Smith`. |
| `language:en`, `language:en-US` | Base codes include hyphenated variants. Specific tags match exactly. Both ignore case and keep two- and three-letter codes distinct. |
| `firstSeen:12h` | Articles first seen during the last 12 hours, plus articles never seen. |
| `firstSeen:7d` | Articles first seen during the last 7 days, plus articles never seen. |
| `id:>104` | Article IDs strictly greater than a non-negative safe integer; combines with other filters before sorting and limiting. |
| `eventCount:3` | Events containing at least three articles. |
| `eventCount:>=3` | Same as `eventCount:3`. |

`firstSeen` is not an age-at-least filter. It keeps recent or unseen articles:

```text
firstSeen IS NULL OR firstSeen >= now - interval
```

`eventCount` currently supports only a minimum event article count. Operators
such as `>`, `<`, and `=` are not supported for this filter.

Briefing eligibility combines three independent signals as a union. An article
matches `briefing:true` when `hotInd = 1`, its stored `interestScore` is nonzero, including a
negative score, or when its associated event has `articleCount > 1`. This filter
does not require event grouping; grouping only controls which
representative articles are returned after eligibility is established.

### Daily Briefing composition

The Daily Briefing starts with three article groups:

1. **Interest-matched articles:** canonical, unfiltered articles whose stored
   `interestScore` is not zero. Both positive and negative nonzero values qualify.
2. **Developing-event articles:** canonical, unfiltered articles belonging to an
   event owned by the user where `articleCount > 1`. These articles qualify even
   when their individual `interestScore` is zero.
3. **Hot articles:** canonical, unfiltered articles with `hotInd = 1`, including
   standalone articles with neutral interest.

Conceptually, the base selection is:

```text
interest-scored articles
UNION
articles from multi-article events
UNION
Hot articles
```

This is implemented as one SQL query with an `OR`, rather than concatenating
result arrays. An article matching multiple branches therefore appears only once.

For the Daily Briefing pseudo-status, the stored user preferences further
restrict this combined set:

- `selectionPeriod` limits publication time to the rolling last 24 hours or
  seven days.
- `includeHotArticles` defaults to true. When false, Hot articles are excluded
  even if they match interest or Event signals. Other eligible articles remain.
- `includeOnlyUnreadArticles` optionally requires `status = 'unread'`.
- `minDistinctSources` requires qualifying events to contain canonical,
  unfiltered articles from the configured number of distinct feeds. A value of
  one preserves the base behavior, including qualifying standalone articles.
- `showOnlyInterestMatchedArticles` replaces the base union with only articles
  whose stored `interestScore` is nonzero.
- `showOnlyDevelopingEventArticles` replaces the base union with only unread
  articles selected as a user-owned event's non-representative developing article.

The two `showOnly` preferences are mutually exclusive. When both are disabled,
the normal Hot, interest-matched, and developing-event union is used. Hot status
does not bypass saved preferences, score thresholds, ownership, visibility, or
Event grouping.

Daily Briefing always uses `sort:recommended` and event grouping, regardless of
sort or grouping supplied by a caller. Recommended is personalized by signed
interest, semantic affinity, freshness, corroboration, matching
rule tags and Hot status. Quality has no direct default Recommended weight. Top Stories
is non-personalized and uses event importance, freshness, and Quality. Top Stories uses
Quality's fixed article-quality and feed-trust weights; neither adds a separate
raw feed-trust preference boost. The generic Unread `prioritizeHighTrust`
preference still affects the chronological Newest and Oldest sorts. These
preferences do not change eligibility or sidebar counts.

Tag values use the same trimmed, lowercase names as article assignments. Quote
multiword labels, for example `tag:"read later"`; escaped quotes and backslashes
inside quoted labels are supported.

## Score filters

```text
quality:0.7
quality:>=0.7
quality:>0.7
quality:=0.7
quality:<0.7
quality:<=0.7

freshness:0.5
freshness:>=0.5
```

Supported operators are `=`, `>`, `<`, `>=`, and `<=`. When omitted, the
operator defaults to `>=`. Decimal forms such as `.7` are valid.

- `quality` filters the Article model's computed quality value on a 0–1 scale. Pending, processing and failed analysis cannot match unless an Action owns a quality or advertisement score override. The comparison still applies to those overrides.
- `freshness` filters its computed publication-time decay score on a 0–1 scale.

These filters run in memory after the database query. They combine with the
stored minimum advertisement, tone, and quality thresholds supplied by the
request or user settings; they do not replace those baseline gates.

## Publication date expressions

Date filters apply to `publishedAt`.

| Expression | Range |
| --- | --- |
| `@today` | Rolling 24 hours ending at the current time. |
| `@yesterday` | Previous UTC calendar day. |
| `@lastweek` | Rolling seven days ending at the current time. |
| `@2026-07-20` | The specified UTC calendar day. |
| `@"2 days ago"` | That UTC calendar day. |
| `@"last monday"` | The most recent previous Monday in UTC. If today is Monday, this means Monday of the previous week. |

All weekday names are supported. Only one date filter should be supplied. If
several parse successfully, later simple date tokens can replace an earlier date.
Specific dates must be real calendar days; invalid values such as `@2026-02-31`
or `@2026-99-99` are ignored and, when supplied alone, do not relax the current
status scope.

## Sorting

The toolbar and Smart Folder editor expose Newest, Oldest, Top Stories,
Recommended, and Quality & source trust. Expressions use the canonical sort
values listed below.

| Expression | Behavior |
| --- | --- |
| `sort:desc` | Newest publication first. This is the normal default. |
| `sort:asc` | Oldest publication first. |
| `sort:topStories` | Non-personalized event importance, freshness, and Quality descending. |
| `sort:recommended` | Personalized signed interest, freshness, Quality, corroboration, and rule-tag boost descending. |
| `sort:quality` | 70% article-only quality and 30% feed trust, descending. |

Computed score sorts are performed in memory across the complete eligible
candidate set before a result limit is applied. They return a stable ordered ID
collection for incremental loading. When multiple `sort:` tokens are present,
the last recognized token wins.

Trusted internal consumers may opt into explicit execution bounds. Database-native
sorts then apply the result ceiling directly to the query. Runtime filters and
computed sorts operate over a deterministic, newest-first candidate window before
the result ceiling is applied. Normal interactive searches retain complete-set
ranking semantics.

## Limits

```text
limit:50
```

Use a positive integer for the limit. Although `limit:0` parses as an integer, it
is treated as no explicit limit. An expression limit takes precedence
over the smart-folder default limit. Without an explicit limit, a normal search
expression is capped at 500 results. An empty normal view is not subject to that
search-expression cap.

For count-only searches, an active limit caps the returned count as well.

## Combining expressions

Filters compose restrictively: ownership, feed/category scope, canonical-article
visibility, text, tags, dates, metadata, state, scores, and event constraints are
combined with logical AND unless a behavior above explicitly describes an OR or
an override.

For example:

```text
"battery storage" unread:true language:en @lastweek quality:>=0.75 event:true eventCount:>=4 sort:recommended limit:25
```

This returns at most 25 canonical English unread articles that:

1. contain the phrase `battery storage` in their title or visible content;
2. were published during the rolling previous seven days;
3. have computed quality of at least `0.75`;
4. belong to an event containing at least four articles;
5. pass the request/user minimum score thresholds;
6. are ordered by recommendation score.

Another example combines a narrow title with broader content terms:

```text
title:"European Union" regulation AI author:"Jane Smith" saved:true
```

The title must contain `European Union`, the content must contain `regulation`
or `AI`, the author must contain `Jane Smith`, and the article must be saved.

## Request options outside the expression

The search service also receives options from the API/UI:

- `categoryId` and `feedId` establish source scope.
- `status` supplies the current view (`unread`, `read`, `saved`, `hot`,
  `openedOriginal`, or `%` for all).
- `grouping` is `none` or `event`.
- minimum advertisement, tone, and quality scores establish baseline gates.
- `countOnly` returns a count instead of article IDs.
- `includeSnapshot` adds a user-scoped arrival boundary to non-cursor article results.
- `smartFolderSearch` enables the saved-search execution path.

`GET /api/articles` returns `snapshot.snapshotMaxArticleId` for both cursor and
ranked collections, including empty results. Requests with `newerThanArticleId`
reuse the active query's dynamic filters and return only `newerArticleCount`,
without saving settings. Arrival checks always enforce unread status: the
selected status and `read:`/`unread:` search tokens cannot override it. They count
unread articles inserted after that boundary which satisfy the same ownership,
source, tag, text search, score, and grouping rules. For limited
queries, ranking and the result limit apply before counting arrivals, so an
article outside the current result window does not trigger the refresh alert.

Full unread list responses also expose `snapshot.highestUnreadArticleId`, the
maximum unread ID in the actual result window (zero for no unread results).
Cursor responses include it on the first page, across the whole collection rather
than only that page. This is response metadata, never a persisted user setting.
The client saves this baseline locally per account and selection; polling and
new-only views leave it unchanged. New-only requests append `unread:true read:false
id:>N` to the existing expression and disable settings persistence. Arrival checks
use that same expression so counts and displayed results share the same cutoff.

For ordinary article-list requests, recognized expression filters take precedence over the equivalent view state.
For example, `unread:false` overrides an unread view. Any non-empty free-text or
structured search normally relaxes a plain read/unread `status` default to all
statuses unless an explicit state filter is present. Special status views such as
saved, hot, and openedOriginal remain active unless explicitly overridden by their
corresponding filter.

The expression token `grouping:none|event` overrides the API grouping
parameter. Smart Folder expressions contain explicit sort and grouping tokens;
legacy folders acquire Newest/None defaults when loaded or saved, with developing
stories retaining required event grouping. Folder list requests use
`persistSettings=false` to preserve ordinary reading preferences.

Grouping changes which representative articles are eligible:

- `grouping=event` returns each event's representative article plus articles not
  assigned to an event.
- An explicit `event:` filter disables implicit API grouping predicates, but an
  explicit `grouping:` token applies representative grouping alongside event
  eligibility filters.

`hot:true` and the hot status view retain the selected feed/category scope. With
the all-feeds selection they search the user's complete library; with a category
or feed selection they return only Hot articles from that source scope.

## Parsing and failure behavior

- Keywords and boolean values are case-insensitive.
- Unknown tokens become free-text terms instead of producing a syntax error.
- Malformed recognized numeric filters are consumed but produce no active score
  filter. When they are the only tokens, they do not relax the current status
  scope; for example, `quality:nope` in the default view still returns only
  unread articles. Valid accompanying text or filters continue to apply normally.
- Missing user identity is an error.
- No matches is a successful empty result.

Relevant implementation files:

- `articleQueryParser.service.js`: expression parsing.
- `articleDateParser.service.js`: date range resolution.
- `articleTextSearch.service.js`: title/content predicate composition.
- `articleSearch.service.js`: scope, precedence, thresholds, limits, and response.
- `articleSearchExecutor.service.js`: database predicates and grouping.
- `articleSort.service.js`: runtime score filters and score-based ordering.

# Article Search Architecture

Article search is the system that turns a user's reading intent into a precise, ordered set of articles from that user's library. It exists to make a large feed archive feel navigable: users should be able to ask for text, state, quality, recency, tags, sources, events, and ranking in one expression, and receive results that match the meaning of that expression.

This document describes what search is supposed to do. It is an architectural specification, not an implementation guide.

## Architectural Objective

Search must provide a predictable retrieval contract for articles.

A search request represents:

- The user whose library is being searched.
- The scope of the library being considered.
- The article states and metadata that constrain eligibility.
- The text intent that narrows relevance.
- The ordering model that decides what should appear first.
- The desired response shape: matching article identifiers or a matching count.

The search system is responsible for combining those dimensions into one coherent answer.

## Core Principles

Search is user-scoped. A result may only come from the requesting user's article library unless a behavior is explicitly defined as a cross-feed or global-user view. User ownership is the first boundary of every search.

Search is restrictive by composition. Each explicit filter narrows the eligible article set. Text, tags, dates, reading state, source scope, scores, event state, and language must work together rather than replacing one another, except where precedence is part of the query language.

Search is intent-preserving. A compact query string is not just text; it may contain structured intent. The system must distinguish between human text to search for and fielded constraints that describe how articles should be selected or ranked.

Search is stable enough to reason about. Equivalent requests should produce equivalent result sets and ordering, assuming the article library has not changed.

Search is optimized around article identity. The primary answer is the ordered set of matching article IDs. Full article rendering, enrichment, and presentation are responsibilities outside the search contract.

## Search Scope

Every search operates inside a library scope. The broadest normal scope is all feeds belonging to the user. Narrower scopes may select one feed, one category, or a derived subset such as tagged articles or grouped representatives.

Scope controls where results may come from. It does not decide relevance by itself. Relevance is determined after scope is established by applying text intent, state filters, metadata filters, quality thresholds, and ordering.

Status views retain normal feed/category scope. A Hot view applies the Hot predicate within the selected source scope, while selecting all feeds applies it across the user's complete library.

## Query Intent

The search expression has two meanings at once:

- Free text expresses article content the user wants to find.
- Fielded tokens express constraints or ranking preferences.

Quoted text represents phrase intent. Unquoted text represents term intent. Fielded tokens represent structured intent and should not accidentally become normal text search terms.

When a structured token and an external request parameter describe the same concept, the search expression is the more specific user intent and takes precedence. This allows saved views and UI defaults to be refined from the search box without changing the surrounding view.

Structured search uses only canonical domain names: `saved` and `openedOriginal`. Historical expressions are converted by migration code; runtime search does not translate retired vocabulary.

## Article Eligibility

An article is eligible only when it satisfies the active constraints.

The fundamental eligibility dimensions are:

- Ownership: the article belongs to the requesting user.
- Source scope: the article is in the selected feed/category scope unless the requested concept overrides source locality.
- Canonical visibility: duplicate or non-canonical articles are excluded according to the product's canonical article rules.
- Reading state: unread, read, saved, openedOriginal, seen, hot, or all.
- Text relevance: title and article text match the requested term or phrase intent.
- Metadata: tag, title, author, language, date, first-seen age, event state, event size, or grouping concept.
- Quality gates: advertisement, tone, and quality thresholds are all satisfied.

Eligibility is binary. Ranking must not resurrect articles that failed eligibility.

## Time Concepts

Search supports human time intent. Users may ask for concrete dates, relative periods, recent days, or named days. These expressions describe publication-time ranges unless another product concept explicitly says otherwise.

Relative time is evaluated at request time. A saved search containing relative time remains dynamic: "today" and "last week" move as time moves.

First-seen age measures time since the Article first appeared on screen. `firstSeen` records first on-screen exposure, not when RSSMonster fetched or stored the Article. Publication date describes when the article says it was published; insertion time records storage. Exposure does not prove reading. The timestamp is preserved once set, including after marking unread. Legacy mark-read calls can also populate it, so historical values do not guarantee observed exposure.

## Text Relevance

Text search should favor understandable user expectations over linguistic cleverness. A simple term search should find articles whose title or searchable content contains those terms. An exact phrase search should preserve phrase intent.

Title-specific search is a narrower form of text search. It should not be treated as equivalent to full-content search.

Text relevance determines eligibility, not ranking, unless a future ranking model explicitly includes textual relevance as a scoring concept.

## Quality and Safety Gates

Search uses score thresholds as gates before ranking. Advertisement score, tone score, and quality score represent minimum acceptability levels for the current view.

Explicit thresholds supplied by the caller take precedence over stored user defaults. When thresholds are not supplied, user defaults define the baseline. The absence of a stored preference should not make search unusable.

Quality gates are cumulative. An article below any active minimum is excluded.

## Ranking Models

Ordering answers the question "what should the reader see first?" after eligibility has already been decided.

Supported ranking concepts include:

- Chronological order, newest or oldest first.
- Top Stories order, prioritizing current multi-source event coverage.
- Recommended order, prioritizing personalized relevance signals.
- Quality order, prioritizing higher-quality articles.
- Legacy Attention order, retained for existing manually authored expressions.

Recommended ranks signed personal interest most strongly, with smaller affinity, freshness,
corroboration, rule-match and Hot contributions. Quality sorting and gates remain
independent of Recommended. Top Stories deliberately
ignores personal interest and ranks event importance alongside freshness and
Quality. Both are product-level judgments rather than synonyms for recency.

Recommended search loads one plain ranking row per eligible Article. A scoped
existence check supplies the rule Tag boost even when several rules match.
When the Quality weight is zero, ordinary Recommended ranking skips the Feed
join and unused Quality fields. It retains writing quality for affinity ties.
Quality filters, diagnostics and nonzero Quality weights keep the full inputs.
Search uses one freshness timestamp for the candidate list and the same decay
formula as the Article model. Ranking diagnostics reuse the scores used for
ordering. Article details are loaded separately for the requested page.

The Read sidebar selection ranks historical Articles using their stored interest
and semantic affinity, even when the evidence has expired. This skips bulk
recalculation only when the query still selects read Articles. Searches that
override Read and other sidebar selections keep the usual refresh behavior.
Loading details refreshes expired scores for that page, so current explanations
can differ from the historical ranking. The returned ID order stays fixed until
the next search.

In combined-feed Recommended results with more than five Articles, bounded
[personal promotion](../../../docs/scoring.md#bounded-promotion-in-recommended)
runs after scoring. It preserves grouping and eligibility and can overcome
a score gap of at most 0.08.

Feed balancing then allows two consecutive
articles from a feed, then selects the highest-ranked remaining article from a
different feed. If no alternative remains, the list continues normally.

Finally, Recommended examines only the first ten Articles after Feed
balancing, even within one Feed. It brings up to five distinct stories
to the front in order of appearance. The first Article of each Event
and each standalone Article count as separate stories. If fewer than five
stories appear in the first ten, repeated coverage follows those stories.
The remaining Articles keep their relative order. This step takes precedence
over Feed spacing and leaves scores, grouping and eligibility unchanged.

All steps run before result limits and page
slicing. The existing ordered ID list carries that order across pagination
boundaries. Detail requests preserve that order, and failed requests retry the same
IDs. Refreshing rebuilds the collection. Articles deleted during pagination retain
the existing missing-detail handling.

When a ranking model depends on event or source context, search must treat that context as part of the ranking concept. Missing context should reduce confidence or score rather than make an otherwise eligible article invalid, unless the query explicitly requires that context.

Tie-breaking should be deterministic so users do not see avoidable result jitter.

## Grouping Concepts

Search can operate over individual articles or representative articles.

Event grouping means that clustered coverage should not flood the result list with many articles about the same event. The representative article stands in for the cluster, while unclustered articles remain eligible as themselves.

Event grouping represents an occurrence with its selected representative.

Grouping changes the shape of the eligible set. It does not change what an individual article means.

## Counts and Limits

Search may return article IDs or only a count. Count-only search answers the same eligibility question without materializing the ordered result list.

Limits cap the size of the answer. A limit is part of the search contract, especially for saved views and smart folders where bounded work and bounded UI output matter.

When both counting and limiting are active, the count represents the bounded answer the caller requested, not necessarily the total possible universe, unless a caller explicitly asks for total-match semantics.

## Response Contract

A successful search response communicates both the answer and the interpreted query context.

For ID searches, the answer is an ordered list of article IDs.

For count searches, the answer is the number of matching articles.

The response should preserve enough query metadata for callers to understand which user, search expression, tag, sort, date, or other high-level intent shaped the result. This supports debugging, UI state, and saved-view behavior.

An empty result is a valid answer. It means the request was understood and no article satisfied the active constraints.

## Failure Semantics

Search cannot run without a user identity. Missing identity is an invalid request, not an empty search.

Invalid or unknown optional intent should degrade conservatively. Search should prefer default behavior over surprising broad matches when a non-essential option cannot be interpreted.

## Architectural Boundaries

Search decides which articles match and in what order.

Search does not decide how articles are rendered, how feeds are crawled, how article content is extracted, how users authenticate, or how UI controls are displayed.

Search may rely on article metadata, user settings, feed trust, tags, event information, and recommendation signals, but those concepts remain external inputs. Search composes them into retrieval behavior; it does not own their lifecycle.

## Product Promise

The reader should experience article search as a calm, precise command surface over their knowledge stream.

A simple query should feel obvious. A structured query should feel powerful. A saved smart folder should feel like the same search contract running consistently over time.

The architecture succeeds when an agent can infer the correct behavior from the user's intent and these principles, without needing to memorize the current implementation shape.

## Recommended eligibility

Every authorized Article that passes the current view's filters can receive a
runtime Recommended score. No Event, Island or embedding is required;
unmatched personal evidence means zero interest. See the
[interest evaluator](../islands/README.md#confidence-aware-interest) and
[final ranking formula](../../../docs/scoring.md).

## Additional publication cutoff

Article list and matching mark-as-read requests accept optional `publishedAfter`
and `publishedBefore` UTC ISO timestamps. They add inclusive `publishedAt >= publishedAfter`
and exclusive `publishedAt < publishedBefore` constraints alongside existing search
date ranges and source/state filters before grouping and sorting. Both are included in
the cursor fingerprint and must stay fixed for subsequent pages. Arrival counts use
the same constraints. These request values are never persisted in user settings.
