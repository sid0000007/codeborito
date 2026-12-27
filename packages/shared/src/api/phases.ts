import { z } from 'zod';

const evidenceSchema = z.object({
  path: z.string(),
  startLine: z.number().int(),
  endLine: z.number().int(),
});

export const phaseStatusSchema = z.enum(['current', 'established', 'emerging', 'absent']);

export const citationSchema = z.discriminatedUnion('kind', [
  evidenceSchema.extend({ kind: z.literal('code') }),
  z.object({ kind: z.literal('commit'), sha: z.string(), subject: z.string() }),
]);
export type Citation = z.infer<typeof citationSchema>;

export const repositoryPhasesSchema = z.object({
  repository: z.object({ id: z.uuid(), fullName: z.string() }),
  detection: z
    .object({
      id: z.uuid(),
      status: z.enum(['running', 'succeeded', 'failed']),
      commitSha: z.string(),
      detectorVersion: z.number().int(),
      finishedAt: z.iso.datetime({ offset: true }).nullable(),
      error: z.string().nullable(),
      current: z.object({ key: z.string(), name: z.string(), description: z.string() }).nullable(),
      method: z.enum(['rules', 'llm']).nullable(),
      confidence: z.number().nullable(),
      rationale: z.string().nullable(),
      citations: z.array(citationSchema),
      /** What the LLM did; null when no provider is configured. */
      llm: z
        .object({
          status: z.enum(['accepted', 'rejected', 'error', 'skipped']),
          reason: z.string().optional(),
          model: z.string().optional(),
        })
        .nullable(),
      /** The rule engine's own pick, shown when the LLM chose differently. */
      rulePhase: z.string().nullable(),
      phases: z.array(
        z.object({
          key: z.string(),
          name: z.string(),
          ordinal: z.number().int(),
          description: z.string(),
          status: phaseStatusSchema,
          established: z.number(),
          activity: z.number(),
          evidence: z.array(evidenceSchema),
          commits: z.array(z.object({ sha: z.string(), subject: z.string() })),
        }),
      ),
      timeline: z.array(
        z.object({
          week: z.string(),
          commits: z.number().int(),
          phases: z.record(z.string(), z.number()),
          dominant: z.string().nullable(),
        }),
      ),
    })
    .nullable(),
});
export type RepositoryPhases = z.infer<typeof repositoryPhasesSchema>;

export const repositoryConceptsSchema = z.object({
  detectionId: z.uuid().nullable(),
  concepts: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      description: z.string(),
      phase: z.string(),
      phaseName: z.string(),
      confidence: z.number(),
      occurrences: z.number().int(),
      evidence: z.array(evidenceSchema),
      prerequisites: z.array(z.string()),
      /** Prerequisites the repository does not use yet. */
      missingPrerequisites: z.array(z.string()),
    }),
  ),
});
export type RepositoryConcepts = z.infer<typeof repositoryConceptsSchema>;
