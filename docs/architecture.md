# Architecture

> Source of truth for all development phases. Changes require explicit approval and must be
> recorded in [Decision log](#11-decision-log).

Status: **Hosted track complete (Phases 0–10). Current focus: the local CLI track (C1–C4).** Local development only — no production
deployment is in scope.

## 1. Product

A learner connects their GitHub repositories. The platform syncs commits, analyses the code,
detects the **engineering phase** the project is in (data layer, API, auth, background jobs,
testing, …) and teaches the concepts the learner is _actually using_, grounded in their own code:

- AI lectures that reference real files and lines from the learner's repository
- diagrams (Mermaid) and interactive simulations (declarative, engine-executed)
- narrated videos (TTS audio + Remotion)
- a RAG tutor grounded in the repository and generated lessons

## 2. High-level architecture

```
┌──────────────┐ same-origin   ┌───────────────┐   enqueue   ┌────────────────────────────┐
│  apps/web    │  /api/v1/* ──▶│   apps/api    │────────────▶│   Redis (BullMQ queues)    │
│  Next.js 16  │◀── (proxy) ───│   Fastify 5   │◀── events ──│                            │
└──────────────┘               └──────┬────────┘             └──────────┬─────────────────┘
                                      │ Drizzle                         │ consume
                                      ▼                                 ▼
                            ┌───────────────────┐  Drizzle   ┌────────────────────────────┐
                            │ PostgreSQL 16     │◀───────────│   apps/worker              │
                            │ + pgvector        │            │  sync → analyze → detect → │
                            └───────────────────┘            │  generate → render         │
                                                             └──┬──────────┬─────────┬────┘
                                       ┌────────────────────────┘          │         │
                                       ▼                                   ▼         ▼
                               GitHub API + git clone              LLM / Embedding   ./storage
                               (Octokit, system git)               / TTS providers   (clones, media)
```

Principles

1. **Thin API, heavy worker.** Anything slow or costly runs as an idempotent worker job.
2. **Deterministic first.** Code facts come from parsing; the LLM interprets, explains and
   adjudicates — always citing evidence that is validated against the repository snapshot.
3. **Schema-constrained AI.** Every generated artefact is a Zod-validated JSON spec. Generated
   code is never executed.
4. **Snapshot-anchored.** All analysis and content reference a commit snapshot (reproducible,
   cacheable).
5. **Local-only.** Filesystem storage behind an interface; Docker Compose for infrastructure.

## 3. Components

| Component                    | Responsibility                                                                                                                                                   | Phase    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `apps/web`                   | Learner UI: dashboard, repositories, phase timeline, lessons (lecture/diagram/simulation/video), tutor chat, job progress                                        | 1+       |
| `apps/api`                   | HTTP API: GitHub OAuth + sessions, repository CRUD, job enqueueing, read models, tutor streaming (SSE), media streaming, webhook receiver                        | 1+       |
| `apps/worker`                | BullMQ processors: sync, analyze, detect phase, generate content, TTS, render video                                                                              | 1, 3+    |
| `packages/shared`            | Zod schemas, DTOs, error model, response envelope, health contracts; Node-only `./node` subpath (logger, env loading)                                            | 1        |
| `packages/db`                | Drizzle schema, migrations, client, query modules, seeds                                                                                                         | 1+       |
| `packages/github`            | OAuth, Octokit client, repo/commit listing, clone/fetch, webhook verification                                                                                    | 2        |
| `packages/ai-engine`         | Provider adapters (LLM/embeddings/TTS), versioned prompts, RAG, **engineering intelligence** (analyzers, signals, phase detection), lecture/narration generation | 3–5, 8–9 |
| `packages/diagram-engine`    | Diagram spec, Mermaid generation, validation + repair                                                                                                            | 6        |
| `packages/simulation-engine` | Simulation DSL, deterministic step engine, React renderers                                                                                                       | 7        |
| `packages/video`             | Remotion compositions + render entry (created in Phase 9 only)                                                                                                   | 9        |
| `packages/config`            | Shared tsconfig and ESLint presets (tooling only)                                                                                                                | 1        |

## 4. Technology stack

| Area          | Choice                                                                    | Notes                                                            |
| ------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Runtime       | Node.js ≥ 22.12                                                           | `process.loadEnvFile`, native `fetch`                            |
| Monorepo      | pnpm 9 workspaces + **catalog** versions, Turborepo 2                     | One version per dependency in `pnpm-workspace.yaml`              |
| Language      | TypeScript **6.0** strict, ESM, `moduleResolution: Bundler`               | TS 7 not yet supported by typescript-eslint / eslint-config-next |
| Frontend      | Next.js 16 (App Router, Turbopack), React 19, Tailwind v4, TanStack Query | Hand-rolled shadcn-style UI primitives in `src/components/ui`    |
| Backend       | Fastify 5 + `fastify-type-provider-zod`                                   | Shared Zod schemas validate requests and responses               |
| Jobs          | BullMQ on Redis 7                                                         | Phase 3                                                          |
| Database      | PostgreSQL 16 + pgvector (`pgvector/pgvector:pg16`), Drizzle ORM          | `postgres` (postgres.js) driver, `casing: 'snake_case'`          |
| Code analysis | TypeScript compiler parser + manifest parsers (D11)                       | Phase 3                                                          |
| GitHub        | Octokit + system `git`                                                    | Phase 2                                                          |
| AI            | Vercel AI SDK behind `LlmProvider`/`EmbeddingProvider`/`TtsProvider`      | Providers pending decision (§12)                                 |
| Diagrams      | Mermaid source, rendered client-side and in Remotion                      | Phase 6                                                          |
| Video         | Remotion 4 rendered by the worker                                         | Phase 9; licence check pending                                   |
| Logging       | pino (pretty in development, JSON otherwise)                              | Request ID on every API log line                                 |
| Testing       | Vitest (unit + integration), Playwright (Phase 10)                        |                                                                  |
| Lint/format   | ESLint 9 flat config, Prettier 3                                          | ESLint 10 blocked by eslint-plugin-react/import peer ranges      |

## 5. Repository layout

```
apps/
  web/        Next.js — src/{app, components/{ui,layout}, config, features/<feature>, lib}
  api/        Fastify — src/{index.ts, app.ts, container.ts, config/, infrastructure/, plugins/, routes/, modules/<module>/}
  worker/     src/{index.ts, startup.ts, config/, infrastructure/, processors/ (Phase 3)}
packages/
  shared/  db/  github/  ai-engine/  diagram-engine/  simulation-engine/  config/
  video/      (Phase 9)
infra/docker-compose.yml   Postgres + Redis (local only)
docs/                      architecture.md, development-plan.md, progress.md
storage/                   (gitignored; created in Phase 2 for clones and media)
```

### Package model ("just-in-time" internal packages)

- Workspace packages are named `@app/<name>` and export **TypeScript source** (`exports` →
  `./src/index.ts`). There is no per-package build step.
- Consumers compile them: Next.js via `transpilePackages`, `tsx` in development, and `tsup` for
  `apps/api` / `apps/worker` builds (bundles `@app/*`, keeps third-party deps external).
- Because pnpm does not hoist, an app that bundles an internal package must also declare that
  package's third-party **runtime** dependencies (e.g. `drizzle-orm`, `postgres`, `pino`).
- `@app/shared` root export is runtime-agnostic (safe in the browser); Node-only code lives under
  `@app/shared/node`.
- Path aliases: workspace imports use `@app/*`; inside `apps/web`, `@/*` maps to `src/*`.

## 6. Data model

Implemented columns are listed for Phase 1; later entities are listed with the phase that
introduces them. All tables use `uuid` primary keys (`gen_random_uuid()`), `snake_case` columns and
the shared `created_at` / `updated_at` (`timestamptz`) columns.

| Area             | Table                                                                                       | Phase | Key columns                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------- |
| Identity         | `users` ✅                                                                                  | 1     | id, github_user_id (unique), login, name, avatar_url                                               |
|                  | `github_accounts`, `sessions`, `projects`                                                   | 2     | AES-GCM token bound to user ID; hashed session identifier and expiry; one default project per user |
| Repositories     | `github_installations`, `project_installations`, `repositories`, `repository_configuration` | 2     | Verified installation/account IDs, project-scoped repository metadata and monitoring switch        |
| Deliveries       | `github_webhook_events`                                                                     | 2     | Unique delivery GUID, payload, installation/repository IDs, durable dispatch state                 |
| Sync             | `commits`, `repository_snapshots`, `snapshot_files`                                         | 3     | Snapshot = one default-branch commit; files with blob SHA, size, language and skip reason          |
| Intelligence     | `analysis_runs`, `detected_signals`, `detected_technologies`                                | 3     | analyzer version; signal kind/key/occurrences/confidence/evidence (file + lines)                   |
|                  | `concepts`, `concept_prerequisites`, `phase_definitions` (seeded catalogs)                  | 4     |                                                                                                    |
|                  | `phase_detections`, `repository_concepts`                                                   | 4     | one per (analysis run, detector version): phase, method (rules/llm), confidence, rationale, result |
| Learning content | `lessons`, `lectures`, `learner_progress`                                                   | 5     | one lesson per concept in use (re-planned per detection); lecture versions with LectureSpec JSONB  |
|                  | `diagrams`                                                                                  | 6     | spec, mermaid_source, is_valid (CHECK: only parsed diagrams are stored), refs to cited code        |
|                  | `simulations`                                                                               | 7     | SimulationSpec JSONB, schema_version, dry_run_passed (CHECK), refs to the code actors stand for    |
|                  | `media_assets`                                                                              | 9     | kind (audio/video/thumbnail), storage_key, duration_ms, status                                     |
| RAG / tutor      | `rag_indexes`, `knowledge_chunks`                                                           | 5     | content, `vector(1536)` (HNSW, cosine), generated `tsvector` (GIN); embeddings reused by text hash |
|                  | `tutor_conversations`, `tutor_messages`                                                     | 8     | per learner and repository; citations JSONB (only sources the tutor was given); message status     |
| Operations       | `job_runs` (3), `llm_usage` (4)                                                             | 3–4   | Postgres outbox and mirror of BullMQ jobs: status, progress, attempts, error, dedupe key           |

Migrations are generated with drizzle-kit (`packages/db/drizzle/`) and committed. Constraint names
are given explicitly in snake_case where drizzle-kit would otherwise derive camelCase names.

## 7. API

REST under `/api/v1`. The browser calls the API **same-origin** through a Next.js rewrite
(`/api/v1/*` → `API_INTERNAL_URL`), so there is no CORS configuration and Phase 2 session cookies
work without cross-site settings.

Response envelope (`@app/shared` → `apiSuccessSchema`, `apiErrorBodySchema`):

```jsonc
// success
{ "data": { /* … */ }, "meta": { /* optional: pagination etc. */ } }
// failure
{ "error": { "code": "NOT_FOUND", "message": "…", "details": { /* optional */ }, "requestId": "…" } }
```

| Module       | Endpoints                                                                                                                                      | Phase |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Health ✅    | `GET /health` (liveness), `GET /health/ready` (database + Redis; 200 or 503, both with the success envelope)                                   | 1     |
| Auth         | `GET /auth/github/login`, `GET /auth/github/callback`, `POST /auth/logout`                                                                     | 2     |
| GitHub       | `GET /github/workspace`: identity, project, installations, accessible repositories and selection                                               | 2     |
| Repositories | `POST /repositories`: verify current GitHub user/installation access and set monitoring                                                        | 2     |
| Webhooks     | `POST /webhooks/github`: HMAC over raw bytes; Postgres inbox/outbox, BullMQ dispatch                                                           | 2     |
| Repositories | `GET /repositories` (with latest job and snapshot), `POST /repositories/:id/sync`                                                              | 3     |
| Intelligence | `GET /repositories/:id/analysis` (3), `…/phases`, `…/concepts` (4)                                                                             | 3–4   |
| Lessons      | `GET /repositories/:id/lessons`, `GET /lessons/:id`, `POST /lessons/:id/generate`, `POST /lessons/:id/regenerate`, `PUT /lessons/:id/progress` | 5     |
| Media        | `GET /media/:assetId` (HTTP range requests)                                                                                                    | 9     |
| Tutor        | `GET`/`POST /repositories/:id/conversations`, `GET`/`DELETE /conversations/:id`, `POST /conversations/:id/messages` (SSE)                      | 8     |
| Jobs         | `GET /jobs`, `GET /jobs/:id`, `POST /jobs/:id/retry`, `GET /events` (SSE)                                                                      | 3     |

## 8. Processing workflow

```
connect repo ─▶ repo.sync ─────────────▶ repo.analyze ─▶ repo.detect ─▶ lesson plan
                clone/fetch, commits,    inventory,       rule scoring    new/changed concepts
                snapshot                 tech detection,  + LLM judge     → lessons
                    │                    AST signals      (evidence)
                    └─▶ repo.index (chunk → embed → knowledge_chunks)
per lesson (BullMQ flow):
  lecture.generate ─┬▶ diagram.generate     (spec → Mermaid → validate → repair ≤ 2)
                    ├▶ simulation.generate  (spec → schema + engine dry run)
                    └▶ narration.generate ─▶ audio.synthesize ─▶ video.render (Remotion)
  lecture → rag.index (tutor can cite lessons)
```

Phase detection (`packages/ai-engine/src/phases`): eight seeded phases (foundation, UI, API,
data, auth, async, testing, delivery) and 32 concepts, each tied to signal kinds. For every phase
the rule engine computes **established** (noisy-OR over matching signal confidences: how firmly
the code shows it) and **activity** (share of the 50 newest commits' work, recency-weighted with
a 14-day half-life; each commit's changed files map to phases through per-file signal kinds and
path conventions, plus a bonus when the subject names a phase; merges and dependency upgrades are
ignored). The current phase is the activity leader (fallback: the most advanced established
phase). If an LLM is configured, it chooses among the top three candidates and must cite evidence
ids it was shown (code excerpts and commits). The answer is rejected, and the rules decide, if
the phase is not a candidate, an id is unknown, no cited item supports the phase, or the
rationale names a path absent from the snapshot. Only analysed files are excerpted (never
skipped/sensitive ones), credential-like values are redacted, and the prompt tells the model to
ignore instructions inside repository text. Every call is recorded in `llm_usage`; a rolling
24-hour budget turns the LLM off when spent.

Retrieval and lectures: `repo.index` chunks analysed files (TS/JS along top-level declarations,
Markdown by heading, other text in overlapping 60-line windows), embeds them (D17) and stores
them with a generated full-text vector that splits camelCase and paths. Search fuses a cosine
ranking and a `ts_rank_cd` ranking with Reciprocal Rank Fusion. After each detection the lesson
plan is rebuilt: one lesson per concept in use, the current phase first, prerequisites before
dependents. A lecture is generated when the learner opens a lesson (D18): the concept's detected
evidence chunks come first, then hybrid search results (at most 8 excerpts); the LLM must cite
excerpts by id, and an answer that cites unknown ids, fewer than two excerpts, or paths not in
the snapshot gets one repair attempt, then fails. Stored lectures hold the real code lines.

## 9. Conventions

**TypeScript** — strict + `noUncheckedIndexedAccess`, `noImplicitOverride`, `noImplicitReturns`,
`verbatimModuleSyntax` (use `import type`). Shared presets in `packages/config/tsconfig/`.

**Naming** — kebab-case files (`health.routes.ts`, `health.service.ts`), PascalCase types and
components, camelCase functions/variables, `snake_case` database identifiers (Drizzle maps them),
`SCREAMING_SNAKE_CASE` env vars and error codes. Tests sit next to the code as `*.test.ts`;
integration tests live in `tests/integration/`.

**API modules** — `src/modules/<module>/{<module>.routes.ts, <module>.service.ts, …}`; each
module is an encapsulated Fastify plugin registered in `src/routes/index.ts` under `/api/v1`.
Infrastructure is created once in `container.ts` and injected; `buildApp()` never opens
connections itself, so tests use `app.inject()` with fakes.

**Errors** — throw `AppError(ErrorCode.X, message, { details?, cause? })` from `@app/shared`. The
API error handler maps: request validation → 400 `VALIDATION_ERROR` (with field details);
`AppError` → its code/status; framework 4xx → mapped code; anything else → 500
`INTERNAL_ERROR` with the message hidden and the full error logged. Unknown routes → 404
`NOT_FOUND`. The web client surfaces failures as `ApiClientError` (adds `NETWORK_ERROR` and
`INVALID_RESPONSE`).

**Logging** — pino via `createLogger({ service, level, pretty })` from `@app/shared/node`. Every
API log line has `requestId` (incoming `x-request-id` honoured, otherwise a UUID; echoed in the
response header and error bodies). Credentials/cookies/tokens are redacted. Health routes log at
`warn` only (they are polled). Infrastructure clients log state transitions, not every retry.

**Configuration** — one root `.env` (template: `.env.example`) shared by Docker Compose, API,
worker, web and drizzle-kit. Every process validates its variables with Zod at startup
(`parseEnv`) and exits with a readable list of problems. Variables already present in the shell
override `.env`.

**Testing** — Vitest everywhere. `pnpm test` runs unit tests (no infrastructure needed);
`pnpm test:integration` runs against the Docker services. Add tests for behaviour a change
introduces; external services (GitHub, LLMs) are mocked at the boundary.

## 10. Local infrastructure

`infra/docker-compose.yml` (project `learning-platform`): `pgvector/pgvector:pg16` on host port
**5433** (5432 is commonly taken by a local PostgreSQL) and `redis:7-alpine` on 6379, both bound to
127.0.0.1 with health checks and named volumes, plus Floci (`floci/floci:2.7.0`, MIT), a local AWS
emulator whose S3 on port **4566** stores lesson media ("Flow C", D23). `pnpm infra:up` waits until
all three are healthy.

## 11. Decision log

| #   | Date       | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | 2026-12-15 | Phase 0 proposal approved as the baseline (stack, components, entities, roadmap).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| D2  | 2026-12-15 | Engineering intelligence lives in `packages/ai-engine/src/intelligence` (no separate package); `packages/video` is added only in Phase 9.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| D3  | 2026-12-15 | TypeScript pinned to 6.0.x and ESLint to 9.x (ecosystem peer ranges).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| D4  | 2026-12-15 | Internal packages ship TS source; apps bundle them (tsup / Next `transpilePackages`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| D5  | 2026-12-15 | Browser → API traffic is proxied by Next rewrites (same-origin; no CORS).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| D6  | 2026-12-15 | Postgres host port 5433; Redis 6379.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| D7  | 2026-12-15 | Readiness returns 503 with the success envelope (body describes each dependency).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| D8  | 2026-12-15 | The product name is `codeborito`. The web UI reads its name from `apps/web/src/config/site.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| D9  | 2026-12-27 | Jobs use a Postgres outbox: the API and worker insert `job_runs` rows; the worker dispatches pending rows to BullMQ with job ID = row ID. One active job per dedupe key (partial unique index).                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| D10 | 2026-12-27 | Background sync authenticates as the GitHub App installation (`GITHUB_APP_PRIVATE_KEY[_PATH]`; token scoped to one repository, contents read-only). Public repositories sync anonymously. User tokens serve interactive requests only.                                                                                                                                                                                                                                                                                                                                                                                                 |
| D11 | 2026-12-27 | TS/JS signals use the TypeScript compiler's syntax-only parser instead of `web-tree-sitter` (same fidelity for TS/TSX/JS, no WASM grammars). Python gets line-based signals; other languages are manifest-level.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| D12 | 2026-12-27 | Clones are bare repositories at `STORAGE_DIR/repos/<repositoryId>.git` (depth 200). Analyzers read blobs at the snapshot commit with `git cat-file --batch`, never a working tree. Secret-looking files are listed but never read.                                                                                                                                                                                                                                                                                                                                                                                                     |
| D13 | 2026-12-27 | Job progress reaches the browser via Redis Pub/Sub → API → SSE (`GET /events`). Events are refresh hints; REST endpoints remain the source of truth.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| D14 | 2026-12-27 | Media assets (Phase 9) go to S3 when deployed; local development uses the same storage interface backed by the filesystem.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| D15 | 2026-12-27 | LLM provider: OpenRouter (OpenAI-compatible chat completions, strict JSON schema, `require_parameters`) behind `LlmProvider`; default model `deepseek/deepseek-v4.1-flash` (cheap, structured outputs). Optional: without a key, detection is rules only.                                                                                                                                                                                                                                                                                                                                                                              |
| D16 | 2026-12-27 | Phase taxonomy: fixed seeded catalog in code (8 phases, 32 concepts with prerequisites), upserted to Postgres at worker start; keys are stable and never deleted. Repo plan files are not read.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| D17 | 2026-12-27 | Embeddings: OpenRouter `openai/text-embedding-3-small` at 1536 dimensions (fits pgvector HNSW), same key as the LLM. Without a key, chunks are indexed for full-text search only. Embeddings of unchanged chunks are copied between snapshots.                                                                                                                                                                                                                                                                                                                                                                                         |
| D18 | 2026-12-27 | Generation timing: lessons are planned after every phase detection (no LLM); a lecture is generated lazily when the learner first opens a lesson, and regenerated only on request.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| D19 | 2026-12-27 | Diagrams: the LLM returns a typed spec (flowchart, sequence or ER), never Mermaid text; Mermaid is generated deterministically with escaped labels and prefixed ids, then parsed by Mermaid itself in Node (jsdom). Up to two repairs, then a deterministic code map. Clients render with Mermaid `securityLevel: 'strict'`.                                                                                                                                                                                                                                                                                                           |
| D20 | 2026-12-27 | Local demo sign-in (`DEV_LOGIN_ENABLED`, refused in production): signs in a demo learner and connects one public repository so the app can be used before a GitHub App exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| D21 | 2026-12-28 | Simulations are declarative JSON run by our engine (variables, controls, actors, steps with conditions and jumps); expressions use a small sandboxed language parsed into an AST, never `eval`. The engine is pure and seeded (mulberry32), runs in Node and the browser, and caps steps at 300. A spec is stored only if a dry run over every control combination (up to 32) ends without errors and every control changes the run; otherwise up to two repairs, then a deterministic code walkthrough.                                                                                                                               |
| D22 | 2026-12-28 | Tutor: answered synchronously by the API (not a queued job) and streamed as server-sent events over a POST (`user`, `delta`, `done`, `error`). Sources are up to 6 hybrid-search code chunks from the newest index plus the 2 most relevant generated lessons. The model cites inline (`[S1]`, `[L1]`); markers naming sources it was not given are removed before storing, so every stored citation resolves; answers without any are kept and shown as uncited. One answer at a time per conversation; the shared daily budget applies.                                                                                              |
| D23 | 2026-12-28 | Media storage (refines D14): one `MediaStorage` interface with S3 and filesystem backends (`MEDIA_STORAGE`). Locally S3 is Floci ("Flow C", path-style, any credentials); in production real S3 with the same client. Objects get new keys on every recording, rows are written only after uploads succeed, old objects are deleted after the switch. The API streams media owner-scoped with single byte ranges (206/416).                                                                                                                                                                                                            |
| D24 | 2026-12-28 | Video rendering without Remotion (its licence needs a paid plan for companies of 4+): each scene is an SVG (title, code with highlighted lines, bullets, summary) rasterised by resvg, joined by ffmpeg (`ffmpeg-static`, H.264 + AAC, 1280×720, 30 fps). Each scene lasts exactly as long as its narration clip plus a pause, snapped to frames; the decoded file is measured and must match within two frames. Narration is a validated scene script (LLM with one repair, else built from the lecture); code on screen always comes from the lecture, never the model. Captions are WebVTT from the scene timings.                  |
| D25 | 2026-12-28 | Text to speech: Kokoro-82M (Apache-2.0) run locally on the CPU through `kokoro-js` (q8, model ~90 MB downloaded once from Hugging Face; voice `TTS_VOICE`, default `af_heart`); no narration leaves the machine. Behind a `TtsProvider` interface so a cloud voice can be added. Videos are made only on request (`POST /lessons/:id/video`), one `video.generate` job at a time.                                                                                                                                                                                                                                                      |
| D26 | 2026-12-28 | Polling complements webhooks: every `POLL_INTERVAL_MINUTES` (default 10) the worker runs `git ls-remote` on each monitored repository (oldest check first, 25 per round, one worker per round via a Redis lock) and queues a sync when the head differs from the newest snapshot and no sync is active. Failures are logged per repository and retried next interval.                                                                                                                                                                                                                                                                  |
| D27 | 2026-12-28 | Incremental processing: per-file analysis results (`file_facts`, keyed by repository, analyzer version, path and git blob) are reused, so a commit re-reads only changed files, with results identical to a full analysis (golden-tested). After the newest snapshot is indexed, lectures whose shown or cited files changed are regenerated (`LECTURE_REFRESH_MAX`, default 5, only with an LLM and budget); the rest are flagged outdated in the UI with the changed paths.                                                                                                                                                          |
| D28 | 2026-12-28 | Cost and abuse limits: a per-project rolling 24-hour LLM budget (`LLM_PROJECT_DAILY_BUDGET_USD`) within the global one, enforced by the worker and the tutor. Redis-backed rate limits per learner (hashed session) or IP, multi-window, applied centrally by route pattern (tutor 20/min + 200/day, video 10/h, lecture 30/h, sync 30/h, sign-in 20/min, default 300/min, 1200/min per-IP ceiling), failing open if Redis is down. Security headers on every response (CSP `default-src 'none'`, nosniff, no-referrer, DENY framing, HSTS in production); https origin and secure cookies required in production; 256 KiB body limit. |
| D29 | 2026-12-31 | Product direction: ship first as a local CLI (`codeborito`) that runs on the user's machine with the user's own AI (frontier via any OpenAI-compatible API, or local via Ollama/LM Studio); no GitHub access and nothing uploaded to us. The hosted track stays and shares the core packages. Local storage is PGlite with pgvector in `<project>/.codeborito/` (all migrations run unchanged; verified), jobs run in-process over the same outbox and handlers, and the panel is served on 127.0.0.1 with a one-time sign-in link.                                                                                                    |

## 12. Open decisions

The Phase 2 brief selected a GitHub App and webhook-driven monitoring. User authorization
uses the App's OAuth code flow with PKCE. The setup redirect does not grant access. A user
selects from the intersection of their GitHub permissions and the installation's repository
grant, not from all repositories an installation administrator can see. Future consumers must
recheck authorization and monitoring before fetching code, including for previously queued jobs.

Queued jobs re-check monitoring and installation status when they run (Phase 3). The remaining
decisions must be resolved before the phase noted.

| Decision                                              | Default assumed                            | Needed by |
| ----------------------------------------------------- | ------------------------------------------ | --------- |
| ~~Learner repo languages in scope~~ — resolved by D11 | TS/JS deep, Python light, others manifests | Phase 3   |
| ~~LLM provider(s)~~ — resolved by D15                 | OpenRouter, DeepSeek Flash                 | Phase 4   |
| ~~Phase taxonomy~~ — resolved by D16                  | Fixed seeded catalog                       | Phase 4   |
| Embedding model (fixes vector dimension)              | —                                          | Phase 5   |
| Generation timing: on open vs. after sync             | On open (lazy)                             | Phase 5   |
| ~~TTS provider~~ — resolved by D25                    | Kokoro, local                              | Phase 9   |
| ~~Remotion licence; video style~~ — resolved by D24   | No Remotion; ≤ 3 min narrated scenes       | Phase 9   |

## 13. Technical risks

| Risk                                               | Mitigation                                                                    |
| -------------------------------------------------- | ----------------------------------------------------------------------------- |
| LLM hallucinated code references / phases          | Evidence validated against snapshot; rules first; confidence thresholds       |
| Learner code and secrets sent to providers         | Ignore list, secret scanning, explicit consent setting, local-model option    |
| LLM / TTS / render cost and latency                | Per-snapshot caching, prompt versioning, `llm_usage` budgets, lazy generation |
| Remotion rendering heavy on Windows                | Render queue concurrency 1, short videos, on-demand rendering                 |
| Webhooks cannot reach localhost                    | User-controlled HTTPS forwarding limited to the signed webhook endpoint       |
| GitHub rate limits, very large repositories        | Clone instead of API reads, size caps, skip binaries/vendor directories       |
| Embedding dimension lock-in                        | Decide before Phase 5; store model per chunk; re-index job                    |
| Invalid Mermaid / simulation specs                 | Schema validation, repair loop, static fallback                               |
| Fast-moving toolchain (Next 16, TS 6/7, ESLint 10) | Versions pinned via pnpm catalog; upgrades are explicit tasks                 |
