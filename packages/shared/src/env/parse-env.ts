import { z } from 'zod';

export const nodeEnvSchema = z.enum(['development', 'test', 'production']).default('development');

export const logLevelSchema = z
  .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
  .default('info');

export type NodeEnv = z.infer<typeof nodeEnvSchema>;
export type LogLevel = z.infer<typeof logLevelSchema>;

export class EnvValidationError extends Error {
  override readonly name = 'EnvValidationError';
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid environment configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.issues = issues;
  }
}

type EnvSource = Record<string, string | undefined>;

/**
 * Validates environment variables against a Zod schema and fails fast with a readable message.
 * Empty strings are treated as unset so `FOO=` in .env falls back to schema defaults.
 */
export function parseEnv<S extends z.ZodType>(
  schema: S,
  source: EnvSource = process.env,
): z.output<S> {
  const normalized: EnvSource = {};
  for (const [key, value] of Object.entries(source)) {
    normalized[key] = value === '' ? undefined : value;
  }

  const result = schema.safeParse(normalized);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  return result.data;
}
