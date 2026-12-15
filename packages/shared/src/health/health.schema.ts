import { z } from 'zod';

export const healthCheckResultSchema = z.object({
  status: z.enum(['up', 'down']),
  latencyMs: z.number().nonnegative(),
  error: z.string().optional(),
});

/** GET /api/v1/health — process is alive; no dependency checks. */
export const livenessSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
  version: z.string(),
  uptimeSeconds: z.number().nonnegative(),
  timestamp: z.iso.datetime(),
});

/** GET /api/v1/health/ready — dependencies (database, redis, ...) are reachable. */
export const readinessSchema = z.object({
  status: z.enum(['ok', 'unavailable']),
  checks: z.record(z.string(), healthCheckResultSchema),
  timestamp: z.iso.datetime(),
});

export type HealthCheckResult = z.infer<typeof healthCheckResultSchema>;
export type Liveness = z.infer<typeof livenessSchema>;
export type Readiness = z.infer<typeof readinessSchema>;
