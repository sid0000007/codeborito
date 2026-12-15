import { createDatabase, pingDatabase } from '@app/db';
import { EnvValidationError } from '@app/shared';
import { createLogger, loadWorkspaceEnv } from '@app/shared/node';
import { loadWorkerConfig, type WorkerConfig } from './config/env';
import { closeRedis, createRedisClient, pingRedis } from './infrastructure/redis';
import { waitForDependencies } from './startup';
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
async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  // Phase 3: close BullMQ workers here first so in-flight jobs finish or are released.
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

// The open Redis connection keeps the process alive until a shutdown signal arrives.
publisher.close = startPublisher(database.db, config.redisUrl, logger);
logger.info('worker ready; publishing accepted GitHub deliveries');
