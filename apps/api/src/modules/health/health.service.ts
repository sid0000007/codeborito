import type { HealthCheckResult, Liveness, Readiness } from '@app/shared';

/** A dependency probe. Resolves when healthy, rejects (or times out) otherwise. */
export type HealthCheck = () => Promise<void>;
export type HealthChecks = Record<string, HealthCheck>;

export const DEFAULT_HEALTH_CHECK_TIMEOUT_MS = 2_000;

export function getLiveness(service: string, version: string, now: Date = new Date()): Liveness {
  return {
    status: 'ok',
    service,
    version,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: now.toISOString(),
  };
}

export async function runHealthChecks(
  checks: HealthChecks,
  timeoutMs: number = DEFAULT_HEALTH_CHECK_TIMEOUT_MS,
): Promise<Readiness> {
  const entries = await Promise.all(
    Object.entries(checks).map(
      async ([name, check]) => [name, await runCheck(check, timeoutMs)] as const,
    ),
  );
  const results = Object.fromEntries(entries);

  return {
    status: entries.every(([, result]) => result.status === 'up') ? 'ok' : 'unavailable',
    checks: results,
    timestamp: new Date().toISOString(),
  };
}

async function runCheck(check: HealthCheck, timeoutMs: number): Promise<HealthCheckResult> {
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  let timer: NodeJS.Timeout | undefined;

  try {
    await Promise.race([
      check(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
    return { status: 'up', latencyMs: elapsed() };
  } catch (error) {
    return {
      status: 'down',
      latencyMs: elapsed(),
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}
