/**
 * Seeded curriculum: the engineering phases a project moves through and the concepts taught in
 * each. Phases are detected from signals; concepts are "in use" when their signals are present.
 * Changing keys is a data migration — add new keys instead of renaming.
 */

export interface PhaseDefinition {
  key: string;
  name: string;
  /** Canonical order in which projects usually establish this concern. */
  ordinal: number;
  description: string;
  /** Signal kinds (exact, or a prefix ending in '.') that indicate this phase. */
  signalKinds: string[];
  /** Matches changed paths that belong to this phase even without signals. */
  pathPatterns: RegExp[];
  /** Matches commit subjects that announce work in this phase. */
  subjectPattern: RegExp;
}

export interface ConceptDefinition {
  key: string;
  name: string;
  phase: string;
  description: string;
  signalKinds: string[];
  prerequisites: string[];
}

export const PHASES: readonly PhaseDefinition[] = [
  {
    key: 'foundation',
    name: 'Project foundation',
    ordinal: 1,
    description:
      'Repository structure, language and build tooling, configuration and documentation.',
    signalKinds: ['architecture.', 'config.', 'docs.'],
    pathPatterns: [
      /(^|\/)(package\.json|tsconfig[^/]*\.json|pyproject\.toml|go\.mod|Cargo\.toml|requirements\.txt)$/,
      /(^|\/)(\.eslintrc[^/]*|eslint\.config\.[cm]?[jt]s|\.prettierrc[^/]*|\.editorconfig|\.gitignore)$/,
      /^(README|CONTRIBUTING|LICENSE)/i,
    ],
    subjectPattern: /\b(init(ial)?|setup|set up|scaffold|bootstrap|lint|tooling|config(ure)?|readme)\b/i,
  },
  {
    key: 'ui',
    name: 'User interface',
    ordinal: 2,
    description: 'Components, client-side state, data fetching and styling.',
    signalKinds: ['ui.', 'http.client'],
    pathPatterns: [/(^|\/)(components?|pages|views|styles|public)\//, /\.(css|scss|sass|less|vue|svelte)$/],
    subjectPattern: /\b(ui|component|page|layout|style|css|frontend|button|form|modal)\b/i,
  },
  {
    key: 'api',
    name: 'HTTP API',
    ordinal: 3,
    description: 'Routes, request validation, error handling and API contracts.',
    signalKinds: ['http.route', 'http.server', 'http.contract', 'validation.', 'errors.', 'security.rate-limit', 'integration.'],
    pathPatterns: [/(^|\/)(routes?|controllers?|handlers?|endpoints?|api)\//],
    subjectPattern: /\b(api|endpoint|route|handler|controller|rest|graphql|validation)\b/i,
  },
  {
    key: 'data',
    name: 'Data layer',
    ordinal: 4,
    description: 'Database access, schemas, migrations, queries and transactions.',
    signalKinds: ['db.'],
    pathPatterns: [/(^|\/)(migrations?|drizzle|prisma|models?|schema|db|database|alembic)\//, /\.sql$/],
    subjectPattern: /\b(migrat\w*|schema|database|db|model|orm|sql|query|table|index)\b/i,
  },
  {
    key: 'auth',
    name: 'Authentication and security',
    ordinal: 5,
    description: 'Sign-in, sessions and tokens, password storage, signatures and encryption.',
    signalKinds: ['auth.', 'security.signature', 'security.encryption', 'security.hashing'],
    pathPatterns: [/(^|\/)(auth|session|login|security)[^/]*(\/|\.[a-z]+$)/],
    subjectPattern: /\b(auth\w*|login|logout|sign[- ]?(in|up)|session|jwt|oauth|password|token|permission)\b/i,
  },
  {
    key: 'async',
    name: 'Background jobs and realtime',
    ordinal: 6,
    description: 'Queues and workers, caching, pub/sub, server-sent events and websockets.',
    signalKinds: ['jobs.', 'cache.', 'realtime.', 'system.process'],
    pathPatterns: [/(^|\/)(jobs?|workers?|queues?|processors?|tasks|cron)\//],
    subjectPattern: /\b(queue|job|worker|cron|background|schedul\w*|cache|redis|websocket|sse|realtime|pub\/?sub)\b/i,
  },
  {
    key: 'testing',
    name: 'Testing',
    ordinal: 7,
    description: 'Unit, integration and end-to-end tests.',
    signalKinds: ['testing.'],
    pathPatterns: [/(^|\/)(__tests__|tests?|spec|e2e)\//, /\.(test|spec)\.[cm]?[jt]sx?$/, /(^|\/)test_[^/]+\.py$/],
    subjectPattern: /\b(test\w*|spec|coverage|e2e|fixture|mock)\b/i,
  },
  {
    key: 'delivery',
    name: 'Delivery and operations',
    ordinal: 8,
    description: 'Containers, CI/CD, infrastructure as code, logging and monitoring.',
    signalKinds: ['infra.', 'ci.', 'observability.'],
    pathPatterns: [/^\.github\/workflows\//, /(^|\/)(Dockerfile[^/]*|docker-compose[^/]*|compose\.ya?ml)$/, /\.tf$/, /^(infra|deploy|k8s|helm)\//],
    subjectPattern: /\b(docker|ci|cd|deploy\w*|pipeline|workflow|release|infra\w*|k8s|helm|monitor\w*|logging)\b/i,
  },
]; // prettier-ignore

const c = (
  key: string,
  name: string,
  phase: string,
  signalKinds: string[],
  description: string,
  prerequisites: string[] = [],
): ConceptDefinition => ({ key, name, phase, signalKinds, description, prerequisites });

export const CONCEPTS: readonly ConceptDefinition[] = [
  c('monorepo', 'Monorepos and workspaces', 'foundation', ['architecture.monorepo'], 'Several packages in one repository with shared tooling.'),
  c('env-config', 'Configuration from the environment', 'foundation', ['config.env'], 'Reading settings and secrets from environment variables instead of code.'),
  c('project-docs', 'Project documentation', 'foundation', ['docs.readme', 'docs.project'], 'READMEs and docs that explain how to run and change the project.'),
  c('ui-components', 'UI components', 'ui', ['ui.component'], 'Building interfaces from reusable components.'),
  c('client-state', 'Client-side state', 'ui', ['ui.state', 'ui.effects'], 'Holding and updating state in the browser; effects and re-rendering.', ['ui-components']),
  c('data-fetching', 'Data fetching and caching on the client', 'ui', ['ui.data-fetching', 'http.client'], 'Calling APIs from the UI, loading and error states, cache invalidation.', ['client-state']),
  c('http-routing', 'HTTP routing', 'api', ['http.route', 'http.server'], 'Mapping methods and paths to handlers; request and response lifecycle.'),
  c('request-validation', 'Request validation', 'api', ['validation.schema'], 'Validating untrusted input against a schema at the boundary.', ['http-routing']),
  c('error-handling', 'Error handling', 'api', ['errors.custom'], 'Typed errors and mapping them to consistent responses.', ['http-routing']),
  c('api-contracts', 'API contracts', 'api', ['http.contract'], 'Describing an API so clients and servers agree (OpenAPI).', ['http-routing']),
  c('rate-limiting', 'Rate limiting', 'api', ['security.rate-limit'], 'Protecting endpoints from abuse by limiting request rates.', ['http-routing']),
  c('third-party-apis', 'Third-party API integration', 'api', ['integration.github'], 'Calling external services safely: auth, errors and rate limits.'),
  c('orm-schema', 'Schemas and ORMs', 'data', ['db.schema', 'db.orm'], 'Modelling tables and relations in code with an ORM or query builder.'),
  c('database-drivers', 'Database connections', 'data', ['db.driver'], 'Connecting to a database: drivers, pools and connection strings.'),
  c('migrations', 'Schema migrations', 'data', ['db.migration'], 'Evolving the schema with versioned, repeatable migrations.', ['orm-schema']),
  c('queries', 'Querying data', 'data', ['db.query'], 'Selecting, inserting and updating rows; filters and joins.', ['orm-schema']),
  c('transactions', 'Transactions', 'data', ['db.transaction'], 'Grouping writes so they succeed or fail together.', ['queries']),
  c('sessions-cookies', 'Sessions and cookies', 'auth', ['auth.session'], 'Keeping users signed in with server sessions and secure cookies.', ['http-routing']),
  c('token-auth', 'Token-based authentication', 'auth', ['auth.token'], 'Issuing and verifying signed tokens such as JWTs.', ['http-routing']),
  c('password-hashing', 'Password hashing', 'auth', ['auth.password'], 'Storing passwords with slow, salted hashes.'),
  c('auth-libraries', 'Authentication libraries', 'auth', ['auth.library'], 'Using an auth framework for sign-in flows and providers.', ['sessions-cookies']),
  c('signatures-encryption', 'Signatures and encryption', 'auth', ['security.signature', 'security.encryption', 'security.hashing'], 'HMAC signatures, hashing and authenticated encryption.'),
  c('job-queues', 'Job queues and workers', 'async', ['jobs.queue', 'jobs.worker'], 'Moving slow work to background workers through a queue; retries and idempotency.'),
  c('caching', 'Caching with Redis', 'async', ['cache.redis'], 'Keeping hot data in memory; expiry and invalidation.'),
  c('realtime', 'Realtime updates', 'async', ['realtime.sse', 'realtime.websocket', 'realtime.pubsub'], 'Pushing updates to clients with SSE, websockets and pub/sub.', ['http-routing']),
  c('unit-testing', 'Unit testing', 'testing', ['testing.unit', 'testing.component'], 'Testing functions and components in isolation.'),
  c('integration-testing', 'Integration testing', 'testing', ['testing.integration'], 'Testing modules together with real HTTP, databases or services.', ['unit-testing']),
  c('e2e-testing', 'End-to-end testing', 'testing', ['testing.e2e'], 'Driving the running app like a user does.', ['integration-testing']),
  c('containers', 'Containers', 'delivery', ['infra.container', 'infra.compose'], 'Packaging and running services with Docker and Compose.'),
  c('ci-pipelines', 'Continuous integration', 'delivery', ['ci.pipeline'], 'Running checks automatically on every change.', ['unit-testing']),
  c('infrastructure-as-code', 'Infrastructure as code', 'delivery', ['infra.iac'], 'Declaring infrastructure in versioned files.', ['containers']),
  c('observability', 'Logging and monitoring', 'delivery', ['observability.logging', 'observability.monitoring'], 'Structured logs, errors and traces to understand production.'),
]; // prettier-ignore

export const phaseByKey = new Map(PHASES.map((p) => [p.key, p]));

const matchesKind = (patterns: readonly string[], kind: string) =>
  patterns.some((p) => (p.endsWith('.') ? kind.startsWith(p) : kind === p));

/** Phase keys a signal kind belongs to (usually one; none for unmapped kinds such as ai.llm). */
export function phasesForKind(kind: string): string[] {
  return PHASES.filter((p) => matchesKind(p.signalKinds, kind)).map((p) => p.key);
}

export function conceptsForKind(kind: string): ConceptDefinition[] {
  return CONCEPTS.filter((c) => c.signalKinds.includes(kind));
}
