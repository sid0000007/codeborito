import { randomUUID } from 'node:crypto';
import type { Logger } from '@app/shared/node';
import Fastify, { type FastifyBaseLogger, LogController } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { HealthChecks } from './modules/health/health.service';
import { registerErrorHandling } from './plugins/error-handler';
import { type RateLimitOptions, registerRateLimit } from './plugins/rate-limit';
import { registerSecurityHeaders } from './plugins/security-headers';
import { registerRoutes } from './routes';
import type { AppInstance } from './types';
import type { TrustProxy } from './config/env';
import cookie from '@fastify/cookie';
import type { Database } from '@app/db';
import type { JobEventHub } from './infrastructure/job-events';
import { githubRoutes, type GitHubModule } from './modules/github/routes';
import { devLoginRoutes } from './modules/auth/dev-login';
import { jobsRoutes } from './modules/jobs/jobs.routes';
import { lessonRoutes } from './modules/lessons/lessons.routes';
import { mediaRoutes } from './modules/media/media.routes';
import { type LocalInfo, type LocalLogin, localLoginRoutes } from './modules/auth/local-login';
import type { MediaStorage } from '@app/video/storage';
import { type TutorModule, tutorRoutes } from './modules/tutor/tutor.routes';
import { repositoryRoutes } from './modules/repositories/repositories.routes';

export const SERVICE_NAME = 'api';

/** Learning-platform modules that need the database (jobs, repositories, analysis). */
export interface LearningModule {
  db: Database;
  events: JobEventHub;
  webOrigin: string;
  /** Enables the local demo sign-in (development only). */
  devLogin?: boolean;
  /** The tutor's LLM; absent when no key is configured. */
  tutor?: TutorModule;
  /** The local CLI's one-time sign-in links (no GitHub). */
  localLogin?: { login: LocalLogin; info: () => LocalInfo };
  /** Lesson media storage; videoEnabled when the worker has text-to-speech. */
  media?: { storage: MediaStorage; videoEnabled: boolean };
}

export interface AppDependencies {
  github?: GitHubModule;
  learning?: LearningModule;
  logger: Logger;
  version: string;
  healthChecks: HealthChecks;
  healthCheckTimeoutMs?: number;
  /** Redis-backed request limits; omitted means no rate limiting (unit tests). */
  rateLimit?: RateLimitOptions;
  /** Default request body limit in bytes (routes may set their own, e.g. webhooks). */
  bodyLimit?: number;
  /** Which proxies' x-forwarded-for to trust for the client IP (Fastify `trustProxy`). */
  trustProxy?: TrustProxy;
  /** Adds strict-transport-security (production). */
  hsts?: boolean;
}

/** 256 KiB: every JSON body the API accepts is far smaller. */
export const DEFAULT_BODY_LIMIT = 256 * 1024;

/**
 * Builds a fully configured Fastify instance without listening. Infrastructure is injected,
 * so tests can call this with fakes and use `app.inject()`.
 */
export async function buildApp(deps: AppDependencies): Promise<AppInstance> {
  const app = Fastify({
    // Widen to the interface Fastify's helper types are written against.
    loggerInstance: deps.logger as FastifyBaseLogger,
    requestIdHeader: 'x-request-id',
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    genReqId: () => randomUUID(),
    bodyLimit: deps.bodyLimit ?? DEFAULT_BODY_LIMIT,
    trustProxy: deps.trustProxy ?? false,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  registerErrorHandling(app);
  // Root-level onRequest hooks, added before any route so they cover every route and 404s.
  registerSecurityHeaders(app, { hsts: Boolean(deps.hsts) });
  if (deps.rateLimit) registerRateLimit(app, deps.rateLimit);

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  await registerRoutes(app, {
    service: SERVICE_NAME,
    version: deps.version,
    healthChecks: deps.healthChecks,
    ...(deps.healthCheckTimeoutMs === undefined
      ? {}
      : { healthCheckTimeoutMs: deps.healthCheckTimeoutMs }),
  });
  await app.register(cookie);
  await app.register(githubRoutes, { prefix: '/api/v1', integration: deps.github });
  if (deps.learning) {
    const { db, events, webOrigin } = deps.learning;
    await app.register(jobsRoutes, { prefix: '/api/v1', db, events, webOrigin });
    await app.register(repositoryRoutes, { prefix: '/api/v1', db, webOrigin });
    await app.register(lessonRoutes, {
      prefix: '/api/v1',
      db,
      webOrigin,
      videoEnabled: Boolean(deps.learning.media?.videoEnabled),
    });
    if (deps.learning.media)
      await app.register(mediaRoutes, {
        prefix: '/api/v1',
        db,
        storage: deps.learning.media.storage,
      });
    await app.register(tutorRoutes, {
      prefix: '/api/v1',
      db,
      webOrigin,
      tutor: deps.learning.tutor,
    });
    if (deps.learning.localLogin)
      await app.register(localLoginRoutes, {
        prefix: '/api/v1',
        db,
        webOrigin,
        ...deps.learning.localLogin,
      });
    if (deps.learning.devLogin)
      await app.register(devLoginRoutes, { prefix: '/api/v1', db, webOrigin });
  }

  return app;
}

export type App = AppInstance;
