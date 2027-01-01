import { z } from 'zod';

/**
 * `GET /api/v1/local`: only served by the local CLI (`codeborito`). It tells the panel that it
 * runs on the learner's machine without GitHub, which project it shows and where the AI runs.
 * The hosted product answers 404; the CLI answers 401 until the one-time sign-in link is used.
 */
export const localInfoSchema = z.object({
  mode: z.literal('local'),
  /** The one repository the CLI follows: the panel links lessons and the tutor to it. */
  project: z.object({ name: z.string(), branch: z.string(), repositoryId: z.string() }),
  ai: z.object({
    configured: z.boolean(),
    /** e.g. "Ollama · qwen2.5-coder:7b"; null when no AI is configured. */
    label: z.string().nullable(),
    /** True when the model runs on this machine: code never leaves it. */
    local: z.boolean(),
    embeddings: z.boolean(),
  }),
});
export type LocalInfo = z.infer<typeof localInfoSchema>;
