import {
  type Adjudication,
  adjudicatePhase,
  type Citation,
  detectPhases,
  type LlmProvider,
  mapConcepts,
  PHASE_DETECTOR_VERSION,
  PHASE_PROMPT_VERSION,
  planLessons,
} from '@app/ai-engine';
import {
  analysisRuns,
  commits,
  detectedSignals,
  type DetectionResult,
  lessons,
  llmUsage,
  phaseDetections,
  repositoryConcepts,
  repositorySnapshots,
} from '@app/db';
import { UnrecoverableError } from 'bullmq';
import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type JobHandler, SkipJob } from '../jobs/runtime';
import {
  ensureCommit,
  loadMonitoredRepository,
  type RepositoryAccessDeps,
} from './repository-access';
import { overLlmBudget } from './llm-usage';
import { snapshotSource } from './snapshot-source';

export interface DetectDeps extends RepositoryAccessDeps {
  llm: LlmProvider | null;
  /** Rolling 24-hour spend cap across all LLM calls. */
  llmDailyBudgetUsd: number;
  llmProjectDailyBudgetUsd?: number;
}

const payloadSchema = z.object({ analysisRunId: z.uuid() });
const HISTORY_COMMITS = 200;

/**
 * repo.detect: score phases with the rule engine, let the LLM choose among the top candidates
 * when one is configured (its answer is validated against the evidence it was shown), map
 * concepts, and store one detection per (analysis run, detector version).
 */
export function repoDetectHandler(deps: DetectDeps): JobHandler {
  return async ({ run, progress }) => {
    const payload = payloadSchema.safeParse(run.payload);
    if (!payload.success || !run.repositoryId)
      throw new UnrecoverableError('repo.detect requires an analysisRunId');
    const repo = await loadMonitoredRepository(deps.db, run.repositoryId);
    const [analysis] = await deps.db
      .select({
        id: analysisRuns.id,
        status: analysisRuns.status,
        fileKinds: analysisRuns.fileKinds,
        snapshotId: analysisRuns.snapshotId,
        commitSha: repositorySnapshots.commitSha,
      })
      .from(analysisRuns)
      .innerJoin(repositorySnapshots, eq(repositorySnapshots.id, analysisRuns.snapshotId))
      .where(
        and(
          eq(analysisRuns.id, payload.data.analysisRunId),
          eq(repositorySnapshots.repositoryId, repo.id),
        ),
      );
    if (!analysis) throw new SkipJob('The analysis no longer exists.');
    if (analysis.status !== 'succeeded') throw new SkipJob('The analysis has not succeeded.');

    const [inserted] = await deps.db
      .insert(phaseDetections)
      .values({
        repositoryId: repo.id,
        snapshotId: analysis.snapshotId,
        analysisRunId: analysis.id,
        detectorVersion: PHASE_DETECTOR_VERSION,
        status: 'running',
      })
      .onConflictDoNothing()
      .returning();
    const [detection] = inserted
      ? [inserted]
      : await deps.db
          .select()
          .from(phaseDetections)
          .where(
            and(
              eq(phaseDetections.analysisRunId, analysis.id),
              eq(phaseDetections.detectorVersion, PHASE_DETECTOR_VERSION),
            ),
          );
    if (!detection) throw new Error('phase detection not recorded');
    if (detection.status === 'succeeded') throw new SkipJob('Phases are already detected.');
    if (detection.status === 'failed')
      await deps.db
        .update(phaseDetections)
        .set({ status: 'running', error: null })
        .where(eq(phaseDetections.id, detection.id));

    try {
      await progress(10, 'Scoring phases from code signals and commit history');
      const [signals, history] = await Promise.all([
        deps.db
          .select()
          .from(detectedSignals)
          .where(eq(detectedSignals.analysisRunId, analysis.id)),
        deps.db
          .select({
            sha: commits.sha,
            authoredAt: commits.authoredAt,
            subject: commits.subject,
            files: commits.files,
          })
          .from(commits)
          .where(eq(commits.repositoryId, repo.id))
          .orderBy(desc(commits.authoredAt))
          .limit(HISTORY_COMMITS),
      ]);
      const rules = detectPhases({
        signals,
        fileKinds: analysis.fileKinds ?? {},
        commits: history,
      });
      const concepts = mapConcepts(signals);

      const adjudication = await adjudicate(deps, repo, analysis, rules, run.id, progress);

      const accepted = adjudication.status === 'accepted' ? adjudication : null;
      const current = rules.phases.find((p) => p.key === rules.currentPhase);
      const ruleCitations: Citation[] = current
        ? [
            ...current.evidence.slice(0, 3).map((e) => ({ kind: 'code' as const, ...e })),
            ...current.commits.slice(0, 3).map((c) => ({ kind: 'commit' as const, ...c })),
          ]
        : [];
      const result: DetectionResult = {
        phases: rules.phases.map((p) => ({
          key: p.key,
          established: p.established,
          activity: p.activity,
          status: accepted ? (p.key === accepted.phase ? 'current' : demote(p.status)) : p.status,
          evidence: p.evidence,
          commits: p.commits,
        })),
        timeline: rules.timeline,
        rules: {
          phase: rules.currentPhase,
          confidence: rules.confidence,
          margin: rules.margin,
          rationale: rules.rationale,
        },
        llm:
          adjudication.status === 'skipped' && !deps.llm
            ? null
            : {
                status: adjudication.status,
                ...(adjudication.status !== 'accepted' && { reason: adjudication.reason }),
                ...('model' in adjudication && { model: adjudication.model }),
                promptVersion: PHASE_PROMPT_VERSION,
              },
        citations: accepted ? accepted.citations : ruleCitations,
      };

      await progress(90, 'Saving phases and concepts');
      await deps.db.transaction(async (tx) => {
        await tx.delete(repositoryConcepts).where(eq(repositoryConcepts.detectionId, detection.id));
        if (concepts.length)
          await tx.insert(repositoryConcepts).values(
            concepts.map((c) => ({
              detectionId: detection.id,
              conceptKey: c.key,
              confidence: c.confidence,
              occurrences: c.occurrences,
              evidence: c.evidence,
            })),
          );
        // Lesson plan: one lesson per concept in use; concepts no longer used are retired.
        const plan = planLessons(
          concepts.map((c) => c.key),
          accepted?.phase ?? rules.currentPhase,
        );
        if (plan.length)
          await tx
            .insert(lessons)
            .values(
              plan.map((p) => ({
                repositoryId: repo.id,
                conceptKey: p.conceptKey,
                phaseKey: p.phaseKey,
                detectionId: detection.id,
                ordinal: p.ordinal,
                reason: p.reason,
              })),
            )
            .onConflictDoUpdate({
              target: [lessons.repositoryId, lessons.conceptKey],
              set: {
                phaseKey: sql`excluded.phase_key`,
                detectionId: sql`excluded.detection_id`,
                ordinal: sql`excluded.ordinal`,
                reason: sql`excluded.reason`,
                status: 'active',
                updatedAt: sql`now()`,
              },
            });
        await tx
          .update(lessons)
          .set({ status: 'retired', detectionId: detection.id, updatedAt: new Date() })
          .where(
            and(
              eq(lessons.repositoryId, repo.id),
              plan.length
                ? notInArray(
                    lessons.conceptKey,
                    plan.map((p) => p.conceptKey),
                  )
                : undefined,
            ),
          );
        await tx
          .update(phaseDetections)
          .set({
            status: 'succeeded',
            currentPhase: accepted?.phase ?? rules.currentPhase,
            method: accepted ? 'llm' : 'rules',
            confidence: accepted ? Math.min(0.95, accepted.confidence) : rules.confidence,
            rationale: accepted?.rationale ?? rules.rationale,
            result,
            error: null,
            finishedAt: new Date(),
          })
          .where(eq(phaseDetections.id, detection.id));
      });
      return {
        detectionId: detection.id,
        phase: accepted?.phase ?? rules.currentPhase,
        method: accepted ? 'llm' : 'rules',
        llm: adjudication.status,
        concepts: concepts.length,
        lessons: concepts.length,
      };
    } catch (error) {
      await deps.db
        .update(phaseDetections)
        .set({
          status: 'failed',
          error: error instanceof Error ? error.message.slice(0, 1000) : 'failed',
        })
        .where(eq(phaseDetections.id, detection.id));
      throw error;
    }
  };
}

/** A phase the LLM did not pick keeps its rule status, but cannot remain "current". */
const demote = (status: string) => (status === 'current' ? 'established' : status);

async function adjudicate(
  deps: DetectDeps,
  repo: Awaited<ReturnType<typeof loadMonitoredRepository>>,
  analysis: { snapshotId: string; commitSha: string },
  rules: ReturnType<typeof detectPhases>,
  jobRunId: string,
  progress: (pct: number, message: string) => Promise<void>,
): Promise<Adjudication> {
  const llm = deps.llm;
  if (!llm) return { status: 'skipped', reason: 'no LLM provider is configured' };
  if (await overLlmBudget(deps, repo.projectId))
    return { status: 'skipped', reason: 'the daily LLM budget is used up' };

  await progress(40, 'Asking the model to weigh the top candidate phases');
  const dir = await ensureCommit(deps, repo, analysis.commitSha);
  const source = await snapshotSource(deps.db, dir, analysis.snapshotId);
  const result = await adjudicatePhase(llm, rules, {
    snapshotPaths: new Set(source.entries.map((e) => e.path)),
    // Only files the analyzers were allowed to read may be excerpted.
    readFiles: (paths) => source.read(paths.filter((p) => source.analysed.has(p))),
  });
  if (result.status !== 'skipped') {
    const usage = result.usage;
    await deps.db.insert(llmUsage).values({
      projectId: repo.projectId,
      repositoryId: repo.id,
      jobRunId,
      purpose: 'phase.adjudicate',
      provider: llm.name,
      model: 'model' in result ? result.model : llm.model,
      status: result.status === 'accepted' ? 'ok' : result.status,
      inputTokens: usage?.inputTokens ?? 0,
      outputTokens: usage?.outputTokens ?? 0,
      costUsd: usage?.costUsd ?? null,
      latencyMs: 'latencyMs' in result ? result.latencyMs : null,
    });
  }
  return result;
}
