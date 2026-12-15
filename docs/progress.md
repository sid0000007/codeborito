# Progress

## Status

| Phase | Name                                             | Status                               |
| ----- | ------------------------------------------------ | ------------------------------------ |
| 0     | Architecture                                     | ✅ Approved                          |
| 1     | Project foundation                               | Done                                 |
| 2     | Authentication and GitHub integration            | Implemented; live acceptance pending |
| 3–10  | See [development-plan.md](./development-plan.md) | Planned                              |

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
  [GitHub setup and live push check](../README.md#connect-a-github-app) before signing off.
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
