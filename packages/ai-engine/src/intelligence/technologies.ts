import type {
  Evidence,
  InventoryFile,
  LanguageStat,
  Manifest,
  Technology,
  TechnologyCategory,
} from './types';

interface CatalogEntry {
  key: string;
  name: string;
  category: TechnologyCategory;
}

const t = (key: string, name: string, category: TechnologyCategory): CatalogEntry => ({
  key,
  name,
  category,
});

/** Package name → technology. Prefix entries end with '/' and match scoped packages. */
const DEPENDENCIES: Record<string, CatalogEntry> = {
  // Frontend frameworks
  react: t('react', 'React', 'frontend'),
  next: t('nextjs', 'Next.js', 'framework'),
  vue: t('vue', 'Vue', 'frontend'),
  nuxt: t('nuxt', 'Nuxt', 'framework'),
  svelte: t('svelte', 'Svelte', 'frontend'),
  '@sveltejs/kit': t('sveltekit', 'SvelteKit', 'framework'),
  '@angular/core': t('angular', 'Angular', 'frontend'),
  'solid-js': t('solid', 'Solid', 'frontend'),
  astro: t('astro', 'Astro', 'framework'),
  '@remix-run/react': t('remix', 'Remix', 'framework'),
  tailwindcss: t('tailwind', 'Tailwind CSS', 'frontend'),
  '@tanstack/react-query': t('tanstack-query', 'TanStack Query', 'frontend'),
  redux: t('redux', 'Redux', 'frontend'),
  '@reduxjs/toolkit': t('redux', 'Redux', 'frontend'),
  zustand: t('zustand', 'Zustand', 'frontend'),
  // Backend frameworks
  express: t('express', 'Express', 'backend'),
  fastify: t('fastify', 'Fastify', 'backend'),
  koa: t('koa', 'Koa', 'backend'),
  hono: t('hono', 'Hono', 'backend'),
  '@nestjs/core': t('nestjs', 'NestJS', 'backend'),
  '@trpc/server': t('trpc', 'tRPC', 'backend'),
  'apollo-server': t('graphql', 'GraphQL', 'backend'),
  '@apollo/server': t('graphql', 'GraphQL', 'backend'),
  graphql: t('graphql', 'GraphQL', 'backend'),
  flask: t('flask', 'Flask', 'backend'),
  django: t('django', 'Django', 'backend'),
  fastapi: t('fastapi', 'FastAPI', 'backend'),
  'github.com/gin-gonic/gin': t('gin', 'Gin', 'backend'),
  'github.com/labstack/echo/v4': t('echo', 'Echo', 'backend'),
  'github.com/gofiber/fiber/v2': t('fiber', 'Fiber', 'backend'),
  'actix-web': t('actix', 'Actix Web', 'backend'),
  axum: t('axum', 'Axum', 'backend'),
  rails: t('rails', 'Ruby on Rails', 'backend'),
  sinatra: t('sinatra', 'Sinatra', 'backend'),
  // Data
  pg: t('postgresql', 'PostgreSQL', 'database'),
  postgres: t('postgresql', 'PostgreSQL', 'database'),
  'psycopg2': t('postgresql', 'PostgreSQL', 'database'),
  'psycopg2-binary': t('postgresql', 'PostgreSQL', 'database'),
  psycopg: t('postgresql', 'PostgreSQL', 'database'),
  'github.com/jackc/pgx/v5': t('postgresql', 'PostgreSQL', 'database'),
  mysql: t('mysql', 'MySQL', 'database'),
  mysql2: t('mysql', 'MySQL', 'database'),
  'better-sqlite3': t('sqlite', 'SQLite', 'database'),
  sqlite3: t('sqlite', 'SQLite', 'database'),
  mongodb: t('mongodb', 'MongoDB', 'database'),
  mongoose: t('mongoose', 'Mongoose', 'orm'),
  pymongo: t('mongodb', 'MongoDB', 'database'),
  'drizzle-orm': t('drizzle', 'Drizzle ORM', 'orm'),
  prisma: t('prisma', 'Prisma', 'orm'),
  '@prisma/client': t('prisma', 'Prisma', 'orm'),
  typeorm: t('typeorm', 'TypeORM', 'orm'),
  sequelize: t('sequelize', 'Sequelize', 'orm'),
  knex: t('knex', 'Knex', 'orm'),
  'kysely': t('kysely', 'Kysely', 'orm'),
  sqlalchemy: t('sqlalchemy', 'SQLAlchemy', 'orm'),
  alembic: t('alembic', 'Alembic', 'orm'),
  'gorm.io/gorm': t('gorm', 'GORM', 'orm'),
  diesel: t('diesel', 'Diesel', 'orm'),
  sqlx: t('sqlx', 'SQLx', 'orm'),
  activerecord: t('activerecord', 'Active Record', 'orm'),
  pgvector: t('pgvector', 'pgvector', 'database'),
  // Cache / queues
  redis: t('redis', 'Redis', 'cache'),
  ioredis: t('redis', 'Redis', 'cache'),
  'github.com/redis/go-redis/v9': t('redis', 'Redis', 'cache'),
  bullmq: t('bullmq', 'BullMQ', 'queue'),
  bull: t('bull', 'Bull', 'queue'),
  'bee-queue': t('bee-queue', 'Bee-Queue', 'queue'),
  agenda: t('agenda', 'Agenda', 'queue'),
  celery: t('celery', 'Celery', 'queue'),
  rq: t('rq', 'RQ', 'queue'),
  sidekiq: t('sidekiq', 'Sidekiq', 'queue'),
  amqplib: t('rabbitmq', 'RabbitMQ', 'queue'),
  kafkajs: t('kafka', 'Kafka', 'queue'),
  // Auth
  passport: t('passport', 'Passport', 'auth'),
  'next-auth': t('authjs', 'Auth.js', 'auth'),
  '@auth/core': t('authjs', 'Auth.js', 'auth'),
  'better-auth': t('better-auth', 'Better Auth', 'auth'),
  lucia: t('lucia', 'Lucia', 'auth'),
  '@clerk/nextjs': t('clerk', 'Clerk', 'auth'),
  jsonwebtoken: t('jwt', 'JSON Web Tokens', 'auth'),
  jose: t('jwt', 'JSON Web Tokens', 'auth'),
  pyjwt: t('jwt', 'JSON Web Tokens', 'auth'),
  bcrypt: t('bcrypt', 'bcrypt', 'auth'),
  bcryptjs: t('bcrypt', 'bcrypt', 'auth'),
  argon2: t('argon2', 'Argon2', 'auth'),
  '@fastify/cookie': t('cookies', 'HTTP cookies', 'auth'),
  'cookie-parser': t('cookies', 'HTTP cookies', 'auth'),
  'express-session': t('sessions', 'Server sessions', 'auth'),
  devise: t('devise', 'Devise', 'auth'),
  // Validation
  zod: t('zod', 'Zod', 'validation'),
  yup: t('yup', 'Yup', 'validation'),
  joi: t('joi', 'Joi', 'validation'),
  valibot: t('valibot', 'Valibot', 'validation'),
  'class-validator': t('class-validator', 'class-validator', 'validation'),
  pydantic: t('pydantic', 'Pydantic', 'validation'),
  // Testing
  vitest: t('vitest', 'Vitest', 'testing'),
  jest: t('jest', 'Jest', 'testing'),
  mocha: t('mocha', 'Mocha', 'testing'),
  '@playwright/test': t('playwright', 'Playwright', 'testing'),
  cypress: t('cypress', 'Cypress', 'testing'),
  '@testing-library/react': t('testing-library', 'Testing Library', 'testing'),
  supertest: t('supertest', 'Supertest', 'testing'),
  pytest: t('pytest', 'pytest', 'testing'),
  rspec: t('rspec', 'RSpec', 'testing'),
  'github.com/stretchr/testify': t('testify', 'Testify', 'testing'),
  // Build tooling
  typescript: t('typescript', 'TypeScript', 'build'),
  vite: t('vite', 'Vite', 'build'),
  webpack: t('webpack', 'webpack', 'build'),
  esbuild: t('esbuild', 'esbuild', 'build'),
  tsup: t('tsup', 'tsup', 'build'),
  turbo: t('turborepo', 'Turborepo', 'build'),
  eslint: t('eslint', 'ESLint', 'build'),
  prettier: t('prettier', 'Prettier', 'build'),
  // Observability
  pino: t('pino', 'pino', 'observability'),
  winston: t('winston', 'winston', 'observability'),
  '@sentry/node': t('sentry', 'Sentry', 'observability'),
  '@sentry/nextjs': t('sentry', 'Sentry', 'observability'),
  '@opentelemetry/api': t('opentelemetry', 'OpenTelemetry', 'observability'),
  // AI
  '@anthropic-ai/sdk': t('anthropic', 'Claude API', 'ai'),
  anthropic: t('anthropic', 'Claude API', 'ai'),
  openai: t('openai', 'OpenAI API', 'ai'),
  ai: t('vercel-ai', 'Vercel AI SDK', 'ai'),
  langchain: t('langchain', 'LangChain', 'ai'),
  // Realtime
  'socket.io': t('socketio', 'Socket.IO', 'backend'),
  ws: t('websockets', 'WebSockets', 'backend'),
}; // prettier-ignore

/** Files whose presence identifies a technology. */
const FILES: { test: (path: string) => boolean; entry: CatalogEntry }[] = [
  {
    test: (p) => /(^|\/)Dockerfile(\.[^/]*)?$/.test(p),
    entry: t('docker', 'Docker', 'infrastructure'),
  },
  {
    test: (p) => /(^|\/)(docker-)?compose(\.[^/]*)?\.ya?ml$/.test(p),
    entry: t('docker-compose', 'Docker Compose', 'infrastructure'),
  },
  {
    test: (p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p),
    entry: t('github-actions', 'GitHub Actions', 'ci'),
  },
  { test: (p) => p === '.gitlab-ci.yml', entry: t('gitlab-ci', 'GitLab CI', 'ci') },
  { test: (p) => /\.tf$/.test(p), entry: t('terraform', 'Terraform', 'infrastructure') },
  {
    test: (p) => /(^|\/)k8s\/|(^|\/)(deployment|service)\.ya?ml$/.test(p),
    entry: t('kubernetes', 'Kubernetes', 'infrastructure'),
  },
  { test: (p) => /(^|\/)schema\.prisma$/.test(p), entry: t('prisma', 'Prisma', 'orm') },
  {
    test: (p) => /(^|\/)drizzle\.config\.[cm]?[jt]s$/.test(p),
    entry: t('drizzle', 'Drizzle ORM', 'orm'),
  },
  { test: (p) => p === 'pnpm-workspace.yaml', entry: t('pnpm-workspaces', 'pnpm workspaces', 'build') },
  { test: (p) => p === 'turbo.json', entry: t('turborepo', 'Turborepo', 'build') },
  { test: (p) => p === 'vercel.json', entry: t('vercel', 'Vercel', 'infrastructure') },
  { test: (p) => p === 'fly.toml', entry: t('fly', 'Fly.io', 'infrastructure') },
  { test: (p) => /(^|\/)manage\.py$/.test(p), entry: t('django', 'Django', 'backend') },
]; // prettier-ignore

const MAX_EVIDENCE = 5;

/** Maps manifests, notable files and language statistics to a sorted technology list. */
export function detectTechnologies(
  manifests: readonly Manifest[],
  files: readonly InventoryFile[],
  languages: readonly LanguageStat[],
): Technology[] {
  const found = new Map<string, Technology>();
  const add = (entry: CatalogEntry, evidence: Evidence, version: string | null, conf: number) => {
    const existing = found.get(entry.key);
    if (!existing) {
      found.set(entry.key, { ...entry, version, confidence: conf, evidence: [evidence] });
      return;
    }
    existing.confidence = Math.max(existing.confidence, conf);
    existing.version ??= version;
    if (existing.evidence.length < MAX_EVIDENCE) existing.evidence.push(evidence);
  };

  for (const manifest of manifests) {
    for (const dep of manifest.dependencies) {
      const entry = DEPENDENCIES[dep.name];
      if (!entry) continue;
      const evidence = { path: manifest.path, startLine: dep.line, endLine: dep.line };
      add(entry, evidence, dep.version, dep.scope === 'runtime' ? 0.9 : 0.8);
    }
  }
  for (const file of files) {
    if (file.skipReason === 'vendored') continue;
    for (const { test, entry } of FILES)
      if (test(file.path)) add(entry, { path: file.path, startLine: 1, endLine: 1 }, null, 0.9);
  }
  // Languages with a meaningful share of source code count as technologies too.
  const total = languages.reduce((sum, l) => sum + l.lines, 0);
  for (const lang of languages) {
    if (total === 0 || lang.lines / total < 0.05) continue;
    const key = `lang:${lang.language.toLowerCase()}`;
    const sample = files.find((f) => f.language === lang.language && !f.skipReason);
    if (!sample) continue;
    found.set(key, {
      key,
      name: lang.language,
      category: 'language',
      version: null,
      confidence: Math.round(Math.min(1, 0.5 + lang.lines / total) * 100) / 100,
      evidence: [{ path: sample.path, startLine: 1, endLine: 1 }],
    });
  }
  return [...found.values()].sort((a, b) =>
    a.category === b.category ? a.key.localeCompare(b.key) : a.category.localeCompare(b.category),
  );
}
