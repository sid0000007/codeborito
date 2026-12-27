import {
  analysisRuns,
  commits,
  conceptPrerequisites,
  concepts,
  phaseDefinitions,
  phaseDetections,
  repositoryConcepts,
  detectedSignals,
  detectedTechnologies,
  enqueueJob,
  jobRunDto,
  jobRuns,
  repositories,
  repositoryConfiguration,
  repositorySnapshots,
  syncDedupeKey,
  type Database,
} from '@app/db';
import {
  apiSuccessSchema,
  AppError,
  ErrorCode,
  jobRunSchema,
  repositoryAnalysisSchema,
  repositoryConceptsSchema,
  repositoryListSchema,
  repositoryPhasesSchema,
} from '@app/shared';
import { and, asc, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { assertSameOrigin, currentLearner } from '../auth/session';

export interface RepositoriesModuleOptions {
  db: Database;
  webOrigin: string;
}

interface StoredSummary {
  analysedFiles?: number;
  skipped?: Record<string, number>;
  languages?: { language: string; files: number; lines: number; bytes: number }[];
  manifests?: { path: string; ecosystem: string; dependencies: unknown[] }[];
}

/** Project repositories, manual sync and the analysis read model. */
export const repositoryRoutes: FastifyPluginAsyncZod<RepositoriesModuleOptions> = async (
  app,
  { db, webOrigin },
) => {
  async function ownedRepository(projectId: string, id: string) {
    const [row] = await db
      .select({
        id: repositories.id,
        fullName: repositories.fullName,
        defaultBranch: repositories.defaultBranch,
        isPrivate: repositories.isPrivate,
        monitoringEnabled: repositoryConfiguration.monitoringEnabled,
      })
      .from(repositories)
      .innerJoin(repositoryConfiguration, eq(repositoryConfiguration.repositoryId, repositories.id))
      .where(and(eq(repositories.id, id), eq(repositories.projectId, projectId)));
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, 'Repository not found.');
    return row;
  }

  const latestSnapshot = async (repositoryId: string) =>
    (
      await db
        .select()
        .from(repositorySnapshots)
        .where(eq(repositorySnapshots.repositoryId, repositoryId))
        .orderBy(desc(repositorySnapshots.createdAt))
        .limit(1)
    )[0];

  app.get(
    '/repositories',
    { schema: { response: { 200: apiSuccessSchema(repositoryListSchema) } } },
    async (req) => {
      const learner = await currentLearner(db, req);
      const rows = await db
        .select({
          id: repositories.id,
          fullName: repositories.fullName,
          defaultBranch: repositories.defaultBranch,
          isPrivate: repositories.isPrivate,
          monitoringEnabled: repositoryConfiguration.monitoringEnabled,
          lastPolledAt: repositoryConfiguration.lastPolledAt,
        })
        .from(repositories)
        .innerJoin(
          repositoryConfiguration,
          eq(repositoryConfiguration.repositoryId, repositories.id),
        )
        .where(eq(repositories.projectId, learner.projectId))
        .orderBy(asc(repositories.fullName));
      const data = await Promise.all(
        rows.map(async ({ lastPolledAt, ...repo }) => {
          const snapshot = await latestSnapshot(repo.id);
          const [job] = await db
            .select()
            .from(jobRuns)
            .where(eq(jobRuns.repositoryId, repo.id))
            .orderBy(desc(jobRuns.createdAt))
            .limit(1);
          return {
            ...repo,
            lastCheckedAt: lastPolledAt?.toISOString() ?? null,
            latestSnapshot: snapshot
              ? { commitSha: snapshot.commitSha, committedAt: snapshot.committedAt.toISOString() }
              : null,
            latestJob: job ? jobRunDto(job) : null,
          };
        }),
      );
      return { data };
    },
  );

  app.post(
    '/repositories/:id/sync',
    {
      schema: {
        params: z.object({ id: z.uuid() }),
        response: { 202: apiSuccessSchema(jobRunSchema) },
      },
    },
    async (req, reply) => {
      assertSameOrigin(req, webOrigin);
      const learner = await currentLearner(db, req);
      const repo = await ownedRepository(learner.projectId, req.params.id);
      if (!repo.monitoringEnabled)
        throw new AppError(ErrorCode.CONFLICT, 'Turn on monitoring for this repository first.');
      const { job } = await enqueueJob(db, {
        kind: 'repo.sync',
        projectId: learner.projectId,
        repositoryId: repo.id,
        dedupeKey: syncDedupeKey(repo.id),
        payload: { reason: 'manual' },
      });
      return reply.status(202).send({ data: jobRunDto(job) });
    },
  );

  app.get(
    '/repositories/:id/analysis',
    {
      schema: {
        params: z.object({ id: z.uuid() }),
        response: { 200: apiSuccessSchema(repositoryAnalysisSchema) },
      },
    },
    async (req) => {
      const learner = await currentLearner(db, req);
      const repo = await ownedRepository(learner.projectId, req.params.id);
      const snapshot = await latestSnapshot(repo.id);
      const recent = await db
        .select({
          sha: commits.sha,
          subject: commits.subject,
          authorName: commits.authorName,
          authoredAt: commits.authoredAt,
        })
        .from(commits)
        .where(eq(commits.repositoryId, repo.id))
        .orderBy(desc(commits.authoredAt))
        .limit(10);
      const [run] = snapshot
        ? await db
            .select()
            .from(analysisRuns)
            .where(eq(analysisRuns.snapshotId, snapshot.id))
            .orderBy(desc(analysisRuns.analyzerVersion))
            .limit(1)
        : [];
      let analysis = null;
      if (run) {
        const summary = (run.summary ?? {}) as StoredSummary;
        const [technologies, signals] = await Promise.all([
          db
            .select()
            .from(detectedTechnologies)
            .where(eq(detectedTechnologies.analysisRunId, run.id))
            .orderBy(asc(detectedTechnologies.category), asc(detectedTechnologies.key)),
          db
            .select()
            .from(detectedSignals)
            .where(eq(detectedSignals.analysisRunId, run.id))
            .orderBy(asc(detectedSignals.kind), asc(detectedSignals.key)),
        ]);
        analysis = {
          id: run.id,
          analyzerVersion: run.analyzerVersion,
          status: run.status,
          finishedAt: run.finishedAt?.toISOString() ?? null,
          analysedFiles: summary.analysedFiles ?? 0,
          skipped: summary.skipped ?? {},
          languages: summary.languages ?? [],
          manifests: (summary.manifests ?? []).map((m) => ({
            path: m.path,
            ecosystem: m.ecosystem,
            dependencyCount: m.dependencies.length,
          })),
          technologies: technologies.map(({ analysisRunId: _, ...t }) => t),
          signals: signals.map(({ analysisRunId: _, ...s }) => s),
        };
      }
      return {
        data: {
          repository: { id: repo.id, fullName: repo.fullName, defaultBranch: repo.defaultBranch },
          snapshot: snapshot
            ? {
                id: snapshot.id,
                commitSha: snapshot.commitSha,
                ref: snapshot.ref,
                committedAt: snapshot.committedAt.toISOString(),
                fileCount: snapshot.fileCount,
                totalBytes: snapshot.totalBytes,
              }
            : null,
          analysis,
          recentCommits: recent.map((c) => ({ ...c, authoredAt: c.authoredAt.toISOString() })),
        },
      };
    },
  );

  /** The newest detection of the repository (any status), with its snapshot commit. */
  const latestDetection = async (repositoryId: string) =>
    (
      await db
        .select({ detection: phaseDetections, commitSha: repositorySnapshots.commitSha })
        .from(phaseDetections)
        .innerJoin(repositorySnapshots, eq(repositorySnapshots.id, phaseDetections.snapshotId))
        .where(eq(phaseDetections.repositoryId, repositoryId))
        .orderBy(desc(phaseDetections.createdAt))
        .limit(1)
    )[0];

  app.get(
    '/repositories/:id/phases',
    {
      schema: {
        params: z.object({ id: z.uuid() }),
        response: { 200: apiSuccessSchema(repositoryPhasesSchema) },
      },
    },
    async (req) => {
      const learner = await currentLearner(db, req);
      const repo = await ownedRepository(learner.projectId, req.params.id);
      const latest = await latestDetection(repo.id);
      const repository = { id: repo.id, fullName: repo.fullName };
      if (!latest) return { data: { repository, detection: null } };
      const { detection: d, commitSha } = latest;
      const definitions = await db
        .select()
        .from(phaseDefinitions)
        .orderBy(asc(phaseDefinitions.ordinal));
      const byKey = new Map(definitions.map((p) => [p.key, p]));
      const scores = new Map((d.result?.phases ?? []).map((p) => [p.key, p]));
      const current = d.currentPhase ? byKey.get(d.currentPhase) : undefined;
      const llm = d.result?.llm ?? null;
      return {
        data: {
          repository,
          detection: {
            id: d.id,
            status: d.status,
            commitSha,
            detectorVersion: d.detectorVersion,
            finishedAt: d.finishedAt?.toISOString() ?? null,
            error: d.error,
            current: current
              ? { key: current.key, name: current.name, description: current.description }
              : null,
            method: d.method,
            confidence: d.confidence,
            rationale: d.rationale,
            citations: d.result?.citations ?? [],
            llm: llm && {
              status: llm.status,
              ...(llm.reason !== undefined && { reason: llm.reason }),
              ...(llm.model !== undefined && { model: llm.model }),
            },
            rulePhase: d.result?.rules.phase ?? null,
            phases: d.result
              ? definitions.map((p) => {
                  const s = scores.get(p.key);
                  return {
                    key: p.key,
                    name: p.name,
                    ordinal: p.ordinal,
                    description: p.description,
                    status: (s?.status ?? 'absent') as
                      'current' | 'established' | 'emerging' | 'absent',
                    established: s?.established ?? 0,
                    activity: s?.activity ?? 0,
                    evidence: s?.evidence ?? [],
                    commits: s?.commits ?? [],
                  };
                })
              : [],
            timeline: d.result?.timeline ?? [],
          },
        },
      };
    },
  );

  app.get(
    '/repositories/:id/concepts',
    {
      schema: {
        params: z.object({ id: z.uuid() }),
        response: { 200: apiSuccessSchema(repositoryConceptsSchema) },
      },
    },
    async (req) => {
      const learner = await currentLearner(db, req);
      const repo = await ownedRepository(learner.projectId, req.params.id);
      const [latest] = await db
        .select({ id: phaseDetections.id })
        .from(phaseDetections)
        .where(
          and(eq(phaseDetections.repositoryId, repo.id), eq(phaseDetections.status, 'succeeded')),
        )
        .orderBy(desc(phaseDetections.createdAt))
        .limit(1);
      if (!latest) return { data: { detectionId: null, concepts: [] } };
      const [rows, edges] = await Promise.all([
        db
          .select({
            key: concepts.key,
            name: concepts.name,
            description: concepts.description,
            phase: concepts.phaseKey,
            phaseName: phaseDefinitions.name,
            ordinal: phaseDefinitions.ordinal,
            confidence: repositoryConcepts.confidence,
            occurrences: repositoryConcepts.occurrences,
            evidence: repositoryConcepts.evidence,
          })
          .from(repositoryConcepts)
          .innerJoin(concepts, eq(concepts.key, repositoryConcepts.conceptKey))
          .innerJoin(phaseDefinitions, eq(phaseDefinitions.key, concepts.phaseKey))
          .where(eq(repositoryConcepts.detectionId, latest.id))
          .orderBy(asc(phaseDefinitions.ordinal), asc(concepts.key)),
        db.select().from(conceptPrerequisites).orderBy(asc(conceptPrerequisites.prerequisiteKey)),
      ]);
      const present = new Set(rows.map((r) => r.key));
      return {
        data: {
          detectionId: latest.id,
          concepts: rows.map(({ ordinal: _, ...c }) => {
            const prerequisites = edges
              .filter((e) => e.conceptKey === c.key)
              .map((e) => e.prerequisiteKey);
            return {
              ...c,
              prerequisites,
              missingPrerequisites: prerequisites.filter((p) => !present.has(p)),
            };
          }),
        },
      };
    },
  );
};
