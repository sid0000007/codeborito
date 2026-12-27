import { ANALYZER_VERSION, buildInventory } from '@app/ai-engine';
import {
  analysisRuns,
  analyzeDedupeKey,
  commits,
  enqueueJob,
  repositorySnapshots,
  snapshotFiles,
} from '@app/db';
import { commitDate, listTree, recentCommits } from '@app/github';
import { UnrecoverableError } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import type { JobHandler } from '../jobs/runtime';
import {
  cloneDir,
  fetchDefaultBranch,
  loadMonitoredRepository,
  type RepositoryAccessDeps,
} from './repository-access';
import { enqueueDetection, enqueueIndex } from './follow-ups';

export const MAX_SNAPSHOT_FILES = 100_000;
const INSERT_CHUNK = 1_000;

/**
 * repo.sync: fetch the default branch, record a snapshot of its head commit (files and recent
 * commits), then enqueue analysis. Re-running for an already recorded commit only re-enqueues
 * analysis if it has not succeeded, so the job is idempotent.
 */
export function repoSyncHandler(deps: RepositoryAccessDeps): JobHandler {
  return async ({ run, progress, logger }) => {
    if (!run.repositoryId) throw new UnrecoverableError('repo.sync requires a repository');
    const repo = await loadMonitoredRepository(deps.db, run.repositoryId);

    await progress(5, `Fetching ${repo.defaultBranch} from GitHub`);
    const sha = await fetchDefaultBranch(deps, repo);
    const dir = cloneDir(deps.storageDir, repo.id);

    await progress(40, `Recording snapshot ${sha.slice(0, 7)}`);
    const [existing] = await deps.db
      .select()
      .from(repositorySnapshots)
      .where(
        and(eq(repositorySnapshots.repositoryId, repo.id), eq(repositorySnapshots.commitSha, sha)),
      );

    let snapshot = existing;
    let fileCount = existing?.fileCount ?? 0;
    if (!snapshot) {
      const tree = await listTree(dir, sha);
      if (tree.length > MAX_SNAPSHOT_FILES)
        throw new UnrecoverableError(
          `Repository has ${tree.length} files; the limit is ${MAX_SNAPSHOT_FILES}.`,
        );
      const inventory = buildInventory(tree);
      const blobByPath = new Map(tree.map((e) => [e.path, e.blobSha]));
      const history = await recentCommits(dir, sha);
      const committedAt = await commitDate(dir, sha);
      fileCount = tree.length;

      snapshot = await deps.db.transaction(async (tx) => {
        const [created] = await tx
          .insert(repositorySnapshots)
          .values({
            repositoryId: repo.id,
            commitSha: sha,
            ref: `refs/heads/${repo.defaultBranch}`,
            committedAt,
            fileCount: tree.length,
            totalBytes: tree.reduce((sum, e) => sum + e.bytes, 0),
          })
          .onConflictDoNothing()
          .returning();
        if (!created) {
          // A concurrent run recorded it first; use that row.
          const [row] = await tx
            .select()
            .from(repositorySnapshots)
            .where(
              and(
                eq(repositorySnapshots.repositoryId, repo.id),
                eq(repositorySnapshots.commitSha, sha),
              ),
            );
          return row!;
        }
        for (let i = 0; i < inventory.length; i += INSERT_CHUNK) {
          await tx.insert(snapshotFiles).values(
            inventory.slice(i, i + INSERT_CHUNK).map((f) => ({
              snapshotId: created.id,
              path: f.path,
              blobSha: blobByPath.get(f.path)!,
              bytes: f.bytes,
              language: f.language,
              skipReason: f.skipReason,
            })),
          );
        }
        for (let i = 0; i < history.length; i += INSERT_CHUNK) {
          await tx
            .insert(commits)
            .values(
              history.slice(i, i + INSERT_CHUNK).map((c) => ({ repositoryId: repo.id, ...c })),
            )
            .onConflictDoNothing();
        }
        return created;
      });
      logger.info({ sha, files: tree.length, commits: history.length }, 'snapshot recorded');
    }

    await progress(90, 'Queueing analysis');
    const [analysis] = await deps.db
      .select({ id: analysisRuns.id, status: analysisRuns.status })
      .from(analysisRuns)
      .where(
        and(
          eq(analysisRuns.snapshotId, snapshot.id),
          eq(analysisRuns.analyzerVersion, ANALYZER_VERSION),
        ),
      );
    let analysisJobId: string | null = null;
    let detectionJobId: string | null = null;
    if (analysis?.status === 'succeeded') {
      // Already analysed: still (re)detect phases if the current detector has not run on it.
      detectionJobId = await enqueueDetection(deps.db, repo, analysis.id);
    } else {
      const { job } = await enqueueJob(deps.db, {
        kind: 'repo.analyze',
        projectId: repo.projectId,
        repositoryId: repo.id,
        dedupeKey: analyzeDedupeKey(snapshot.id, ANALYZER_VERSION),
        payload: { snapshotId: snapshot.id },
      });
      analysisJobId = job.id;
    }
    const indexJobId = await enqueueIndex(deps.db, repo, snapshot.id);
    return {
      commitSha: sha,
      snapshotId: snapshot.id,
      files: fileCount,
      newSnapshot: !existing,
      analysisJobId,
      detectionJobId,
      indexJobId,
    };
  };
}
