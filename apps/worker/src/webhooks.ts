import { webhookEvents, type Database } from '@app/db';
import { asc, eq } from 'drizzle-orm';
import type { Logger } from '@app/shared/node';
import { Queue } from 'bullmq';

export async function publishPending(db: Database, queue: Pick<Queue, 'add'>) {
  const pending = await db
    .select({ deliveryId: webhookEvents.deliveryId })
    .from(webhookEvents)
    .where(eq(webhookEvents.state, 'pending'))
    .orderBy(asc(webhookEvents.createdAt))
    .limit(50);
  for (const { deliveryId } of pending) {
    // Keep jobs by delivery ID: replay after a crash between these writes must not enqueue twice.
    await queue.add(
      'github.delivery',
      { deliveryId },
      { jobId: deliveryId, removeOnComplete: false, removeOnFail: false },
    );
    await db
      .update(webhookEvents)
      .set({ state: 'queued' })
      .where(eq(webhookEvents.deliveryId, deliveryId));
  }
}

export function startPublisher(db: Database, url: string, logger: Logger) {
  const queue = new Queue('github-events', {
    connection: { url, maxRetriesPerRequest: 1, enableOfflineQueue: false },
  });
  queue.on('error', (err) => logger.error({ err }, 'GitHub queue connection failed'));
  let stopped = false,
    timer: NodeJS.Timeout,
    current: Promise<void>;
  function tick() {
    current = publishPending(db, queue)
      .catch((err) =>
        logger.error({ err }, 'Webhook dispatch failed; pending deliveries will be retried'),
      )
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, 1000);
      });
  }
  tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await queue.close();
    await current;
  };
}
