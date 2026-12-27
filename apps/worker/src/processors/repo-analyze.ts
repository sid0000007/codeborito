import {
  ANALYZER_VERSION,
  analyzeSnapshot,
  type FileFacts,
  type FileFactsCache,
} from '@app/ai-engine';
import {
  analysisRuns,
  detectedSignals,
  detectedTechnologies,
  fileFacts,
  repositorySnapshots,
  type Database,
} from '@app/db';
import { UnrecoverableError } from 'bullmq';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type JobHandler, SkipJob } from '../jobs/runtime';
import {
  ensureCommit,
  loadMonitoredRepository,
  type RepositoryAccessDeps,
} from './repository-access';
import { enqueueDetection } from './follow-ups';
import { snapshotSource } from './snapshot-source';

const payloadSchema = z.object({ snapshotId: z.uuid() });

/** File facts of earlier analyses of this repository (same analyzer version), by path and blob. */
export function dbFactsCache(
  db: Database,
  repositoryId: string,
): FileFactsCache & { reused: number } {
  const cache = {
    reused: 0,
    async load(files: { path: string; blobSha: string }[]) {
      const rows = await db
        .select({ path: fileFacts.path, blobSha: fileFacts.blobSha, facts: fileFacts.facts })
        .from(fileFacts)
        .where(
          and(
            eq(fileFacts.repositoryId, repositoryId),
            eq(fileFacts.analyzerVersion, ANALYZER_VERSION),
          ),
        );
      const wanted = new Map(files.map((f) => [f.path, f.blobSha]));
      const out = new Map<string, FileFacts>();
      for (const r of rows)
        if (wanted.get(r.path) === r.blobSha) out.set(r.path, r.facts as unknown as FileFacts);
      cache.reused = out.size;
      return out;
    },
    async save(facts: { path: string; blobSha: string; facts: FileFacts }[]) {
      for (let i = 0; i < facts.length; i += 500)
        await db
          .insert(fileFacts)
          .values(
            facts.slice(i, i + 500).map((f) => ({
              repositoryId,
              analyzerVersion: ANALYZER_VERSION,
              path: f.path,
              blobSha: f.blobSha,
              facts: f.facts as unknown as Record<string, unknown>,
            })),
          )
          .onConflictDoNothing();
    },
  };
  return cache;
}

/**
 * repo.analyze: run the deterministic analyzers over a recorded snapshot and store the
 * technologies and signals. One analysis per (snapshot, analyzer version); a retry replaces a
 * failed or partial run's rows inside one transaction.
 */
export function repoAnalyzeHandler(deps: RepositoryAccessDeps): JobHandler {
  return async ({ run, progress }) => {
    const payload = payloadSchema.safeParse(run.payload);
    if (!payload.success || !run.repositoryId)
      throw new UnrecoverableError('repo.analyze requires a snapshotId');
    const { snapshotId } = payload.data;
    const repo = await loadMonitoredRepository(deps.db, run.repositoryId);
    const [snapshot] = await deps.db
      .select()
      .from(repositorySnapshots)
      .where(
        and(eq(repositorySnapshots.id, snapshotId), eq(repositorySnapshots.repositoryId, repo.id)),
      );
    if (!snapshot) throw new SkipJob('Snapshot no longer exists.');

    const [prior] = await deps.db
      .insert(analysisRuns)
      .values({ snapshotId, analyzerVersion: ANALYZER_VERSION, status: 'running' })
      .onConflictDoNothing()
      .returning();
    const [analysisRun] = prior
      ? [prior]
      : await deps.db
          .select()
          .from(analysisRuns)
          .where(
            and(
              eq(analysisRuns.snapshotId, snapshotId),
              eq(analysisRuns.analyzerVersion, ANALYZER_VERSION),
            ),
          );
    if (!analysisRun) throw new Error('analysis run not recorded');
    if (analysisRun.status === 'succeeded') {
      await enqueueDetection(deps.db, repo, analysisRun.id);
      throw new SkipJob('This commit is already analysed.');
    }
    if (analysisRun.status === 'failed')
      await deps.db
        .update(analysisRuns)
        .set({ status: 'running', error: null })
        .where(eq(analysisRuns.id, analysisRun.id));

    await progress(5, `Reading ${snapshot.fileCount} files at ${snapshot.commitSha.slice(0, 7)}`);
    const dir = await ensureCommit(deps, repo, snapshot.commitSha);
    const source = await snapshotSource(deps.db, dir, snapshotId);

    try {
      const cache = dbFactsCache(deps.db, repo.id);
      const result = await analyzeSnapshot(source, {
        cache,
        onProgress: (done, total) =>
          progress(10 + (total ? (done / total) * 80 : 80), `Analysed ${done} of ${total} files`),
      });
      await progress(92, 'Saving results');
      const detectionJobId = await deps.db.transaction(async (tx) => {
        await tx
          .delete(detectedTechnologies)
          .where(eq(detectedTechnologies.analysisRunId, analysisRun.id));
        await tx.delete(detectedSignals).where(eq(detectedSignals.analysisRunId, analysisRun.id));
        if (result.technologies.length)
          await tx
            .insert(detectedTechnologies)
            .values(result.technologies.map((t) => ({ analysisRunId: analysisRun.id, ...t })));
        if (result.signals.length)
          await tx
            .insert(detectedSignals)
            .values(result.signals.map((s) => ({ analysisRunId: analysisRun.id, ...s })));
        await tx
          .update(analysisRuns)
          .set({
            status: 'succeeded',
            summary: { ...result.summary },
            fileKinds: result.fileKinds,
            error: null,
            finishedAt: new Date(),
          })
          .where(eq(analysisRuns.id, analysisRun.id));
        // Keep only facts for files of this snapshot (older blobs are not needed again).
        await tx.execute(sql`
          delete from ${fileFacts} f
          where f.repository_id = ${repo.id}
            and not exists (
              select 1 from snapshot_files s
              where s.snapshot_id = ${snapshotId} and s.path = f.path and s.blob_sha = f.blob_sha
            )`);
        return enqueueDetection(tx, repo, analysisRun.id);
      });
      return {
        analysisRunId: analysisRun.id,
        technologies: result.technologies.length,
        signals: result.signals.length,
        analysedFiles: result.summary.analysedFiles,
        reusedFiles: cache.reused,
        detectionJobId,
      };
    } catch (error) {
      await deps.db
        .update(analysisRuns)
        .set({
          status: 'failed',
          error: error instanceof Error ? error.message.slice(0, 1000) : 'failed',
        })
        .where(eq(analysisRuns.id, analysisRun.id));
      throw error;
    }
  };
}
