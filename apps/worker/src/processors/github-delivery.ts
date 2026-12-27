import {
  enqueueJob,
  repositories,
  repositoryConfiguration,
  syncDedupeKey,
  webhookEvents,
  type Database,
} from '@app/db';
import type { Logger } from '@app/shared/node';
import type { Job } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

const pushSchema = z.object({
  ref: z.string(),
  after: z.string(),
  deleted: z.boolean().optional(),
});
const ZERO_SHA = /^0+$/;

/**
 * Consumes accepted GitHub deliveries. A push to a monitored repository's default branch
 * enqueues a sync for every project monitoring it. Pull request and branch events are recorded
 * only; incremental re-analysis of other branches belongs to Phase 10.
 */
export function githubDeliveryProcessor(db: Database, logger: Logger) {
  return async (job: Job<{ deliveryId: string }>) => {
    const { deliveryId } = job.data;
    const [delivery] = await db
      .select()
      .from(webhookEvents)
      .where(eq(webhookEvents.deliveryId, deliveryId));
    if (!delivery || delivery.state === 'handled') return { status: 'duplicate' };

    const enqueued: string[] = [];
    await db.transaction(async (tx) => {
      const push = delivery.event === 'push' ? pushSchema.safeParse(delivery.payload) : null;
      if (
        push?.success &&
        !push.data.deleted &&
        !ZERO_SHA.test(push.data.after) &&
        delivery.githubRepoId &&
        delivery.installationId
      ) {
        const targets = await tx
          .select({
            id: repositories.id,
            projectId: repositories.projectId,
            defaultBranch: repositories.defaultBranch,
          })
          .from(repositories)
          .innerJoin(
            repositoryConfiguration,
            eq(repositoryConfiguration.repositoryId, repositories.id),
          )
          .where(
            and(
              eq(repositories.githubId, delivery.githubRepoId),
              eq(repositories.installationId, delivery.installationId),
              eq(repositoryConfiguration.monitoringEnabled, true),
            ),
          );
        for (const repo of targets) {
          if (push.data.ref !== `refs/heads/${repo.defaultBranch}`) continue;
          const { job: run } = await enqueueJob(tx, {
            kind: 'repo.sync',
            projectId: repo.projectId,
            repositoryId: repo.id,
            dedupeKey: syncDedupeKey(repo.id),
            payload: { reason: 'push', after: push.data.after, deliveryId },
          });
          enqueued.push(run.id);
        }
      }
      await tx
        .update(webhookEvents)
        .set({ state: 'handled', attempts: job.attemptsMade + 1 })
        .where(eq(webhookEvents.deliveryId, deliveryId));
    });
    logger.info(
      { deliveryId, event: delivery.event, syncJobs: enqueued.length },
      'delivery handled',
    );
    return { status: 'handled', syncJobs: enqueued };
  };
}
