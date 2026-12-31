import { openRouterEmbeddings, openRouterProvider } from '@app/ai-engine';
import { createDatabase, pingDatabase } from '@app/db';
import { EnvValidationError } from '@app/shared';
import { createLogger, loadWorkspaceEnv } from '@app/shared/node';
import { loadWorkerConfig, type WorkerConfig } from './config/env';
import { closeRedis, createRedisClient, pingRedis } from './infrastructure/redis';
import { waitForDependencies } from './startup';
import { Queue, Worker } from 'bullmq';
import { QUEUE_BY_KIND, startDispatcher, trackedProcessor } from './jobs/runtime';
import { githubDeliveryProcessor } from './processors/github-delivery';
import { seedCatalog } from './processors/catalog';
import { startPoller } from './jobs/poller';
import { createJobHandlers, type JobSpec } from './handlers';
import { mediaStorageFrom } from '@app/video/storage';
import { kokoroTts } from '@app/video/tts';
import { startPublisher } from './webhooks';

loadWorkspaceEnv();

let config: WorkerConfig;
try {
  config = loadWorkerConfig();
} catch (error) {
  if (error instanceof EnvValidationError) {
    process.stderr.write(`${error.message}\nSee .env.example at the repository root.\n`);
    process.exit(1);
  }
  throw error;
}

const logger = createLogger({
  service: 'worker',
  level: config.logLevel,
  pretty: config.logPretty,
});
const database = createDatabase(config.databaseUrl, {
  applicationName: 'worker',
  maxConnections: 5,
});
const redis = createRedisClient(config.redisUrl, logger.child({ component: 'redis' }));

let shuttingDown = false;
const publisher: { close?: () => Promise<void> } = {};
const running: { close?: () => Promise<void> } = {};
async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  // Close BullMQ workers first so in-flight jobs finish or are released to another worker.
  await running.close?.();
  await publisher.close?.();
  await Promise.allSettled([database.close(), closeRedis(redis)]);
  process.exit(exitCode);
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'unhandled promise rejection');
  void shutdown('unhandledRejection', 1);
});

try {
  await waitForDependencies(
    { database: () => pingDatabase(database.db), redis: () => pingRedis(redis) },
    logger,
    { attempts: 10, delayMs: 2_000, timeoutMs: 3_000 },
  );
} catch (error) {
  logger.fatal(
    { err: error },
    'worker cannot start; is local infrastructure running? (pnpm infra:up)',
  );
  await shutdown('startup-failure', 1);
}

await seedCatalog(database.db);

// The open Redis connections keep the process alive until a shutdown signal arrives.
publisher.close = startPublisher(database.db, config.redisUrl, logger);

const connection = { url: config.redisUrl, maxRetriesPerRequest: null };
const deps = { db: database.db, events: redis, logger };
const access = { db: database.db, storageDir: config.storageDir, githubApp: config.githubApp };
const llm = config.llm
  ? openRouterProvider({ apiKey: config.llm.apiKey, model: config.llm.model })
  : null;
const embedder = config.llm
  ? openRouterEmbeddings({ apiKey: config.llm.apiKey, model: config.llm.embeddingModel })
  : null;
const llmDailyBudgetUsd = config.llm?.dailyBudgetUsd ?? 0;
const llmProjectDailyBudgetUsd = config.llm?.projectDailyBudgetUsd ?? 0;
const queues = Object.fromEntries(
  Object.values(QUEUE_BY_KIND).map((name) => [name, new Queue(name, { connection })]),
);
const handlers = createJobHandlers({
  ...access,
  llm,
  embedder,
  llmDailyBudgetUsd,
  llmProjectDailyBudgetUsd,
  lectureRefreshMax: config.lectureRefreshMax,
  media: {
    storage: mediaStorageFrom(config.media.storage),
    tts: config.media.tts ? kokoroTts({ voice: config.media.tts.voice }) : null,
  },
});
const workers = [
  new Worker('github-events', githubDeliveryProcessor(database.db, logger), {
    connection,
    concurrency: 4,
  }),
  ...(Object.entries(handlers) as [keyof typeof handlers, JobSpec][]).map(
    ([kind, spec]) =>
      new Worker(QUEUE_BY_KIND[kind], trackedProcessor(deps, spec.handler), {
        connection,
        concurrency: spec.concurrency,
        ...(spec.lockDurationMs && { lockDuration: spec.lockDurationMs }),
      }),
  ),
];
for (const worker of workers)
  worker.on('error', (err) => logger.error({ err, queue: worker.name }, 'queue worker error'));
const stopDispatcher = startDispatcher(database.db, queues, redis, logger);
// One worker polls per round: the lock expires just before the next round.
const stopPoller = config.pollIntervalMs
  ? startPoller(
      { ...access, logger: logger.child({ component: 'poller' }) },
      {
        intervalMs: config.pollIntervalMs,
        tickMs: 60_000,
        acquire: async () => (await redis.set('poller:lock', '1', 'PX', 55_000, 'NX')) === 'OK',
      },
    )
  : async () => {};
running.close = async () => {
  await stopDispatcher();
  await stopPoller();
  await Promise.allSettled(workers.map((w) => w.close()));
  await Promise.allSettled(Object.values(queues).map((q) => q.close()));
};
logger.info(
  {
    storageDir: config.storageDir,
    privateRepositories: Boolean(config.githubApp),
    llm: config.llm ? `openrouter:${config.llm.model}` : 'off (rules only, no lectures)',
    polling: config.pollIntervalMs ? `every ${config.pollIntervalMs / 60_000} min` : 'off',
    media: `${config.media.storage.kind}${config.media.storage.kind === 's3' ? `:${config.media.storage.s3.bucket}` : ''}`,
    tts: config.media.tts ? `kokoro:${config.media.tts.voice}` : 'off (no videos)',
    embeddings: config.llm
      ? `openrouter:${config.llm.embeddingModel}`
      : 'off (full-text search only)',
  },
  'worker ready: GitHub deliveries, sync, analysis, phase detection, indexing, lectures, diagrams, simulations and videos',
);
