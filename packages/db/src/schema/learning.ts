import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import { timestamps } from './columns';
import { repositories } from './github';
import { repositorySnapshots } from './intelligence';
import { concepts, phaseDefinitions, phaseDetections } from './phases';
import { users } from './users';

/** Must equal EMBEDDING_DIMENSIONS in @app/ai-engine (changing it needs a migration). */
export const EMBEDDING_COLUMN_DIMENSIONS = 1536;

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

/** One indexing pass of a snapshot (per chunker version). */
export const ragIndexes = pgTable(
  'rag_indexes',
  {
    id: uuid().primaryKey().defaultRandom(),
    repositoryId: uuid()
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
    snapshotId: uuid()
      .notNull()
      .references(() => repositorySnapshots.id, { onDelete: 'cascade' }),
    chunkerVersion: integer().notNull(),
    status: text({ enum: ['running', 'succeeded', 'failed'] }).notNull(),
    /** Null when no embedding provider was configured: full-text retrieval only. */
    embeddingModel: text(),
    chunks: integer().notNull().default(0),
    embedded: integer().notNull().default(0),
    /** Chunks whose embedding was copied from an earlier snapshot (same text and model). */
    reused: integer().notNull().default(0),
    error: text(),
    finishedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [unique('rag_indexes_snapshot_version').on(t.snapshotId, t.chunkerVersion)],
);

export const knowledgeChunks = pgTable(
  'knowledge_chunks',
  {
    id: uuid().primaryKey().defaultRandom(),
    indexId: uuid()
      .notNull()
      .references(() => ragIndexes.id, { onDelete: 'cascade' }),
    repositoryId: uuid()
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
    sourceKind: text({ enum: ['code'] })
      .notNull()
      .default('code'),
    path: text().notNull(),
    startLine: integer().notNull(),
    endLine: integer().notNull(),
    language: text(),
    symbol: text(),
    content: text().notNull(),
    contentHash: text().notNull(),
    embedding: vector({ dimensions: EMBEDDING_COLUMN_DIMENSIONS }),
    embeddingModel: text(),
    /** Path and symbol weigh more than body text; camelCase and path separators are split. */
    searchVector: tsvector().generatedAlwaysAs(
      sql`setweight(to_tsvector('simple'::regconfig, regexp_replace(regexp_replace(path || ' ' || coalesce(symbol, ''), '([a-z])([A-Z])', '\\1 \\2', 'g'), '[/._-]', ' ', 'g')), 'A') || setweight(to_tsvector('simple'::regconfig, regexp_replace(content, '([a-z])([A-Z])', '\\1 \\2', 'g')), 'B')`,
    ),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('knowledge_chunks_index_path').on(t.indexId, t.path),
    index('knowledge_chunks_reuse').on(t.repositoryId, t.contentHash),
    index('knowledge_chunks_embedding').using('hnsw', t.embedding.op('vector_cosine_ops')),
    index('knowledge_chunks_search').using('gin', t.searchVector),
  ],
);

/**
 * One lesson per concept a repository uses. Lessons outlive snapshots: each detection re-plans
 * order and marks concepts the code no longer uses as retired, keeping learner progress.
 */
export const lessons = pgTable(
  'lessons',
  {
    id: uuid().primaryKey().defaultRandom(),
    repositoryId: uuid()
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
    conceptKey: text()
      .notNull()
      .references(() => concepts.key),
    phaseKey: text()
      .notNull()
      .references(() => phaseDefinitions.key),
    detectionId: uuid().references(() => phaseDetections.id, { onDelete: 'set null' }),
    ordinal: integer().notNull(),
    status: text({ enum: ['active', 'retired'] })
      .notNull()
      .default('active'),
    /** Why the lesson is placed where it is, shown to the learner. */
    reason: text().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('lessons_repository_concept').on(t.repositoryId, t.conceptKey),
    index('lessons_repository_order').on(t.repositoryId, t.ordinal),
  ],
);

export const lectures = pgTable(
  'lectures',
  {
    id: uuid().primaryKey().defaultRandom(),
    lessonId: uuid()
      .notNull()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    snapshotId: uuid()
      .notNull()
      .references(() => repositorySnapshots.id, { onDelete: 'cascade' }),
    version: integer().notNull(),
    status: text({ enum: ['running', 'succeeded', 'failed'] }).notNull(),
    /** LectureSpec from @app/ai-engine. */
    spec: jsonb().$type<Record<string, unknown>>(),
    model: text(),
    promptVersion: integer().notNull(),
    error: text(),
    finishedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [unique('lectures_lesson_version').on(t.lessonId, t.version)],
);

/** Diagrams of one lecture version. Only diagrams whose Mermaid source parsed are stored. */
export const diagrams = pgTable(
  'diagrams',
  {
    id: uuid().primaryKey().defaultRandom(),
    lectureId: uuid()
      .notNull()
      .references(() => lectures.id, { onDelete: 'cascade' }),
    ordinal: integer().notNull(),
    kind: text({ enum: ['flowchart', 'sequence', 'er'] }).notNull(),
    title: text().notNull(),
    caption: text().notNull(),
    /** DiagramSpec from @app/diagram-engine. */
    spec: jsonb().$type<Record<string, unknown>>().notNull(),
    mermaidSource: text().notNull(),
    /** Set only after Mermaid's parser accepted mermaid_source. */
    isValid: boolean().notNull(),
    method: text({ enum: ['llm', 'fallback'] }).notNull(),
    refs: jsonb()
      .$type<{ label: string; path: string; startLine: number; endLine: number }[]>()
      .notNull(),
    engineVersion: integer().notNull(),
    promptVersion: integer(),
    model: text(),
    ...timestamps,
  },
  (t) => [
    unique('diagrams_lecture_ordinal').on(t.lectureId, t.ordinal),
    check('diagrams_valid', sql`${t.isValid}`),
  ],
);

/** The interactive simulation of one lecture version. Stored only after the engine's dry run passed. */
export const simulations = pgTable(
  'simulations',
  {
    id: uuid().primaryKey().defaultRandom(),
    lectureId: uuid()
      .notNull()
      .references(() => lectures.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    /** SimulationSpec from @app/simulation-engine. */
    spec: jsonb().$type<Record<string, unknown>>().notNull(),
    schemaVersion: integer().notNull(),
    /** Set only after every covered input combination ran to an end without errors. */
    dryRunPassed: boolean().notNull(),
    dryRuns: integer().notNull(),
    method: text({ enum: ['llm', 'fallback'] }).notNull(),
    refs: jsonb()
      .$type<{ actor: string; label: string; path: string; startLine: number; endLine: number }[]>()
      .notNull(),
    promptVersion: integer(),
    model: text(),
    ...timestamps,
  },
  (t) => [
    unique('simulations_lecture').on(t.lectureId),
    check('simulations_dry_run_passed', sql`${t.dryRunPassed}`),
  ],
);

export const learnerProgress = pgTable(
  'learner_progress',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lessonId: uuid()
      .notNull()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    status: text({ enum: ['in_progress', 'completed'] }).notNull(),
    /** Correct answers in the last quiz attempt, if any. */
    quizCorrect: integer(),
    quizTotal: integer(),
    completedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.userId, t.lessonId] })],
);

/**
 * Rendered lesson media (Phase 9). The bytes live in object storage (S3 / Floci locally, or a
 * directory); rows are written only after the upload succeeded. One video per lecture version;
 * its captions and thumbnail are separate rows pointing at the same lecture.
 */
export const mediaAssets = pgTable(
  'media_assets',
  {
    id: uuid().primaryKey().defaultRandom(),
    lectureId: uuid()
      .notNull()
      .references(() => lectures.id, { onDelete: 'cascade' }),
    kind: text({ enum: ['video', 'thumbnail', 'captions'] }).notNull(),
    storage: text({ enum: ['s3', 'filesystem'] }).notNull(),
    storageKey: text().notNull(),
    contentType: text().notNull(),
    bytes: integer().notNull(),
    durationMs: integer(),
    /**
     * For videos: scene timings, narration method/voice and renderer version, e.g.
     * { scenes: [{index, heading, startMs, endMs}], method, voice, rendererVersion, measured }.
     */
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    ...timestamps,
  },
  (t) => [
    unique('media_assets_lecture_kind').on(t.lectureId, t.kind),
    unique('media_assets_storage_key').on(t.storageKey),
    check('media_assets_bytes_positive', sql`${t.bytes} > 0`),
  ],
);
