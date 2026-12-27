import { z } from 'zod';

/** Bump when the prompt or the answer schema changes; stored with each lecture. */
export const LECTURE_PROMPT_VERSION = 1;

/** A piece of the learner's code offered to the model, with exact lines. */
export interface Snippet {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  language: string | null;
  symbol: string | null;
  content: string;
}

/** What the model must return: sections refer to code only by snippet id. */
export const lectureAnswerSchema = z.object({
  title: z.string().trim().min(3).max(120),
  summary: z.string().trim().min(10).max(800),
  objectives: z.array(z.string().trim().min(3).max(200)).min(2).max(5),
  sections: z
    .array(
      z.object({
        heading: z.string().trim().min(2).max(120),
        body: z.string().trim().min(20).max(2500),
        snippet: z.string().nullable(),
        snippetNote: z.string().trim().max(600).nullable(),
      }),
    )
    .min(3)
    .max(7),
  takeaways: z.array(z.string().trim().min(3).max(300)).min(2).max(6),
  quiz: z
    .array(
      z.object({
        question: z.string().trim().min(5).max(400),
        options: z.array(z.string().trim().min(1).max(200)).length(4),
        answer: z.number().int().min(0).max(3),
        explanation: z.string().trim().min(5).max(600),
      }),
    )
    .min(2)
    .max(4),
});
export type LectureAnswer = z.infer<typeof lectureAnswerSchema>;

/** JSON Schema sent to the provider (strict mode: every field required, nulls explicit). */
export const lectureJsonSchema = {
  name: 'lecture',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'summary', 'objectives', 'sections', 'takeaways', 'quiz'],
    properties: {
      title: { type: 'string' },
      summary: { type: 'string' },
      objectives: { type: 'array', items: { type: 'string' } },
      sections: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['heading', 'body', 'snippet', 'snippetNote'],
          properties: {
            heading: { type: 'string' },
            body: { type: 'string' },
            snippet: { type: ['string', 'null'] },
            snippetNote: { type: ['string', 'null'] },
          },
        },
      },
      takeaways: { type: 'array', items: { type: 'string' } },
      quiz: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['question', 'options', 'answer', 'explanation'],
          properties: {
            question: { type: 'string' },
            options: { type: 'array', items: { type: 'string' } },
            answer: { type: 'integer' },
            explanation: { type: 'string' },
          },
        },
      },
    },
  },
};

/** The stored lecture: snippet ids are resolved to the real code they stand for. */
export interface LectureSpec {
  title: string;
  summary: string;
  objectives: string[];
  sections: {
    heading: string;
    body: string;
    code: {
      path: string;
      startLine: number;
      endLine: number;
      language: string | null;
      content: string;
      note: string | null;
    } | null;
  }[];
  takeaways: string[];
  quiz: { question: string; options: string[]; answer: number; explanation: string }[];
  /** Every snippet the model was shown, cited or not. */
  sources: { path: string; startLine: number; endLine: number; cited: boolean }[];
} // prettier-ignore
