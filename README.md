# codeborito

Learn engineering from your own GitHub repositories. The platform syncs your code, detects which
engineering phase your project is in, and generates lectures, diagrams, simulations, narrated
videos and a tutor grounded in your own code.

> Status: **Phase 2 — GitHub App integration.** Local development only.
> Architecture: [docs/architecture.md](docs/architecture.md) ·
> Plan: [docs/development-plan.md](docs/development-plan.md) ·
> Progress: [docs/progress.md](docs/progress.md)

## Prerequisites

| Tool           | Version | Check            |
| -------------- | ------- | ---------------- |
| Node.js        | ≥ 22.12 | `node --version` |
| pnpm           | 9.15.x  | `pnpm --version` |
| Docker Desktop | running | `docker info`    |

Ports used on 127.0.0.1: **3000** (web), **4000** (API), **5433** (Postgres), **6379** (Redis).
Change them in `.env` if they are taken.

## First-time setup

Run from the repository root (PowerShell shown; use `cp` instead of `Copy-Item` on macOS/Linux):

```powershell
pnpm install                     # 1. install dependencies
Copy-Item .env.example .env      # 2. create the single root env file
pnpm infra:up                    # 3. start Postgres + Redis and wait until healthy
pnpm db:migrate                  # 4. apply database migrations
pnpm dev                         # 5. start web, API and worker
```

Then open:

- Web app — <http://localhost:3000> (the **System status** page should show PostgreSQL and Redis _Up_)
- API liveness — <http://127.0.0.1:4000/api/v1/health>
- API readiness — <http://127.0.0.1:4000/api/v1/health/ready>

Stop the apps with `Ctrl+C`; stop the infrastructure with `pnpm infra:down`.

## Commands

| Command                        | What it does                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------- |
| `pnpm dev`                     | Run web (3000), API (4000) and worker with hot reload                        |
| `pnpm build`                   | Build API + worker (`dist/`, tsup) and web (`.next/`)                        |
| `pnpm typecheck`               | Strict TypeScript check of every workspace                                   |
| `pnpm lint`                    | ESLint for every workspace                                                   |
| `pnpm test`                    | Unit tests (no infrastructure needed)                                        |
| `pnpm test:integration`        | Integration tests against Postgres + Redis (`infra:up` + `db:migrate` first) |
| `pnpm format` / `format:check` | Prettier write / check                                                       |
| `pnpm infra:up`                | Start Docker services and wait for health checks                             |
| `pnpm infra:down`              | Stop Docker services (data kept)                                             |
| `pnpm infra:reset`             | Stop services **and delete their data volumes**                              |
| `pnpm infra:logs` / `infra:ps` | Follow logs / show status                                                    |
| `pnpm db:generate`             | Generate a migration from schema changes (`packages/db/src/schema`)          |
| `pnpm db:migrate`              | Apply pending migrations                                                     |
| `pnpm db:studio`               | Open Drizzle Studio                                                          |

Run a command for one workspace with a filter, e.g. `pnpm --filter @app/api test`.

## Repository layout

```
apps/
  web/        Next.js 16 learner UI (proxies /api/v1/* to the API)
  api/        Fastify 5 HTTP API
  worker/     Background worker (BullMQ jobs from Phase 3)
packages/
  shared/            Types, Zod schemas, error model, API envelope; ./node: logger, env loader
  db/                Drizzle schema, migrations, client
  github/            GitHub integration            (Phase 2)
  ai-engine/         AI providers, RAG, engineering intelligence (Phases 3–5, 8–9)
  diagram-engine/    Diagram generation            (Phase 6)
  simulation-engine/ Simulation DSL and engine     (Phase 7)
  config/            Shared tsconfig + ESLint presets
infra/        docker-compose.yml (local only)
docs/         architecture, development plan, progress
```

## Configuration

### Connect a GitHub App

1. Register a **GitHub App**, not an OAuth App. Set the homepage to `http://localhost:3000`,
   user authorization callback to `http://localhost:3000/api/v1/auth/github/callback`, and setup URL to
   `http://localhost:3000/repositories`. Leave "Request user authorization (OAuth) during installation"
   off. Sign-in and installation are separate; an installation ID in a redirect is not proof of access.
2. Set repository **Metadata**, **Contents** (includes commits, pushes and refs), and **Pull requests**
   to **read-only**. Do not grant write or organization permissions. Subscribe to **Push**, **Pull request**,
   **Create**, and **Delete**. Installation and authorization lifecycle events are automatic.
3. Generate two independent secrets locally (run twice): `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
   Set one as the App webhook secret and `GITHUB_WEBHOOK_SECRET`; keep the other solely as
   `GITHUB_TOKEN_KEY` for AES-256-GCM. Populate the App ID, slug, client ID and client secret
   in the root `.env` using `.env.example`. No PAT or App private key is needed: the API uses
   GitHub App **user access tokens**, limited to the intersection of user and installation access.
   Never paste credentials into chat or public URLs. Reauthorization is required on token expiry.
4. Configure an HTTPS webhook forwarder you control to forward **only** the webhook POST path
   `/api/v1/webhooks/github` to the same path on `127.0.0.1:4000`, preserving raw bytes and GitHub
   headers. Do not expose the rest of the local API, database or Redis. Set this HTTPS URL in the
   GitHub webhook settings with content type **application/json**.
5. Run `pnpm infra:up`, `pnpm db:migrate`, then `pnpm dev`. Open
   `http://localhost:3000/repositories` (use the same host as `WEB_ORIGIN`). Sign in, install the
   app for **Only select repositories**, return to the page and check the repositories to monitor.
   Unchecking stops monitoring. Each learner has one default project. With no GitHub credentials
   configured, the rest of the platform still runs and this page reports the missing configuration.

**Live acceptance check:** Push a benign commit to a selected test repo. In the App's _Advanced
→ Recent deliveries_, verify the push got **202**. Redeliver and expect **200** (`duplicate`).
Look up that delivery GUID in `github_webhook_events` using `pnpm db:studio`: its state should
move from `pending` to `queued` while the worker runs. The `github-events` BullMQ queue contains
only the delivery ID; payloads remain in Postgres. Redis outages leave a retryable database row.
Unselected repositories are acknowledged but not stored. Processing queued jobs belongs to Phase 3.

**Getting a webhook URL for a public test repository:** Visit [smee.io](https://smee.io/) and
click **Start a new channel**. Copy the full generated `https://smee.io/...` URL into the
GitHub App's **Webhook URL** field as-is (do not append the local API path). With the app
running, run this in a separate terminal, replacing `YOUR_CHANNEL`:

```powershell
npm exec --package=smee-client -- smee --url https://smee.io/YOUR_CHANNEL --target http://127.0.0.1:4000/api/v1/webhooks/github
```

Keep that terminal open. Smee is a third-party relay: anyone with the channel URL can view
deliveries. Use non-sensitive test data only. With a relay, GitHub's status reflects receipt
by the relay; verify local acceptance via the delivery GUID in `github_webhook_events`.
For private repositories use a webhook-only HTTPS forwarder under your control instead.

### Environment files

All processes read the single root `.env` (template: [.env.example](.env.example)). Each app
validates its variables at startup and exits with a clear message if something is missing or
invalid. Variables set in your shell override `.env`.

## Troubleshooting

- **`Invalid environment configuration`** — `.env` is missing or a value is invalid; compare with
  `.env.example`.
- **Port already allocated when running `pnpm infra:up`** — change `POSTGRES_PORT` / `REDIS_PORT`
  and the matching `DATABASE_URL` / `REDIS_URL` in `.env`.
- **Status page shows "API unreachable"** — the API is not running on `API_INTERNAL_URL`; check the
  `@app/api:dev` output.
- **Readiness returns 503** — a dependency is down; the response body names it. Run
  `pnpm infra:ps`.
- **Worker exits with "dependencies unavailable"** — start the infrastructure first
  (`pnpm infra:up`).
