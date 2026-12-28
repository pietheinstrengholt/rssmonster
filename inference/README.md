# RSSMonster inference service

This is RSSMonster's isolated inference boundary. It is intended to listen only on localhost or a private Docker network.

The service owns all provider credentials and model calls, plus optional local
embedding inference. It provides embeddings, article classification, assistant
agent orchestration, Smart Folder recommendations, and feed rediscovery. It has no
database access or RSSMonster persistence logic.

## Connection reliability

The server and inference service now use an explicit reliability contract:

- Every inference HTTP request has a bounded, validated `X-Request-ID`. The same
  ID is returned in the response and included in content-safe request, queue,
  and failure diagnostics, including streamed assistant requests.
- HTTP lifecycle logging distinguishes completed, failed, and prematurely
  aborted requests and records exactly one terminal outcome per request.
- Client cancellation is propagated to Qwen embeddings and generation and to
  ModernBERT scoring. Pending work is removed before it starts; already-running
  native work remains accounted for until it settles because Transformers.js
  execution cannot be interrupted safely. This includes requests already
  admitted by a provider but still waiting at the shared local model gate.
  Cancelling those requests removes them before native work begins.
- Local Qwen embeddings and generation and ModernBERT scoring use
  bounded FIFO queues with one running job per capability by default. Saturated queues reject immediately with HTTP `503`,
  `Retry-After: 5`, and `{"error":"inference_queue_full"}`.
- The listener opens before configured models initialize. `/health` reports
  process liveness, `/ready` reports lifecycle and required-model readiness, and
  inference routes return `not_ready` without enqueueing work during startup or
  shutdown. Queue saturation remains endpoint-specific overload and does not
  change global readiness.
- The RSSMonster server keeps separate circuit breakers for embeddings,
  classification, non-streaming assistant, Smart Folder, and feed-rediscovery
  JSON requests. Repeated connection, timeout, and readiness failures open only
  the affected capability's circuit; queue overload remains endpoint-level load
  shedding. One half-open probe tests recovery after the cooldown. Requests are
  not automatically retried.
- Crawl deadlines and configured inference timeouts are composed with caller
  cancellation so expired work releases pending queue and network capacity.
- Diagnostic and failure logging uses safe categorical metadata rather than
  request bodies, article text, prompts, model output, vectors, provider errors,
  URLs containing credentials, authorization values, or secrets.

Production startup loads `inference/.env` before provider singletons are
created, ensuring model, dtype, provider, and queue settings take effect.

## Local execution and readiness

By default, the HTTP service starts one Node worker thread on the first configured local
model initialization. It loads the selected models serially and reuses them
for embedding, generation and Article scoring. Remote-only configurations
do not start a model worker. The HTTP thread owns admission, queue limits,
priority, request cancellation and health responses. Only model inputs and
results cross the worker boundary. Cancelling a running request still holds
the shared execution slot until the native operation finishes.

On the shared worker, embeddings have priority over scoring and generation at execution boundaries.
When lower-priority work is waiting, one event-loop turn after an embedding
lets its serial provider submit the next queued embedding. The shared gate
allows one such handoff before draining normally. It never interrupts native
work.

### Parallel local generation

`GENERATION_WORKERS` defaults to 1. Values from 2 through 4 give local Qwen
generation its own worker pool. Each worker loads one copy of the model
and runs one request at a time. ModernBERT and embeddings continue sharing
one separate worker. Embeddings can take priority over scoring there.
Generation can overlap both and competes for the same host CPU and RAM.
The pool also serves other local Qwen generation tasks, such as Smart Folder
recommendations. Remote provider concurrency is unchanged.

For a backlog of Articles, start with two workers and measure memory and
request latency with the other services running. Give each worker a CPU
budget using `GENERATION_CPU_THREADS`. Set `PROCESSING_JOB_CONCURRENCY`
on the server AI worker to allow multiple Articles in flight. This setting
applies to all processing jobs. A single Article still generates its Summary
and Tags together before scoring. Restart the affected services after changes.

A higher worker count can reduce total batch time while increasing latency
per Article. Keep `GENERATION_WORKERS=1` for low memory or latency-sensitive
deployments. The queue limit applies across the pool. Cancellation does not
free a worker until its native call settles.

Readiness waits for all configured models. A model call error rejects its
request. An unexpected worker exit fails readiness, rejects outstanding work
and closes the listener with a failing process exit code. Restart the service
through its supervisor. A normal shutdown drains HTTP connections before
terminating the workers. Worker threads share process memory and CPU resources.
A process-wide out-of-memory kill still takes down the entire service.

## Resource diagnostics

Local model startup logs the capability, elapsed milliseconds and change
in process RSS in bytes for each initialization. Other allocations and
garbage collection can affect that delta.

The inference listener emits an aggregate resource record every minute.
The timer is unreferenced and stops when the listener closes. The record
contains no request IDs, Article data, prompts, model output or credentials.

- `elapsedMs` is the actual sample duration. `cpuCores` divides process user
  and system CPU time by elapsed time, including work on native threads.
- `rss` covers the process including all workers. `heapUsed` and `external`
  describe the HTTP thread only. These byte measurements overlap.
- `loopUtilization` is a fraction. `loopDelayP95Ms` and `loopDelayMaxMs`
  measure HTTP event-loop delay at 20 ms resolution.
- `local` groups operations that settled during the interval by embedding,
  scoring or generation. `executions` includes failed work that started.
  Divide by elapsed time for throughput. `waitMs` and `executionMs` are
  accumulated time waiting at the shared gate and running the local task,
  respectively. `maxWaitMs` is the longest individual gate wait in the interval.
  A task crossing a sample boundary reports its whole time
  when it settles. Provider FIFO wait is separate in the debug queue logs.

- `summaries` groups completed summary attempts by outcome. Each group reports
  count, total wall-clock duration in milliseconds (including queue wait),
  token limit hits and, where available, total completion tokens. Counts reset
  each minute. Skipped Articles and provider errors are outside these totals.
  Debug logs add the parse outcome, model and thread setting per attempt.

Use these measurements alongside worker queue depth and job completion
rates. A single Article may require multiple local model operations.

## Providers and configuration

Each capability independently selects `local` or `openai-compatible` through
`EMBEDDING_PROVIDER`, `GENERATION_PROVIDER`, or `CLASSIFICATION_PROVIDER`.
`ASSISTANT_PROVIDER` supports `openai-compatible`. Each remote capability owns
its `*_BASE_URL`, `*_API_KEY`, and `*_MODEL`; embeddings also configure
`EMBEDDING_DIMENSIONS`. OpenAI, Ollama, LM Studio, and other compatible services
use the same transport adapter. Assistant calls use Chat Completions with tools
and streaming through the existing Agents SDK adapter.

`GENERATION_MODEL` supplies the default for summaries, tags, recommendations,
feed rediscovery, and semantic labels. Optional remote workload overrides are
`GENERATION_ARTICLE_MODEL`, `GENERATION_SMART_FOLDER_MODEL`, and
`GENERATION_FEED_REDISCOVERY_MODEL`. Local generation uses one loaded model.
`OPENAI_OMIT_TEMPERATURE` remains the shared compatibility switch for generated
text and remote scores; assistant reasoning is configured in inference/.env.

`GENERATION_REASONING_EFFORT` and `CLASSIFICATION_REASONING_EFFORT` are optional
per-request controls for compatible backends. Unset or blank sends no
`reasoning_effort` field. Set `none` only when the backend/model supports disabling
reasoning; other accepted values are `minimal`, `low`, `medium`, `high`, `xhigh`,
and `max`, with support determined by the backend. Local providers ignore these
settings. Generation controls summaries, tags, labels, folder recommendations,
and feed rediscovery; classification controls remote article scores independently.
Neither setting changes assistant behavior or the backend's model-wide settings.

Structured completions with `finish_reason: "length"` now fail with
`INFERENCE_COMPLETION_BUDGET_EXHAUSTED` before parsing, including partial answers.
The inference log records operation, request ID, finish reason, token budget,
reported completion tokens, and whether `reasoning_content` or `reasoning` was
present. Prompts, generated content, and reasoning text are never logged. This
prevents truncated responses from becoming null labels, empty recommendations,
or default article scores. Completed answers containing nulls or empty arrays
retain their existing domain behavior. Existing HTTP error envelopes and job retry
policies remain in place; no larger-budget or reasoning-setting retry is added.

See [the inference configuration guide](../docs/inference.md#capability-configuration)
for fully local, mixed Ollama/LM Studio/OpenAI, and fully external examples.
Only canonical capability-specific settings are supported. Compatible providers
require their own endpoints and keys at startup. Startup validates configuration before loading any selected models;
external endpoints are not probed during normal startup. Development diagnostics
perform the generation and assistant handshakes described below. Leave assistant settings unset for local inference without chat.

## Island display labels

Island label requests contain up to 12 supporting article titles from the server's
latest population audit. The prompt asks for their concrete shared subject, using
the evidence language, rather than a description of the user or the system.
Precise one-word subjects are allowed. Unsupported subjects return `null`.
Known generic prompt echoes, including the former instruction text “durable user
interest”, are rejected for both local and compatible generation providers. This
is a narrow output guard, not a semantic guarantee for every generated label.

Existing non-null `generatedLabel` values are skipped by the server's label jobs;
deploying a prompt change does not rename those rows. Correcting existing labels
requires a separately scoped reset and regeneration of the affected presentation
metadata, including explicit requeue of any completed label jobs. Labels are
presentation-only and do not change Island scoring or matching.

## Local models

```env
EMBEDDING_PROVIDER=local
EMBEDDING_MODEL=onnx-community/Qwen3-Embedding-0.6B-ONNX
EMBEDDING_DIMENSIONS=1024
GENERATION_PROVIDER=local
GENERATION_MODEL=onnx-community/Qwen3.5-0.8B-ONNX
CLASSIFICATION_PROVIDER=local
CLASSIFICATION_MODEL=onnx-community/ModernBERT-base-nli-ONNX
```

Article summaries and Tags use `GENERATION_PROVIDER`. Advertisement, tone
and quality scores use `CLASSIFICATION_PROVIDER` independently.

For Articles with at least 500 characters and no publisher Tags, local Qwen
requests three facts and three search keywords together (176 new tokens).
The prompt asks for JSON with a comma-separated keyword string. The parser
also accepts arrays. If the result lacks Tags or three distinct facts, one
alternate prompt requests keywords first (224 new tokens). It keeps existing
Tags and the more complete Summary. If a field is still empty, the service
extracts opening sentences or terms from the title and Article text.
Provider errors and cancellations propagate. Remote generation continues
to request summaries and Tags separately.

Publisher Tags skip Tag generation and keep the local Summary budget of 144
new tokens. When a capped local response starts with the Summary array, the
parser can recover three complete, nonempty strings, discarding partial ones.
Each generation attempt is counted separately in Summary diagnostics.
The one-minute resource log also reports `articleGeneration.retries` for alternate
prompts, `fallbacks` for Articles needing source extraction, and `incomplete`
for eligible responses still missing a Summary or required generated Tags.
Extracting both fields counts as one fallback. Publisher Tags satisfy the Tag
requirement. These counters reset after each interval.

The outcome is `accepted` for usable JSON (including wrapped JSON) or
`recovered` for a salvaged prefix. Empty results distinguish `empty` (no text),
`malformed`, `limit_incomplete` (malformed at the cap), `invalid_shape`,
`empty_array` and `filtered` (no usable strings). Reaching the cap alone does
not prove truncation. Summary-only requests retry an empty result once with
a different prompt. If the retry also yields no usable bullets, the service
extracts up to three opening sentences from the Article. Neither attempt
requests Tags. Provider errors and cancellations still propagate.

The enrichment worker rejects an empty or whitespace-only Summary for
Articles with at least 500 content characters unless inference explicitly
reports that generation is unconfigured. Shorter Articles can still receive
scores without a Summary.

Qwen generation uses `onnx-community/Qwen3.5-0.8B-ONNX` in non-thinking mode
through the model card's Transformers.js processor and conditional-generation
API. The configured `q4` model runs on CPU, initializes during startup, and
runs one generation job per model instance. Its bounded queue accepts four
pending jobs by default. Configure the
positive pending limit with `GENERATION_QUEUE_MAX_PENDING`; excess work is
rejected instead of growing an unbounded in-memory backlog.
Qwen-backed HTTP requests rejected at that boundary return `503`, a
`Retry-After: 5` header, and `{"error":"inference_queue_full"}`.

The local scoring provider uses
`onnx-community/ModernBERT-base-nli-ONNX` as a zero-shot NLI classifier on CPU.
It evaluates the three scoring dimensions independently and maps their
probabilities into RSSMonster's existing 0–100 score buckets. Ad-free content
keeps the existing 3,500-character Article window. For Tone and Writing
quality, Articles longer than 1,500 characters use the first 1,000 and last
500 characters. All three inputs include the Feed name and title. When selected,
it initializes during service startup and reuses one model instance. Scoring
runs one job at a time with four waiting jobs by default; configure the positive
pending limit with `MODERNBERT_QUEUE_MAX_PENDING`. Pending work is removed when
its HTTP request disconnects, while already-running native work remains
accounted for until it settles. Queue overload uses the same stable `503`,
`Retry-After`, and `inference_queue_full` HTTP contract as local generation.

The compatible embedding adapter retains `text-embedding-3-small` as its remote default. Configure `EMBEDDING_PROVIDER=openai-compatible`, `EMBEDDING_BASE_URL`, `EMBEDDING_API_KEY`, `EMBEDDING_MODEL`, and `EMBEDDING_DIMENSIONS`.

Local Qwen embedding inference runs one batch and permits four pending batches
by default. Configure the positive pending limit with
`EMBEDDING_QUEUE_MAX_PENDING`. Disconnected pending batches are removed before
execution, while disconnected running work remains accounted for until native
inference settles. Excess requests receive `503`, `Retry-After: 5`, and
`{"error":"inference_queue_full"}` without changing global readiness.

The Qwen provider uses `onnx-community/Qwen3-Embedding-0.6B-ONNX` through Transformers.js. It follows the model card's `feature-extraction` pipeline with last-token pooling and L2 normalization on CPU using `fp32`, returning the model's native 1024-dimensional vectors. Select it with `EMBEDDING_PROVIDER=local`. The provider initializes during service startup and reuses one pipeline instance for the lifetime of the Node process. Embedding requests are processed one at a time to avoid concurrent inference through the same model instance.

Do not switch an RSSMonster database with existing semantic vectors between providers. The current schema does not attach embedding-space metadata to event or island aggregate vectors, and no vector migration is provided.

RSSMonster article, event, island, and taxonomy inputs are embedded as documents without a query instruction. This matches Qwen3's documented document behavior and keeps one consistent vector representation across the semantic pipeline.

## Model cache

Transformers.js downloads missing Hugging Face Qwen embedding, Qwen3.5 generation,
and ModernBERT model files
automatically during startup when their provider is selected. RSSMonster stores those files
in `inference/.cache/models` by default, or in the location configured by
`INFERENCE_MODEL_CACHE_DIR`.

Relative cache paths are resolved from the `inference` project directory. Model files are local runtime data and are not part of the Git repository. Deleting the cache causes Transformers.js to download the required model files again the next time that model is used.

## Setup

```bash
cd inference
npm install
cp .env.example .env # Optional: customize providers and model settings
```

When `.env` is missing, embedding, generation, and classification default to the
local models above, with `q4` generation, `q8` classification, 1024 embedding
dimensions, an embedding batch size of 8, and four pending jobs per queue.
Explicit process environment settings take precedence, including the legacy
`ARTICLE_SCORING_PROVIDER` alias. Existing `.env` files retain their configured
behavior. The assistant remains optional and requires separate configuration.

## Run

For a Windows-hosted Ollama generation provider, LAN access, and connection tests,
see [Hosting Ollama and testing RSSMonster generation](../docs/ollama.md).

Start with automatic restarts during development:

```bash
npm run dev
```

Development mode enables content-safe inference diagnostics. Startup logs each
remote generation handshake result: the configured endpoint's `/models` response
must list `GENERATION_MODEL` for success. The check uses the configured credentials,
times out after five seconds, and does not retry or block startup. Failures,
including a missing model, produce a warning. This verifies connectivity and model
availability, not successful generation. It also runs with `INFERENCE_DEBUG=true`
and is skipped for local generation providers. Startup logs each
selected on-device model with `loaded:true`, followed by a message that crawling
can start. The service begins listening before selected models initialize, so
health checks receive an HTTP response throughout startup. Inference endpoints
remain gated until every configured required model is ready. Each embedding
request logs its batch size, selected provider and model,
provider dispatch, and completion duration. Article classification logs Summary and Tag counts together for combined
generation and logs separate calls for standalone tasks and scoring. Assistant,
Smart Folder recommendation, and feed rediscovery calls likewise log their
selected provider and completion duration. Article text, prompts, generated
content, and vectors are not logged. Set `INFERENCE_DEBUG=true` explicitly to
enable the same diagnostics with another start command.

Configured assistants receive an independent `Assistant handshake` using
`ASSISTANT_BASE_URL`, `ASSISTANT_API_KEY`, and `ASSISTANT_MODEL`. It uses the same five-second model-list check and
does not block startup. Unconfigured assistants are skipped. Success confirms
model availability, not assistant generation, tool calling, or streaming.

Start normally:

```bash
npm start
```

Local embedding, Article scoring and generation sessions accept an optional
`INFERENCE_CPU_THREADS` setting. Use a whole number from 1 through the available
parallelism reported by Node. Unset or empty keeps ONNX Runtime's automatic
selection. Restart inference after changing it. This controls threads within an
operation in each session. Tokenization, other native threads and concurrent
processes can still consume additional CPU. Remote providers are unaffected.

Set `GENERATION_CPU_THREADS` or `MODERNBERT_CPU_THREADS` to tune local Qwen
generation and ModernBERT scoring independently. Each uses the same range as
`INFERENCE_CPU_THREADS` and falls back to it when omitted or empty. Embeddings
always use the shared setting. Restart inference to apply changes. Compare
summaries, tags and scores on identical inputs before adopting a new budget.

Local sessions disable the ONNX CPU memory arena so that successive models
can release temporary buffers instead of each reserving its high-water mark.
Model weights remain resident. Track available host memory and pressure as
well as process RSS. Leave at least 20% of host memory available with PostgreSQL,
workers and inference running together. Include disposable databases and
other workloads in the budget. A thread setting is not a memory limit.

Measure with `npm run benchmark -- mixed` from the repository root before
choosing a value. See [benchmark isolation](../docs/contributing.md#isolate-performance-benchmarks).

### Local budget reference

A 16-logical-CPU, 19.53 GiB development host ran the four-Article mixed
benchmark once per setting with the default cached models. The baseline was
`6e714519` (the six-thread baseline also recorded token counts). Times exclude
model startup and the idle check. Embedding wait sums four gate waits.

| ONNX threads | Elapsed before / after | Embedding wait before / after | Mean cores after | Peak MiB after |
| --- | --- | --- | --- | --- |
| Automatic | 75.95 / 48.57 s | 62.36 / 35.30 s | 9.89 | 5,448 |
| 4 | 75.99 / 45.57 s | 65.56 / 34.80 s | 5.34 | 5,262 |
| 6 | 76.29 / 47.93 s | 63.27 / 34.69 s | 7.71 | 5,242 |

Four threads gave the best measured CPU and throughput trade-off here.
Automatic selection remains the default. Scores matched across runs. Two of
four summaries were empty before, and all four returned three relevant facts
afterwards. A separate four-thread run returned three distinct bullets with
source-word overlap for 19 of 20 fixture Articles. One reached the token cap.
These small samples cannot establish factual accuracy or steady-state memory
usage for another workload.

By default the service listens at `http://127.0.0.1:3001`. Configure the listener with `INFERENCE_HOST` and `INFERENCE_PORT`. Configure model storage with `INFERENCE_MODEL_CACHE_DIR`, the maximum embedding batch size with `EMBEDDING_MAX_BATCH_SIZE`, and the local embedding pending-work bound with `EMBEDDING_QUEUE_MAX_PENDING`.

## Endpoints

- `GET /health` is process liveness and returns `200` while Express is alive.
- `GET /ready` returns `503` during model startup, initialization failure, or
  shutdown, and `200` once required models are initialized. Local generation or
  scoring queue saturation does not change global readiness; affected requests
  receive the endpoint-level queue-overload response.
- `GET /api/embeddings/info` returns safe model metadata and its loaded state.
- `POST /api/embeddings` embeds a non-empty `texts` array.
- `POST /api/classifications/article` summarizes, tags, and scores an article.
  Its optional `language` tag is validated and included as an advisory hint in
  generation and remote scoring prompts; article text takes precedence when it
  conflicts. Fixed local scoring inputs remain unchanged.
- `POST /api/assistant/run/stream` runs the agent loop and streams NDJSON progress,
  tool status, and a terminal answer. Configure `ASSISTANT_TOOL_URL` to the server's
  `/api/agent/tools` endpoint on a private network or HTTPS. The server supplies
  short-lived user-scoped tokens; database access stays on the server.
  See [assistant orchestration](../docs/inference.md#assistant-orchestration-and-database-tools).
- `POST /api/assistant/model` and `/api/assistant/model/stream` retain the legacy
  model boundary for compatibility.
- `POST /api/smart-folder-recommendations` generates personalized folder suggestions.
- `POST /api/feed-rediscovery` suggests a replacement for a broken feed URL.
- `POST /api/semantic-labels` generates event and interest-island labels from
  bounded semantic context. Pass `context` plus one or more boolean selectors named
  `event` and `island`; the response contains the requested labels.

```bash
curl -X POST http://127.0.0.1:3001/api/embeddings \
  -H 'Content-Type: application/json' \
  -d '{"texts":["RSS readers organize articles into feeds."]}'
```

## Inference API contract

`GET /api/capabilities` returns version 1 service metadata and explicit embeddings,
generation, classification, and assistant entries. It is available outside the
work readiness gate, reads captured configuration and local model loaded state,
and never initializes models or probes providers. Credentials and base URLs are
excluded. `/health` remains liveness, `/ready` remains the required-work readiness
gate, and `/api/embeddings/info` retains specialized embedding details.

See [the inference API contract](../docs/inference.md#inference-api-contract) for
the schema, configured/available semantics, examples, and compatibility rules.

## Optional inference authentication

The server transport uses `INFERENCE_BASE_URL`
and sends `X-Inference-API-Key` when `INFERENCE_API_KEY` is nonempty. Configure the
exact same opaque shared secret on server/workers and inference. With no inference
key, authentication is disabled. `/health` remains public; `/ready` and all API
routes are protected when enabled. HTTP 401 maps to `INFERENCE_UNAUTHORIZED` and
does not open transient failure circuits. Keys stay out of metadata and logs.
See the inference documentation for generation, HTTPS, and deployment examples.

## Server semantic decision boundary

Inference produces embeddings, classification and optional labels. The server
owns occurrence-based Event membership,
behavioral Island formation and confidence-aware interest scoring. These recent
policies add no model calls, and generated labels are not independent identity or
ranking evidence. See the [semantic architecture](../server/services/README.md)
and [regression guide](../server/tests/semantic/README.md) for current contracts.
