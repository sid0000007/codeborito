import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { timestamps } from './columns';
import { projects, repositories } from './github';

export const jobKinds = [
  'repo.sync',
  'repo.analyze',
  'repo.detect',
  'repo.index',
  'lecture.generate',
  'diagram.generate',
  'simulation.generate',
  'video.generate',
] as const;
export type JobKind = (typeof jobKinds)[number];

/**
 * pending   – committed to Postgres, not yet handed to BullMQ (transactional outbox)
 * queued    – published to BullMQ
 * running   – a worker holds it
 * retrying  – the last attempt failed and BullMQ will try again
 * succeeded / failed / skipped – terminal (skipped: nothing to do, e.g. monitoring was turned off)
 */
export const jobStatuses = [
  'pending',
  'queued',
  'running',
  'retrying',
  'succeeded',
  'failed',
  'skipped',
] as const;
export type JobStatus = (typeof jobStatuses)[number];
export const activeJobStatuses = ['pending', 'queued', 'running', 'retrying'] as const;

/**
 * Mirror of every background job, owned by Postgres. The API only inserts rows; the worker
 * dispatches pending rows to BullMQ and records progress here, so the UI never reads Redis.
 */
export const jobRuns = pgTable(
  'job_runs',
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: text({ enum: jobKinds }).notNull(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    repositoryId: uuid().references(() => repositories.id, { onDelete: 'cascade' }),
    /** At most one active job per key; a second request while one is active joins it. */
    dedupeKey: text().notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    status: text({ enum: jobStatuses }).notNull().default('pending'),
    progress: integer().notNull().default(0),
    message: text(),
    error: text(),
    result: jsonb().$type<Record<string, unknown>>(),
    attempts: integer().notNull().default(0),
    /** The job run this one retries, if any. */
    retryOf: uuid(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('job_runs_active_dedupe')
      .on(t.dedupeKey)
      .where(sql`${t.status} in ('pending', 'queued', 'running', 'retrying')`),
    index('job_runs_pending').on(t.status, t.createdAt),
    index('job_runs_project_recent').on(t.projectId, t.createdAt),
    index('job_runs_repository_recent').on(t.repositoryId, t.createdAt),
  ],
);

export type JobRun = typeof jobRuns.$inferSelect;
