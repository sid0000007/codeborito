import { randomUUID } from 'node:crypto';
import { createDatabase, jobRuns, type Database } from '@app/db';
import { createLogger, loadWorkspaceEnv } from '@app/shared/node';
import { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { dispatchPending } from '../../src/jobs/runtime';

const logger = createLogger({ service: 'dispatcher-test', level: 'silent', pretty: false });

it('publishes each pending job run to BullMQ exactly once, keyed by its id', async () => {
  loadWorkspaceEnv();
  if (!process.env.REDIS_URL || !process.env.DATABASE_URL)
    throw new Error('Missing integration services');
  const conn = createDatabase(process.env.DATABASE_URL);
  const queue = new Queue(`test-repo-sync-${randomUUID()}`, {
    connection: { url: process.env.REDIS_URL },
  });
  const rollback = new Error('rollback');
  try {
    await expect(
      conn.db.transaction(async (tx) => {
        // Shadow the real outbox so other developers' pending jobs are never touched.
        await tx.execute(
          sql`create temporary table job_runs (like public.job_runs including all) on commit drop`,
        );
        const [run] = await tx
          .insert(jobRuns)
          .values({ kind: 'repo.sync', projectId: randomUUID(), dedupeKey: 'test' })
          .returning();
        const published: string[] = [];
        const events = { publish: async (_c: string, m: string) => published.push(m) };
        const db = tx as unknown as Database;
        expect(await dispatchPending(db, { 'repo-sync': queue }, events, logger)).toBe(1);
        // Crash between add() and the status update: the row is pending again.
        await tx.update(jobRuns).set({ status: 'pending' });
        await dispatchPending(db, { 'repo-sync': queue }, events, logger);
        expect(await queue.getWaitingCount()).toBe(1);
        expect((await queue.getJob(run!.id))?.data).toEqual({ jobRunId: run!.id });
        expect((await tx.select().from(jobRuns))[0]?.status).toBe('queued');
        expect(JSON.parse(published[0]!).job.status).toBe('queued');
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  } finally {
    await queue.obliterate();
    await queue.close();
    await conn.close();
  }
});
