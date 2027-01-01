# Progress

## Status

| Phase | Name                                            | Status                               |
| ----- | ----------------------------------------------- | ------------------------------------ |
| 0     | Architecture                                    | ✅ Approved                          |
| 1     | Project foundation                              | Done                                 |
| 2     | Authentication and GitHub integration           | Implemented; live acceptance pending |
| 3     | Job infrastructure and engineering intelligence | Done (live GitHub App check pending) |
| 4     | Phase detection and concept mapping             | Done (real LLM call not yet tried)   |
| 5     | RAG indexing and lecture generation             | Done (real LLM call not yet tried)   |
| 6     | Diagram engine                                  | Done (real LLM call not yet tried)   |
| 7     | Simulation engine                               | Done (real LLM call not yet tried)   |
| 8     | RAG tutor                                       | Done (real LLM call not yet tried)   |
| 9     | Audio and video                                 | Done (real LLM call not yet tried)   |
| 10    | Incremental sync and hardening                  | Implemented                          |
| C1    | Local CLI: local engine                         | Implemented; awaiting approval       |
| C2    | Local CLI: bring your own AI                    | Implemented; real model run deferred |
| C3    | Local CLI: packaging                            | Implemented; awaiting approval       |

## Phase C3 completion report — Packaging (2026-12-31)

### Delivered

- **One npm package, `codeborito`** (5.5 MB packed, 23 MB unpacked; about 210 MB installed with
  its dependencies). `pnpm --filter @app/cli pack:npm` builds it into `apps/cli/.pack/`:
  - `dist/index.js`: the CLI and the whole engine, workspace code inlined (tsup); third-party
    packages are regular dependencies, listed from the bundle's imports at the installed versions.
  - `drizzle/`: the migrations, run on start (upgrades keep the local database).
  - `web/`: the panel as a Next.js standalone server, started privately by the CLI and reached
    through it; its traced runtime (a trimmed next, react, react-dom) ships in `web/vendor`
    (16 MB instead of a 316 MB `next` install). The image library sharp is left out (unused,
    platform-specific).
- **Lesson videos are an optional add-on.** `kokoro-js`, `@resvg/resvg-js` and `ffmpeg-static`
  are optional peer dependencies, loaded only when a video is rendered. The CLI turns videos on
  when they are installed (about 460 MB extra) and otherwise prints the install command.
- **Smoke test** (`pnpm --filter @app/cli smoke`, needs network): installs the tarball with npm
  into a brand-new git project outside the workspace, starts `codeborito`, signs in, loads the
  panel and its assets, and checks that the first and a new commit are synced and that
  `.codeborito/` stays out of git.

### Verified

- Smoke test passes on macOS (arm64), Node 26. Manual run of the installed package: sign-in,
  repository and lesson pages, detected phase, new-commit pickup; video add-on detected.

### Not yet verified / next

- Linux (Docker was unavailable for a container run) and Node 22.
- A real model run through the CLI (deferred to save credits) and a real video render.
- C4: package name check, npm publish, versioning.

## Phase C1 completion report — Local CLI engine (2026-12-31)

Direction change (D29): codeborito ships first as a CLI that runs on the user's machine with
the user's own AI. The hosted product keeps working and shares every core package.

### Delivered

- **Embedded database.** `@app/db/local`: PGlite (Postgres in WebAssembly) with pgvector, stored
  in `<project>/.codeborito/db`. All ten migrations run unchanged (about 0.7 s on first start);
  hybrid search (full-text + HNSW vectors) and transactions are tested on it. `Database` is now
  the driver-neutral Drizzle `PgDatabase` type.
- **In-process jobs.** `@app/worker/local`: a runner over the same `job_runs` outbox, lifecycle
  wrapper and handlers as BullMQ (same attempts, backoff and per-kind concurrency); jobs cut off by
  an exit restart. Job events go through memory instead of Redis. The handler table is shared
  (`apps/worker/src/handlers.ts`), so both runtimes run identical code.
- **The project's own git repository is the remote.** It is fetched into a private bare clone; the
  existing poller checks the checked-out branch every 3 s, so a commit is synced within seconds.
  A local remote needs no GitHub credentials.
- **`apps/cli` (`codeborito [dir]`, `codeborito doctor`).** Finds the repository and branch,
  explains what is missing (not a repository, no commits, detached HEAD), keeps `.codeborito/` out
  of git via `.git/info/exclude`, allows one instance per project (lock file), reads only
  `CODEBORITO_*`/`OPENROUTER_*`/`LLM_*` keys from the project's `.env`, and serves the API and the
  web panel from one server on 127.0.0.1 (default port 4321). Sign-in is a one-time link
  (`/api/v1/auth/local`, single use, 10 minutes) printed in the terminal and opened in the browser.
  `GET /api/v1/local` tells the panel it runs locally and where the AI runs.
- **Bring your own AI (C2, engine side).** `@app/ai-engine` gained OpenAI-compatible providers
  (OpenRouter, OpenAI, Ollama, LM Studio, custom) configured by `CODEBORITO_AI_*`, with a
  structured-output fallback for local servers, `<think>`/fence stripping, longer timeouts for
  local models, embeddings of any size up to 1536 (zero-padded; distances unchanged), batching,
  loopback detection for the privacy note, and `checkAi` with friendly errors. Existing
  `OPENROUTER_API_KEY` setups keep working.

### Verified

- CLI engine test (no Docker, Redis, GitHub or AI): a plain git repository is synced, analysed
  and detected; the one-time link signs in once; a new commit is synced by the watcher.
- Manual run on a fixture project: panel pages, sign-in redirect, repository list and detected
  phase served from one process.

### Not yet verified / next

- Lectures with a real model (frontier or Ollama) through the CLI.
- Lesson videos in the CLI (C3: optional add-on).
- Packaging as one npm package (C3) and publishing (C4); the CLI currently runs from this
  repository.

## Phase 10 completion report — Incremental sync and hardening (2026-12-28)

### Delivered

- **Polling (D26).** The worker checks each monitored repository's default branch with
  `git ls-remote` every `POLL_INTERVAL_MINUTES` (default 10; oldest check first, 25 per round,
  one worker per round through a Redis lock) and queues a sync when the head moved and no sync is
  active. Works without webhooks (demo repositories) and catches missed deliveries. The time of
  the last check is stored and shown in the repository list.
- **Incremental analysis (D27).** Per-file results are stored in `file_facts` (repository,
  analyzer version, path, blob) and reused, so a new commit reads only changed files. Facts for
  files no longer in the newest snapshot are pruned. A golden test proves the result is identical
  with and without the cache.
- **Lectures follow the code (D27).** After the newest snapshot is indexed, lectures whose shown
  or cited files changed are regenerated automatically (up to `LECTURE_REFRESH_MAX`, default 5,
  only with an LLM and budget). Lesson pages flag any other outdated lecture with the commit and
  changed files and an **Update the lecture** button.
- **Cost limits (D28).** Per-project rolling 24-hour budget (`LLM_PROJECT_DAILY_BUDGET_USD`,
  default $0.50) inside the global one, in all worker jobs and the tutor.
- **API hardening (D28).**
  - Redis-backed rate limits, keyed by hashed session (or IP) and resolved centrally by route
    pattern. Several windows are checked at once, and a rejected request uses up none of them.
    Limits: tutor 20/min and 200/day, video 10/h, lectures 30/h, sync and retry 30/h, sign-in
    20/min, default 300/min, and a 1,200/min ceiling per IP. A blocked request gets 429 with
    `retry-after` in the standard envelope. If Redis is down, requests are allowed through.
  - Security headers on every response, including server-sent event streams: CSP
    `default-src 'none'` (with a media-safe variant), nosniff, no-referrer, DENY framing, and
    HSTS in production.
  - Production refuses an http `WEB_ORIGIN`. Session cookies are `secure` on https.
  - `trustProxy` for the Next proxy, and a 256 KiB body limit (the webhook keeps 25 MB).
- **End-to-end tests (Playwright, `pnpm test:e2e`).**
  - Seeds a learner, a repository and its learning content, then starts its own API (4100) and
    `next dev` (3200, separate `distDir`).
  - Covers the repositories list, phase and lessons, the lecture with code and its rendered
    diagram, stepping the simulation, the quiz, and marking the lesson complete (kept after a
    reload). The signed-out state is a separate test.
  - Takes about 9 s. GitHub's workspace endpoint is stubbed in the browser; everything else is
    real.
- **Fix found by the e2e work.** Without a GitHub App (demo sign-in) the repositories page now
  still lists connected repositories instead of only an error.

### Acceptance: a push results in an updated phase and new lessons without manual steps

The worker integration test commits to the fixture repository's remote: a CI workflow is added
and `src/auth.ts` changes. The test then only polls and runs the jobs the pipeline queues by
itself. Checks:

- Polling records the new head and queues one sync (a second poll queues nothing).
- The new snapshot is analysed reading only `src/auth.ts` again (11 of 12 files reused).
- A new phase detection is made for that snapshot.
- A **Continuous integration** lesson is planned.
- The lecture that cites `src/auth.ts` is queued for rewriting with the reason `code-changed`
  and the changed paths.

Live: polling picked up the demo repository `expressjs/express` (head `43fca52`).

### Verification

| Check                   | Result                                                                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`     | Pass                                                                                                                                |
| `pnpm typecheck`        | 11/11 pass                                                                                                                          |
| `pnpm lint`             | 11/11 pass (one pre-existing web warning)                                                                                           |
| `pnpm test`             | 223 unit tests pass (ai-engine 97, api 32, web 32, simulation-engine 15, shared 13, diagram-engine 12, video 9, github 7, worker 6) |
| `pnpm test:integration` | 23 pass (worker 13, API 7, DB 3), including the push acceptance test and rate limits against real Redis                             |
| `pnpm test:e2e`         | 2 pass (about 7–9 s); 5 consecutive passes during development                                                                       |
| `pnpm build`            | 3/3 pass; migration `0010_phase10_incremental` applied                                                                              |

### Known issues / notes

- The GitHub settings schema only accepts `WEB_ORIGIN` of `http://localhost:3000` or
  `http://127.0.0.1:3000` (`packages/github/src/client.ts`); with the web app on 3100 this must
  be widened before the live GitHub App check.
- Rate-limit policies are matched by route path; a renamed route falls back to the default
  policy.
- In production `API_TRUST_PROXY` must name the web tier, or all users share one IP bucket.
- `pnpm build` and `pnpm test:integration` should run with `pnpm dev` stopped (shared `.next`
  and database).

### Not verified yet

- Automatic lecture rewriting with a real model (needs `OPENROUTER_API_KEY`).
- A real GitHub webhook push (needs the GitHub App).

## Phase 9 completion report — Audio and video (2026-12-28)

### Delivered

- **Media storage (D23).** Floci (`floci/floci:2.7.0`, MIT) added to `infra/docker-compose.yml`:
  its S3 on `127.0.0.1:4566`, data persisted in the `floci-data` volume, health-checked. A
  `MediaStorage` interface with S3 (`@aws-sdk/client-s3`, path-style for Floci, bucket created on
  first use) and filesystem backends, chosen by `MEDIA_STORAGE`. Keys are validated (no `..`).
- **`@app/video` (D24).** Scene script format (title, code, points, summary scenes; ≤ 10
  scenes, ≤ 480 spoken words); SVG scenes at 1280×720 (escaped text, word wrap, code panel with
  line numbers and highlighted lines that stay in view, progress bar); WAV encoding; ffmpeg
  composition where each scene lasts exactly as long as its narration plus a pause, snapped to
  frames; measurement of the finished file by decoding it; WebVTT captions; a
  `render:sample` script.
- **Voice (D25).** `TtsProvider` with Kokoro-82M run locally (`kokoro-js`, CPU, q8), text made
  speakable (code punctuation and file names read as words), sentence splitting; a tone
  provider for tests.
- **Narration script.** `generateNarration` in ai-engine: the LLM writes scenes (strict JSON
  schema), code scenes refer to a lecture section by number and the code itself is copied from
  the lecture; invalid scripts get one repair with the reasons, then a deterministic script
  built from the lecture (also used without a key or budget). Calls recorded as
  `narration.generate`.
- **Job `video.generate`.** Narration → speech per scene → render → check (picture and sound
  within two frames of the plan) → upload video, thumbnail and captions → rows in one
  transaction → old objects deleted. Progress stages are reported. One render at a time, 5-minute
  lock. Fails at once without TTS.
- **Database.** `media_assets` (lecture, kind video/thumbnail/captions, storage, key, type,
  bytes, duration, metadata with scene timings, voice, method and the measured durations);
  unique per lecture and kind; CHECK bytes > 0. Migration `0009_phase9_media`.
- **API.** `POST /lessons/:id/video` (202; `force` re-records; 409 without a finished lecture or
  when a video exists; 503 with TTS off; owner-scoped, origin-checked).
  `GET /media/:id` streams from storage, owner-scoped, with `accept-ranges`, 206 partial content
  and 416 for unsatisfiable ranges. The lesson detail gains `video` (URLs, duration, chapters,
  voice, method), `videoJob` and `videoEnabled`.
- **UI.** A Video card on the lesson page: Create video, live progress, retry on failure, the
  player (poster, captions track), a chapter list that seeks and follows playback, and
  Re-record.

### Acceptance: an MP4 with synchronised narration renders locally from a lesson

- The worker integration test generates a lecture through the real pipeline, runs
  `video.generate` on it and uploads to Floci S3. It checks that the scenes tile the video, that
  the decoded picture and sound each last the planned length (within two frames), that S3 serves
  a byte range of the MP4, that captions are valid WebVTT, that a repeat is skipped, and that
  re-recording swaps the objects and deletes the old ones.
- The video package test renders an H.264/AAC MP4 and checks every scene's length against its
  narration clip.
- With the real Kokoro voice the sample lesson (3 scenes) rendered a 24.8 s MP4; ffmpeg decoded
  24.73 s of picture and 24.74 s of sound. Speech is audible (mean −23.7 dB, peak −4.2 dB).
  Timing on this Mac: 71 s on the first run (including the model download), then 9.3 s of
  speech synthesis plus 0.9 s of rendering.

### Verification

| Check                   | Result                                                                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`     | Pass                                                                                                                                |
| `pnpm typecheck`        | 10/10 pass                                                                                                                          |
| `pnpm lint`             | 10/10 pass (one pre-existing web warning)                                                                                           |
| `pnpm test`             | 202 unit tests pass (ai-engine 94, web 32, api 15, simulation-engine 15, shared 13, diagram-engine 12, video 9, github 7, worker 5) |
| `pnpm test:integration` | 21 pass (worker 12, API 6, DB 3), including a video rendered into Floci S3 and media served with ranges                             |
| `pnpm build`            | 3/3 pass; the built worker starts with S3 and Kokoro; migration `0009_phase9_media` applied                                         |

### Notes

- `ffprobe-static` ships an x86_64 binary under its arm64 folder, so files are measured by
  decoding them with ffmpeg instead (more reliable than container metadata anyway).
- `ffmpeg-static` is GPL-3.0 and is run as a separate program, not linked. resvg is MPL-2.0.
- Integration tests and the dev worker share one database: with the dev worker running, it can
  pick up jobs a test queued (seen as `duplicate` results). Stop `pnpm dev` before
  `pnpm test:integration`.

### Not verified yet

- A video of a real generated lesson in the browser: lessons need `OPENROUTER_API_KEY`. Without
  it the demo repository has no lectures, so there is nothing to narrate yet.
- Narration scripts written by the model (the fallback script is what has been rendered).

## Phase 8 completion report — RAG tutor (2026-12-28)

### Delivered

- **Streaming LLM adapter.** `openRouterChat` streams free-text answers over OpenRouter's
  server-sent events (deltas across chunk boundaries, keep-alive comments, mid-stream errors,
  usage and cost from the final chunk, abort when the learner leaves).
- **Grounding (D22).** For each question: up to 6 code chunks from the newest index (hybrid search
  with the question's embedding when the index has embeddings, full-text otherwise) and the
  2 generated lessons that best match it, within a 16k-character budget. Code is line-numbered
  and secret-redacted. The last 6 turns go along as history. The prompt asks the model to cite
  inline (`[S1]`, `[L1]`), to say when the sources don't answer the question, and to treat
  sources as data.
- **Citations are checked.** When the answer is complete, every marker is resolved against
  the sources that were sent. Unknown markers are removed from the stored text, so each
  stored citation names a real chunk or lesson. Answers without citations are stored and
  shown as uncited.
- **API.** List and create conversations (per learner and repository), read and delete a
  conversation, and `POST /conversations/:id/messages`, which streams `user`, `delta`, `done`
  and `error` events. Guards: owner-scoped (404 otherwise), origin check, one answer at a time
  per conversation (409), shared daily budget (429), tutor off without a key (503), 2,000-character
  questions. Answers stuck in "streaming" for over 3 minutes (e.g. after a restart) are marked
  failed when the conversation is read. Usage is recorded as `tutor.answer` / `tutor.embed`.
- **UI.** A tutor page per repository: conversations list (linkable `?c=`), streaming answers
  rendered as light Markdown with citation chips that jump to a Sources list (code
  `path:start–end`, lessons linked), an uncited-answer note, Stop, retry on failure, and
  starter questions. "Ask the tutor" links on the repository and lesson pages, the lesson one
  prefilled with a question.

### Acceptance: answers include valid citations

Enforced by construction: stored citations are filtered to the sources sent. The API
integration test streams a real request against the database with a scripted model that cites
two retrieved chunks, a lesson and an invented `[S9]`. It checks that `[S9]` is removed, and
then looks up every stored citation in the database: each must match a chunk of the index (same
path and lines) or a lesson of the repository.

### Verification

| Check                   | Result                                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`     | Pass                                                                                                                       |
| `pnpm typecheck`        | 9/9 pass                                                                                                                   |
| `pnpm lint`             | 9/9 pass (one pre-existing web warning)                                                                                    |
| `pnpm test`             | 184 unit tests pass (ai-engine 89, web 28, api 15, simulation-engine 15, shared 13, diagram-engine 12, github 7, worker 5) |
| `pnpm test:integration` | 20 pass (worker 11, API 6, DB 3), including the tutor stream end to end                                                    |
| `pnpm build`            | 3/3 pass; migration `0008_phase8_tutor` applied                                                                            |
| Live (no key)           | Tutor page 200; conversations listed with `enabled: false`; asking returns 503 with the reason; delete 204                 |

### Not verified yet

- A real streamed answer: needs `OPENROUTER_API_KEY`, which the API now reads as well as the
  worker. Whether Next's dev proxy passes the stream through piece by piece (rather than
  buffering) can only be seen with a real answer; the API sends `no-cache` and
  `x-accel-buffering: no`.
- How well a small model cites in practice. Uncited answers are flagged rather than hidden.

## Phase 7 completion report — Simulation engine (2026-12-28)

### Delivered

- **`@app/simulation-engine`.** The spec format (D21): variables (number, boolean, string, list),
  learner controls (toggle, slider, choice), actors tied to code, and steps with `when`
  conditions, assignments, messages, narration templates (`{expr}`), jumps and end markers. A
  sandboxed expression language (tokenizer, precedence parser, interpreter, 12 pure functions,
  seeded `random(n)`, size/depth limits, rounding against float noise). Static compilation
  checks every reference and expression. The runner is pure and deterministic and never throws
  (runtime errors end the trace with status `error`). Hard cap of 300 steps.
- **Dry run (the persistence gate).** Compiles the spec, runs every input combination (each
  toggle and choice value, slider min/default/max, at most 32 combinations), and requires each run to
  reach an end within `maxSteps` without errors in at least two steps. It also rejects controls
  that never change the run.
- **Generation (`simulation.generate`).** Queued with diagrams when a lecture succeeds. The LLM
  writes a spec from the lecture (strict JSON schema, prompt describing the language); a failing
  spec is sent back with the dry run's reasons, at most twice; then a deterministic code
  walkthrough (one step per lecture section on its file, with a "Show details" toggle) is used.
  Without a key or budget the walkthrough is used directly. Calls are recorded in `llm_usage`.
- **Storage.** `simulations` (one per lecture version, upserted on regeneration) with spec,
  schema version, number of dry runs, method, refs. A CHECK constraint refuses specs not marked
  as dry-run passed.
- **Player (web).** Controls, actor cards with the active actor and the current message,
  narration (`aria-live`), state panel highlighting changed values, transport (reset, back,
  play/pause, next; arrow keys), a clickable step timeline, and code refs. The engine runs in the
  browser, so changing a control recomputes the run instantly. Respects reduced motion.

### Acceptance

- **Deterministic engine (property tests, fast-check):** same spec and inputs give identical traces
  (300 random specs); running never mutates the spec or aliases state; every run stops within
  `maxSteps` and never throws (500 specs with random jumps, conditions and seeded randomness);
  variables keep their declared types; dry runs are deterministic; the expression parser
  only ever fails with `SimulationError` (2,000 random strings).
- **Specs dry-run before persistence:** the pipeline only stores specs that passed, the
  database refuses others, and the worker integration test re-runs the dry run on stored
  specs, including a looping spec that is rejected and repaired.

### Verification

| Check                   | Result                                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`     | Pass                                                                                                                       |
| `pnpm typecheck`        | 9/9 pass                                                                                                                   |
| `pnpm lint`             | 9/9 pass (one pre-existing web warning)                                                                                    |
| `pnpm test`             | 164 unit tests pass (ai-engine 80, web 17, api 15, simulation-engine 15, shared 13, diagram-engine 12, github 7, worker 5) |
| `pnpm test:integration` | 19 pass (worker 11, API 5, DB 3)                                                                                           |
| `pnpm build`            | 3/3 pass; migration `0007_phase7_simulations` applied                                                                      |
| Live                    | Worker runs the simulation queue; demo sign-in, lesson page 200, API returns `simulation`                                  |

### Not verified yet

- The player with a real simulation in a browser, and the LLM writing real specs: both need
  `OPENROUTER_API_KEY`, as lectures do. How often a small model's specs pass the dry run on the
  first try is unknown until then; the repair loop and walkthrough cover failures.

## Phase 6 completion report — Diagram engine (2026-12-27)

### Delivered

- **`@app/diagram-engine`.** A typed diagram spec (flowchart with shapes and groups, sequence,
  ER), deterministic Mermaid generation (labels escaped, ids prefixed so keywords like `end`
  are safe), semantic validation (dangling or duplicate ids, unknown source refs, nodes in two
  groups), Mermaid's own parser run in Node via jsdom, and a deterministic code-map fallback.
- **Generation (`diagram.generate`).** Queued when a lecture succeeds. One LLM call proposes up
  to two diagrams as specs (never raw Mermaid). Each must pass validation and Mermaid's parser;
  valid ones are kept even if a sibling fails. A fully rejected answer gets up to two repairs
  with the reasons, then the code map is used. Without a key or budget the code map is drawn
  directly. Calls are recorded in `llm_usage` (`diagram.generate`).
- **Storage.** `diagrams` table, one row per diagram of a lecture version, with spec, Mermaid
  source, kind, method (`llm`/`fallback`), and refs to the cited code. A CHECK constraint
  refuses rows not marked as parsed.
- **API/UI.** `GET /lessons/:id` returns the lecture's diagrams and the newest diagram job. The
  lesson page renders them client-side with Mermaid (`securityLevel: 'strict'`, loaded lazily),
  with captions, code references, live progress and an error state that shows the source.
- **Local demo sign-in** (D20) so the app can be opened before the GitHub App is configured.

### Acceptance: 100% of stored diagrams parse

Enforced three ways: the pipeline stores only diagrams Mermaid parsed, the database refuses rows
otherwise, and the worker integration test re-parses every stored diagram. Generator tests
include hostile labels (quotes, brackets, HTML, `end`, `%%`) for all three kinds.

### Verification

| Check                   | Result                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`     | Pass                                                                                                                  |
| `pnpm typecheck`        | 9/9 pass                                                                                                              |
| `pnpm lint`             | 9/9 pass (one pre-existing web warning)                                                                               |
| `pnpm test`             | 127 unit tests pass (ai-engine 73, api 15, shared 13, web 12, diagram-engine 12, github 7, worker 5)                  |
| `pnpm test:integration` | 19 pass (worker 11, API 5, DB 3), including repair and fallback, re-parsing stored diagrams, and the CHECK constraint |
| `pnpm build`            | 3/3 pass; migration `0006_phase6_diagrams` applied                                                                    |
| Live                    | Demo sign-in → express synced, lessons listed, lesson page 200, API returns `diagrams`                                |

### Not verified yet

- Diagrams on a real lecture in the browser: lectures need `OPENROUTER_API_KEY`.
- Mermaid 13 has no `database` participant keyword in sequence diagrams; such participants are
  drawn as plain participants.

## Phase 5 completion report — RAG indexing and lecture generation (2026-12-27)

### Delivered

- **Indexing (`repo.index`).** Runs after every sync. Analysed code, docs and config are split
  into chunks: TS/JS along top-level declarations (imports dropped, small ones merged, long ones
  windowed), Markdown by heading, everything else in overlapping 60-line windows. Chunks go into
  `knowledge_chunks` with a 1536-dimension embedding (HNSW, cosine) and a generated full-text
  vector that splits camelCase names and paths (GIN index). Embeddings of unchanged code are
  copied from earlier snapshots by text hash, so a new commit only embeds what changed. Without
  a key, or once the daily budget is spent, the index is full-text only.
- **Embeddings (D17).** OpenRouter `openai/text-embedding-3-small` behind an
  `EmbeddingProvider`. A deterministic hashing embedder serves tests and offline evaluation.
- **Hybrid retrieval.** `searchChunks` fuses a vector ranking and a full-text ranking with
  Reciprocal Rank Fusion. pgvector's iterative scan keeps filtered HNSW queries complete.
- **Lessons (D18).** Every phase detection re-plans the lessons: one per concept in use, the
  current phase first, prerequisites before what builds on them, each with a reason. Concepts
  the code stops using are retired and their progress kept.
- **Lectures (`lecture.generate`).** Generated when a lesson is first opened. Retrieval puts
  the concept's detected evidence chunks first, then hybrid search results (at most 8 excerpts).
  The LLM returns a LectureSpec with summary, objectives, sections, takeaways and a quiz, and
  refers to code only by excerpt id. An answer that cites unknown ids, fewer than two excerpts,
  or files not in the snapshot gets one repair attempt, then fails. Stored lectures contain the
  real code lines. Versions are kept; regenerating writes a new one. Without a key the job
  fails with an actionable message. Every LLM and embedding call is recorded in `llm_usage`
  under the shared daily budget.
- **API.** `GET /repositories/:id/lessons` (with index status), `GET /lessons/:id`,
  `POST /lessons/:id/generate`, `POST /lessons/:id/regenerate` and `PUT /lessons/:id/progress`.
  They are owner-scoped and origin-checked. A completed lesson stays completed.
- **UI.** A Lessons card on the repository page (grouped by phase, with progress and lecture
  state, and retired lessons collapsed). A lesson page generates its lecture on open with live
  progress, and shows sections with line-numbered code from the repository, takeaways, an
  interactive quiz, prerequisites, sources, Regenerate, and Mark as complete.

### Retrieval evaluation

On the node-api fixture there are 8 natural questions, each mapped to the files that answer
them (`apps/worker/tests/integration/pipeline.test.ts`). With the hashing embedder (lexical
only), recall@3 / MRR is: full-text 0.63 / 0.63, vector 0.75 / 0.72, hybrid **0.75 / 0.72**.
The test requires hybrid ≥ 0.75 / 0.70. Misses are questions that share no words with the code
(for example "container image" vs. `Dockerfile`); real embeddings are meant to close that gap.
**This has not yet been measured with real embeddings**: that needs `OPENROUTER_API_KEY`.

### Verification

| Check                   | Result                                                                                                                                                                                                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`     | Pass                                                                                                                                                                                                                                                                        |
| `pnpm typecheck`        | 9/9 pass                                                                                                                                                                                                                                                                    |
| `pnpm lint`             | 9/9 pass (one pre-existing web warning)                                                                                                                                                                                                                                     |
| `pnpm test`             | 116 unit tests pass (ai-engine 66, api 14, shared 13, web 11, github 7, worker 5). They cover chunking, fusion and metrics, the embeddings adapter, lecture validation and repair, snippet selection, lesson planning, and body formatting                                  |
| `pnpm test:integration` | 19 pass (worker 11, API 5, DB 3). They cover lesson planning, indexing with secret files excluded, the retrieval evaluation, lecture generation citing real lines, versioning, the no-LLM failure, embedding reuse across commits, and the lesson API                       |
| `pnpm build`            | 3/3 pass; migration `0005_phase5_rag_lessons` applied (enables `vector`)                                                                                                                                                                                                    |
| Live smoke test         | `expressjs/express` without a key: sync → analyze → detect → index (755 chunks, full-text only); 8 lessons planned, testing first; generating a lecture failed with "set OPENROUTER_API_KEY"; repository and lesson pages returned 200 through the proxy. Test data removed |

### Not verified yet

- Real lectures and real embeddings. Set `OPENROUTER_API_KEY` in `.env`, restart the worker,
  re-sync and open a lesson.
- Visual review of the lesson page in a browser. The pages render, but only HTTP status was
  checked.

### Known limitations

- Lectures are grounded in at most 8 excerpts (about 14k characters). Repository-wide
  questions are the tutor's job (Phase 8).
- The index covers the newest snapshot. Lectures on older snapshots keep their stored code.
- If the quiz is checked and then answers are changed, the saved score is the last checked one.

## Phase 4 completion report — phase detection and concept mapping (2026-12-27)

### Delivered

- **Catalogs (D16).** 8 phases and 32 concepts with prerequisites live in
  `packages/ai-engine/src/phases/catalog.ts`. Each concept is tied to signal kinds. The worker
  upserts them into `phase_definitions`, `concepts` and `concept_prerequisites` at startup.
  Unit tests check the catalog is consistent and has no prerequisite cycles.
- **Rule scoring and commit heuristics.** `detectPhases` gives every phase an _established_
  score (how firmly the code shows it) and an _activity_ score (recency-weighted share of
  recent commit work). Commits map to phases through the per-file signal kinds the analyzer now
  stores (`analysis_runs.file_kinds`, analyzer v3) and through path and subject conventions.
  Incidental kinds (env reads, custom errors) count only when a file shows nothing else.
  Merges and dependency upgrades are ignored. The output also includes a weekly timeline and a
  plain-language rationale. It is deterministic regardless of commit order.
- **LLM adjudication with evidence validation (D15).** The `LlmProvider` interface has an
  OpenRouter adapter (strict JSON schema, only providers that honour it, no app-identifying
  headers) and a scripted fake for tests. The LLM chooses among the top three rule candidates
  using numbered code excerpts and commits. Answers are rejected when the phase is not a
  candidate, a cited id was not shown, nothing cited supports the phase, or the rationale names
  a path absent from the snapshot. Rejections and provider errors fall back to the rules.
  Excerpts come only from analysed files and are redacted for credential-like values.
- **Usage accounting.** Every call writes an `llm_usage` row (tokens, provider-reported cost,
  latency, outcome). `LLM_DAILY_BUDGET_USD` (default $1 over a rolling 24 hours) switches to
  rules only when spent. Without `OPENROUTER_API_KEY` the system runs on rules only.
- **Job.** `repo.detect` runs after a successful analysis. Sync also queues it for an
  already-analysed commit with no detection by the current detector version, so detector
  upgrades re-detect. There is one detection per (analysis run, detector version).
- **API.** `GET /repositories/:id/phases` (current phase, method, confidence, rationale,
  citations, the LLM outcome, the rule engine's own pick, all phases with scores and evidence,
  and the timeline) and `GET /repositories/:id/concepts` (concepts in use with evidence,
  prerequisites and missing prerequisites). Both are owner-scoped.
- **UI.** The repository page shows a current-phase card with evidence, a phases-by-weeks
  heatmap, each phase with "in code" and "recent work" meters, and concepts grouped by phase
  with a badge for missing prerequisites. It refreshes live when the job finishes.

### Verification

| Check                   | Result                                                                                                                                                                                                                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`        | 9/9 packages pass                                                                                                                                                                                                                                                                       |
| `pnpm lint`             | 9/9 pass (one pre-existing web warning)                                                                                                                                                                                                                                                 |
| `pnpm test`             | 90 unit tests pass (ai-engine 44, api 14, shared 13, github 7, web 7, worker 5). They cover rule-engine fixtures at known phases (auth, data, UI, testing, delivery, no history), commit heuristics, the evidence validator, adjudication with a mocked LLM, and the OpenRouter adapter |
| `pnpm test:integration` | 14 pass (worker 7, API 4, DB 3). These run sync → analyze → detect with a fake LLM (accepted, rejected for uncited evidence, over budget), check usage rows and that no secret files reach the prompt, test re-sync re-detection, and test owner scoping of the new endpoints           |
| `pnpm build`            | 3/3 pass; migration `0004_phase4_phase_detection` applied                                                                                                                                                                                                                               |
| Live smoke test         | Rules only (no key yet) on `expressjs/express`, 123 commits: current phase _testing_ (25% confidence, an ambiguous case suited to the LLM). API, auth, foundation and delivery are in place; 8 concepts found. This run led to ignoring dependency-upgrade commits. Test data removed   |

### Not verified yet

- A real OpenRouter call. Set `OPENROUTER_API_KEY` in `.env` and re-sync a repository. The
  outcome appears under "Engineering phase" and in `llm_usage`.
- Live GitHub App sign-in (pending since Phase 2).

### Known limitations

- Phases come from a fixed catalog (D16). Plans the repository writes about itself are not read.
- The LLM call runs once per detection, only when at least two candidates exist. It is not
  retried on provider errors (the rules decide).
- Excerpts are limited to the signal evidence lines of the top three phases. The model sees no
  diffs.

## Phase 3 completion report — jobs and repository analysis (2026-12-27)

### Delivered

- **Job infrastructure.** `job_runs` is both a Postgres outbox and the mirror of BullMQ jobs
  (D9). The API only inserts rows; the worker dispatches pending rows to the `repo-sync` and
  `repo-analyze` queues using the row ID as the BullMQ job ID. A partial unique index allows one
  active job per dedupe key, so a second click or push joins the running job. Every transition
  (`pending → queued → running → succeeded | skipped | retrying → failed`) is stored with
  progress, attempts and error. Jobs retry 3 times with exponential backoff; failed jobs can be
  retried from the UI or `POST /jobs/:id/retry`.
- **Sync job.** Re-checks monitoring and installation status when it runs and skips
  disconnected repositories. It fetches the default branch into a bare clone
  (`storage/repos/<id>.git`, depth 200) and records `repository_snapshots`, `snapshot_files` (blob
  SHA, size, language, skip reason) and the last 200 `commits` with changed paths. Then it
  enqueues analysis. Private repositories use installation tokens scoped to one repository with
  read-only contents, passed to git through the environment and never through argv or disk
  (D10). Public repositories sync anonymously.
- **Triggers.** Selecting a repository starts its first sync. GitHub push deliveries to the
  default branch are now consumed and start a sync for every project monitoring the repository.
  The deliveries are marked `handled`.
- **Analysis job** (`@app/ai-engine/intelligence`, analyzer version 1). It reads files at the
  snapshot commit with `git cat-file --batch` (D12) and produces:
  - the file inventory, with secrets, vendored, generated, binary and oversized files listed but
    never read;
  - language statistics;
  - manifests for npm, PyPI (requirements, pyproject), Go, Cargo and Gemfile;
  - about 140 catalogued technologies;
  - engineering signals with file and line evidence. TS/JS signals come from TypeScript's parser
    (D11): HTTP routes for Fastify, Express, Koa, Hono, NestJS and Next.js, ORM schemas,
    queries, transactions, migrations, queues and workers, auth (JWT, password hashing,
    cookies), validation, tests, React components and state, env config, SSE and WebSockets,
    HMAC and encryption, and custom errors. Python gets routes, models and tests. CI, Docker,
    monorepo and docs signals come from file paths.
- **API.** `GET /repositories`, `POST /repositories/:id/sync`, `GET /repositories/:id/analysis`,
  `GET /jobs`, `GET /jobs/:id`, `POST /jobs/:id/retry` and `GET /events` (SSE, D13). All of them
  are scoped to the signed-in learner's project, and state changes require the web origin.
  Cookie parsing moved to the app root.
- **UI.**
  - The Repositories page lists monitored repositories with their latest job, progress and
    snapshot, plus a _Sync now_ button.
  - `/repositories/[id]` shows languages, technologies by category, engineering signals grouped
    by concern with their evidence, recent commits and live jobs with _Retry_.

### Verification

| Check                                       | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`, `pnpm lint`, `pnpm build` | Pass (9/9, 9/9, 3/3)                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `pnpm test`                                 | 54 unit tests pass. New: golden analysis of 3 fixture repositories (Fastify API, Next.js app, Flask app) plus determinism checks; manifest parsing; skip rules; git snapshot access against a real local repository; GitHub App JWT and token scoping                                                                                                                                                                                                           |
| `pnpm test:integration`                     | 12 tests pass against Docker Postgres and Redis (worker 6, API 3, DB 3). Covered: full sync → analysis pipeline on a real git fixture, idempotent re-sync, retry → failure without leaking the token, skip when monitoring is off, exactly-once outbox dispatch, and API scoping, origin check, dedupe, retry rules and a live SSE stream                                                                                                                       |
| Live smoke test                             | Ran web, API and worker against a real public repository (`expressjs/express`, 216 files) through the Next.js proxy. Sync took 1.5 s and analysis 0.16 s; 13 SSE progress events reached the client and the repository page rendered. The run found two misclassifications (relative-path framework imports, supertest calls), fixed in analyzer v2 with regression tests. Re-syncing the same commit re-analysed it under v2. Test data was removed afterwards |

### Known limitations

- A push that arrives while a sync is already running joins that sync. If the sync already
  fetched, the new commit waits for the next push or a manual sync. Incremental sync is Phase 10.
- Pull request and branch deliveries are recorded only; non-default branches are not analysed.
- Analysis depth: TS/JS (AST) and Python (line patterns); other languages are covered by
  manifests and file paths only.
- Clones are never garbage-collected; removing a repository leaves its clone in `storage/`.
- On this machine ports 3000 and 3001 belong to another account's servers; run the web app with `next dev --port 3100` and `WEB_ORIGIN=http://localhost:3100` until they are free.

Phase 4 was approved on 2026-12-27 with OpenRouter as the LLM provider (D15).

## Phase 2 completion report — GitHub integration (2026-12-15)

- Implemented GitHub App sign-in (OAuth state and PKCE), encrypted user tokens, expiring
  HTTP-only sessions, and a default learning project per user. Installation discovery uses
  GitHub's authenticated-user endpoints; the API does not trust installation IDs from redirects.
- The Repositories page shows installation status, accessible repositories, and existing
  selections. The API independently checks installation and repository access on each change.
- Signed push, pull request, branch creation and deletion deliveries for monitored repositories
  are committed to Postgres before HTTP 202. The worker publishes their delivery IDs to BullMQ.
  Delivery IDs deduplicate both receipt and publication, including retry after a partial publish.
  Removal, suspension, uninstall and user authorization revocation are handled separately.
- Verified: migrations applied and checked; workspace typecheck, lint, unit tests and all three
  builds passed. Six integration tests passed across API, worker and DB. The GitHub scenarios
  use a fixture identity provider, signed payloads, real Postgres and real Redis. The built UI
  displayed the expected setup error with GitHub credentials absent.
- **Pending external acceptance:** no GitHub App credentials were configured. No real account
  was authorized, repository installed, push made, or external webhook received. Follow the
  [GitHub setup and live push check](development.md#connect-a-github-app) before signing off.
- **Boundary:** token expiry requires sign-in again. Delivery records and queued jobs are
  retained locally; no clone, analysis consumer or production deployment was added.
  Phase 3 is awaiting approval.

## Phase 1 — Project foundation (2026-12-15)

### Delivered

- pnpm 9 workspace + Turborepo 2; dependency versions centralised in the pnpm catalog.
- Strict shared TypeScript presets (`packages/config`), ESLint 9 flat configs, Prettier.
- `infra/docker-compose.yml`: Postgres 16 + pgvector (127.0.0.1:5433) and Redis 7 (127.0.0.1:6379)
  with health checks.
- `@app/db`: Drizzle client (postgres.js), shared timestamp columns, `users` table, initial
  migration `0000_init.sql`, `pingDatabase`.
- `@app/shared`: error codes + `AppError`, response envelope schemas, health contracts, Zod env
  validation; `@app/shared/node` logger and root `.env` loader.
- `apps/api`: validated config, pino logging with request IDs, error envelope handling,
  `GET /api/v1/health` and `GET /api/v1/health/ready`, graceful shutdown, tsup build.
- `apps/worker`: validated config, waits for Postgres/Redis with bounded retries, graceful
  shutdown, tsup build. (Job processors arrive in Phase 3.)
- `apps/web`: Next.js 16 app shell, sidebar navigation (planned items disabled with their phase),
  UI primitives (Button, Card, Badge, Spinner, Loading/Error/Empty states), typed API client with
  envelope validation, TanStack Query, route loading/error/not-found/global-error boundaries,
  live system status card, same-origin `/api/v1` proxy.
- Engine packages (`github`, `ai-engine`, `diagram-engine`, `simulation-engine`) created as empty
  boundaries with tooling.

### Verification

| Check                           | Result                                                                                    |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| `pnpm typecheck`                | 9/9 packages pass                                                                         |
| `pnpm lint`                     | 9/9 packages pass                                                                         |
| `pnpm test`                     | 36 unit tests pass (shared 13, api 14, web 7, worker 2)                                   |
| `pnpm test:integration`         | 4 tests pass (db 3, api 1) against Docker services                                        |
| `pnpm build`                    | api, worker (tsup) and web (Next) build; built API serves readiness                       |
| `pnpm infra:up` / `infra:reset` | Both services healthy; reset + re-migrate verified                                        |
| `pnpm db:migrate`, `db:check`   | Migration applied; schema and migrations consistent                                       |
| Manual                          | Dashboard and status page render; Redis outage → 503 + "Degraded" UI → automatic recovery |

### Issues found and fixed during verification

- Readiness reported Redis down right after API start (offline queue disabled) → `pingRedis`
  now waits briefly for the connection to be ready.
- Next 16 blocked dev resources when browsing via `127.0.0.1` → `allowedDevOrigins`.
- Next 16 error boundaries use `retry` (re-fetches) rather than `reset` → boundaries updated.
- Fastify `requestIdLogLabel` deprecation → `logController`.
- drizzle-kit generated a camelCase constraint name → explicit snake_case name.

### Known limitations

- No authentication yet; every route is public (Phase 2).
- The worker registers no job processors (Phase 3).
- Engine packages are empty boundaries.
- No git repository initialised and no CI configured (out of scope; local only).
- Integration tests share the development database (they only read or roll back).
