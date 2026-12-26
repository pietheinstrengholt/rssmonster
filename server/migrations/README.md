# RSSMonster 3.0 provisional PostgreSQL baseline

Use a **new, dedicated PostgreSQL 18 database** with an empty public schema. No 2.x migration, schema adoption or data conversion is available. Preserve existing volumes and backups. This development baseline will be consolidated again before release.

## Run and inspect

From server, set DB_DIALECT=postgres, DB_HOSTNAME, DB_DATABASE, DB_USERNAME and DB_PASSWORD privately. DB_PORT defaults to 5432. The migration role needs to connect, use and create objects in public and own the application objects it changes. The PostgreSQL installation must provide `pg_trgm`. The database owner can enable it on the pinned image without cluster administrator rights. On managed databases, allow the extension or have the administrator enable it in `public` first.

- `npm run db:status -- --json` takes the same lock as startup and uses a read-only transaction. An empty database reports zero applied and four pending. An incompatible target exits with status 1.
- `npm run db` applies pending SQL and its ledger entries in one transaction. The first install creates four entries. A second run validates the catalog and leaves rows and timestamps unchanged.
- `npm run seed:island-taxonomy` is optional. Bootstrap does not create users, secrets or official sources.

Use the RSSMonster runner exclusively. Sequelize CLI migration commands create their own metadata. Do not initialize a 3.0 installation with model sync.

## Inventory and reconciliation

The ordered ESM files are the frozen schema inventory. They contain literal SQL with no model imports. Column identifiers retain the names used by the models.

| File | Contract | Verification |
| --- | --- | --- |
| [0001](0001-tables.mjs) | 35 application tables, 522 columns, 34 primary keys, column defaults, identities, enum and range checks. Hotlink intentionally has no synthetic ID. | Compare every persisted model field with catalog types and nullability. Round-trip Article values and receipts. |
| [0002](0002-indexes-and-references.mjs) | 132 secondary indexes including 27 unique indexes. Create unique targets first, then 49 foreign keys including the Article/Event cycle. All cascade updates. 45 cascade deletes and four set the reference to null. | Catalog counts, ownership violations, cascades, Feed URL identity and concurrent Crawl exclusion. |
| [0003](0003-taxonomy.mjs) | One C++ taxonomy entry. | Count and inspect after a no-op restart, then exercise the optional seeder separately. |
| [0004](0004-article-search.mjs) | Enable `pg_trgm` and add two GIN expression indexes for case-insensitive substring search. | Verify catalog definitions, ordered results and updates to title and visible text. |

Compare with the 2.4 definitions and increments at f87f29be. The historical SQLite repairs for username and Fever credential uniqueness, Smart Folder ownership and taxonomy checks are present directly. Keep semanticAffinityScore and the Article crawl identity index. Exclude multiIslandScore, date repairs and the duplicate taxonomy identity index. See the [search measurements](../services/articleSearch/postgres-performance.md) for the substring and full-text comparison.

- Use timestamptz, boolean, UUID, JSONB for structured fields and embeddings, and double precision for scores. Preserve application-side defaults such as generated UUIDs, Feed tags and publication times. Use database defaults only where the schema supplies them.
- Use integer identities for normal IDs and signed bigint with nonnegative checks for Island and taxonomy IDs. Application connections return safe integers as numbers and preserve larger values as decimal strings. Unsigned image dimensions use checked bigint and serialize as numbers within the 32-bit unsigned range.
- Feed URL uniqueness is case-sensitive per user. PostgreSQL uses its default text comparison for username and email. Sign-in requires exact username case. Registration normalizes email addresses to lowercase. Long Article and Hotlink index values use the first 255 characters to stay bounded. Full-value equality remains mandatory. Evaluate actual index use with query plans in Phase 4.
- The active Crawl index is unique per user only for running rows. Retain composite owner references and the receipt lifetime independent of its Article. Event links, duplicate links, the developing Article and the processing job Article reference use SET NULL.

## Recovery and testing

The [runner](../config/migrateDatabase.js) holds a session advisory lock on its own connection through commit or rollback. The ledger records ordered SQL checksums and the catalog at each step. An unrelated table, unknown or incomplete history, changed SQL or catalog mismatch stops the run. Investigate before retrying. Never edit the ledger to bypass validation. For a failed transaction, resolve the cause and retry. For incompatible data, restore a verified matching backup into an isolated database.

From the repository root with server dependencies installed, run `bash scripts/test-postgres-candidate.sh`. This creates an isolated project, random loopback port and disposable volume. It runs the [PostgreSQL integration tests](../tests/migrations/postgres.test.js) against a new database as a non-superuser, exercises the CLI and optional seeder, then removes its project. The [application smoke test](../tests/app/postgres.smoke.test.js) runs before optional seeding. Use `bash scripts/test-postgres-candidate.sh --ci` for the same sequence with server coverage.

For focused tests use a dedicated local PostgreSQL 18 database named `rssmonstertest`. Set the test role, password, loopback host and port explicitly. Ordinary Vitest invocations apply the baseline and truncate all application tables together with `RESTART IDENTITY`, keeping the ledger intact. Let the database assign fixture IDs and map external IDs to the returned values. Explicit identity inserts do not advance PostgreSQL sequences. Run test commands sequentially.

For a new forward migration, append the next four-digit numbered .mjs file exporting a constant named sql. Keep the SQL transactional and independent of runtime models. Do not put transaction commands in migrations. Add fresh-install and upgrade coverage before distribution.
