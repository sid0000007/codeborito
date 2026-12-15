import { z } from 'zod';

/**
 * Standard API response envelope.
 *   success: { data, meta? }
 *   failure: { error: { code, message, details?, requestId? } }
 */
export const apiErrorSchema = z.object({
  // Kept as a plain string so clients tolerate codes added in later phases.
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
  requestId: z.string().optional(),
});

export const apiErrorBodySchema = z.object({ error: apiErrorSchema });

export const apiMetaSchema = z.record(z.string(), z.unknown());

export function apiSuccessSchema<T extends z.ZodType>(data: T) {
  return z.object({ data, meta: apiMetaSchema.optional() });
}

export type ApiError = z.infer<typeof apiErrorSchema>;
export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;
export type ApiMeta = z.infer<typeof apiMetaSchema>;
export interface ApiSuccess<T> {
  data: T;
  meta?: ApiMeta;
}
