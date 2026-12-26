# Reading mode contracts

| Display name | Persisted/API value |
| --- | --- |
| Reader | `reader` |
| Expanded | `expanded` |
| Summarized | `summarized` |
| Summary bullets | `summaryBullets` |
| Headlines | `headlines` |

Only these mode values are supported. `PATCH /api/setting/view-mode` persists and
returns the canonical value. Article-list requests reject unsupported modes.
Headlines retains 50-article first-page hydration; other modes retain 20.
Client components, stores, API responses and restored selections no longer translate
retired mode names. The `viewMode` property and database column are unchanged.

Fresh PostgreSQL installations default to `expanded`. RSSMonster 3.0 does not import
reading preferences from 2.x. Choose your preferred layout after setup.
