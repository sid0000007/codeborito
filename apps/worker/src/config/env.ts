import { type LogLevel, logLevelSchema, type NodeEnv, nodeEnvSchema, parseEnv } from '@app/shared';
import { z } from 'zod';

const workerEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  LOG_LEVEL: logLevelSchema,
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgres:// URL' }),
  REDIS_URL: z.url({ protocol: /^rediss?$/, error: 'must be a redis:// URL' }),
});

export interface WorkerConfig {
  env: NodeEnv;
  logLevel: LogLevel;
  logPretty: boolean;
  databaseUrl: string;
  redisUrl: string;
}

export function loadWorkerConfig(
  source: Record<string, string | undefined> = process.env,
): WorkerConfig {
  const env = parseEnv(workerEnvSchema, source);
  return {
    env: env.NODE_ENV,
    logLevel: env.LOG_LEVEL,
    logPretty: env.NODE_ENV === 'development',
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
  };
}
