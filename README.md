# codeborito

Learn engineering from your own GitHub repositories. The platform syncs your code, detects which
engineering phase your project is in, and generates lectures, diagrams, simulations, narrated
videos and a tutor grounded in your own code.

> Status: **Local CLI track, phase C1 (local engine).** The hosted product (Phases 0–10) is
> complete for local development.
> Architecture: [docs/architecture.md](docs/architecture.md) ·
> Plan: [docs/development-plan.md](docs/development-plan.md) ·
> Progress: [docs/progress.md](docs/progress.md)

## Run it on your own project (local CLI, preview)

`codeborito` runs entirely on your machine: no GitHub access, no Docker, nothing uploaded to us.
The AI is yours: a frontier model through any OpenAI-compatible API, or a local model.

```sh
# from this repository, until the package is published (phase C4)
node apps/cli/bin/codeborito.js /path/to/your/project

# or build the npm package and try it like a user would
pnpm --filter @app/cli pack:npm      # → apps/cli/.pack/codeborito-<version>.tgz
pnpm --filter @app/cli smoke         # installs it into a fresh project and checks it (needs network)
```

It prints a one-time sign-in link and opens the panel on `http://127.0.0.1:4321`. New commits on
the checked-out branch show up within seconds. Data lives in `<project>/.codeborito/` (kept out of
git through `.git/info/exclude`). Choose the AI in your shell or the project's `.env` /
`.env.local` (codeborito reads only `CODEBORITO_*`, `OPENROUTER_*` and `LLM_*` keys there):

| You want                     | Settings                                                                                                 |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| Local model, code stays here | `CODEBORITO_AI_PROVIDER=ollama` (then `ollama pull qwen2.5-coder:7b` and `ollama pull nomic-embed-text`) |
| OpenRouter                   | `CODEBORITO_AI_PROVIDER=openrouter`, `CODEBORITO_AI_API_KEY=…`                                           |
| OpenAI                       | `CODEBORITO_AI_PROVIDER=openai`, `CODEBORITO_AI_API_KEY=…`                                               |
| LM Studio / other server     | `CODEBORITO_AI_PROVIDER=lmstudio` or `custom` with `CODEBORITO_AI_BASE_URL`, `CODEBORITO_AI_MODEL`       |

Optional: `CODEBORITO_AI_MODEL`, `CODEBORITO_AI_EMBEDDING_MODEL` (`none` = keyword search only),
`CODEBORITO_AI_DAILY_BUDGET_USD` (default 2, for providers that report cost). Without AI you get
phases and code facts; lectures and the tutor need a model. `codeborito doctor` checks the setup.
Lesson videos are an optional add-on: `npm install -D kokoro-js @resvg/resvg-js ffmpeg-static`
(about 460 MB) in the project turns them on.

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
pnpm infra:up                    # 3. start Postgres, Redis and Floci (S3) and wait until healthy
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
  worker/     Background worker: GitHub deliveries, repository sync and analysis (BullMQ)
packages/
  shared/            Types, Zod schemas, error model, API envelope; ./node: logger, env loader
  db/                Drizzle schema, migrations, client
  github/            GitHub integration            (Phase 2)
  ai-engine/         Analysis (3), LLM adapter and phase detection (4), RAG and lectures (5)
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

### Repository sync and analysis

Selecting a repository on the Repositories page starts a **sync** job: the worker fetches the
default branch into `storage/repos/<id>.git`, records a snapshot of the head commit (files and
recent commits) and enqueues an **analysis** job. Analysis lists languages, manifests and
technologies, and finds engineering signals (routes, schemas, migrations, queues, auth, tests, …)
with the file and line for each. A push to the default branch syncs again automatically.
Open a repository from the list to see the results; job progress updates live.

- **Public repositories** sync without further setup.
- **Private repositories** need the GitHub App's private key so background jobs can act as the
  installation: on the App's settings page, _Generate a private key_, save the `.pem` file as
  `storage/github-app.pem` (gitignored), and set `GITHUB_APP_ID` and
  `GITHUB_APP_PRIVATE_KEY_PATH=storage/github-app.pem` in `.env`. Tokens are requested per job,
  scoped to one repository with read-only contents.
- Failed jobs show their error and a **Retry** button. `job_runs` in `pnpm db:studio` shows every
  job's status, attempts and error.
- Files that look like secrets (`.env*`, keys, certificates, `*secret*`, `*credentials*`) are
  listed but never read. Vendored, generated, binary and files over 512 KB are skipped.

### Phases and concepts

After analysis, a **phase detection** job places the repository in one of eight engineering
phases (foundation, UI, API, data, auth, background jobs, testing, delivery) from the code's
signals and what recent commits changed, and lists the concepts the code uses. The repository
page shows the current phase with its reasoning and evidence, a week-by-week timeline, and
each concept with prerequisites the code does not use yet.

Detection works without any AI. To let an LLM weigh close calls, set `OPENROUTER_API_KEY` in
`.env` (create a key at openrouter.ai) and restart the worker. The default model is
`deepseek/deepseek-v4.1-flash` (about $0.05 / $0.24 per million input/output tokens, so each
detection costs well under a cent); change it with `OPENROUTER_MODEL`. `LLM_DAILY_BUDGET_USD`
(default 1) caps spend over 24 hours. The model only sees short excerpts of analysed files, with
credential-like values redacted; its answer is checked against that evidence and discarded if it
cites anything else. Every call is logged in the `llm_usage` table.

### Lessons

Each concept the code uses becomes a lesson, ordered so the phase you are working on comes first
and prerequisites come before the lessons that need them. Opening a lesson writes its lecture
from your own code: the worker searches an index of the repository (built after each sync) and
the LLM must cite the excerpts it was given, which the lesson shows with file names and line
numbers. Each lesson ends with a short quiz and a **Mark as complete** button.

Lectures need `OPENROUTER_API_KEY`. The same key embeds code for semantic search
(`OPENROUTER_EMBEDDING_MODEL`, default `openai/text-embedding-3-small`, about $0.02 per million
tokens, so indexing a typical repository costs well under a cent and unchanged code is never
embedded twice). Without a key the index is full-text only and lessons show a message instead
of a lecture. A lecture costs roughly a tenth of a cent with the default model.

### Diagrams

After a lecture is written, the worker draws one or two diagrams for it (request flows,
component maps or data models) and shows them in the lesson, each pointing at the files it
depicts. The model only describes a diagram; the code turns that into Mermaid and Mermaid's own
parser must accept it before it is stored. Without a key, or if the model's diagrams keep
failing, the lesson gets a map of which files each part of the lecture shows.

### Simulations

Each lecture also gets a small interactive simulation: change a control (turn the cache off,
raise the retry limit), then step through what happens, watching messages between the parts of
the system and the values that change. Simulations are data run by a built-in engine, never
generated code, and each one is test-run for every control setting before it is saved. Without
a key, the lesson gets a step-by-step walkthrough of its code instead.

### Tutor

Ask questions about your repository from **Ask the tutor** on a repository or lesson page. The
tutor searches the repository's index and the lessons generated for it, streams its answer, and
cites what it used: `S` chips open the code (file and lines), `L` chips open the lesson.
Citations are checked against what the tutor was actually given, and made-up ones are removed.
The tutor runs in the API and needs `OPENROUTER_API_KEY` there too (the same `.env`).

### Lesson videos

A lesson can be watched as a short narrated video: press **Create video** on the lesson page.
The worker writes a narration script for the lecture (with the LLM if a key is set, otherwise
from the lecture itself), records it with a voice model running on your machine (Kokoro; the
first video downloads it, about 90 MB), draws a scene for each part (code is shown with the
discussed lines highlighted) and joins everything with ffmpeg into an MP4 with captions and
chapters. A few minutes of narration take well under a minute to make once the voice is
downloaded.

Videos are stored in S3. Locally that is Floci, an AWS emulator started by `pnpm infra:up`
(port 4566); set `MEDIA_STORAGE=filesystem` to keep them under `storage/media` instead.
`TTS_PROVIDER=none` turns videos off. To check rendering on its own:
`pnpm --filter @app/video render:sample` writes `packages/video/sample-output/lesson.mp4`.

### Keeping up with your pushes

Every push to a monitored repository's default branch is picked up, from the GitHub webhook
when there is one, and otherwise by the worker checking GitHub every `POLL_INTERVAL_MINUTES`
(default 10; the repository list shows when it last checked). The new commit is analysed
incrementally (only changed files are read again), phases are detected again, new lessons
appear for concepts the code now uses and lessons for concepts it dropped are retired. Lectures
that teach code which changed are rewritten automatically (up to `LECTURE_REFRESH_MAX` per
commit, when an LLM key is set); others show an **Update the lecture** notice listing the
changed files.

Spending is capped per day overall (`LLM_DAILY_BUDGET_USD`) and per project
(`LLM_PROJECT_DAILY_BUDGET_USD`). The API rate-limits expensive requests (tutor questions,
videos, lectures, syncs, sign-in) per learner; limits are listed in `.env.example`.

### Trying it without a GitHub App

Set `DEV_LOGIN_ENABLED=true` in `.env` (never in production), start the app, and open
`http://localhost:<web port>/api/v1/auth/dev-login?repo=owner/name` with any public repository.
You are signed in as a demo learner and the repository starts syncing.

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
