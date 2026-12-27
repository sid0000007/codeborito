import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from './client';
import { activeJobStatuses, type JobKind, type JobRun, jobRuns } from './schema/jobs';

/** A database handle or an open transaction. */
export type Executor = Pick<Database, 'insert' | 'select' | 'update'>;

export interface EnqueueJobInput {
  kind: JobKind;
  projectId: string;
  repositoryId?: string | null;
  dedupeKey: string;
  payload?: Record<string, unknown>;
  retryOf?: string;
}

/**
 * Records a job in the Postgres outbox. If an active job already holds `dedupeKey`, that job
 * is returned instead and nothing is inserted. The worker's dispatcher publishes pending rows
 * to BullMQ, so callers need no Redis connection and an enqueue commits with their transaction.
 */
export async function enqueueJob(
  db: Executor,
  input: EnqueueJobInput,
): Promise<{ job: JobRun; created: boolean }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const [inserted] = await db
      .insert(jobRuns)
      .values({
        kind: input.kind,
        projectId: input.projectId,
        repositoryId: input.repositoryId ?? null,
        dedupeKey: input.dedupeKey,
        payload: input.payload ?? {},
        retryOf: input.retryOf ?? null,
      })
      .onConflictDoNothing()
      .returning();
    if (inserted) return { job: inserted, created: true };
    const [active] = await db
      .select()
      .from(jobRuns)
      .where(
        and(
          eq(jobRuns.dedupeKey, input.dedupeKey),
          inArray(jobRuns.status, [...activeJobStatuses]),
        ),
      )
      .limit(1);
    // The active job may have finished between the two statements; try inserting again.
    if (active) return { job: active, created: false };
  }
  throw new Error(`could not enqueue job ${input.dedupeKey}`);
}

export const syncDedupeKey = (repositoryId: string) => `repo.sync:${repositoryId}`;
export const analyzeDedupeKey = (snapshotId: string, analyzerVersion: number) =>
  `repo.analyze:${snapshotId}:v${analyzerVersion}`;
export const indexDedupeKey = (snapshotId: string, chunkerVersion: number) =>
  `repo.index:${snapshotId}:v${chunkerVersion}`;
export const lectureDedupeKey = (lessonId: string) => `lecture.generate:${lessonId}`;
export const simulationDedupeKey = (lectureId: string, schemaVersion: number) =>
  `simulation.generate:${lectureId}:v${schemaVersion}`;
export const diagramDedupeKey = (lectureId: string, engineVersion: number) =>
  `diagram.generate:${lectureId}:v${engineVersion}`;
export const detectDedupeKey = (analysisRunId: string, detectorVersion: number) =>
  `repo.detect:${analysisRunId}:v${detectorVersion}`;

/** Redis Pub/Sub channel the worker publishes job changes on; the API relays them over SSE. */
export const JOB_EVENTS_CHANNEL = 'codeborito:job-events';

export interface JobEventMessage {
  projectId: string;
  job: ReturnType<typeof jobRunDto>;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** The public shape of a job run (matches jobRunSchema in @app/shared). */
export function jobRunDto(row: JobRun) {
  return {
    id: row.id,
    kind: row.kind,
    repositoryId: row.repositoryId,
    status: row.status,
    progress: row.progress,
    message: row.message,
    error: row.error,
    attempts: row.attempts,
    retryOf: row.retryOf,
    createdAt: row.createdAt.toISOString(),
    startedAt: iso(row.startedAt),
    finishedAt: iso(row.finishedAt),
  };
}

/** One narrated video per lecture version and renderer version; `force` re-records it. */
export const videoDedupeKey = (lectureId: string, rendererVersion: number) =>
  `video.generate:${lectureId}:v${rendererVersion}`;
