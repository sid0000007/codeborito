import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { timestamps } from './columns';
import { repositories } from './github';

export interface EvidenceRef {
  path: string;
  startLine: number;
  endLine: number;
}

/** One analysed commit of a repository: the unit every later artefact is anchored to. */
export const repositorySnapshots = pgTable(
  'repository_snapshots',
  {
    id: uuid().primaryKey().defaultRandom(),
    repositoryId: uuid()
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
    commitSha: text().notNull(),
    ref: text().notNull(),
    committedAt: timestamp({ withTimezone: true }).notNull(),
    fileCount: integer().notNull(),
    totalBytes: bigint({ mode: 'number' }).notNull(),
    ...timestamps,
  },
  (t) => [
    unique('repository_snapshots_commit_unique').on(t.repositoryId, t.commitSha),
    index('repository_snapshots_recent').on(t.repositoryId, t.committedAt),
  ],
);

export const commits = pgTable(
  'commits',
  {
    repositoryId: uuid()
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
    sha: text().notNull(),
    authorName: text().notNull(),
    authoredAt: timestamp({ withTimezone: true }).notNull(),
    subject: text().notNull(),
    /** Changed paths (capped), used by commit heuristics in phase detection. */
    files: jsonb().$type<string[]>().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.repositoryId, t.sha] }),
    index('commits_recent').on(t.repositoryId, t.authoredAt),
  ],
);

export const snapshotFiles = pgTable(
  'snapshot_files',
  {
    snapshotId: uuid()
      .notNull()
      .references(() => repositorySnapshots.id, { onDelete: 'cascade' }),
    path: text().notNull(),
    blobSha: text().notNull(),
    bytes: integer().notNull(),
    language: text(),
    /** Why the file was not read by analyzers (binary, vendored, sensitive, too-large), if so. */
    skipReason: text(),
  },
  (t) => [primaryKey({ columns: [t.snapshotId, t.path] })],
);

export const analysisRuns = pgTable(
  'analysis_runs',
  {
    id: uuid().primaryKey().defaultRandom(),
    snapshotId: uuid()
      .notNull()
      .references(() => repositorySnapshots.id, { onDelete: 'cascade' }),
    analyzerVersion: integer().notNull(),
    status: text({ enum: ['running', 'succeeded', 'failed'] }).notNull(),
    /** Inventory, languages and manifests (see AnalysisSummary in @app/ai-engine). */
    summary: jsonb().$type<Record<string, unknown>>(),
    /** Signal kinds per file, used to map commits to phases. */
    fileKinds: jsonb().$type<Record<string, string[]>>(),
    error: text(),
    finishedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [unique('analysis_runs_snapshot_version').on(t.snapshotId, t.analyzerVersion)],
);

export const detectedTechnologies = pgTable(
  'detected_technologies',
  {
    analysisRunId: uuid()
      .notNull()
      .references(() => analysisRuns.id, { onDelete: 'cascade' }),
    key: text().notNull(),
    name: text().notNull(),
    category: text().notNull(),
    version: text(),
    confidence: real().notNull(),
    evidence: jsonb().$type<EvidenceRef[]>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.analysisRunId, t.key] })],
);

export const detectedSignals = pgTable(
  'detected_signals',
  {
    analysisRunId: uuid()
      .notNull()
      .references(() => analysisRuns.id, { onDelete: 'cascade' }),
    kind: text().notNull(),
    key: text().notNull(),
    occurrences: integer().notNull(),
    confidence: real().notNull(),
    evidence: jsonb().$type<EvidenceRef[]>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.analysisRunId, t.kind, t.key] })],
);

/**
 * What analysis learned from one file (language lines, manifest, signals), keyed by path and git
 * blob, so a new commit re-analyses only changed files. Derived data only; safe to delete.
 */
export const fileFacts = pgTable(
  'file_facts',
  {
    repositoryId: uuid()
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
    analyzerVersion: integer().notNull(),
    path: text().notNull(),
    blobSha: text().notNull(),
    facts: jsonb().$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.repositoryId, t.analyzerVersion, t.path, t.blobSha] })],
);
