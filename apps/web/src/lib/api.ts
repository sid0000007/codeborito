import { livenessSchema, readinessSchema } from '@app/shared';
import { createApiClient } from './api-client';

/**
 * Browser: same-origin ('' base URL; next.config rewrites /api/v1/* to the API).
 * Server (RSC/route handlers): call the API directly.
 */
function resolveBaseUrl(): string {
  if (typeof window !== 'undefined') return '';
  return (process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000').replace(/\/$/, '');
}

export const apiClient = createApiClient({ baseUrl: resolveBaseUrl() });

export const queryKeys = {
  system: {
    liveness: ['system', 'liveness'] as const,
    readiness: ['system', 'readiness'] as const,
  },
};

export const systemApi = {
  getLiveness: (signal?: AbortSignal) =>
    apiClient.get('/api/v1/health', livenessSchema, signal ? { signal } : {}),
  getReadiness: (signal?: AbortSignal) =>
    apiClient.get('/api/v1/health/ready', readinessSchema, {
      acceptStatuses: [503],
      ...(signal ? { signal } : {}),
    }),
};
