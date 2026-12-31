import {
  type Database,
  JOB_EVENTS_CHANNEL,
  type JobEventMessage,
  type JobKind,
  jobRuns,
} from '@app/db';
import type { Logger } from '@app/shared/node';
import type { Job } from 'bullmq';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { JobSpec } from '../handlers';
import {
  DEFAULT_JOB_OPTIONS,
  type EventPublisher,
  JOB_OPTIONS_BY_KIND,
  publishJobEvent,
  trackedProcessor,
} from '../jobs/runtime';

/** Job events in memory: the local CLI's replacement for Redis Pub/Sub. */
export function createMemoryJobEvents() {
  const listeners = new Map<string, Set<(m: JobEventMessage) => void>>();
  return {
    async publish(channel: string, raw: string) {
      if (channel !== JOB_EVENTS_CHANNEL) return 0;
      const message = JSON.parse(raw) as JobEventMessage;
      for (const listener of listeners.get(message.projectId) ?? []) listener(message);
      return 1;
    },
    subscribe(projectId: string, listener: (m: JobEventMessage) => void) {
      const set = listeners.get(projectId) ?? new Set();
      set.add(listener);
      listeners.set(projectId, set);
      return () => {
        set.delete(listener);
        if (!set.size) listeners.delete(projectId);
      };
    },
    async close() {
      listeners.clear();
    },
  };
}

export interface LocalRunnerOptions {
  db: Database;
  handlers: Record<JobKind, JobSpec>;
  events: EventPublisher;
  logger: Logger;
  /** How often to look for new jobs. */
  pollMs?: number;
  /** First retry delay; doubles per attempt (BullMQ uses 5 s). */
  backoffMs?: number;
}

/**
 * Runs job runs inside this process: the local CLI's replacement for BullMQ workers. Same outbox
 * (`job_runs`), same lifecycle wrapper and handlers, same attempts and per-kind concurrency;
 * retries wait with exponential backoff in memory. Jobs interrupted by a previous exit are
 * started again.
 */
export async function startLocalRunner({
  db,
  handlers,
  events,
  logger,
  pollMs = 500,
  backoffMs = DEFAULT_JOB_OPTIONS.backoff.delay,
}: LocalRunnerOptions) {
  // Only this process uses the local database: anything not finished was interrupted.
  await db
    .update(jobRuns)
    .set({ status: 'pending' })
    .where(inArray(jobRuns.status, ['queued', 'running', 'retrying']));

  const active = new Map<JobKind, number>();
  const inFlight = new Set<Promise<unknown>>();
  const timers = new Set<NodeJS.Timeout>();
  let stopped = false;

  const attempt = (id: string, kind: JobKind, attemptsMade: number) => {
    const spec = handlers[kind];
    const attempts = JOB_OPTIONS_BY_KIND[kind]?.attempts ?? DEFAULT_JOB_OPTIONS.attempts;
    const job = {
      data: { jobRunId: id },
      attemptsMade,
      opts: { attempts },
      updateProgress: async () => {},
    } as unknown as Job<{ jobRunId: string }>;
    active.set(kind, (active.get(kind) ?? 0) + 1);
    const run = trackedProcessor(
      { db, events, logger },
      spec.handler,
    )(job)
      .catch(async () => {
        const [row] = await db
          .select({ status: jobRuns.status })
          .from(jobRuns)
          .where(eq(jobRuns.id, id));
        if (row?.status !== 'retrying' || stopped) return;
        const timer = setTimeout(
          () => {
            timers.delete(timer);
            if (!stopped) attempt(id, kind, attemptsMade + 1);
          },
          backoffMs * 2 ** attemptsMade,
        );
        timers.add(timer);
      })
      .finally(() => {
        active.set(kind, (active.get(kind) ?? 1) - 1);
        inFlight.delete(run);
      });
    inFlight.add(run);
  };

  const tick = async () => {
    const pending = await db
      .select()
      .from(jobRuns)
      .where(eq(jobRuns.status, 'pending'))
      .orderBy(asc(jobRuns.createdAt))
      .limit(50);
    for (const run of pending) {
      if ((active.get(run.kind) ?? 0) >= handlers[run.kind].concurrency) continue;
      const [queued] = await db
        .update(jobRuns)
        .set({ status: 'queued' })
        .where(and(eq(jobRuns.id, run.id), eq(jobRuns.status, 'pending')))
        .returning();
      if (!queued) continue;
      publishJobEvent(events, logger, queued);
      attempt(queued.id, queued.kind, 0);
    }
  };

  let loop: NodeJS.Timeout | undefined;
  let current: Promise<void> = Promise.resolve();
  const schedule = () => {
    current = tick()
      .catch((err: unknown) => logger.error({ err }, 'local job runner tick failed'))
      .finally(() => {
        if (!stopped) loop = setTimeout(schedule, pollMs);
      });
  };
  schedule();

  return {
    /** Resolves when no job is running (tests). */
    async idle() {
      while (inFlight.size || timers.size)
        await Promise.race([...inFlight, new Promise((r) => setTimeout(r, 50))]);
    },
    async stop() {
      stopped = true;
      clearTimeout(loop);
      for (const t of timers) clearTimeout(t);
      await current;
      await Promise.allSettled([...inFlight]);
    },
  };
}
