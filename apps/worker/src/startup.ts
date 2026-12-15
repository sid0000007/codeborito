import type { Logger } from '@app/shared/node';

export type DependencyCheck = () => Promise<void>;

export interface WaitForDependenciesOptions {
  attempts: number;
  delayMs: number;
  /** Per-check timeout so a hanging connection counts as a failed attempt. */
  timeoutMs: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function withTimeout(promise: Promise<void>, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Blocks startup until every dependency responds, retrying with a fixed delay.
 * Throws with the names of the dependencies that never became available.
 */
export async function waitForDependencies(
  checks: Record<string, DependencyCheck>,
  logger: Logger,
  { attempts, delayMs, timeoutMs, sleep = defaultSleep }: WaitForDependenciesOptions,
): Promise<void> {
  let pending = Object.keys(checks);

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const results = await Promise.all(
      pending.map(async (name) => {
        try {
          await withTimeout(checks[name]!(), timeoutMs);
          return { name, error: null };
        } catch (error) {
          return { name, error: error instanceof Error ? error.message : String(error) };
        }
      }),
    );

    pending = results.filter((r) => r.error !== null).map((r) => r.name);
    if (pending.length === 0) return;

    logger.warn(
      { attempt, attempts, unavailable: results.filter((r) => r.error) },
      'waiting for dependencies',
    );
    if (attempt < attempts) await sleep(delayMs);
  }

  throw new Error(`dependencies unavailable after ${attempts} attempts: ${pending.join(', ')}`);
}
