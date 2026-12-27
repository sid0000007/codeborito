import {
  type Chunk,
  CHUNKER_VERSION,
  chunkFile,
  type EmbeddingProvider,
  embeddingText,
  LlmError,
} from '@app/ai-engine';
import {
  enqueueJob,
  knowledgeChunks,
  latestSnapshot,
  lectureDedupeKey,
  outdatedLectures,
  ragIndexes,
  repositorySnapshots,
} from '@app/db';
import { UnrecoverableError } from 'bullmq';
import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import { type JobHandler, SkipJob } from '../jobs/runtime';
import { overLlmBudget, recordUsage } from './llm-usage';
import {
  ensureCommit,
  loadMonitoredRepository,
  type RepositoryAccessDeps,
} from './repository-access';
import { snapshotSource } from './snapshot-source';

export interface IndexDeps extends RepositoryAccessDeps {
  embedder: EmbeddingProvider | null;
  llmDailyBudgetUsd: number;
  llmProjectDailyBudgetUsd?: number;
  /**
   * After indexing the newest snapshot, regenerate up to `max` lectures whose shown or cited code
   * changed. Off (0) without an LLM; lectures beyond the cap are flagged as outdated in the UI.
   */
  lectureRefresh?: { max: number };
}

const payloadSchema = z.object({ snapshotId: z.uuid() });
const READ_BATCH = 200;
const EMBED_BATCH = 64;
const INSERT_BATCH = 200;
const MAX_CHUNKS = 20_000;
/** Only text a learner wrote is worth retrieving: code, docs and config. */
const INDEXED =
  /\.(c|m)?[jt]sx?$|\.(py|go|rs|rb|java|kt|cs|php|swift|scala|sql|md|mdx|ya?ml|toml|json|prisma|graphql|gql|vue|svelte|sh|css|scss|html)$|(^|\/)(Dockerfile|Makefile)$/i;

type Row = Chunk & { embedding: number[] | null; embeddingModel: string | null };

/**
 * repo.index: chunk the analysed files of a snapshot and embed them for retrieval. Embeddings of
 * unchanged chunks (same text and model) are copied from earlier snapshots. Without an embedding
 * provider, or once the daily budget is spent, chunks are stored for full-text search only.
 */
export function repoIndexHandler(deps: IndexDeps): JobHandler {
  return async ({ run, progress }) => {
    const payload = payloadSchema.safeParse(run.payload);
    if (!payload.success || !run.repositoryId)
      throw new UnrecoverableError('repo.index requires a snapshotId');
    const { snapshotId } = payload.data;
    const repo = await loadMonitoredRepository(deps.db, run.repositoryId);
    const [snapshot] = await deps.db
      .select()
      .from(repositorySnapshots)
      .where(
        and(eq(repositorySnapshots.id, snapshotId), eq(repositorySnapshots.repositoryId, repo.id)),
      );
    if (!snapshot) throw new SkipJob('Snapshot no longer exists.');

    const [inserted] = await deps.db
      .insert(ragIndexes)
      .values({
        repositoryId: repo.id,
        snapshotId,
        chunkerVersion: CHUNKER_VERSION,
        status: 'running',
      })
      .onConflictDoNothing()
      .returning();
    const [index] = inserted
      ? [inserted]
      : await deps.db
          .select()
          .from(ragIndexes)
          .where(
            and(
              eq(ragIndexes.snapshotId, snapshotId),
              eq(ragIndexes.chunkerVersion, CHUNKER_VERSION),
            ),
          );
    if (!index) throw new Error('index not recorded');
    if (index.status === 'succeeded') throw new SkipJob('This commit is already indexed.');
    if (index.status === 'failed')
      await deps.db
        .update(ragIndexes)
        .set({ status: 'running', error: null })
        .where(eq(ragIndexes.id, index.id));

    try {
      await progress(5, 'Reading files');
      const dir = await ensureCommit(deps, repo, snapshot.commitSha);
      const source = await snapshotSource(deps.db, dir, snapshotId);
      const paths = [...source.analysed].filter((p) => INDEXED.test(p)).sort();
      const chunks: Chunk[] = [];
      for (let i = 0; i < paths.length && chunks.length < MAX_CHUNKS; i += READ_BATCH) {
        const files = await source.read(paths.slice(i, i + READ_BATCH));
        for (const [path, content] of files) chunks.push(...chunkFile(path, content));
        await progress(
          5 + (25 * Math.min(i + READ_BATCH, paths.length)) / Math.max(1, paths.length),
          `Chunked ${Math.min(i + READ_BATCH, paths.length)} of ${paths.length} files`,
        );
      }
      chunks.splice(MAX_CHUNKS);

      const rows: Row[] = chunks.map((c) => ({ ...c, embedding: null, embeddingModel: null }));
      let reused = 0;
      let embedded = 0;
      let note: string | null = deps.embedder ? null : 'no embedding provider is configured';
      const embedder = deps.embedder;
      if (embedder) {
        // Reuse vectors of identical text from earlier snapshots of this repository.
        const hashes = [...new Set(rows.map((r) => r.contentHash))];
        const known = new Map<string, number[]>();
        for (let i = 0; i < hashes.length; i += 1000) {
          const found = await deps.db
            .selectDistinctOn([knowledgeChunks.contentHash], {
              contentHash: knowledgeChunks.contentHash,
              embedding: knowledgeChunks.embedding,
            })
            .from(knowledgeChunks)
            .where(
              and(
                eq(knowledgeChunks.repositoryId, repo.id),
                ne(knowledgeChunks.indexId, index.id),
                inArray(knowledgeChunks.contentHash, hashes.slice(i, i + 1000)),
                eq(knowledgeChunks.embeddingModel, embedder.model),
                isNotNull(knowledgeChunks.embedding),
              ),
            );
          for (const f of found) if (f.embedding) known.set(f.contentHash, f.embedding);
        }
        for (const r of rows) {
          const v = known.get(r.contentHash);
          if (v) {
            r.embedding = v;
            r.embeddingModel = embedder.model;
            reused++;
          }
        }

        const todo = rows.filter((r) => !r.embedding);
        if (todo.length && (await overLlmBudget(deps, repo.projectId)))
          note = 'the daily LLM budget is used up';
        else {
          let tokens = 0;
          let cost = 0;
          let hasCost = false;
          const started = Date.now();
          try {
            for (let i = 0; i < todo.length; i += EMBED_BATCH) {
              const batch = todo.slice(i, i + EMBED_BATCH);
              const res = await embedder.embed(batch.map(embeddingText));
              batch.forEach((r, j) => {
                r.embedding = res.vectors[j]!;
                r.embeddingModel = embedder.model;
              });
              embedded += batch.length;
              tokens += res.inputTokens;
              if (res.costUsd !== null) {
                cost += res.costUsd;
                hasCost = true;
              }
              await progress(
                30 + (60 * embedded) / todo.length,
                `Embedded ${embedded} of ${todo.length} chunks`,
              );
            }
          } finally {
            if (embedded || tokens)
              await recordUsage(deps.db, {
                projectId: repo.projectId,
                repositoryId: repo.id,
                jobRunId: run.id,
                purpose: 'rag.embed',
                provider: embedder.name,
                model: embedder.model,
                status: embedded === todo.length ? 'ok' : 'error',
                inputTokens: tokens,
                costUsd: hasCost ? cost : null,
                latencyMs: Date.now() - started,
              });
          }
        }
      }

      await progress(92, 'Saving the index');
      await deps.db.transaction(async (tx) => {
        await tx.delete(knowledgeChunks).where(eq(knowledgeChunks.indexId, index.id));
        for (let i = 0; i < rows.length; i += INSERT_BATCH)
          await tx.insert(knowledgeChunks).values(
            rows.slice(i, i + INSERT_BATCH).map((r) => ({
              indexId: index.id,
              repositoryId: repo.id,
              path: r.path,
              startLine: r.startLine,
              endLine: r.endLine,
              language: r.language,
              symbol: r.symbol,
              content: r.content,
              contentHash: r.contentHash,
              embedding: r.embedding,
              embeddingModel: r.embeddingModel,
            })),
          );
        await tx
          .update(ragIndexes)
          .set({
            status: 'succeeded',
            embeddingModel: embedder && reused + embedded > 0 ? embedder.model : null,
            chunks: rows.length,
            embedded: embedded + reused,
            reused,
            error: null,
            finishedAt: new Date(),
          })
          .where(eq(ragIndexes.id, index.id));
      });
      const refreshed = await refreshOutdatedLectures(deps, repo, snapshot.id, run.id);
      return {
        indexId: index.id,
        ...(refreshed.length && { refreshedLectures: refreshed }),
        files: paths.length,
        chunks: rows.length,
        embedded,
        reused,
        ...(note && { fullTextOnly: note }),
      };
    } catch (error) {
      await deps.db
        .update(ragIndexes)
        .set({
          status: 'failed',
          error: error instanceof Error ? error.message.slice(0, 1000) : 'failed',
        })
        .where(eq(ragIndexes.id, index.id));
      if (error instanceof LlmError && !error.retryable)
        throw new UnrecoverableError(error.message);
      throw error;
    }
  };
}

/** Queues regeneration of lectures that teach code which changed in this (newest) snapshot. */
async function refreshOutdatedLectures(
  deps: IndexDeps,
  repo: { id: string; projectId: string },
  snapshotId: string,
  indexJobId: string,
): Promise<string[]> {
  const max = deps.lectureRefresh?.max ?? 0;
  if (max <= 0) return [];
  if ((await latestSnapshot(deps.db, repo.id))?.id !== snapshotId) return [];
  if (await overLlmBudget(deps, repo.projectId)) return [];
  const outdated = await outdatedLectures(deps.db, repo.id, snapshotId);
  const queued: string[] = [];
  for (const lecture of outdated.slice(0, max)) {
    const { job } = await enqueueJob(deps.db, {
      kind: 'lecture.generate',
      projectId: repo.projectId,
      repositoryId: repo.id,
      dedupeKey: lectureDedupeKey(lecture.lessonId),
      payload: {
        lessonId: lecture.lessonId,
        force: true,
        reason: 'code-changed',
        changedPaths: lecture.changedPaths.slice(0, 20),
        triggeredBy: indexJobId,
      },
    });
    queued.push(job.id);
  }
  return queued;
}
