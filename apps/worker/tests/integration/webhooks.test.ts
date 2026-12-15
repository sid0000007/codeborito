import { randomUUID } from 'node:crypto';
import { createDatabase, webhookEvents } from '@app/db';
import { loadWorkspaceEnv } from '@app/shared/node';
import { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { publishPending } from '../../src/webhooks';

it('publishes a durable delivery once even when dispatch resumes after Redis already accepted it', async () => {
  loadWorkspaceEnv();
  if (!process.env.REDIS_URL || !process.env.DATABASE_URL)
    throw new Error('Missing integration services');
  const conn = createDatabase(process.env.DATABASE_URL),
    id = randomUUID();
  const queue = new Queue(`test-github-${id}`, { connection: { url: process.env.REDIS_URL } });
  try {
    await conn.db.transaction(async (db) => {
      // Shadow the real inbox for this connection; never publish other developers' deliveries.
      await db.execute(
        sql`create temporary table github_webhook_events (like public.github_webhook_events including all) on commit drop`,
      );
      await db
        .insert(webhookEvents)
        .values({
          deliveryId: id,
          event: 'push',
          installationId: 42,
          state: 'pending',
          payload: {},
        });
      await publishPending(db, queue);
      await db.update(webhookEvents).set({ state: 'pending' });
      await publishPending(db, queue);
      expect(await queue.getWaitingCount()).toBe(1);
      expect((await queue.getJob(id))?.data).toEqual({ deliveryId: id });
      expect((await db.select().from(webhookEvents))[0]?.state).toBe('queued');
    });
  } finally {
    await queue.obliterate();
    await queue.close();
    await conn.close();
  }
});
