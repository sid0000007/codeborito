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
import { registerRoutes } from './routes';
import type { AppInstance } from './types';
import { githubRoutes, type GitHubModule } from './modules/github/routes';

export const SERVICE_NAME = 'api';

export interface AppDependencies {
  github?: GitHubModule;
  logger: Logger;
  version: string;
  healthChecks: HealthChecks;
  healthCheckTimeoutMs?: number;
}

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
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  registerErrorHandling(app);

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
  await app.register(githubRoutes, { prefix: '/api/v1', integration: deps.github });

  return app;
}

export type App = AppInstance;
