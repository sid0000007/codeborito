import { healthRoutes } from '../modules/health/health.routes';
import type { HealthChecks } from '../modules/health/health.service';
import type { AppInstance } from '../types';

export const API_PREFIX = '/api/v1';

export interface RouteDependencies {
  service: string;
  version: string;
  healthChecks: HealthChecks;
  healthCheckTimeoutMs?: number;
}

/**
 * Mounts every module under /api/v1. New modules (auth, repositories, lessons, tutor, jobs, ...)
 * are registered here, each as an encapsulated Fastify plugin with its own prefix.
 */
export async function registerRoutes(app: AppInstance, deps: RouteDependencies): Promise<void> {
  await app.register(
    async (v1) => {
      await v1.register(healthRoutes, {
        prefix: '/health',
        service: deps.service,
        version: deps.version,
        checks: deps.healthChecks,
        ...(deps.healthCheckTimeoutMs === undefined
          ? {}
          : { timeoutMs: deps.healthCheckTimeoutMs }),
      });
    },
    { prefix: API_PREFIX },
  );
}
