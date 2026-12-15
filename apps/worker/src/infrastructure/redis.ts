import type { Logger } from '@app/shared/node';
import { Redis } from 'ioredis';

/**
 * Worker Redis connection. `maxRetriesPerRequest: null` is what BullMQ requires for
 * blocking worker connections (Phase 3), so the setting is fixed here from the start.
 */
export function createRedisClient(url: string, logger: Logger): Redis {
  const client = new Redis(url, {
    connectionName: 'worker',
    connectTimeout: 3_000,
    maxRetriesPerRequest: null,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
  });

  let healthy = true;
  client.on('ready', () => {
    if (!healthy) logger.info('redis connection restored');
    healthy = true;
  });
  client.on('error', (error) => {
    if (healthy) logger.warn({ err: error }, 'redis connection error; retrying in background');
    healthy = false;
  });

  return client;
}

export async function pingRedis(client: Redis): Promise<void> {
  const reply = await client.ping();
  if (reply !== 'PONG') throw new Error(`unexpected PING reply: ${reply}`);
}

export async function closeRedis(client: Redis): Promise<void> {
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}
