import { z } from 'zod';

/** Bump when the spec format or engine semantics change. Stored with every simulation. */
export const SIMULATION_SCHEMA_VERSION = 1;
/** Hard cap on executed steps per run, whatever the spec says. */
export const MAX_STEPS_CAP = 300;

const id = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/, 'ids are letters, digits and _ (max 32)');
const expr = z.string().trim().min(1).max(200);

export const variableSchema = z.object({
  name: id,
  type: z.enum(['number', 'boolean', 'string', 'list']),
  /** An expression evaluated once, before inputs are applied (e.g. `0`, `"idle"`, `[]`). */
  initial: expr,
});

export const controlSchema = z.object({
  /** The variable this control sets before the run starts. */
  variable: id,
  label: z.string().trim().min(1).max(60),
  kind: z.enum(['toggle', 'slider', 'choice']),
  min: z.number().nullable(),
  max: z.number().nullable(),
  step: z.number().positive().nullable(),
  options: z.array(z.string().trim().min(1).max(40)).max(6).nullable(),
});

export const actorSchema = z.object({
  id,
  label: z.string().trim().min(1).max(40),
  kind: z.enum([
    'client',
    'server',
    'database',
    'queue',
    'cache',
    'worker',
    'external',
    'component',
  ]),
  /** Source id (S1..) of the code this actor stands for, or null. */
  ref: z
    .string()
    .regex(/^S\d{1,2}$/)
    .nullable(),
});

export const stepSchema = z.object({
  id,
  /** Skip this step unless the condition holds (null: always run). */
  when: expr.nullable(),
  /** The actor doing the work in this step (highlighted), or null. */
  actor: id.nullable(),
  /** A message drawn between two actors, or null. */
  message: z.object({ from: id, to: id, label: z.string().trim().min(1).max(50) }).nullable(),
  /** Assignments, applied in order; later ones see earlier results. */
  set: z.array(z.object({ variable: id, value: expr })).max(6),
  /** What happens, shown to the learner. `{expr}` is replaced by its value. */
  narration: z.string().trim().min(1).max(300),
  /** Step to continue at (null: the next step in order). Loops are allowed but capped. */
  next: id.nullable(),
  /** Finish after this step. */
  end: z.boolean(),
});

export const simulationSpecSchema = z.object({
  title: z.string().trim().min(3).max(100),
  /** What to try with the controls. */
  goal: z.string().trim().min(10).max(300),
  seed: z
    .number()
    .int()
    .min(0)
    .max(2 ** 31 - 1),
  maxSteps: z.number().int().min(1).max(MAX_STEPS_CAP),
  variables: z.array(variableSchema).max(12),
  controls: z.array(controlSchema).max(4),
  actors: z.array(actorSchema).min(1).max(8),
  steps: z.array(stepSchema).min(2).max(30),
  /** Variables shown in the player's state panel (all when empty). */
  watch: z.array(id).max(8),
});

export type SimulationSpec = z.infer<typeof simulationSpecSchema>;
export type SimVariable = z.infer<typeof variableSchema>;
export type SimControl = z.infer<typeof controlSchema>;
export type SimActor = z.infer<typeof actorSchema>;
export type SimStep = z.infer<typeof stepSchema>;

/** Values a simulation variable can hold. Lists hold scalars only. */
export type Scalar = number | boolean | string;
export type Value = Scalar | Scalar[];
