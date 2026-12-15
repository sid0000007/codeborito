import { createDatabase, type DatabaseConnection, pingDatabase } from '@app/db';
import type { Logger } from '@app/shared/node';
import type { Redis } from 'ioredis';
import type { ApiConfig } from './config/env';
import { closeRedis, createRedisClient, pingRedis } from './infrastructure/redis';
import type { HealthChecks } from './modules/health/health.service';

/** Long-lived infrastructure owned by the API process. Created once at startup. */
export interface ApiContainer {
  database: DatabaseConnection;
  redis: Redis;
  healthChecks: HealthChecks;
  close: () => Promise<void>;
}

export function createContainer(
  config: Pick<ApiConfig, 'databaseUrl' | 'redisUrl'>,
  logger: Logger,
): ApiContainer {
  const database = createDatabase(config.databaseUrl, { applicationName: 'api' });
  const redis = createRedisClient(config.redisUrl, logger.child({ component: 'redis' }));

  return {
    database,
    redis,
    healthChecks: {
      database: () => pingDatabase(database.db),
      redis: () => pingRedis(redis),
    },
    close: async () => {
      await Promise.allSettled([database.close(), closeRedis(redis)]);
    },
  };
}
