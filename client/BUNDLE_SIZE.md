# Production bundle-size budgets

Run `npm run verify:build` to create a production build and check its initial
entry assets. When `dist` already contains a current production build,
`npm run check:bundle-size` runs the check without rebuilding.

The checker reads Vite's generated `.vite/manifest.json`, so it identifies the
entry JavaScript and CSS plus the stable `vue-vendor` and `axios-vendor` chunks
without relying on content hashes. It also follows
the entry's static imports recursively and budgets the complete initial
JavaScript graph. Both raw and gzip bytes are checked.

Budgets live in `bundle-size-budgets.json`. Update them intentionally only
after reviewing the production diff and recording a new clean-build baseline:

1. Run `npm run build` and `npm run check:bundle-size`.
2. Confirm that any increase is expected and that lazy-loading boundaries have
   not moved into the initial entry accidentally.
3. Adjust only the affected raw and gzip limits, retaining a small amount of
   headroom above the measured size.
4. Include the old size, new size, and reason for the increase in the change
   description.

The budgets are regression guards, not long-term performance targets. Larger
icon-system or design-system reductions should be handled as separately
measured changes.

## Cold startup and asset delivery

Deploy the complete production build. [The build plugin](scripts/startup-assets.js)
writes Brotli (`.br`) and gzip (`.gz`) copies beside the final JavaScript
and CSS in `dist/assets`. Keep the original files. The [Express static
middleware](../server/utils/staticCache.js) negotiates the representation
on the original URL using `Accept-Encoding`, varies the cache by that
header and retains the original media type and immutable cache policy.
Range requests and builds missing the selected copy use the original.
Deploy each set of files together so cached representations agree.

If a reverse proxy or CDN serves the files directly, configure equivalent
compression and caching there. Check the original hashed URL in the network
panel for `Content-Encoding` and `Vary`. Vite preview alone does not test
Express negotiation. The PWA caches the canonical URLs once. Encoded copies
do not count as separate offline assets or change the raw limits.

The production HTML hints at shared shell assets and one toolbar layout
when a nonempty `rssmonster-v3-token` cookie exists. The browser may fetch these public
files before Vue starts. The hints do not execute the shell, attach styles
or authenticate a user. Keep [the offline policy](pwa-policy.js) and
[the startup tests](tests/startup-assets.test.js) aligned with chunk names.
Registration is deferred. The first worker claims the page without a reload.
A replacement worker waits until all controlled tabs close, keeping the
active shell and cached assets together. Test both paths using the
[update procedure](PWA_TESTING.md#application-updates).

## December 2026 production baseline

The installed Vue, Pinia and Axios updates changed the vendor cost since the
previous limits were set. The production assets before and after the Article
list work have identical vendor hashes. The entry still imports the same
vendor, runtime and settings modules. Sizes and limits below are bytes.

| Asset | Previous limit (raw / gzip) | Measured (raw / gzip) | New limit (raw / gzip) |
| --- | ---: | ---: | ---: |
| Vue vendor | 121,000 / 46,500 | 124,608 / 47,512 | 126,000 / 48,000 |
| Axios vendor | 49,000 / 19,000 | 57,377 / 21,064 | 58,000 / 21,300 |

The required offline graph already occupied 1,399,786 bytes before these
changes. The new build uses 1,368.15 KiB across 40 entries, including 317.31 KiB
for the four manifest PNGs. The precache ceiling moves from 1,150,000 to
1,420,000 raw bytes to cover the existing offline routes and icons. This
retains the 44-entry cap, optional chunk exclusions and initial-load limits.
The manifest contains no separate actionNotifications asset. Its stale
precache glob was removed. The graph check still requires every static
dependency of the offline shell. These adjustments do not reduce download sizes. Run `npm run verify:build`
to check both the initial graph and the offline graph.

## Bootstrap retirement guard

Run `npm run check:bootstrap-classes` to scan production Vue, JavaScript,
HTML, CSS and SCSS plus the Vite entry configuration. `npm run verify:build`
runs this fast source check before producing and measuring the bundle.

The guard recognizes static `class` attributes, simple string values inside
`:class` bindings, class strings returned by methods, and directly returned
arrow-function strings. It rejects every recognized Bootstrap component or
utility class, unresolved Bootstrap-looking class template, framework and
Bootswatch imports, Popper imports, `data-bs-*` attributes, `--bs-*` custom
properties and Bootstrap's global JavaScript component API. There is no legacy
allowlist or usage baseline.

The independent `bootstrap-icons` package and RSSMonster's generated icon
sprite remain allowed. New presentation code must use an RSSMonster-owned
primitive or component selector.

## Client production CSS baseline

This baseline was measured on 2026-07-30 from commit
`19543f9c78e71ea6dc144499ad8260132d775e22`. Client production sources matched
that commit; the unrelated uncommitted server change did not affect this build.
The build used Node.js 22.23.2, npm 10.9.8, and Vite 8.1.5 under WSL Ubuntu.

The bundle-size checker defines initial-entry CSS as the `css` array on the
manifest's `index.html` entry.

The icon component's scoped stylesheet is included in the entry CSS. The icon
sprite is build-time application code and no longer requires a separate icon
vendor chunk.

Gzip totals are the sum of independently compressed responses, matching how the
checker calls Node.js `gzipSync()` for each asset. No bundle-size budget was
changed when recording this baseline.

### Measurement procedure

1. Use the Node.js version required by `package.json`, then run `npm run build`
   from `client/`. This creates a clean Vite production output because the
   default `dist` directory is emptied before the build.
2. Run `npm run check:bundle-size`. Record the `Initial-entry CSS` result; the
   checker reads `dist/.vite/manifest.json` and compresses the emitted file with
   Node.js `gzipSync()`.
3. In `dist/.vite/manifest.json`, locate the record with
   `"src": "index.html"` and `"isEntry": true`. Its `css` array is the
   budgeted initial-entry CSS. Recursively inspect its `imports` for additional
   CSS in the initial graph.
4. Follow `dynamicImports` from the entry and from other dynamic entries.
   Records with `"isDynamicEntry": true` and a `css` array identify lazy CSS and
   its owning source module. Content hashes may change between builds, so use
   manifest relationships rather than matching filenames.
5. For an exact raw measurement, read each emitted asset as bytes. For the
   comparable gzip measurement, use Node.js `gzipSync(contents).byteLength`.
   The style-bearing modules listed above were cross-checked against the module
   sources in an otherwise identical Vite sourcemap build outside `dist`.

## Icon delivery boundary

Bootstrap Icons is independent from the retired Bootstrap framework. The Vite
plugin reads only the explicitly enumerated SVG files from `bootstrap-icons`
and emits the application sprite through `virtual:bootstrap-icons-sprite`.
There is no Bootstrap or Popper JavaScript vendor chunk.

## Client dependency review, Phase 5

Run `npm audit --omit=dev` and `npm audit` from `client/`. The December 2026
initial lockfile review reduced production findings from one to zero and
moderate findings from ten to seven. The scoped overrides below cleared
the remaining seven findings. There were no high or critical findings.

- Axios 1.22.0 addresses [GHSA-26pv-57r2-4g6r](https://github.com/advisories/GHSA-26pv-57r2-4g6r).
  The client's API base already ends in `/api`, including for same-origin
  configuration. Retain the API URL and cancellation tests when updating.
- The patched Axios chunk measured 58,295 raw and 21,398 gzip bytes with
  Vite defaults. The build applies three Terser compression passes to
  `axios-vendor` before Vite's normal minification. It retains all browser
  adapters and measures 57,629 raw and 21,164 gzip bytes. Other chunks
  keep the standard pipeline. Recheck whether the extra pass is needed
  on the next upgrade. The limits remain 58,000 and 21,300 bytes.
- Terser 5.51.4 is a direct build dependency. The lockfile also moves
  Babel's transitive semver 6 copies to 6.3.2.

The seven development findings covered seven packages in two development paths.
Vue Test Utils uses js-beautify, which uses editorconfig and glob.
Vite Plugin PWA uses Workbox Build, which also uses glob. Both paths use
minimatch. The affected versions were glob 11.1.0 and 13.0.7 and minimatch
10.2.6. These tools process test output and build inputs. They are absent
from the production dependency audit. The build uses repository-defined
precache patterns. Keep build and test glob patterns under project control.

### Development dependency overrides

The client pins glob 14.0.9 under Workbox Build and js-beautify, and
minimatch 11.0.23 under js-beautify’s editorconfig dependency. These
versions exceed the parent packages’ declared ranges. Both glob callers
use `globSync`. Keep the overrides scoped so ESLint and unrelated
consumers retain their own resolution. The production assets matched
byte for byte before and after the overrides in the same-origin build.

Remove the pins when the parent packages permit patched versions.
Recheck with `npm ci`, both audits, the mounted component tests,
`npm run verify:build` and the [offline browser suite](PWA_TESTING.md).
Check the actual precache entries when changing glob versions.
