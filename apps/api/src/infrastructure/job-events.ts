import { JOB_EVENTS_CHANNEL, type JobEventMessage } from '@app/db';
import type { Logger } from '@app/shared/node';
import { Redis } from 'ioredis';

export type JobEventListener = (message: JobEventMessage) => void;

export interface JobEventHub {
  /** Receives job events for one project. Returns the unsubscribe function. */
  subscribe(projectId: string, listener: JobEventListener): () => void;
  close(): Promise<void>;
}

/**
 * One Redis subscriber connection per API process, fanned out in memory to SSE clients.
 * Events are hints to refresh; clients re-read state over REST, so a dropped event is harmless.
 */
export function createJobEventHub(url: string, logger: Logger): JobEventHub {
  const listeners = new Map<string, Set<JobEventListener>>();
  const subscriber = new Redis(url, {
    connectionName: 'api-events',
    maxRetriesPerRequest: null,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
  });
  subscriber.on('error', (err) => logger.debug({ err }, 'job event subscriber error'));
  void subscriber
    .subscribe(JOB_EVENTS_CHANNEL)
    .catch((err: unknown) => logger.warn({ err }, 'could not subscribe to job events'));
  subscriber.on('message', (_channel, raw) => {
    let message: JobEventMessage;
    try {
      message = JSON.parse(raw) as JobEventMessage;
    } catch {
      return;
    }
    for (const listener of listeners.get(message.projectId) ?? []) listener(message);
  });
  return {
    subscribe(projectId, listener) {
      const set = listeners.get(projectId) ?? new Set();
      set.add(listener);
      listeners.set(projectId, set);
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(projectId);
      };
    },
    async close() {
      listeners.clear();
      await subscriber.quit().catch(() => subscriber.disconnect());
    },
  };
}
