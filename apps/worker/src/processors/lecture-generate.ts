import {
  CHUNKER_VERSION,
  CONCEPTS,
  type EmbeddingProvider,
  generateLecture,
  LECTURE_PROMPT_VERSION,
  type LlmProvider,
  LlmError,
  phaseByKey,
  selectSnippets,
} from '@app/ai-engine';
import {
  activeJobStatuses,
  chunksCovering,
  indexDedupeKey,
  jobRuns,
  lectures,
  lessons,
  phaseDetections,
  ragIndexes,
  repositoryConcepts,
  repositorySnapshots,
  searchChunks,
  snapshotFiles,
} from '@app/db';
import { UnrecoverableError } from 'bullmq';
import { and, desc, eq, inArray, max } from 'drizzle-orm';
import { z } from 'zod';
import { type JobHandler, SkipJob } from '../jobs/runtime';
import { enqueueDiagrams, enqueueIndex, enqueueSimulation } from './follow-ups';
import { overLlmBudget, recordUsage } from './llm-usage';
import { loadMonitoredRepository, type RepositoryAccessDeps } from './repository-access';

export interface LectureDeps extends RepositoryAccessDeps {
  llm: LlmProvider | null;
  embedder: EmbeddingProvider | null;
  llmDailyBudgetUsd: number;
  llmProjectDailyBudgetUsd?: number;
}

const payloadSchema = z.object({ lessonId: z.uuid(), force: z.boolean().optional() }).loose();
const conceptByKey = new Map(CONCEPTS.map((c) => [c.key, c]));

/**
 * lecture.generate: retrieve the learner's code for a lesson's concept (its detected evidence
 * first, then hybrid search) and have the LLM write a lecture that cites it. Each lecture is a
 * new version; earlier versions are kept.
 */
export function lectureGenerateHandler(deps: LectureDeps): JobHandler {
  return async ({ run, progress }) => {
    const payload = payloadSchema.safeParse(run.payload);
    if (!payload.success || !run.repositoryId)
      throw new UnrecoverableError('lecture.generate requires a lessonId');
    const repo = await loadMonitoredRepository(deps.db, run.repositoryId);
    const [lesson] = await deps.db
      .select()
      .from(lessons)
      .where(and(eq(lessons.id, payload.data.lessonId), eq(lessons.repositoryId, repo.id)));
    if (!lesson) throw new SkipJob('The lesson no longer exists.');
    const concept = conceptByKey.get(lesson.conceptKey);
    const phase = phaseByKey.get(lesson.phaseKey);
    if (!concept || !phase) throw new UnrecoverableError(`Unknown concept ${lesson.conceptKey}`);

    const [latest] = await deps.db
      .select({ status: lectures.status })
      .from(lectures)
      .where(eq(lectures.lessonId, lesson.id))
      .orderBy(desc(lectures.version))
      .limit(1);
    if (latest?.status === 'succeeded' && !payload.data.force)
      throw new SkipJob('This lesson already has a lecture.');
    if (!deps.llm)
      throw new UnrecoverableError(
        'Lecture generation needs an LLM: set OPENROUTER_API_KEY for the worker.',
      );
    if (await overLlmBudget(deps, repo.projectId))
      throw new UnrecoverableError(
        'The daily LLM budget is used up; try again later or raise LLM_DAILY_BUDGET_USD.',
      );
    const llm = deps.llm;

    // Ground in the newest snapshot that has a finished index.
    await progress(5, 'Finding the code index');
    const [snapshot] = await deps.db
      .select()
      .from(repositorySnapshots)
      .where(eq(repositorySnapshots.repositoryId, repo.id))
      .orderBy(desc(repositorySnapshots.createdAt))
      .limit(1);
    if (!snapshot) throw new UnrecoverableError('The repository has not been synced yet.');
    const [index] = await deps.db
      .select()
      .from(ragIndexes)
      .where(
        and(eq(ragIndexes.snapshotId, snapshot.id), eq(ragIndexes.chunkerVersion, CHUNKER_VERSION)),
      );
    if (index?.status !== 'succeeded') {
      const [active] = await deps.db
        .select({ id: jobRuns.id })
        .from(jobRuns)
        .where(
          and(
            eq(jobRuns.dedupeKey, indexDedupeKey(snapshot.id, CHUNKER_VERSION)),
            inArray(jobRuns.status, [...activeJobStatuses]),
          ),
        );
      if (!active) await enqueueIndex(deps.db, repo, snapshot.id);
      // Retried with backoff until the index exists.
      throw new Error('The code index for this commit is not ready yet; waiting for it.');
    }

    await progress(20, 'Retrieving code for this concept');
    const [detection] = await deps.db
      .select({ id: phaseDetections.id })
      .from(phaseDetections)
      .where(
        and(eq(phaseDetections.repositoryId, repo.id), eq(phaseDetections.status, 'succeeded')),
      )
      .orderBy(desc(phaseDetections.createdAt))
      .limit(1);
    const [use] = detection
      ? await deps.db
          .select({ evidence: repositoryConcepts.evidence })
          .from(repositoryConcepts)
          .where(
            and(
              eq(repositoryConcepts.detectionId, detection.id),
              eq(repositoryConcepts.conceptKey, concept.key),
            ),
          )
      : [];
    const evidence = await chunksCovering(deps.db, index.id, use?.evidence ?? []);
    const query = [
      concept.name,
      concept.description,
      ...evidence.flatMap((c) => (c.symbol ? [c.symbol] : [])),
    ].join(' ');
    let vector: number[] | null = null;
    if (deps.embedder && index.embeddingModel === deps.embedder.model) {
      try {
        const res = await deps.embedder.embed([query]);
        vector = res.vectors[0] ?? null;
        await recordUsage(deps.db, {
          projectId: repo.projectId,
          repositoryId: repo.id,
          jobRunId: run.id,
          purpose: 'rag.query',
          provider: deps.embedder.name,
          model: deps.embedder.model,
          status: 'ok',
          inputTokens: res.inputTokens,
          costUsd: res.costUsd,
        });
      } catch {
        vector = null; // fall back to full-text retrieval
      }
    }
    const retrieved = await searchChunks(deps.db, {
      indexId: index.id,
      text: query,
      vector,
      limit: 10,
    });
    const snippets = selectSnippets(evidence, retrieved);
    const snapshotPaths = new Set(
      (
        await deps.db
          .select({ path: snapshotFiles.path })
          .from(snapshotFiles)
          .where(eq(snapshotFiles.snapshotId, snapshot.id))
      ).map((f) => f.path),
    );

    await progress(40, `Writing the lecture from ${snippets.length} code excerpts`);
    const prerequisites = concept.prerequisites.map((k) => conceptByKey.get(k)!);
    const used = new Set(
      (
        await deps.db
          .select({ key: lessons.conceptKey })
          .from(lessons)
          .where(and(eq(lessons.repositoryId, repo.id), eq(lessons.status, 'active')))
      ).map((l) => l.key),
    );
    let result;
    try {
      result = await generateLecture(
        llm,
        {
          repository: repo.fullName,
          concept: { key: concept.key, name: concept.name, description: concept.description },
          phase: { name: phase.name, description: phase.description },
          missingPrerequisites: prerequisites.filter((p) => !used.has(p.key)).map((p) => p.name),
        },
        snippets,
        snapshotPaths,
        (call) =>
          recordUsage(deps.db, {
            projectId: repo.projectId,
            repositoryId: repo.id,
            jobRunId: run.id,
            purpose: 'lecture.generate',
            provider: llm.name,
            model: call.model,
            status: call.status,
            inputTokens: call.usage?.inputTokens ?? 0,
            outputTokens: call.usage?.outputTokens ?? 0,
            costUsd: call.usage?.costUsd ?? null,
            latencyMs: call.latencyMs,
          }),
      );
    } catch (error) {
      if (error instanceof LlmError && !error.retryable)
        throw new UnrecoverableError(error.message);
      throw error;
    }

    await progress(95, 'Saving the lecture');
    const [last] = await deps.db
      .select({ version: max(lectures.version) })
      .from(lectures)
      .where(eq(lectures.lessonId, lesson.id));
    const version = (last?.version ?? 0) + 1;
    const [lecture] = await deps.db
      .insert(lectures)
      .values({
        lessonId: lesson.id,
        snapshotId: snapshot.id,
        version,
        status: result.status === 'ok' ? 'succeeded' : 'failed',
        spec: result.status === 'ok' ? { ...result.lecture } : null,
        model: result.status === 'ok' ? result.model : llm.model,
        promptVersion: LECTURE_PROMPT_VERSION,
        error: result.status === 'ok' ? null : result.reason,
        finishedAt: new Date(),
      })
      .returning();
    if (result.status !== 'ok')
      throw new UnrecoverableError(`The generated lecture was rejected: ${result.reason}`);
    const diagramJobId = await enqueueDiagrams(deps.db, repo, lecture!.id);
    const simulationJobId = await enqueueSimulation(deps.db, repo, lecture!.id);
    return {
      lectureId: lecture!.id,
      diagramJobId,
      simulationJobId,
      version,
      snippets: snippets.length,
      cited: result.lecture.sources.filter((s) => s.cited).length,
      retrieval: vector ? 'hybrid' : 'full-text',
    };
  };
}
