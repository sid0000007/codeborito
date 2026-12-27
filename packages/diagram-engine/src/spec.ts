import { z } from 'zod';

/** Bump when the spec shape or the Mermaid output changes. */
export const DIAGRAM_ENGINE_VERSION = 1;

const id = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/, 'ids are letters, digits and _ (max 40)');
const label = z.string().trim().min(1).max(80);
/** A pointer from a diagram element to code; resolved against the lecture's sources. */
const ref = z
  .string()
  .regex(/^S\d{1,2}$/)
  .nullable();

export const flowchartSpecSchema = z.object({
  kind: z.literal('flowchart'),
  direction: z.enum(['LR', 'TD']),
  nodes: z
    .array(
      z.object({
        id,
        label,
        shape: z.enum(['box', 'round', 'database', 'decision', 'queue', 'external']),
        ref,
      }),
    )
    .min(2)
    .max(16),
  edges: z
    .array(
      z.object({
        from: id,
        to: id,
        label: z.string().trim().max(40).nullable(),
        style: z.enum(['solid', 'dashed']),
      }),
    )
    .min(1)
    .max(24),
  groups: z.array(z.object({ id, label, nodes: z.array(id).min(1) })).max(5),
});

export const sequenceSpecSchema = z.object({
  kind: z.literal('sequence'),
  participants: z
    .array(z.object({ id, label, type: z.enum(['actor', 'participant', 'database']), ref }))
    .min(2)
    .max(8),
  steps: z
    .array(
      z.object({
        from: id,
        to: id,
        label: z.string().trim().min(1).max(60),
        kind: z.enum(['call', 'async', 'reply']),
      }),
    )
    .min(1)
    .max(20),
});

export const erSpecSchema = z.object({
  kind: z.literal('er'),
  entities: z
    .array(
      z.object({
        id,
        fields: z
          .array(
            z.object({
              name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,39}$/),
              type: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,19}$/),
              key: z.enum(['PK', 'FK', 'UK']).nullable(),
            }),
          )
          .max(12),
        ref,
      }),
    )
    .min(1)
    .max(10),
  relations: z
    .array(
      z.object({
        from: id,
        to: id,
        cardinality: z.enum(['one-to-one', 'one-to-many', 'many-to-many']),
        label: z.string().trim().min(1).max(30),
      }),
    )
    .max(15),
});

export const diagramSpecSchema = z.discriminatedUnion('kind', [
  flowchartSpecSchema,
  sequenceSpecSchema,
  erSpecSchema,
]);
export type DiagramSpec = z.infer<typeof diagramSpecSchema>;
export type FlowchartSpec = z.infer<typeof flowchartSpecSchema>;
export type SequenceSpec = z.infer<typeof sequenceSpecSchema>;
export type ErSpec = z.infer<typeof erSpecSchema>;

/** A diagram as the LLM returns it: a spec plus a title and caption. */
export const diagramAnswerSchema = z.object({
  title: z.string().trim().min(3).max(100),
  caption: z.string().trim().min(10).max(400),
  diagram: diagramSpecSchema,
});
export type DiagramAnswer = z.infer<typeof diagramAnswerSchema>;

/** Elements of a spec that may carry a code ref. */
export function specRefs(spec: DiagramSpec): { id: string; label: string; ref: string }[] {
  const items =
    spec.kind === 'flowchart'
      ? spec.nodes
      : spec.kind === 'sequence'
        ? spec.participants
        : spec.entities.map((e) => ({ ...e, label: e.id }));
  return items.flatMap((i) => (i.ref ? [{ id: i.id, label: i.label, ref: i.ref }] : []));
}
