import { z } from 'zod';

export const tutorCitationSchema = z.discriminatedUnion('kind', [
  z.object({
    id: z.string(),
    kind: z.literal('code'),
    path: z.string(),
    startLine: z.number().int(),
    endLine: z.number().int(),
  }),
  z.object({ id: z.string(), kind: z.literal('lesson'), lessonId: z.uuid(), title: z.string() }),
]);
export type TutorCitationDto = z.infer<typeof tutorCitationSchema>;

export const tutorMessageSchema = z.object({
  id: z.uuid(),
  role: z.enum(['user', 'assistant']),
  /** Markdown; assistant text contains `[S1]`/`[L1]` markers matching `citations`. */
  content: z.string(),
  /** Every citation names a source the tutor was given (unknown markers are removed). */
  citations: z.array(tutorCitationSchema),
  status: z.enum(['streaming', 'complete', 'failed']),
  error: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type TutorMessageDto = z.infer<typeof tutorMessageSchema>;

export const conversationSummarySchema = z.object({
  id: z.uuid(),
  repositoryId: z.uuid(),
  title: z.string(),
  messages: z.number().int(),
  updatedAt: z.iso.datetime(),
});
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const conversationListSchema = z.object({
  conversations: z.array(conversationSummarySchema),
  /** False when the tutor is unavailable (no OPENROUTER_API_KEY on the API). */
  enabled: z.boolean(),
});

export const conversationDetailSchema = z.object({
  conversation: conversationSummarySchema,
  repository: z.object({ id: z.uuid(), fullName: z.string() }),
  messages: z.array(tutorMessageSchema),
});
export type ConversationDetail = z.infer<typeof conversationDetailSchema>;

export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(100).optional(),
});
export const askSchema = z.object({ content: z.string().trim().min(1).max(2000) });

/**
 * Server-sent events of POST /conversations/:id/messages (event name → data):
 * - `user`: the saved question (TutorMessage)
 * - `delta`: `{ text }`, a piece of the answer as it is written (markers may be invalid until `done`)
 * - `done`: the stored answer (TutorMessage) with checked citations; replaces the streamed text
 * - `error`: `{ code, message }`; the answer, if started, is stored as failed
 */
export const tutorDeltaSchema = z.object({ text: z.string() });
export const tutorErrorEventSchema = z.object({ code: z.string(), message: z.string() });
