import {
  DIAGRAM_ENGINE_VERSION,
  DIAGRAM_PROMPT_VERSION,
  generateDiagrams,
  type LectureSpec,
  type LlmProvider,
  LlmError,
} from '@app/ai-engine';
import { parseMermaid } from '@app/diagram-engine';
import { diagrams, lectures, lessons } from '@app/db';
import { UnrecoverableError } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { type JobHandler, SkipJob } from '../jobs/runtime';
import { overLlmBudget, recordUsage } from './llm-usage';
import { loadMonitoredRepository, type RepositoryAccessDeps } from './repository-access';

export interface DiagramDeps extends RepositoryAccessDeps {
  llm: LlmProvider | null;
  llmDailyBudgetUsd: number;
  llmProjectDailyBudgetUsd?: number;
}

const payloadSchema = z.object({ lectureId: z.uuid(), force: z.boolean().optional() });

/**
 * diagram.generate: diagrams for a succeeded lecture. The LLM proposes specs that must pass
 * validation and Mermaid's parser (with up to two repairs); otherwise, or without an LLM or
 * budget, the deterministic code map is stored. Only parsed diagrams are ever written.
 */
export function diagramGenerateHandler(deps: DiagramDeps): JobHandler {
  return async ({ run, progress }) => {
    const payload = payloadSchema.safeParse(run.payload);
    if (!payload.success || !run.repositoryId)
      throw new UnrecoverableError('diagram.generate requires a lectureId');
    const repo = await loadMonitoredRepository(deps.db, run.repositoryId);
    const [row] = await deps.db
      .select({ lecture: lectures })
      .from(lectures)
      .innerJoin(lessons, eq(lessons.id, lectures.lessonId))
      .where(and(eq(lectures.id, payload.data.lectureId), eq(lessons.repositoryId, repo.id)));
    if (!row) throw new SkipJob('The lecture no longer exists.');
    if (row.lecture.status !== 'succeeded' || !row.lecture.spec)
      throw new SkipJob('The lecture has no content to draw.');
    if (!payload.data.force) {
      const [existing] = await deps.db
        .select({ id: diagrams.id })
        .from(diagrams)
        .where(eq(diagrams.lectureId, row.lecture.id))
        .limit(1);
      if (existing) throw new SkipJob('This lecture already has diagrams.');
    }
    const lecture = row.lecture.spec as unknown as LectureSpec;

    const llm = deps.llm && !(await overLlmBudget(deps, repo.projectId)) ? deps.llm : null;
    await progress(20, llm ? 'Drawing diagrams' : 'Drawing the code map');
    let result;
    try {
      result = await generateDiagrams(llm, lecture, parseMermaid, (call) =>
        recordUsage(deps.db, {
          projectId: repo.projectId,
          repositoryId: repo.id,
          jobRunId: run.id,
          purpose: 'diagram.generate',
          provider: llm!.name,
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
    await progress(90, 'Saving diagrams');
    await deps.db.transaction(async (tx) => {
      await tx.delete(diagrams).where(eq(diagrams.lectureId, row.lecture.id));
      await tx.insert(diagrams).values(
        result.diagrams.map((d, i) => ({
          lectureId: row.lecture.id,
          ordinal: i + 1,
          kind: d.kind,
          title: d.title,
          caption: d.caption,
          spec: { ...d.spec },
          mermaidSource: d.mermaid,
          // generateDiagrams only returns diagrams Mermaid parsed.
          isValid: true,
          method: d.method,
          refs: d.refs,
          engineVersion: DIAGRAM_ENGINE_VERSION,
          promptVersion: d.method === 'llm' ? DIAGRAM_PROMPT_VERSION : null,
          model: d.method === 'llm' ? (llm?.model ?? null) : null,
        })),
      );
    });
    return {
      diagrams: result.diagrams.map((d) => `${d.kind}:${d.method}`),
      attempts: result.attempts,
      rejected: result.problems.length,
    };
  };
}
