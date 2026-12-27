import { createDatabase, type DatabaseConnection, pingDatabase } from '@app/db';
import type { Logger } from '@app/shared/node';
import type { Redis } from 'ioredis';
import type { ApiConfig } from './config/env';
import { createJobEventHub, type JobEventHub } from './infrastructure/job-events';
import { closeRedis, createRedisClient, pingRedis } from './infrastructure/redis';
import { type RateLimitStore, redisRateLimitStore } from './infrastructure/rate-limit-store';
import type { HealthChecks } from './modules/health/health.service';

/** Long-lived infrastructure owned by the API process. Created once at startup. */
export interface ApiContainer {
  database: DatabaseConnection;
  redis: Redis;
  jobEvents: JobEventHub;
  /** Shared request counters (same Redis connection; fails fast while disconnected). */
  rateLimitStore: RateLimitStore;
  healthChecks: HealthChecks;
  close: () => Promise<void>;
}

export function createContainer(
  config: Pick<ApiConfig, 'databaseUrl' | 'redisUrl'>,
  logger: Logger,
): ApiContainer {
  const database = createDatabase(config.databaseUrl, { applicationName: 'api' });
  const redis = createRedisClient(config.redisUrl, logger.child({ component: 'redis' }));
  const jobEvents = createJobEventHub(config.redisUrl, logger.child({ component: 'job-events' }));

  return {
    database,
    redis,
    jobEvents,
    rateLimitStore: redisRateLimitStore(redis),
    healthChecks: {
      database: () => pingDatabase(database.db),
      redis: () => pingRedis(redis),
    },
    close: async () => {
      await Promise.allSettled([database.close(), closeRedis(redis), jobEvents.close()]);
    },
  };
}
