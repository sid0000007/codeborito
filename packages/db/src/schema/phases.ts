import {
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { timestamps } from './columns';
import { projects, repositories } from './github';
import { analysisRuns, repositorySnapshots, type EvidenceRef } from './intelligence';
import { jobRuns } from './jobs';

/** Seeded from the catalog in @app/ai-engine at worker start; keys are stable. */
export const phaseDefinitions = pgTable('phase_definitions', {
  key: text().primaryKey(),
  name: text().notNull(),
  ordinal: integer().notNull(),
  description: text().notNull(),
  signalKinds: jsonb().$type<string[]>().notNull(),
  ...timestamps,
});

export const concepts = pgTable('concepts', {
  key: text().primaryKey(),
  name: text().notNull(),
  phaseKey: text()
    .notNull()
    .references(() => phaseDefinitions.key),
  description: text().notNull(),
  signalKinds: jsonb().$type<string[]>().notNull(),
  ...timestamps,
});

export const conceptPrerequisites = pgTable(
  'concept_prerequisites',
  {
    conceptKey: text()
      .notNull()
      .references(() => concepts.key, { onDelete: 'cascade' }),
    prerequisiteKey: text()
      .notNull()
      .references(() => concepts.key, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.conceptKey, t.prerequisiteKey] })],
);

export type DetectionCitation =
  ({ kind: 'code' } & EvidenceRef) | { kind: 'commit'; sha: string; subject: string };

/** Everything the phase view shows, as computed (scores, timeline, LLM outcome). */
export interface DetectionResult {
  phases: {
    key: string;
    established: number;
    activity: number;
    status: string;
    evidence: EvidenceRef[];
    commits: { sha: string; subject: string }[];
  }[];
  timeline: { week: string; commits: number; phases: Record<string, number>; dominant: string | null }[];
  rules: { phase: string | null; confidence: number; margin: number; rationale: string };
  llm: {
    status: 'accepted' | 'rejected' | 'error' | 'skipped';
    reason?: string;
    model?: string;
    promptVersion: number;
  } | null;
  citations: DetectionCitation[];
} // prettier-ignore

/** One phase detection per (analysis run, detector version). */
export const phaseDetections = pgTable(
  'phase_detections',
  {
    id: uuid().primaryKey().defaultRandom(),
    repositoryId: uuid()
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
    snapshotId: uuid()
      .notNull()
      .references(() => repositorySnapshots.id, { onDelete: 'cascade' }),
    analysisRunId: uuid()
      .notNull()
      .references(() => analysisRuns.id, { onDelete: 'cascade' }),
    detectorVersion: integer().notNull(),
    status: text({ enum: ['running', 'succeeded', 'failed'] }).notNull(),
    currentPhase: text().references(() => phaseDefinitions.key),
    /** Who made the final call: the rule engine alone, or the LLM choosing among rule candidates. */
    method: text({ enum: ['rules', 'llm'] }),
    confidence: real(),
    rationale: text(),
    result: jsonb().$type<DetectionResult>(),
    error: text(),
    finishedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique('phase_detections_run_version').on(t.analysisRunId, t.detectorVersion),
    index('phase_detections_repository_recent').on(t.repositoryId, t.createdAt),
  ],
);

export const repositoryConcepts = pgTable(
  'repository_concepts',
  {
    detectionId: uuid()
      .notNull()
      .references(() => phaseDetections.id, { onDelete: 'cascade' }),
    conceptKey: text()
      .notNull()
      .references(() => concepts.key),
    confidence: real().notNull(),
    occurrences: integer().notNull(),
    evidence: jsonb().$type<EvidenceRef[]>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.detectionId, t.conceptKey] })],
);

/** Every LLM call, for cost accounting and budgets. Prompts and answers are not stored. */
export const llmUsage = pgTable(
  'llm_usage',
  {
    id: uuid().primaryKey().defaultRandom(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    repositoryId: uuid().references(() => repositories.id, { onDelete: 'set null' }),
    jobRunId: uuid().references(() => jobRuns.id, { onDelete: 'set null' }),
    purpose: text().notNull(),
    provider: text().notNull(),
    model: text().notNull(),
    status: text({ enum: ['ok', 'rejected', 'error'] }).notNull(),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    costUsd: numeric({ precision: 12, scale: 6, mode: 'number' }),
    latencyMs: integer(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('llm_usage_recent').on(t.createdAt),
    index('llm_usage_project').on(t.projectId, t.createdAt),
  ],
);
