import { type LogLevel, logLevelSchema, type NodeEnv, nodeEnvSchema, parseEnv } from '@app/shared';
import { z } from 'zod';
import packageJson from '../../package.json' with { type: 'json' };

const apiEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  LOG_LEVEL: logLevelSchema,
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgres:// URL' }),
  REDIS_URL: z.url({ protocol: /^rediss?$/, error: 'must be a redis:// URL' }),
});

export interface ApiConfig {
  env: NodeEnv;
  version: string;
  logLevel: LogLevel;
  logPretty: boolean;
  server: { host: string; port: number };
  databaseUrl: string;
  redisUrl: string;
}

/** Validates the environment and returns a typed, structured configuration. Throws EnvValidationError. */
export function loadApiConfig(source: Record<string, string | undefined> = process.env): ApiConfig {
  const env = parseEnv(apiEnvSchema, source);
  return {
    env: env.NODE_ENV,
    version: packageJson.version,
    logLevel: env.LOG_LEVEL,
    logPretty: env.NODE_ENV === 'development',
    server: { host: env.API_HOST, port: env.API_PORT },
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
  };
}
