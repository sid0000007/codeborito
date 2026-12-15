import { apiSuccessSchema, livenessSchema, readinessSchema } from '@app/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { getLiveness, type HealthChecks, runHealthChecks } from './health.service';

export interface HealthRoutesOptions {
  service: string;
  version: string;
  checks: HealthChecks;
  timeoutMs?: number;
}

const readinessResponse = apiSuccessSchema(readinessSchema);

export const healthRoutes: FastifyPluginAsyncZod<HealthRoutesOptions> = async (app, options) => {
  // The web app polls these endpoints; only log them at warn and above to keep logs readable.
  app.get(
    '/',
    {
      logLevel: 'warn',
      schema: {
        summary: 'Liveness: the API process is running',
        response: { 200: apiSuccessSchema(livenessSchema) },
      },
    },
    async () => ({ data: getLiveness(options.service, options.version) }),
  );

  app.get(
    '/ready',
    {
      logLevel: 'warn',
      schema: {
        summary: 'Readiness: database and Redis are reachable',
        response: { 200: readinessResponse, 503: readinessResponse },
      },
    },
    async (_request, reply) => {
      const readiness = await runHealthChecks(options.checks, options.timeoutMs);
      return reply.status(readiness.status === 'ok' ? 200 : 503).send({ data: readiness });
    },
  );
};
