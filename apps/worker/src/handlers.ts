import type { EmbeddingProvider, LlmProvider } from '@app/ai-engine';
import type { Database, JobKind } from '@app/db';
import type { AppCredentials } from '@app/github';
import type { MediaStorage } from '@app/video/storage';
import type { TtsProvider } from '@app/video/tts';
import type { JobHandler } from './jobs/runtime';
import { diagramGenerateHandler } from './processors/diagram-generate';
import { lectureGenerateHandler } from './processors/lecture-generate';
import { repoAnalyzeHandler } from './processors/repo-analyze';
import { repoDetectHandler } from './processors/repo-detect';
import { repoIndexHandler } from './processors/repo-index';
import { repoSyncHandler } from './processors/repo-sync';
import { simulationGenerateHandler } from './processors/simulation-generate';
import { videoGenerateHandler } from './processors/video-generate';

/** Everything the job handlers need, for the BullMQ worker and the local CLI alike. */
export interface EngineOptions {
  db: Database;
  storageDir: string;
  githubApp: AppCredentials | null;
  /** Where repositories are fetched from (the local CLI points it at the project directory). */
  remoteUrl?: (repo: { fullName: string; githubId: number }) => string;
  llm: LlmProvider | null;
  embedder: EmbeddingProvider | null;
  llmDailyBudgetUsd: number;
  llmProjectDailyBudgetUsd?: number;
  lectureRefreshMax: number;
  media: { storage: MediaStorage; tts: TtsProvider | null };
}

export interface JobSpec {
  handler: JobHandler;
  /** Jobs of this kind running at once. */
  concurrency: number;
  /** Lock duration for long jobs (BullMQ). */
  lockDurationMs?: number;
}

/** One handler per job kind, with its concurrency. */
export function createJobHandlers(o: EngineOptions): Record<JobKind, JobSpec> {
  const access = {
    db: o.db,
    storageDir: o.storageDir,
    githubApp: o.githubApp,
    ...(o.remoteUrl && { remoteUrl: o.remoteUrl }),
  };
  const budget = {
    llmDailyBudgetUsd: o.llmDailyBudgetUsd,
    ...(o.llmProjectDailyBudgetUsd !== undefined && {
      llmProjectDailyBudgetUsd: o.llmProjectDailyBudgetUsd,
    }),
  };
  const { llm, embedder } = o;
  return {
    'repo.sync': { handler: repoSyncHandler(access), concurrency: 2 },
    'repo.analyze': { handler: repoAnalyzeHandler(access), concurrency: 2 },
    'repo.detect': { handler: repoDetectHandler({ ...access, llm, ...budget }), concurrency: 2 },
    'repo.index': {
      handler: repoIndexHandler({
        ...access,
        embedder,
        ...budget,
        lectureRefresh: { max: llm ? o.lectureRefreshMax : 0 },
      }),
      concurrency: 1,
    },
    'lecture.generate': {
      handler: lectureGenerateHandler({ ...access, llm, embedder, ...budget }),
      concurrency: 2,
    },
    'diagram.generate': {
      handler: diagramGenerateHandler({ ...access, llm, ...budget }),
      concurrency: 2,
    },
    'simulation.generate': {
      handler: simulationGenerateHandler({ ...access, llm, ...budget }),
      concurrency: 2,
    },
    // One render at a time: the voice model and ffmpeg are CPU-heavy. Locks outlive long renders.
    'video.generate': {
      handler: videoGenerateHandler({
        ...access,
        llm,
        ...budget,
        tts: o.media.tts,
        media: o.media.storage,
        workDir: `${o.storageDir}/tmp/video`,
      }),
      concurrency: 1,
      lockDurationMs: 300_000,
    },
  };
}
