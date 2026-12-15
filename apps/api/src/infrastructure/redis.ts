import type { Logger } from '@app/shared/node';
import { Redis } from 'ioredis';

/**
 * Redis client for API use. The offline queue is disabled so commands fail fast while
 * disconnected (readiness reports "down" instead of hanging); reconnection continues
 * in the background.
 */
export function createRedisClient(url: string, logger: Logger): Redis {
  const client = new Redis(url, {
    connectionName: 'api',
    connectTimeout: 3_000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
  });

  // Log state transitions only, not every failed reconnect attempt.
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

/**
 * Pings Redis. If the client is still (re)connecting, waits up to `readyTimeoutMs` for the
 * connection instead of failing instantly (the offline queue is disabled).
 */
export async function pingRedis(client: Redis, readyTimeoutMs = 1_500): Promise<void> {
  if (client.status !== 'ready') await waitForReady(client, readyTimeoutMs);
  const reply = await client.ping();
  if (reply !== 'PONG') throw new Error(`unexpected PING reply: ${reply}`);
}

function waitForReady(client: Redis, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onReady = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      client.off('ready', onReady);
      reject(new Error(`redis not ready (status: ${client.status})`));
    }, timeoutMs);
    client.once('ready', onReady);
  });
}

export async function closeRedis(client: Redis): Promise<void> {
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}
