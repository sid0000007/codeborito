import {
  CHUNKER_VERSION,
  DIAGRAM_ENGINE_VERSION,
  PHASE_DETECTOR_VERSION,
  SIMULATION_SCHEMA_VERSION,
} from '@app/ai-engine';
import {
  detectDedupeKey,
  diagramDedupeKey,
  simulationDedupeKey,
  enqueueJob,
  type Executor,
  indexDedupeKey,
  phaseDetections,
  ragIndexes,
} from '@app/db';
import { and, eq } from 'drizzle-orm';

/** Queues phase detection for an analysis run unless the current detector already ran on it. */
export async function enqueueDetection(
  db: Executor,
  repo: { id: string; projectId: string },
  analysisRunId: string,
): Promise<string | null> {
  const [done] = await db
    .select({ status: phaseDetections.status })
    .from(phaseDetections)
    .where(
      and(
        eq(phaseDetections.analysisRunId, analysisRunId),
        eq(phaseDetections.detectorVersion, PHASE_DETECTOR_VERSION),
      ),
    );
  if (done?.status === 'succeeded') return null;
  const { job } = await enqueueJob(db, {
    kind: 'repo.detect',
    projectId: repo.projectId,
    repositoryId: repo.id,
    dedupeKey: detectDedupeKey(analysisRunId, PHASE_DETECTOR_VERSION),
    payload: { analysisRunId },
  });
  return job.id;
}

/** Queues retrieval indexing for a snapshot unless the current chunker already indexed it. */
export async function enqueueIndex(
  db: Executor,
  repo: { id: string; projectId: string },
  snapshotId: string,
): Promise<string | null> {
  const [done] = await db
    .select({ status: ragIndexes.status })
    .from(ragIndexes)
    .where(
      and(eq(ragIndexes.snapshotId, snapshotId), eq(ragIndexes.chunkerVersion, CHUNKER_VERSION)),
    );
  if (done?.status === 'succeeded') return null;
  const { job } = await enqueueJob(db, {
    kind: 'repo.index',
    projectId: repo.projectId,
    repositoryId: repo.id,
    dedupeKey: indexDedupeKey(snapshotId, CHUNKER_VERSION),
    payload: { snapshotId },
  });
  return job.id;
}

/** Queues diagrams for a lecture that just succeeded. */
export async function enqueueDiagrams(
  db: Executor,
  repo: { id: string; projectId: string },
  lectureId: string,
  force = false,
): Promise<string> {
  const { job } = await enqueueJob(db, {
    kind: 'diagram.generate',
    projectId: repo.projectId,
    repositoryId: repo.id,
    dedupeKey: diagramDedupeKey(lectureId, DIAGRAM_ENGINE_VERSION),
    payload: { lectureId, ...(force && { force: true }) },
  });
  return job.id;
}

/** Queues the simulation for a lecture that just succeeded. */
export async function enqueueSimulation(
  db: Executor,
  repo: { id: string; projectId: string },
  lectureId: string,
): Promise<string> {
  const { job } = await enqueueJob(db, {
    kind: 'simulation.generate',
    projectId: repo.projectId,
    repositoryId: repo.id,
    dedupeKey: simulationDedupeKey(lectureId, SIMULATION_SCHEMA_VERSION),
    payload: { lectureId },
  });
  return job.id;
}
