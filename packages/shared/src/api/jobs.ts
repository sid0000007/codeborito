import { z } from 'zod';

export const jobStatusSchema = z.enum([
  'pending',
  'queued',
  'running',
  'retrying',
  'succeeded',
  'failed',
  'skipped',
]);
export type JobStatusValue = z.infer<typeof jobStatusSchema>;

export const jobRunSchema = z.object({
  id: z.uuid(),
  kind: z.string(),
  repositoryId: z.uuid().nullable(),
  status: jobStatusSchema,
  progress: z.number().int().min(0).max(100),
  message: z.string().nullable(),
  error: z.string().nullable(),
  attempts: z.number().int(),
  retryOf: z.uuid().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  startedAt: z.iso.datetime({ offset: true }).nullable(),
  finishedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type JobRunDto = z.infer<typeof jobRunSchema>;

export const jobListSchema = z.array(jobRunSchema);

/** Payload of each `job` event on GET /events (Server-Sent Events). */
export const jobEventSchema = z.object({ type: z.literal('job'), job: jobRunSchema });
export type JobEvent = z.infer<typeof jobEventSchema>;

const evidenceSchema = z.object({
  path: z.string(),
  startLine: z.number().int(),
  endLine: z.number().int(),
});

export const repositorySummarySchema = z.object({
  id: z.uuid(),
  fullName: z.string(),
  defaultBranch: z.string(),
  isPrivate: z.boolean(),
  monitoringEnabled: z.boolean(),
  /** When the worker last checked GitHub for new commits (polling), if ever. */
  lastCheckedAt: z.iso.datetime({ offset: true }).nullable(),
  latestSnapshot: z
    .object({
      commitSha: z.string(),
      committedAt: z.iso.datetime({ offset: true }),
    })
    .nullable(),
  latestJob: jobRunSchema.nullable(),
});
export const repositoryListSchema = z.array(repositorySummarySchema);
export type RepositorySummary = z.infer<typeof repositorySummarySchema>;

export const repositoryAnalysisSchema = z.object({
  repository: z.object({ id: z.uuid(), fullName: z.string(), defaultBranch: z.string() }),
  snapshot: z
    .object({
      id: z.uuid(),
      commitSha: z.string(),
      ref: z.string(),
      committedAt: z.iso.datetime({ offset: true }),
      fileCount: z.number().int(),
      totalBytes: z.number(),
    })
    .nullable(),
  analysis: z
    .object({
      id: z.uuid(),
      analyzerVersion: z.number().int(),
      status: z.enum(['running', 'succeeded', 'failed']),
      finishedAt: z.iso.datetime({ offset: true }).nullable(),
      analysedFiles: z.number().int(),
      skipped: z.record(z.string(), z.number()),
      languages: z.array(
        z.object({ language: z.string(), files: z.number(), lines: z.number(), bytes: z.number() }),
      ),
      manifests: z.array(
        z.object({ path: z.string(), ecosystem: z.string(), dependencyCount: z.number().int() }),
      ),
      technologies: z.array(
        z.object({
          key: z.string(),
          name: z.string(),
          category: z.string(),
          version: z.string().nullable(),
          confidence: z.number(),
          evidence: z.array(evidenceSchema),
        }),
      ),
      signals: z.array(
        z.object({
          kind: z.string(),
          key: z.string(),
          occurrences: z.number().int(),
          confidence: z.number(),
          evidence: z.array(evidenceSchema),
        }),
      ),
    })
    .nullable(),
  recentCommits: z.array(
    z.object({
      sha: z.string(),
      subject: z.string(),
      authorName: z.string(),
      authoredAt: z.iso.datetime({ offset: true }),
    }),
  ),
});
export type RepositoryAnalysis = z.infer<typeof repositoryAnalysisSchema>;
