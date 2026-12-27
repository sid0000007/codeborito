import {
  EnvValidationError,
  type LogLevel,
  logLevelSchema,
  type NodeEnv,
  nodeEnvSchema,
  parseEnv,
} from '@app/shared';
import { findWorkspaceRoot } from '@app/shared/node';
import { type MediaConfig, mediaConfigFrom, mediaEnvShape } from '@app/video/config';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import packageJson from '../../package.json' with { type: 'json' };
import { defaultRateLimitSettings, type RateLimitSettings } from '../plugins/rate-limit-settings';

const positiveInt = (fallback: number) => z.coerce.number().int().positive().default(fallback);
const r = defaultRateLimitSettings;

const apiEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  LOG_LEVEL: logLevelSchema,
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgres:// URL' }),
  REDIS_URL: z.url({ protocol: /^rediss?$/, error: 'must be a redis:// URL' }),
  WEB_ORIGIN: z.url().default('http://localhost:3000'),
  /** Local demo sign-in without a GitHub App (GET /auth/dev-login). Refused in production. */
  DEV_LOGIN_ENABLED: z.enum(['true', 'false']).default('false'),
  /** The tutor streams answers from the API; it shares the worker's key, models and budget. */
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  OPENROUTER_MODEL: z.string().min(1).default('deepseek/deepseek-v4.1-flash'),
  OPENROUTER_EMBEDDING_MODEL: z.string().min(1).default('openai/text-embedding-3-small'),
  LLM_DAILY_BUDGET_USD: z.coerce.number().nonnegative().default(1),
  LLM_PROJECT_DAILY_BUDGET_USD: z.coerce.number().nonnegative().default(0.5),
  /** Same directory as the worker's: filesystem media is read from STORAGE_DIR/media. */
  STORAGE_DIR: z.string().default('storage'),
  ...mediaEnvShape,
  /**
   * Proxies whose x-forwarded-for is trusted for the client IP (rate limiting): true, false, a
   * hop count, or comma-separated addresses/CIDRs/names (loopback, linklocal, uniquelocal).
   */
  API_TRUST_PROXY: z.string().min(1).default('loopback'),
  /** Default request body limit; routes that need more set their own (webhooks: 25 MB). */
  API_BODY_LIMIT_BYTES: positiveInt(256 * 1024),
  RATE_LIMIT_ENABLED: z.enum(['true', 'false']).default('true'),
  RATE_LIMIT_DEFAULT_PER_MINUTE: positiveInt(r.defaultPerMinute),
  RATE_LIMIT_IP_PER_MINUTE: positiveInt(r.ipPerMinute),
  RATE_LIMIT_TUTOR_PER_MINUTE: positiveInt(r.tutorPerMinute),
  RATE_LIMIT_TUTOR_PER_DAY: positiveInt(r.tutorPerDay),
  RATE_LIMIT_LECTURE_PER_HOUR: positiveInt(r.lecturePerHour),
  RATE_LIMIT_VIDEO_PER_HOUR: positiveInt(r.videoPerHour),
  RATE_LIMIT_SYNC_PER_HOUR: positiveInt(r.syncPerHour),
  RATE_LIMIT_AUTH_PER_MINUTE: positiveInt(r.authPerMinute),
  RATE_LIMIT_WEBHOOK_PER_MINUTE: positiveInt(r.webhookPerMinute),
});

export type TrustProxy = boolean | string[] | ((address: string, hop: number) => boolean);

function parseTrustProxy(value: string): TrustProxy {
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^\d+$/.test(value)) {
    // Trust the nearest N hops (Fastify's types don't accept the number form directly).
    const hops = Number(value);
    return (_address, hop) => hop < hops;
  }
  return value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

export interface ApiConfig {
  env: NodeEnv;
  version: string;
  logLevel: LogLevel;
  logPretty: boolean;
  server: { host: string; port: number };
  databaseUrl: string;
  redisUrl: string;
  webOrigin: string;
  devLogin: boolean;
  llm: {
    apiKey: string;
    model: string;
    embeddingModel: string;
    dailyBudgetUsd: number;
    projectDailyBudgetUsd: number;
  } | null;
  /** Where lesson media is read from, and whether videos can be made (TTS on). */
  media: MediaConfig;
  trustProxy: TrustProxy;
  bodyLimit: number;
  /** null when RATE_LIMIT_ENABLED=false. */
  rateLimit: RateLimitSettings | null;
}

/** Validates the environment and returns a typed, structured configuration. Throws EnvValidationError. */
export function loadApiConfig(source: Record<string, string | undefined> = process.env): ApiConfig {
  const env = parseEnv(apiEnvSchema, source);
  if (env.DEV_LOGIN_ENABLED === 'true' && env.NODE_ENV === 'production')
    throw new EnvValidationError(['DEV_LOGIN_ENABLED: must not be true in production']);
  // Session cookies are Secure in production, so the site must be served over HTTPS.
  if (env.NODE_ENV === 'production' && new URL(env.WEB_ORIGIN).protocol !== 'https:')
    throw new EnvValidationError(['WEB_ORIGIN: must be an https:// URL in production']);
  const root = findWorkspaceRoot() ?? process.cwd();
  const storageDir = isAbsolute(env.STORAGE_DIR) ? env.STORAGE_DIR : join(root, env.STORAGE_DIR);
  return {
    env: env.NODE_ENV,
    version: packageJson.version,
    logLevel: env.LOG_LEVEL,
    logPretty: env.NODE_ENV === 'development',
    server: { host: env.API_HOST, port: env.API_PORT },
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    webOrigin: env.WEB_ORIGIN.replace(/\/$/, ''),
    devLogin: env.DEV_LOGIN_ENABLED === 'true',
    llm: env.OPENROUTER_API_KEY
      ? {
          apiKey: env.OPENROUTER_API_KEY,
          model: env.OPENROUTER_MODEL,
          embeddingModel: env.OPENROUTER_EMBEDDING_MODEL,
          dailyBudgetUsd: env.LLM_DAILY_BUDGET_USD,
          projectDailyBudgetUsd: env.LLM_PROJECT_DAILY_BUDGET_USD,
        }
      : null,
    media: mediaConfigFrom(env, storageDir),
    trustProxy: parseTrustProxy(env.API_TRUST_PROXY),
    bodyLimit: env.API_BODY_LIMIT_BYTES,
    rateLimit:
      env.RATE_LIMIT_ENABLED === 'true'
        ? {
            defaultPerMinute: env.RATE_LIMIT_DEFAULT_PER_MINUTE,
            ipPerMinute: env.RATE_LIMIT_IP_PER_MINUTE,
            tutorPerMinute: env.RATE_LIMIT_TUTOR_PER_MINUTE,
            tutorPerDay: env.RATE_LIMIT_TUTOR_PER_DAY,
            lecturePerHour: env.RATE_LIMIT_LECTURE_PER_HOUR,
            videoPerHour: env.RATE_LIMIT_VIDEO_PER_HOUR,
            syncPerHour: env.RATE_LIMIT_SYNC_PER_HOUR,
            authPerMinute: env.RATE_LIMIT_AUTH_PER_MINUTE,
            webhookPerMinute: env.RATE_LIMIT_WEBHOOK_PER_MINUTE,
          }
        : null,
  };
}
