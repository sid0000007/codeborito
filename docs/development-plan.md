# Development plan

Each phase ends with `pnpm typecheck`, `pnpm lint`, `pnpm test` (and `pnpm test:integration`
where infrastructure is involved) passing, an update to [progress.md](./progress.md), and explicit
approval before the next phase starts. Architecture changes go through
[architecture.md](./architecture.md#11-decision-log).

## Phase 0 — Architecture ✅

Proposal reviewed and approved; recorded in `architecture.md`.

## Phase 1 — Project foundation ✅

- **Objective:** a runnable, strictly typed monorepo skeleton with local infrastructure.
- **Scope:** pnpm/Turborepo workspace; shared tsconfig/ESLint presets; Docker Compose (Postgres +
  pgvector, Redis); Drizzle connection + `users` table + migration; Fastify API (config validation,
  logging, error envelope, health/readiness, `/api/v1` routing); worker skeleton (dependency wait,
  graceful shutdown); Next.js shell (layout, navigation, UI primitives, API client, loading/error
  states, system status).
- **Database:** `users`.
- **API:** `GET /api/v1/health`, `GET /api/v1/health/ready`.
- **Acceptance:** infrastructure starts; DB connection works; web, API and worker start; health
  responds; shared packages import correctly; no deployment configuration.
- **Tests:** shared (errors, env parsing, env loading), API (config, health, error mapping,
  Redis readiness), worker (dependency wait), web (API client), integration (DB round trip,
  readiness against real services).

## Phase 2 — Authentication and GitHub integration

- **Scope:** GitHub App sign-in, installation discovery, selection and live metadata,
  project-scoped monitoring and durable intake of push, pull request and branch deliveries.
  Syncing files and analyzing commits are not part of this phase.
- **Database and API:** see the implemented Phase 2 entries in [architecture.md](./architecture.md).
- **Tests:** use fixtures for OAuth and signed deliveries, real Postgres for persistence,
  and real Redis for idempotent BullMQ publication. Live acceptance additionally requires an
  installed GitHub App and a real push through a webhook-only HTTPS forwarder.

## Phase 3 — Job infrastructure and engineering intelligence (implemented)

- **Objective:** reliable background processing and deterministic code analysis.
- **Scope:** BullMQ queues and processors; `job_runs` mirror; SSE job progress; sync moved to a job;
  analyzers (file inventory, languages, manifests, frameworks, AST signals for TS/JS — D11).
- **Database:** `job_runs`, `repository_snapshots`, `snapshot_files`, `commits`, `analysis_runs`,
  `detected_signals`, `detected_technologies`.
- **API:** `GET /jobs`, `GET /jobs/:id`, `POST /jobs/:id/retry`, `GET /events`, `GET /repositories`,
  `POST /repositories/:id/sync`, `GET /repositories/:id/analysis`.
- **Acceptance:** sync → analysis runs automatically; progress visible in the UI; retries are
  idempotent.
- **Tests:** golden tests on fixture repositories; retry/idempotency; queue integration.

## Phase 4 — Phase detection and concept mapping (implemented)

- **Objective:** explainable detection of the project's engineering phase and concepts in use.
- **Scope:** seeded concept and phase catalogs; rule scoring; commit heuristics; LLM adjudication
  with evidence validation; phase timeline UI; provider adapter + usage accounting.
- **Dependencies:** LLM provider and phase taxonomy decisions.
- **Database:** `concepts`, `concept_prerequisites`, `phase_definitions`, `phase_detections`,
  `repository_concepts`, `llm_usage`.
- **API:** `GET /repositories/:id/phases`, `GET /repositories/:id/concepts`.
- **Acceptance:** fixture repositories at known phases are classified correctly; invalid evidence
  is rejected.
- **Tests:** rule-engine unit tests; LLM mocked; evidence validator.

## Phase 5 — RAG indexing and lecture generation (implemented)

- **Scope:** chunking, embeddings, hybrid (vector + full-text) retrieval; LectureSpec generation
  grounded in retrieved code; lesson UI; learner progress.
- **Dependencies:** embedding model decision; generation-timing decision.
- **Database:** `knowledge_chunks` (pgvector), `lessons`, `lectures`, `learner_progress`.
- **API:** lessons endpoints.
- **Acceptance:** lessons cite real code; retrieval quality measured on a small evaluation set.

## Phase 6 — Diagram engine (implemented)

- **Scope:** diagram spec schema, Mermaid generator, parser validation, repair loop, rendering.
- **Database:** `diagrams`. **Acceptance:** 100% of stored diagrams parse.

## Phase 7 — Simulation engine (implemented)

- **Scope:** simulation DSL, deterministic step engine, React player, generation + dry-run
  validation.
- **Database:** `simulations`. **Acceptance:** deterministic engine (property tests); specs dry-run
  before persistence.

## Phase 8 — RAG tutor (implemented)

- **Scope:** conversations, SSE-streamed answers with citations to code and lessons.
- **Database:** `tutor_conversations`, `tutor_messages`. **Acceptance:** answers include valid
  citations.

## Phase 9 — Audio and video (implemented)

- **Scope:** narration scripts, TTS adapter, `packages/video` (SVG scenes + ffmpeg; Remotion
  dropped for its licence, D24), worker rendering, media streaming with range requests.
- **Dependencies:** TTS provider (Kokoro, local: D25) and media storage (Floci S3: D23).
- **Database:** `media_assets`. **Acceptance:** an MP4 with synchronised narration renders locally
  from a lesson.

## Phase 10 — Incremental sync and hardening (implemented)

- **Scope:** diff-based re-analysis and regeneration, polling/webhooks, cost limits, Playwright
  end-to-end happy path.
- **Acceptance:** a push results in an updated phase and new lessons without manual steps.
