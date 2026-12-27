import { type LogLevel, logLevelSchema, type NodeEnv, nodeEnvSchema, parseEnv } from '@app/shared';
import { findWorkspaceRoot } from '@app/shared/node';
import { readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { type MediaConfig, mediaConfigFrom, mediaEnvShape } from '@app/video/config';
import { z } from 'zod';

const workerEnvSchema = z
  .object({
    NODE_ENV: nodeEnvSchema,
    LOG_LEVEL: logLevelSchema,
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgres:// URL' }),
    REDIS_URL: z.url({ protocol: /^rediss?$/, error: 'must be a redis:// URL' }),
    /** Clones and generated media. Relative paths resolve from the repository root. */
    STORAGE_DIR: z.string().default('storage'),
    GITHUB_APP_ID: z.coerce.number().int().positive().optional(),
    /** PEM contents (\n escapes allowed) or use GITHUB_APP_PRIVATE_KEY_PATH. */
    GITHUB_APP_PRIVATE_KEY: z.string().optional(),
    GITHUB_APP_PRIVATE_KEY_PATH: z.string().optional(),
    /** Enables LLM adjudication in phase detection. Without it, detection uses rules only. */
    OPENROUTER_API_KEY: z.string().min(1).optional(),
    OPENROUTER_MODEL: z.string().min(1).default('deepseek/deepseek-v4.1-flash'),
    /** Must return 1536-dimension vectors (the stored embedding size). */
    OPENROUTER_EMBEDDING_MODEL: z.string().min(1).default('openai/text-embedding-3-small'),
    /** Spend cap across all LLM calls in a rolling 24 hours; over it, detection uses rules only. */
    LLM_DAILY_BUDGET_USD: z.coerce.number().nonnegative().default(1),
    /** Rolling 24-hour LLM cap per project (learner), within the global one. */
    LLM_PROJECT_DAILY_BUDGET_USD: z.coerce.number().nonnegative().default(0.5),
    /** Minutes between checks of each monitored repository for new commits; 0 turns polling off. */
    POLL_INTERVAL_MINUTES: z.coerce.number().min(0).max(1440).default(10),
    /** Lectures regenerated automatically per new commit when their code changed (needs an LLM). */
    LECTURE_REFRESH_MAX: z.coerce.number().int().min(0).max(50).default(5),
    ...mediaEnvShape,
  })
  .refine((e) => !(e.GITHUB_APP_PRIVATE_KEY || e.GITHUB_APP_PRIVATE_KEY_PATH) || e.GITHUB_APP_ID, {
    message: 'GITHUB_APP_ID is required when a GitHub App private key is set',
    path: ['GITHUB_APP_ID'],
  });

export interface WorkerConfig {
  env: NodeEnv;
  logLevel: LogLevel;
  logPretty: boolean;
  databaseUrl: string;
  redisUrl: string;
  storageDir: string;
  /** Present when the worker can mint installation tokens (required for private repositories). */
  githubApp: { appId: number; privateKey: string } | null;
  llm: {
    apiKey: string;
    model: string;
    embeddingModel: string;
    dailyBudgetUsd: number;
    projectDailyBudgetUsd: number;
  } | null;
  /** Polling for new commits (0 = off). */
  pollIntervalMs: number;
  lectureRefreshMax: number;
  /** Lesson video storage and narration voice (Phase 9). */
  media: MediaConfig;
}

export function loadWorkerConfig(
  source: Record<string, string | undefined> = process.env,
): WorkerConfig {
  const env = parseEnv(workerEnvSchema, source);
  const root = findWorkspaceRoot() ?? process.cwd();
  const keyPath = env.GITHUB_APP_PRIVATE_KEY_PATH;
  const privateKey =
    env.GITHUB_APP_PRIVATE_KEY ?? (keyPath ? readFileSync(resolve(root, keyPath), 'utf8') : null);
  const storageDir = isAbsolute(env.STORAGE_DIR) ? env.STORAGE_DIR : join(root, env.STORAGE_DIR);
  return {
    env: env.NODE_ENV,
    logLevel: env.LOG_LEVEL,
    logPretty: env.NODE_ENV === 'development',
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    storageDir,
    media: mediaConfigFrom(env, storageDir),
    pollIntervalMs: env.POLL_INTERVAL_MINUTES * 60_000,
    lectureRefreshMax: env.LECTURE_REFRESH_MAX,
    githubApp: privateKey && env.GITHUB_APP_ID ? { appId: env.GITHUB_APP_ID, privateKey } : null,
    llm: env.OPENROUTER_API_KEY
      ? {
          apiKey: env.OPENROUTER_API_KEY,
          model: env.OPENROUTER_MODEL,
          embeddingModel: env.OPENROUTER_EMBEDDING_MODEL,
          dailyBudgetUsd: env.LLM_DAILY_BUDGET_USD,
          projectDailyBudgetUsd: env.LLM_PROJECT_DAILY_BUDGET_USD,
        }
      : null,
  };
}
