import {
  generateSimulation,
  type LectureSpec,
  type LlmProvider,
  LlmError,
  SIMULATION_PROMPT_VERSION,
  SIMULATION_SCHEMA_VERSION,
} from '@app/ai-engine';
import { lectures, lessons, simulations } from '@app/db';
import { UnrecoverableError } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { type JobHandler, SkipJob } from '../jobs/runtime';
import { overLlmBudget, recordUsage } from './llm-usage';
import { loadMonitoredRepository, type RepositoryAccessDeps } from './repository-access';

export interface SimulationDeps extends RepositoryAccessDeps {
  llm: LlmProvider | null;
  llmDailyBudgetUsd: number;
  llmProjectDailyBudgetUsd?: number;
}

const payloadSchema = z.object({ lectureId: z.uuid(), force: z.boolean().optional() });

/**
 * simulation.generate: an interactive simulation for a succeeded lecture. The LLM's spec must
 * pass the engine's dry run (every control combination ends without errors), with up to two
 * repairs; otherwise, or without an LLM or budget, the code walkthrough is stored.
 */
export function simulationGenerateHandler(deps: SimulationDeps): JobHandler {
  return async ({ run, progress }) => {
    const payload = payloadSchema.safeParse(run.payload);
    if (!payload.success || !run.repositoryId)
      throw new UnrecoverableError('simulation.generate requires a lectureId');
    const repo = await loadMonitoredRepository(deps.db, run.repositoryId);
    const [row] = await deps.db
      .select({ lecture: lectures })
      .from(lectures)
      .innerJoin(lessons, eq(lessons.id, lectures.lessonId))
      .where(and(eq(lectures.id, payload.data.lectureId), eq(lessons.repositoryId, repo.id)));
    if (!row) throw new SkipJob('The lecture no longer exists.');
    if (row.lecture.status !== 'succeeded' || !row.lecture.spec)
      throw new SkipJob('The lecture has no content to simulate.');
    if (!payload.data.force) {
      const [existing] = await deps.db
        .select({ id: simulations.id })
        .from(simulations)
        .where(eq(simulations.lectureId, row.lecture.id));
      if (existing) throw new SkipJob('This lecture already has a simulation.');
    }
    const lecture = row.lecture.spec as unknown as LectureSpec;
    const llm = deps.llm && !(await overLlmBudget(deps, repo.projectId)) ? deps.llm : null;
    await progress(20, llm ? 'Designing the simulation' : 'Building the code walkthrough');
    let result;
    try {
      result = await generateSimulation(llm, lecture, (call) =>
        recordUsage(deps.db, {
          projectId: repo.projectId,
          repositoryId: repo.id,
          jobRunId: run.id,
          purpose: 'simulation.generate',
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
    await progress(90, 'Saving the simulation');
    const { simulation } = result;
    const values = {
      title: simulation.spec.title,
      spec: { ...simulation.spec },
      schemaVersion: SIMULATION_SCHEMA_VERSION,
      // generateSimulation only returns specs whose dry run passed.
      dryRunPassed: true,
      dryRuns: simulation.dryRuns,
      method: simulation.method,
      refs: simulation.refs,
      promptVersion: simulation.method === 'llm' ? SIMULATION_PROMPT_VERSION : null,
      model: simulation.method === 'llm' ? (llm?.model ?? null) : null,
      updatedAt: new Date(),
    };
    const [saved] = await deps.db
      .insert(simulations)
      .values({ lectureId: row.lecture.id, ...values })
      .onConflictDoUpdate({ target: simulations.lectureId, set: values })
      .returning({ id: simulations.id });
    return {
      simulationId: saved!.id,
      method: simulation.method,
      attempts: result.attempts,
      dryRuns: simulation.dryRuns,
    };
  };
}
