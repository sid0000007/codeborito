import { CONCEPTS, PHASES } from '@app/ai-engine';
import { conceptPrerequisites, concepts, phaseDefinitions, type Database } from '@app/db';
import { sql } from 'drizzle-orm';

/**
 * Upserts the phase and concept catalogs from code. Idempotent; runs at worker start so the
 * database always matches the catalog the detector was built with. Keys are never deleted:
 * stored detections may still reference retired ones.
 */
export async function seedCatalog(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(phaseDefinitions)
      .values(
        PHASES.map((p) => ({
          key: p.key,
          name: p.name,
          ordinal: p.ordinal,
          description: p.description,
          signalKinds: p.signalKinds,
        })),
      )
      .onConflictDoUpdate({
        target: phaseDefinitions.key,
        set: {
          name: sql`excluded.name`,
          ordinal: sql`excluded.ordinal`,
          description: sql`excluded.description`,
          signalKinds: sql`excluded.signal_kinds`,
          updatedAt: sql`now()`,
        },
      });
    await tx
      .insert(concepts)
      .values(
        CONCEPTS.map((c) => ({
          key: c.key,
          name: c.name,
          phaseKey: c.phase,
          description: c.description,
          signalKinds: c.signalKinds,
        })),
      )
      .onConflictDoUpdate({
        target: concepts.key,
        set: {
          name: sql`excluded.name`,
          phaseKey: sql`excluded.phase_key`,
          description: sql`excluded.description`,
          signalKinds: sql`excluded.signal_kinds`,
          updatedAt: sql`now()`,
        },
      });
    await tx.delete(conceptPrerequisites);
    const edges = CONCEPTS.flatMap((c) =>
      c.prerequisites.map((p) => ({ conceptKey: c.key, prerequisiteKey: p })),
    );
    if (edges.length) await tx.insert(conceptPrerequisites).values(edges);
  });
}
