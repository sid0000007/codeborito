# Architecture

> Source of truth for all development phases. Changes require explicit approval and must be
> recorded in [Decision log](#11-decision-log).

Status: **GitHub App integration implemented; live GitHub acceptance pending.** Local development only — no production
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
| Code analysis | `web-tree-sitter` + manifest parsers                                      | Phase 3                                                          |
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
| Sync             | `commits`, `repository_snapshots`, `snapshot_files`                                         | Later | Snapshot = unit of analysis; no clone/fetch in Phase 2                                             |
| Intelligence     | `analysis_runs`, `detected_signals`, `detected_technologies`                                | 3     | analyzer version; signal kind/key/confidence/evidence (file + lines)                               |
|                  | `concepts`, `concept_prerequisites`, `phase_definitions` (seeded catalogs)                  | 4     |                                                                                                    |
|                  | `phase_detections`, `repository_concepts`                                                   | 4     | phase, confidence, rationale, evidence, is_current                                                 |
| Learning content | `lessons`, `lectures`, `learner_progress`                                                   | 5     | LectureSpec JSONB, model, prompt_version                                                           |
|                  | `diagrams`                                                                                  | 6     | spec, mermaid_source, is_valid                                                                     |
|                  | `simulations`                                                                               | 7     | SimulationSpec JSONB, schema_version                                                               |
|                  | `media_assets`                                                                              | 9     | kind (audio/video/thumbnail), storage_key, duration_ms, status                                     |
| RAG / tutor      | `knowledge_chunks`                                                                          | 5     | content, `vector(N)` (HNSW), `tsvector`; N fixed by embedding model                                |
|                  | `tutor_conversations`, `tutor_messages`                                                     | 8     | citations JSONB                                                                                    |
| Operations       | `job_runs`, `llm_usage`                                                                     | 3–4   | BullMQ mirror for UI/progress; token + cost accounting                                             |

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

| Module       | Endpoints                                                                                                        | Phase |
| ------------ | ---------------------------------------------------------------------------------------------------------------- | ----- |
| Health ✅    | `GET /health` (liveness), `GET /health/ready` (database + Redis; 200 or 503, both with the success envelope)     | 1     |
| Auth         | `GET /auth/github/login`, `GET /auth/github/callback`, `POST /auth/logout`                                       | 2     |
| GitHub       | `GET /github/workspace`: identity, project, installations, accessible repositories and selection                 | 2     |
| Repositories | `POST /repositories`: verify current GitHub user/installation access and set monitoring                          | 2     |
| Webhooks     | `POST /webhooks/github`: HMAC over raw bytes; Postgres inbox/outbox, BullMQ dispatch                             | 2     |
| Intelligence | `GET /repositories/:id/analysis`, `…/phases`, `…/concepts`                                                       | 3–4   |
| Lessons      | `GET /repositories/:id/lessons`, `GET /lessons/:id`, `POST /lessons/:id/regenerate`, `PUT /lessons/:id/progress` | 5     |
| Media        | `GET /media/:assetId` (HTTP range requests)                                                                      | 9     |
| Tutor        | `POST /repositories/:id/conversations`, `GET /conversations/:id`, `POST /conversations/:id/messages` (SSE)       | 8     |
| Jobs         | `GET /jobs`, `GET /jobs/:id`, `GET /events` (SSE)                                                                | 3     |

## 8. Processing workflow

```
connect repo ─▶ repo.sync ─────────────▶ repo.analyze ─▶ phase.detect ─▶ content.plan
                clone/fetch, commits,    inventory,       rule scoring    new/changed concepts
                snapshot                 tech detection,  + LLM judge     → lessons
                    │                    AST signals      (evidence)
                    └─▶ rag.index (chunk → embed → knowledge_chunks)
per lesson (BullMQ flow):
  lecture.generate ─┬▶ diagram.generate     (spec → Mermaid → validate → repair ≤ 2)
                    ├▶ simulation.generate  (spec → schema + engine dry run)
                    └▶ narration.generate ─▶ audio.synthesize ─▶ video.render (Remotion)
  lecture → rag.index (tutor can cite lessons)
```

Phase detection: deterministic signal rules score each phase → commit/diff heuristics add
weight → the LLM adjudicates the top candidates and must return evidence; file/line references
not present in the snapshot are rejected. Secret-looking files (`.env*`, keys) are excluded before
any content reaches an LLM.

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
127.0.0.1 with health checks and named volumes. `pnpm infra:up` waits until both are healthy.

## 11. Decision log

| #   | Date       | Decision                                                                                                                                  |
| --- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | 2026-12-15 | Phase 0 proposal approved as the baseline (stack, components, entities, roadmap).                                                         |
| D2  | 2026-12-15 | Engineering intelligence lives in `packages/ai-engine/src/intelligence` (no separate package); `packages/video` is added only in Phase 9. |
| D3  | 2026-12-15 | TypeScript pinned to 6.0.x and ESLint to 9.x (ecosystem peer ranges).                                                                     |
| D4  | 2026-12-15 | Internal packages ship TS source; apps bundle them (tsup / Next `transpilePackages`).                                                     |
| D5  | 2026-12-15 | Browser → API traffic is proxied by Next rewrites (same-origin; no CORS).                                                                 |
| D6  | 2026-12-15 | Postgres host port 5433; Redis 6379.                                                                                                      |
| D7  | 2026-12-15 | Readiness returns 503 with the success envelope (body describes each dependency).                                                         |
| D8  | 2026-12-15 | The product name is `codeborito`. The web UI reads its name from `apps/web/src/config/site.ts`. |

## 12. Open decisions

The Phase 2 brief selected a GitHub App and webhook-driven monitoring. User authorization
uses the App's OAuth code flow with PKCE. The setup redirect does not grant access. A user
selects from the intersection of their GitHub permissions and the installation's repository
grant, not from all repositories an installation administrator can see. Future consumers must
recheck authorization and monitoring before fetching code, including for previously queued jobs.

These do not block Phases 1–2; each must be resolved before the phase noted.

| Decision                                                          | Default assumed                            | Needed by |
| ----------------------------------------------------------------- | ------------------------------------------ | --------- |
| Learner repo languages in scope                                   | TS/JS deep analysis; others manifest-level | Phase 3   |
| LLM provider(s)                                                   | Provider-agnostic interface; choose one    | Phase 4   |
| Phase taxonomy: fixed curriculum vs. also reading repo plan files | Fixed seeded catalog                       | Phase 4   |
| Embedding model (fixes vector dimension)                          | —                                          | Phase 5   |
| Generation timing: on open vs. after sync                         | On open (lazy)                             | Phase 5   |
| TTS provider (cloud vs. local Piper/Kokoro)                       | —                                          | Phase 9   |
| Remotion licence eligibility; video length/style                  | ≤ 3 min narrated scenes                    | Phase 9   |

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
