---
layout: page
title: Contributing
nav_order: 9
---

# Contributing to RSSMonster

Bug reports, documentation improvements, tests, and focused feature changes are
welcome. Use [GitHub issues](https://github.com/pietheinstrengholt/rssmonster/issues)
to describe a reproducible problem or discuss a substantial feature before
starting a large change. Include the deployment profile, relevant version,
expected behavior, and actual behavior. Remove credentials and private article
data from logs or screenshots. Follow [the security policy](https://github.com/pietheinstrengholt/rssmonster/security/policy) for security reports.

## Set up a development environment

Use Node.js **22.19.0 or higher**, npm, and Git. Follow
[Manual Installation]({% link getting-started.md %}#manual-installation) for dependency
installation, environment files, database setup, and local client/server URLs.
Use a separate development database. Inference is optional for core reader work;
[Model Usage]({% link model-usage.md %}) explains local and external providers.

The VS Code dev container installs dependencies and starts PostgreSQL 18 with
a dedicated application role. Run `npm run db --prefix server` in the workspace
before first startup. The supplied credentials are for isolated local development
only. A new volume starts empty. Existing 2.x volumes cannot be reused.

Run the client and server with `npm run dev` in separate terminals, from
`client` and `server` respectively. The client normally uses
`http://localhost:8080`; the server uses `http://localhost:3000`. If the work needs
inference, run `npm run dev` from `inference` and wait for `/ready` to succeed.
Development inference logs show model readiness and content-safe activity across
embeddings, summaries, tags, scoring, assistant requests, Smart Folder
recommendations, and feed rediscovery.

To debug the server, run this from `server` instead of its ordinary dev command:

```bash
npm run debug
```

Node exposes its inspector on port `9229`. For one-off crawling, use the
[documented crawl command]({% link server-jobs.md %}#database-and-crawl-commands).
Background summaries, scores, and inferred tags require the separate AI worker;
see [worker architecture]({% link how-rssmonster-works.md %}#worker-and-pipeline-architecture)
and [process commands]({% link server-jobs.md %}#application-processes).

## Make and validate a change

Fork the repository, create a focused branch, and follow the existing Vue 3,
Express 5, Sequelize, and JavaScript ESM patterns. Read the relevant code,
callers, and tests first. Preserve user ownership checks and the distinctions
between identity, revisions, duplicates, and semantic grouping. Keep unrelated
refactoring out of the change.

Add regression coverage for behavior changes where an established test pattern
exists. Start with focused tests, then run the relevant package checks. Each
block below starts from the repository root:

```bash
cd client
npm run test:coverage
npm run lint
npm run build
```

```bash
bash scripts/test-postgres-candidate.sh --ci
npm run lint --prefix server
npm run check:vector-artifacts --prefix server
```

```bash
cd inference
npm run test:coverage
npm run lint
```

The candidate script requires Docker and creates and removes an isolated
PostgreSQL 18 instance. Run database-resetting suites sequentially.
Do not point tests, migrations, seeds, semantic rebuilds, or fixture generators
at a production database. The [npm command reference]({% link npm-commands.md %})
describes focused test filters, semantic fixtures, and commands that change data.

CI runs separate server/PostgreSQL, inference, client and deployment jobs.
The inference job builds its Docker image. To reproduce the deployment checks
from the repository root, run `docker build -t rssmonster/rssmonster:3-dev .`
and `bash scripts/test-compose.sh`. This uses disposable PostgreSQL volumes. Documentation uses the Jekyll build in
`.github/workflows/pages.yml`. With the existing Ruby/Bundler
dependencies installed, run `bundle exec jekyll build` from `docs`. Check relative
links, images, and heading anchors when changing Markdown.

## Isolate performance benchmarks

Run one suite at a time from the repository root on an otherwise idle machine.
Finish coverage, database tests, crawling and backlog recovery first. Record host
capacity, swap use, service activity and the client build or model versions with
the results. Run `npm run test:benchmark` to test the runner without loading models
or opening browsers.

- `npm run benchmark -- browser` uses two Chromium workers. Use
  `npm run benchmark -- browser 1` for repeatable latency comparisons. Build the
  client first with `npm run build --prefix client` and provide Playwright and
  Chromium as described in the client browser tests (`PLAYWRIGHT_MODULE` and
  `READING_BROWSER_EXECUTABLE` can point at existing installations). The 23
  cases cover paced and continuous reading, mobile refresh, long lists and
  Reader breakpoints. API responses use fixtures. These timings include browser
  work and test instrumentation and cannot measure database or API latency.
- `npm run benchmark -- inference` runs cached local models in separate, serial
  processes without downloading weights. Repeat with
  `npm run benchmark -- inference worker` to include message passing and worker
  startup with identical inputs and thread settings. Export `INFERENCE_MODEL_CACHE_DIR`
  if needed. The script reads the shell environment directly. It compares
  automatic threading with 4, 6 and 8 threads where supported. Each run reports
  load time, three timed calls after warm-up, average CPU cores during those
  calls and peak process RSS so far. It checks repeatability within the run
  without saving generated content or vectors. Measure live service RSS and
  health separately under representative load before changing deployment defaults.
- `npm run benchmark -- mixed` starts a loopback HTTP listener with all three
  cached local models in one worker. Fresh processes compare automatic, four
  and six threads when supported. Append `auto`, `4` or `6` for one run. After
  embedding and scoring warm-up, each of four fixed Articles has an embedding
  request 250 ms into classification. Health is sampled every 250 ms. Compare
  gate wait and execution separately, elapsed time, scores, CPU cores, health
  P95, minimum available memory, peak RSS and RSS at completion and five
  seconds later. The brief idle sample cannot establish long-term stability.
  `useful` counts results with three or more bullets and a topic match.
- `npm run benchmark -- summaries` isolates local generation through the Article
  classification endpoint, skipping tags and scoring. It samples every other
  eligible Article with at least 500 visible characters from the first regression
  fixture, up to 20. It reports nonempty results, results with three distinct
  bullets and results where every bullet shares a word of at least five letters
  with the title or first 3,500 visible characters. These checks are proxies for relevance.
  Review factual accuracy separately. Both suites disable model downloads,
  use no database and save neither generated content nor vectors. Enable
  `INFERENCE_DEBUG=true` to see outcome codes and token usage.

The runner requires 20% available memory plus a starting allowance of 1 GiB per
browser worker, 3 GiB for single-model suites or 7 GiB for mixed inference.
It checks headroom before each case and every 500 ms during execution. Linux full memory stall pressure of 1% or higher
over the 10-second window also stops the run where available. A failed probe
cancels its siblings. These are sampled safeguards. They cannot prevent sudden
allocation spikes or coordinate separately launched commands. Investigate
resource contention before retrying an interrupted run.

## Submit a pull request

Review `git diff` and `git status`, commit the intended files, push your branch
to your fork, and open a pull request. Explain the problem, resulting behavior,
and validation performed, including any check you could not run. Keep secrets,
local environment files, model caches, and private test data out of commits.
Update the relevant documentation when behavior or setup changes.
