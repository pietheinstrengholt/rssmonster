---
layout: page
title: APIs
parent: APIs & Integrations
nav_order: 3
---

# RSSMonster API

RSSMonster exposes a JSON API for its web client and for custom integrations.
The routes are not versioned: they are served below `/api` on the same host as
RSSMonster.

```text
https://your-rssmonster.example/api
```

Most routes require a JSON Web Token (JWT). The Fever and Google Reader
compatibility APIs use their own authentication schemes; their credentials are
not interchangeable with a JWT.

## Authentication

### Request a JWT

Obtain a token by sending the user's RSSMonster credentials to
`POST /api/auth/login`:

```bash
curl --request POST \
  --header 'Content-Type: application/json' \
  --data '{"username":"<username>","password":"<password>"}' \
  'https://your-rssmonster.example/api/auth/login'
```

A successful response has this shape:

```json
{
  "message": "Connected!",
  "token": "<jwt>",
  "user": {
    "id": 1,
    "username": "example"
  },
  "expiresInSeconds": 86400,
  "agenticFeaturesEnabled": false
}
```

The `user` object can contain additional non-secret account fields. Store the
value of `token` and send it in the bearer authorization header on subsequent
requests:

```bash
curl --header 'Authorization: Bearer <jwt>' \
  'https://your-rssmonster.example/api/feeds'
```

Use `POST /api/auth/validate` with the same header to check whether a token is
still valid. Its successful response includes the authenticated user, the
decoded token data, and whether agentic features are enabled.

For saved-session startup or background synchronization, send the JSON body `{"identityOnly":true}`
with the same authorization header. This returns only `user.id`, `user.role` and
`user.accountKey` inside the `user` object and skips assistant discovery.
The account UUID must match the signed session and the current database row.
Sessions without this claim require a new login. Token expiry and password-change checks still apply.
Omit the option for a full session response.

JWT lifetime is controlled by `JWT_EXPIRES_IN` and defaults to 86,400 seconds
(24 hours). Set `rememberMe: true` in a local login request to use
`JWT_REMEMBER_EXPIRES_IN` instead (30 days by default); the response's
`expiresInSeconds` reports the actual lifetime. RSSMonster does not expose
refresh-token, logout, or token-revocation
endpoints. When a token expires, log in again; to log out a client should discard
its token. Changing a password invalidates older sessions using the stored password-change
version; changing `JWT_SECRET` invalidates all previously issued JWTs. See
[Configuration]({% link configuration.md %}#application-and-authentication) for the server
settings.

### Registration and development login

`POST /api/auth/register` creates an account from `username`, `password`, and
`password_repeat`, plus `email` when email is enabled. Registration does not
return a JWT, so the new user must log in afterwards. Read
`GET /api/auth/configuration` for the email capability. With email enabled, login
can return an email-verification requirement and a short-lived
`emailEnrollmentToken` instead of a normal session. Use that bearer token only
for `/api/auth/email-enrollment` and its resend endpoint. See [Account and Email]({% link account.md %}).

`POST /api/auth/development-login` can issue a normal JWT without a password,
but only when all of the development-login settings are enabled. This is meant
for local debugging or a deliberately configured personal installation, never
for a publicly reachable production server. See [First Login]({% link first-login.md %})
for setup and security details.

### Authentication errors

Protected native routes require an `Authorization: Bearer <jwt>` header. A
missing, malformed, expired, or invalid token currently returns HTTP `400` with:

```json
{
  "message": "Your session is not valid!"
}
```

Clients should therefore treat this response as an authentication failure even
though it is not returned as HTTP `401`.

## Public endpoints

These native routes do not require a JWT:

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/auth/configuration` | Read public authentication capability flags |
| `POST` | `/api/auth/verify-email/confirm` | Confirm an email verification token |
| `POST` | `/api/auth/password-reset/request` | Request recovery for an email address without disclosing account existence |
| `POST` | `/api/auth/password-reset/confirm` | Reset a password with its recovery token |
| `POST` | `/api/auth/register` | Create a user account |
| `POST` | `/api/auth/login` | Exchange username and password for a JWT |
| `POST` | `/api/auth/development-login` | Log in as the configured development user when enabled |
| `GET` | `/api/health` | Return process uptime and verify database access plus required feed/article tables |

The Google Reader compatibility check and login routes are also public, but
they belong to that protocol's authentication flow.

## Native endpoint reference

All endpoints in this section require a JWT unless marked otherwise above.
Exact request and response fields are the current application's contract; use
the route names below as the discovery map when building an integration.

### Articles and reading state

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/articles` | List and search articles |
| `GET` | `/api/articles/briefing` | Get structured briefing context and story overview |
| `GET` | `/api/articles/:articleId` | Get one article |
| `GET` | `/api/articles/duplicates/:articleId` | Get duplicate articles |
| `GET` | `/api/articles/:articleId/recommendations` | Get related recommendations |
| `GET` | `/api/articles/:articleId/developing-story` | Get continuing coverage for an article's story |
| `GET` | `/api/articles/:articleId/story-sources` | Get the story's source coverage |
| `POST` | `/api/articles/details` | Get details for a set of articles |
| `POST` | `/api/articles/markasread` | Mark articles as read |
| `POST` | `/api/articles/markallasread` | Mark the selected article set as read |
| `POST` | `/api/articles/marktounread/:articleId` | Mark an article unread |
| `POST` | `/api/articles/observations` | Record 1–25 reading observations |
| `POST` | `/api/articles/markasseen/:articleId` | Mark an article seen |
| `POST` | `/api/articles/mark-opened-original` | Record article clicks in bulk |
| `POST` | `/api/articles/mark-opened-original/:articleId` | Record an article click |
| `POST` | `/api/articles/mark-saved` | Change saved state in bulk |
| `POST` | `/api/articles/mark-saved/:articleId` | Change an article's saved state |
| `POST` | `/api/articles/marknotinterested/:articleId` | Record negative interest feedback |
| `POST` | `/api/articles/markmorelikethis/:articleId` | Record positive interest feedback |

The article list accepts RSSMonster's search language. See [Search]({% link search.md %})
for all expressions, including expressions shared with Smart Folders.

Article pages and `POST /api/articles/details` return full Articles by default.
For cursor pages, embedded first pages and details, clients can opt in with
`projection=headlines`, `reader`, `summarized` or `summaryBullets`. Send the
projection in the query for GET and the JSON body for POST. A row marked
`bodyDeferred: true` contains a 100-word `previewText` for Summarized or up to
151 characters of `readerPreview` for the other compact layouts. Reader keeps
the first Article on its initial page in full. Rows lacking canonical HTML or
visible text retain their full fallback fields.

To load deferred content, POST `{"articleIds":"12,34","projection":"body"}`
to `/api/articles/details`. Match the returned rows by `id`. Each includes
`contentHtml`, `contentText`, `description`, `descriptionHtml` and
`descriptionText`. Only owned, visible canonical Articles are returned.

Clients accepting gzip can receive compressed JSON for successful responses
of at least 1 KiB under Articles, Manager, Smart Folder counts and Tags.
The server skips compression if it would increase the payload size.
Event streams are unchanged.

### Feeds and categories

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET`, `POST` | `/api/feeds` | List or create feeds |
| `GET`, `PUT`, `DELETE` | `/api/feeds/:feedId` | Read, update, or delete a feed |
| `POST` | `/api/feeds/test-scraper` | Preview HTML + XPath extraction |
| `POST` | `/api/feeds/validate` | Validate a prospective feed |
| `POST` | `/api/feeds/refresh` | Start a feed refresh job |
| `GET` | `/api/feeds/refresh/:jobId/events` | Follow refresh progress using server-sent events |
| `POST` | `/api/feeds/recalculate-trust` | Recalculate feed trust scores |
| `GET` | `/api/feeds/:feedId/observability` | Get feed crawl and health diagnostics |
| `GET` | `/api/feeds/:feedId/crawls/:crawlResultId` | Get one crawl result |
| `POST` | `/api/feeds/:feedId/retry` | Retry a feed crawl |
| `POST` | `/api/feeds/:feedId/rediscover-rss` | Rediscover a site's feed URL |
| `POST` | `/api/feeds/mute/:feedId` | Change a feed's muted state |
| `GET`, `POST` | `/api/categories` | List or create categories |
| `GET`, `PUT`, `DELETE` | `/api/categories/:categoryId` | Read, update, or delete a category |

### Organization, discovery, and insights

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/tags` | List the user's most-used tags, optionally filtered by status |
| `GET` | `/api/smartfolders` | List Smart Folders |
| `POST` | `/api/smartfolders` | Replace the user's complete Smart Folder list |
| `GET` | `/api/smartfolders/counts` | Get Smart Folder article counts |
| `GET` | `/api/smartfolders/insights` | Get Smart Folder insights |
| `POST` | `/api/events/articles` | Get articles associated with an event |
| `GET` | `/api/briefing/preferences` | Get briefing preferences |
| `PUT` | `/api/briefing/preferences` | Update briefing preferences |

`GET /api/smartfolders/counts` returns `total`, `smartFolders` and the opaque
`revision` of the definitions used to compute those counts. The revision
covers IDs, names, queries, result limits and scroll-read settings. If it
differs from the local revision, reload definitions before applying counts.
A read alone does not change the revision. Existing result limits still apply.

#### Saving Smart Folders

Read `GET /api/smartfolders?withCounts=false` before editing. The response includes
an opaque `revision` covering the folder definitions. Send that same `revision`
and the complete `smartFolders` array in the POST body. Keep each existing
folder’s `id`, omit it for additions and omit removed folders from the list.
An explicit empty array clears the collection with a matching revision.
An entry with an existing ID but neither a name nor a query rejects the entire
replacement with HTTP 400. To delete a folder, omit its entry.

A successful replacement returns HTTP 201. A missing or stale revision, a repeated
ID or an ID outside the account’s collection returns HTTP 409 with
`error.code` set to `SMART_FOLDER_CONFLICT`. Fetch the latest list and reconcile
the edits before retrying. Clients that previously sent only `smartFolders` must
include the revision.

When counts are requested, `ArticleCount` is the number of matches up to the
folder’s limit. A failed calculation returns `null` for that folder. Successful
counts in the same response remain usable.

### Generated feeds

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET`, `POST` | `/api/generated-feeds` | List or create generated feeds |
| `GET`, `PUT`, `DELETE` | `/api/generated-feeds/:id` | Read, update, or delete a generated feed |
| `POST` | `/api/generated-feeds/:id/regenerate-token` | Rotate the public URL's access token |

`GET /rss/generated/:token` returns RSS without a login header; possession of the
URL grants access. See [Generated Feeds]({% link generated-feeds.md %}) for expressions,
limits, and revocation.

### Account, email, and notifications

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET`, `PATCH` | `/api/auth/account` | Read or update the user's password, email, and digest preferences |
| `POST` | `/api/auth/account/daily-briefing-test` | Queue a test briefing for a verified address |
| `GET`, `PATCH` | `/api/auth/email` | Read or change the saved email address |
| `POST` | `/api/auth/verify-email/request` | Request verification for the saved email address |
| `GET`, `PUT` | `/api/auth/email-enrollment` | Inspect or update enrollment; requires an enrollment token, not a session JWT |
| `POST` | `/api/auth/email-enrollment/resend` | Resend verification using an enrollment token |
| `GET` | `/api/push/configuration` | Read Push availability and public VAPID key |
| `GET` | `/api/push/subscription` | Report whether the user has any stored Push subscription |
| `POST` | `/api/push/subscription/status` | Check body field `endpoint` for the authenticated user. Returns `{ "subscribed": true }` for a match and `{ "subscribed": false }` otherwise. Leaves ownership unchanged. |
| `POST` | `/api/push/subscription` | Send `accountKey` from the validated account alongside `endpoint`, `keys` and optional `expirationTime` |
| `DELETE` | `/api/push/subscription` | Remove the user's subscription identified by body field `endpoint` |

Account updates use the full form contract; inspect `client/src/api/auth.js` and
`server/services/accountSettings.js` before constructing a request. Verification,
recovery, and enrollment tokens have separate purposes and cannot replace a
normal API session. See [Account and Email]({% link account.md %}).

### Subscription management and maintenance

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/manager/overview` | Get the subscription-management overview |
| `GET` | `/api/manager/overview-lite` | Get a lightweight management overview |
| `POST` | `/api/manager/overview-counts` | Get management counts |
| `GET` | `/api/manager/overview-events` | Subscribe to count changes for the authenticated account |
| `POST` | `/api/manager/updateorder` | Update feed or category ordering |
| `POST` | `/api/manager/changecategory` | Move subscriptions between categories |
| `GET` | `/api/crawl` | Trigger a crawl |
| `POST` | `/api/cleanup` | Run authenticated cleanup processing |
| `GET` | `/api/opml/export` | Export subscriptions as OPML |
| `POST` | `/api/opml/preview` | Start validation for a multipart `opmlFile` upload and return a preview job ID |
| `GET` | `/api/opml/preview/:previewId/status` | Poll user-scoped validation progress and return the completed JSON preview |
| `POST` | `/api/opml/import` | Import only subscriptions marked `selectedForImport: true` in a JSON preview returned by the preview endpoint |

Open the overview stream with the usual Bearer authorization header and
`Accept: text/event-stream`. A `counts-changed` event carries an empty JSON
object. Fetch `/api/manager/overview-counts` with the current grouping to get
fresh totals. Daily Briefing always counts grouped Events, even when Unread
shows individual Articles.

The two overview POST endpoints share per-account counts for up to 15 seconds
for each grouping and developing Event selection. The server checks the account's
database revision on each overview POST request. Count changes take effect on
commit, and the cache expires early at Daily Briefing publication boundaries.
The full overview still fetches current Category and Feed metadata. Smart Folder
counts are separate.

The stream covers Article read, saved, opened-original and deletion actions
handled by the same server process. It sends no Article IDs or account data.
Connections end after 15 minutes or at session expiry, whichever comes first.
Reconnect and refresh counts after a disconnect because events are not replayed.
Keep polling to catch other changes and writes handled by another process.

Although `/api/crawl` changes server state, its current route uses `GET`.
Maintenance routes can be expensive and should not be polled unnecessarily.

### Settings, actions, and administration

`GET /api/setting?startup=true` allows a saved `last-used` selection to
return immediately with `capabilitiesPending: true`. In that case only,
`AIEnabled` and `AssistantEnabled` are omitted. Fetch those flags separately
from `GET /api/setting/capabilities` using the same bearer token. A missing
settings record or default startup view still resolves availability before
choosing defaults. Plain `GET /api/setting` keeps both flags inline.

The web client sends `persistSettings=false` on all `GET /api/articles`
list and cursor requests, including follow-up pages. Older clients that omit
this parameter retain the original search persistence behavior.

Treat a returned cursor as opaque. Continuation uses the exact PostgreSQL
publication timestamp and Article ID in the requested direction. A displayed
timestamp can lose microseconds and cannot be used to reconstruct that boundary.
Snapshot limits and the Smart Folder result cap still apply across pages.

`PATCH /api/setting/selection` saves the authenticated user's last ordinary
selection. Supply all five fields. For example, the following selects all
Unread Articles, newest first, without grouping.

```json
{ "categoryId": "%", "feedId": "%", "status": "unread", "sort": "desc", "grouping": "none" }
```

IDs are positive decimal strings or `%`. Use an Article status, a canonical
sort (`asc`, `desc`, `topStories`, `recommended` or `quality`) and `none` or
`event` grouping. Invalid selections return HTTP 400. Success returns HTTP
200 with `{ "success": true }`. No other preferences are updated. Deploy the
server route before updating the client.

`PATCH /api/setting/view-mode` accepts `{ "viewMode": "expanded" }` with canonical
values `reader`, `expanded`, `summarized`, `summaryBullets`, and `headlines`.
Unsupported values return HTTP 400. Responses and persisted settings use the
canonical value; historical stored values are converted by the database migration.
See [Reading-mode migration]({% link reading-mode-migration.md %}) for upgrade details.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET`, `POST` | `/api/setting` | Get or update user settings |
| `GET` | `/api/setting/capabilities` | Get `AIEnabled` and `AssistantEnabled` for the authenticated session |
| `GET` | `/api/setting/crawl-statistics` | Get crawl statistics |
| `GET` | `/api/setting/processing-jobs` | Get the current user's AI processing queue and worker health status |
| `DELETE` | `/api/setting/processing-jobs` | Delete the current user's succeeded and dead processing-job history |
| `GET` | `/api/setting/observability` | Get grouped processing failures |
| `GET` | `/api/setting/observability/groups/:fingerprint` | Get occurrences of a failure group |
| `GET` | `/api/setting/observability/failures/:failureId` | Get one failure's details |
| `DELETE` | `/api/setting/observability` | Clear the current user's recorded processing failures |
| `POST` | `/api/setting/islands/recalculate` | Recalculate the current user's interest islands |
| `GET` | `/api/setting/islands` | Get Interest Island insights |
| `GET` | `/api/setting/events` | Get Event insights |
| `GET`, `POST` | `/api/setting/official-sources` | Get or update official-source settings |
| `PATCH` | `/api/setting/developing-events` | Update developing-event settings |
| `PATCH` | `/api/setting/selection` | Save the ordinary reading selection |
| `PATCH` | `/api/setting/view-mode` | Save the reading mode |
| `PATCH` | `/api/setting/theme` | Update the theme |
| `PATCH` | `/api/setting/startup-view` | Update the startup view |
| `PATCH` | `/api/setting/mark-as-read-on-scroll` | Update scroll reading behavior |
| `PATCH` | `/api/setting/prioritize-high-trust` | Update high-trust prioritization |
| `GET` | `/api/actions` | List article-processing rules |
| `POST` | `/api/actions` | Replace the user's complete rules list |
| `GET`, `POST` | `/api/webhooks` | List or create the user's outbound webhooks |
| `GET`, `PUT`, `DELETE` | `/api/webhooks/:id` | Read, update, or delete one owned webhook |
| `GET` | `/api/users/email-configuration` | Inspect email readiness; administrator only |
| `POST` | `/api/users/email-configuration/test` | Test SMTP connectivity without sending mail; administrator only |
| `GET` | `/api/users` | List users; administrator only |
| `GET` | `/api/users/:userId` | Get a user; administrator only |
| `POST` | `/api/users/:userId` | Update a user; administrator only |
| `DELETE` | `/api/users/:userId` | Delete another user; administrator only |

RSSMonster is multi-user. Controllers scope feeds, articles, settings, and
related results to the authenticated user. A valid JWT does not grant access to
another user's data; the user-management routes additionally require an
administrator account.

## Other API surfaces

RSSMonster also exposes protocol-specific and machine-oriented interfaces:

| Endpoint | Authentication | Documentation |
| --- | --- | --- |
| `/api/fever` | Fever `api_key` or legacy Fever login cookie | [Fever API]({% link fever-api.md %}) |
| `/api/greader/*` | `GoogleLogin` token; mutations also require an action token | [Google Reader API]({% link google-reader-api.md %}) |
| `/api/agent` | JWT bearer token | Accepts agent messages or input and returns an assistant response when the provider is configured |
| `/mcp` | JWT bearer token | Model Context Protocol transport for authenticated RSSMonster tools |
| `/rss` | JWT bearer token | Personal RSS output with feed, category, unread, saved, and limit filters |

`/api/agent` requires the AI and assistant enable flags and a configured inference
provider. MCP exposes authenticated tools independently of the built-in assistant
provider. The `/rss` and `/mcp` routes are mounted outside `/api`, but use the
same JWT bearer authentication. See [Assistant and MCP]({% link assistant.md %}).

## Request conventions and limits

- Send JSON bodies with `Content-Type: application/json`, except for protocol
  endpoints and multipart OPML uploads.
- Cross-origin API requests may use `GET`, `POST`, `PUT`, `PATCH`, and `DELETE`
  with the `Content-Type` and `Authorization` headers.
- The default general API limit is 10,000 requests per client IP every 15 minutes.
  Configure it with `API_RATE_LIMIT_WINDOW_MS` and `API_RATE_LIMIT_MAX`. The health
  endpoint and preflight requests are excluded. MCP has an additional, lower configurable
  limit.
- Article-list loading (`GET /api/articles`), detail loading (`POST
  /api/articles/details`), read/seen updates (`markasread`, `markallasread`,
  `markasseen/:articleId`, `marktounread/:articleId`), `POST /api/articles/sync-actions`,
  `POST /api/articles/observations`, `POST /api/manager/overview-counts` and
  `GET /api/smartfolders/counts` share a separate allowance
  of 3,000 requests per client IP per API window, configured with
  `ARTICLE_INTERACTION_RATE_LIMIT_MAX`. These requests do not consume the general
  API allowance. Other article endpoints retain the general limit.
- Authentication validation stays under the general limit. A rate-limited
  request returns HTTP `429` and exposes `Retry-After` to browser clients.
- JSON responses intentionally omit `contentOriginal`. Integrations should use
  the normalized article content fields returned by the relevant endpoint.
- Serve RSSMonster over HTTPS when credentials or tokens cross a network. A
  reverse proxy must preserve the `Authorization` header.

The web client uses these same routes, so its network requests and the
corresponding files in `server/routes/` are useful references for exact payload
shapes not covered on this overview page.


## Batched reading observations

Authenticated clients send `POST /api/articles/observations` with a JSON body.

```json
{"observations":[{"articleId":101,"visibleSeconds":0},{"articleId":102,"visibleSeconds":25,"engagedSeconds":20,"readingWordCount":130}]}
```

Supply 1–25 observations. Each requires a positive integer Article ID and
finite nonnegative seconds. The optional reading word count is an integer
from 0 to 1,000,000. Invalid rows or extra row fields reject the batch with
HTTP 400 before writing. The response has an `articles` array with only
`id`, `firstSeen` and `attentionBucket` for eligible owned Articles. Unavailable
IDs are omitted. Match by ID, independent of order.

Both this endpoint and `POST /api/articles/markasseen/:articleId` accept optional
`engagedSeconds`, the cumulative reading time confirmed by Article interactions.
It must be finite and between zero and `visibleSeconds` inclusive. Missing or
zero engagement limits the observation to attention bucket 2 at most. Only
`engagedSeconds` can qualify for buckets 3 and 4, using the same displayed word
count and reading-time thresholds. Passive observations preserve earlier deep
reads without refreshing their timestamps.

For exposure-only batches (all durations zero), PostgreSQL returns new
exposures from the conditional update. A follow-up lookup covers eligible IDs
that already had a first exposure, including retries. This path does not load
Article bodies or schedule personalization.

Repeated IDs use the strongest observed bucket. Existing first exposure and
stronger attention survive weaker samples. A deep read updates the interaction
clock and schedules personalization as with the single-Article route. No read
or saved state is assigned, and observations never expand to Event siblings.
The client retries transient errors up to twice. An ambiguous retry can refresh
a deep-read clock again. Delivery on page exit is best effort. The original
single-Article route remains available.

## Durable article state synchronization

`POST /api/articles/sync-actions` requires the bearer session and the `accountKey`
captured when the queue was created. Missing or mismatched keys and invalid,
expired or revoked sessions return HTTP 401. Invalid actions return HTTP 400
before any mutation. The authenticated session determines ownership.

```json
{"accountKey":"e21d51ef-9d65-4743-8dbb-cb9153ad033a","actions":[{"actionId":"8792c568-3795-4987-a8fc-53591c57100d","articleId":42,"kind":"set-status","value":"read"}]}
```

`actions` contains 1–50 assignments in order. Each UUID targets a positive safe
integer article ID; `set-status` accepts `read`/`unread`, `set-saved` accepts a
boolean. Only explicit canonical, visible, owned articles are affected; Event
siblings are never expanded. Missing, filtered and foreign targets all return
`ARTICLE_UNAVAILABLE`, without exposing foreign state.

HTTP 200 contains `results` (one per UUID with `outcome` and optional `errorCode`),
`articles` (current accessible state: `id`, `status`, `savedInd`, `readAt`,
`savedAt`, `feedId`, `feed.id`, `feed.categoryId`) and `serverTime` (informational).
Outcomes are `applied`, `noop`, `duplicate`, `rejected` and `retry`.
`ACTION_ID_REUSED` rejects altered UUID payloads. `SYNC_WRITE_FAILED` asks for an
unchanged retry; subsequent actions receive `PREVIOUS_ACTION_RETRY` to preserve
order. A retry or ambiguous HTTP failure must reuse the original UUID/payload.

Mutation, receipt and applicable personalization job commit in one transaction.
Identical UUID replay has no second state, timestamp, observation or job effect.
No-op assignments do not refresh interaction clocks. Receipts return current state,
not historical projections. Read and saved fields resolve independently by last
server-accepted assignment; delayed offline intent can overwrite a newer online
value. Client clocks and `updatedAt` are not conflict revisions.

The 3.0 PostgreSQL baseline creates
`article_sync_actions`, unique on `(userId, actionId)`, with normalized payload,
terminal outcome/error and timestamps. User deletion cascades; article deletion
retains receipts. Receipt rollback deliberately refuses data deletion: restore a
pre-upgrade backup if rolling back. Apply migrations through the normal operator
upgrade procedure before serving clients that use this endpoint. No production
migration is performed by implementation tests.
