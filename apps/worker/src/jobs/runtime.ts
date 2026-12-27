import {
  type Database,
  JOB_EVENTS_CHANNEL,
  type JobEventMessage,
  type JobKind,
  type JobRun,
  jobRunDto,
  jobRuns,
} from '@app/db';
import type { Logger } from '@app/shared/node';
import { type Job, type Queue, UnrecoverableError } from 'bullmq';
import { and, asc, eq } from 'drizzle-orm';

export const QUEUE_BY_KIND: Record<JobKind, string> = {
  'repo.sync': 'repo-sync',
  'repo.analyze': 'repo-analyze',
  'repo.detect': 'repo-detect',
  'repo.index': 'repo-index',
  'lecture.generate': 'lecture-generate',
  'diagram.generate': 'diagram-generate',
  'simulation.generate': 'simulation-generate',
  'video.generate': 'video-generate',
};

export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
} as const;

/** Per-kind overrides. Lectures wait (with backoff, about 2.5 minutes) for a running index. */
export const JOB_OPTIONS_BY_KIND: Partial<Record<JobKind, { attempts: number }>> = {
  'lecture.generate': { attempts: 6 },
};

export interface EventPublisher {
  publish(channel: string, message: string): Promise<unknown>;
}

export function publishJobEvent(events: EventPublisher, logger: Logger, row: JobRun): void {
  const message: JobEventMessage = { projectId: row.projectId, job: jobRunDto(row) };
  // Fire-and-forget: progress events are hints and must never block a job (the worker's Redis
  // client queues commands while disconnected). The database row is the source of truth.
  void events
    .publish(JOB_EVENTS_CHANNEL, JSON.stringify(message))
    .catch((err: unknown) => logger.warn({ err }, 'could not publish job event'));
}

/**
 * Publishes pending job runs to their BullMQ queues (Postgres outbox → Redis). BullMQ job IDs
 * are the job run IDs, so publishing twice after a crash creates one job.
 */
export async function dispatchPending(
  db: Database,
  queues: Record<string, Pick<Queue, 'add'>>,
  events: EventPublisher,
  logger: Logger,
): Promise<number> {
  const pending = await db
    .select()
    .from(jobRuns)
    .where(eq(jobRuns.status, 'pending'))
    .orderBy(asc(jobRuns.createdAt))
    .limit(50);
  for (const run of pending) {
    const queue = queues[QUEUE_BY_KIND[run.kind]];
    if (!queue) throw new Error(`no queue for job kind ${run.kind}`);
    await queue.add(
      run.kind,
      { jobRunId: run.id },
      {
        jobId: run.id,
        ...DEFAULT_JOB_OPTIONS,
        ...JOB_OPTIONS_BY_KIND[run.kind],
      },
    );
    const [queued] = await db
      .update(jobRuns)
      .set({ status: 'queued' })
      .where(and(eq(jobRuns.id, run.id), eq(jobRuns.status, 'pending')))
      .returning();
    if (queued) publishJobEvent(events, logger, queued);
  }
  return pending.length;
}

export function startDispatcher(
  db: Database,
  queues: Record<string, Pick<Queue, 'add'>>,
  events: EventPublisher,
  logger: Logger,
  intervalMs = 1_000,
) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let current: Promise<unknown> = Promise.resolve();
  const tick = () => {
    current = dispatchPending(db, queues, events, logger)
      .catch((err: unknown) => logger.error({ err }, 'job dispatch failed; will retry'))
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, intervalMs);
      });
  };
  tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await current;
  };
}

/** Thrown by a processor when there is nothing to do; recorded as `skipped`, not retried. */
export class SkipJob extends Error {
  override readonly name = 'SkipJob';
}

export interface JobContext {
  run: JobRun;
  progress(percent: number, message?: string): Promise<void>;
  logger: Logger;
}

export type JobHandler = (ctx: JobContext) => Promise<Record<string, unknown>>;

export interface ProcessorDeps {
  db: Database;
  events: EventPublisher;
  logger: Logger;
}

const terminal = new Set(['succeeded', 'failed', 'skipped']);
const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 1000);

/**
 * Wraps a handler with the job_runs lifecycle: running → succeeded | skipped | retrying | failed.
 * Every transition is written to Postgres and announced on the job events channel.
 */
export function trackedProcessor({ db, events, logger }: ProcessorDeps, handler: JobHandler) {
  return async (job: Job<{ jobRunId: string }>) => {
    const id = job.data.jobRunId;
    const update = async (values: Partial<typeof jobRuns.$inferInsert>) => {
      const [row] = await db.update(jobRuns).set(values).where(eq(jobRuns.id, id)).returning();
      if (row) publishJobEvent(events, logger, row);
      return row;
    };
    const [existing] = await db.select().from(jobRuns).where(eq(jobRuns.id, id));
    if (!existing || terminal.has(existing.status)) return { duplicate: true };
    const run = await update({
      status: 'running',
      attempts: job.attemptsMade + 1,
      startedAt: existing.startedAt ?? new Date(),
      error: null,
    });
    if (!run) return { duplicate: true };
    const log = logger.child({ jobRunId: id, kind: run.kind, attempt: run.attempts });
    log.info('job started');
    try {
      const result = await handler({
        run,
        logger: log,
        progress: async (percent, message) => {
          await update({ progress: Math.max(0, Math.min(100, Math.round(percent))), message });
          await job.updateProgress(percent);
        },
      });
      await update({ status: 'succeeded', progress: 100, result, finishedAt: new Date() });
      log.info({ result }, 'job succeeded');
      return result;
    } catch (error) {
      if (error instanceof SkipJob) {
        await update({
          status: 'skipped',
          progress: 100,
          message: error.message,
          finishedAt: new Date(),
        });
        log.info({ reason: error.message }, 'job skipped');
        return { skipped: error.message };
      }
      const attempts = job.opts.attempts ?? 1;
      const final = error instanceof UnrecoverableError || job.attemptsMade + 1 >= attempts;
      await update({
        status: final ? 'failed' : 'retrying',
        error: errorText(error),
        ...(final ? { finishedAt: new Date() } : {}),
      });
      log[final ? 'error' : 'warn']({ err: error }, final ? 'job failed' : 'job attempt failed');
      throw error;
    }
  };
}
