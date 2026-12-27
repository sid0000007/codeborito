import { z } from 'zod';
import { jobRunSchema } from './jobs';

export const lectureSpecSchema = z.object({
  title: z.string(),
  summary: z.string(),
  objectives: z.array(z.string()),
  sections: z.array(
    z.object({
      heading: z.string(),
      body: z.string(),
      code: z
        .object({
          path: z.string(),
          startLine: z.number().int(),
          endLine: z.number().int(),
          language: z.string().nullable(),
          content: z.string(),
          note: z.string().nullable(),
        })
        .nullable(),
    }),
  ),
  takeaways: z.array(z.string()),
  quiz: z.array(
    z.object({
      question: z.string(),
      options: z.array(z.string()),
      answer: z.number().int(),
      explanation: z.string(),
    }),
  ),
  sources: z.array(
    z.object({
      path: z.string(),
      startLine: z.number().int(),
      endLine: z.number().int(),
      cited: z.boolean(),
    }),
  ),
});
export type LectureSpecDto = z.infer<typeof lectureSpecSchema>;

export const lessonProgressSchema = z.object({
  status: z.enum(['in_progress', 'completed']),
  quizCorrect: z.number().int().nullable(),
  quizTotal: z.number().int().nullable(),
  completedAt: z.iso.datetime({ offset: true }).nullable(),
});

export const lessonSummarySchema = z.object({
  id: z.uuid(),
  conceptKey: z.string(),
  title: z.string(),
  description: z.string(),
  phase: z.object({ key: z.string(), name: z.string() }),
  ordinal: z.number().int(),
  status: z.enum(['active', 'retired']),
  reason: z.string(),
  lecture: z
    .object({ status: z.enum(['running', 'succeeded', 'failed']), version: z.number().int() })
    .nullable(),
  progress: lessonProgressSchema.nullable(),
});
export type LessonSummary = z.infer<typeof lessonSummarySchema>;

export const lessonListSchema = z.object({
  lessons: z.array(lessonSummarySchema),
  /** Retrieval index of the newest snapshot. */
  index: z
    .object({
      status: z.enum(['running', 'succeeded', 'failed']),
      chunks: z.number().int(),
      embedded: z.number().int(),
      embeddingModel: z.string().nullable(),
    })
    .nullable(),
});
export type LessonList = z.infer<typeof lessonListSchema>;

export const diagramSchema = z.object({
  id: z.uuid(),
  ordinal: z.number().int(),
  kind: z.enum(['flowchart', 'sequence', 'er']),
  title: z.string(),
  caption: z.string(),
  /** Mermaid source; every stored diagram is verified to parse. */
  mermaid: z.string(),
  /** 'llm' when generated from the lecture, 'fallback' for the deterministic code map. */
  method: z.enum(['llm', 'fallback']),
  /** Code the diagram's elements point at (always from the lecture's sources). */
  refs: z.array(
    z.object({
      label: z.string(),
      path: z.string(),
      startLine: z.number().int(),
      endLine: z.number().int(),
    }),
  ),
});
export type DiagramDto = z.infer<typeof diagramSchema>;

export const simulationDtoSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  goal: z.string(),
  /** SimulationSpec (@app/simulation-engine); it passed the engine's dry run before it was stored. */
  spec: z.record(z.string(), z.unknown()),
  schemaVersion: z.number().int(),
  /** 'llm' when generated from the lecture, 'fallback' for the deterministic code walkthrough. */
  method: z.enum(['llm', 'fallback']),
  /** Code the simulation's actors stand for. */
  refs: z.array(
    z.object({
      actor: z.string(),
      label: z.string(),
      path: z.string(),
      startLine: z.number().int(),
      endLine: z.number().int(),
    }),
  ),
});
export type SimulationDto = z.infer<typeof simulationDtoSchema>;

export const lessonVideoSchema = z.object({
  /** The MP4 asset; play it from `videoUrl` (supports HTTP range requests for seeking). */
  id: z.uuid(),
  videoUrl: z.string(),
  thumbnailUrl: z.string().nullable(),
  /** WebVTT captions of the narration. */
  captionsUrl: z.string().nullable(),
  durationMs: z.number().int(),
  /** 'llm' when the narration script was written by the model, 'fallback' when built from the lecture. */
  method: z.enum(['llm', 'fallback']),
  voice: z.string(),
  /** Scene start/end times, for chapters. */
  scenes: z.array(
    z.object({
      index: z.number().int(),
      heading: z.string(),
      startMs: z.number().int(),
      endMs: z.number().int(),
    }),
  ),
  createdAt: z.iso.datetime(),
});
export type LessonVideo = z.infer<typeof lessonVideoSchema>;

export const lessonDetailSchema = z.object({
  lesson: lessonSummarySchema,
  repository: z.object({ id: z.uuid(), fullName: z.string() }),
  prerequisites: z.array(
    z.object({ key: z.string(), name: z.string(), lessonId: z.uuid().nullable() }),
  ),
  lecture: z
    .object({
      id: z.uuid(),
      version: z.number().int(),
      status: z.enum(['running', 'succeeded', 'failed']),
      model: z.string().nullable(),
      commitSha: z.string(),
      error: z.string().nullable(),
      createdAt: z.iso.datetime({ offset: true }),
      spec: lectureSpecSchema.nullable(),
      /**
       * Set when code this lecture shows or cites changed in a newer commit; the worker
       * regenerates such lectures automatically (up to a cap) when an LLM is configured.
       */
      outdated: z
        .object({ changedPaths: z.array(z.string()), latestCommitSha: z.string() })
        .nullable(),
    })
    .nullable(),
  /** The newest lecture job for this lesson, to show progress or a failure. */
  job: jobRunSchema.nullable(),
  /** Diagrams of the shown lecture (generated after it). */
  diagrams: z.array(diagramSchema),
  /** The newest diagram job for the shown lecture. */
  diagramJob: jobRunSchema.nullable(),
  /** The interactive simulation of the shown lecture, generated after it. */
  simulation: simulationDtoSchema.nullable(),
  /** The newest simulation job for the shown lecture. */
  simulationJob: jobRunSchema.nullable(),
  /** The narrated video of the shown lecture; made on request (POST /lessons/:id/video). */
  video: lessonVideoSchema.nullable(),
  /** The newest video job for the shown lecture. */
  videoJob: jobRunSchema.nullable(),
  /** False when the server has no text-to-speech configured (TTS_PROVIDER=none). */
  videoEnabled: z.boolean(),
});
export type LessonDetail = z.infer<typeof lessonDetailSchema>;

export const lessonProgressInputSchema = z.object({
  status: z.enum(['in_progress', 'completed']),
  quizCorrect: z.number().int().min(0).optional(),
  quizTotal: z.number().int().min(1).optional(),
});
export type LessonProgressInput = z.infer<typeof lessonProgressInputSchema>;

export const videoRequestSchema = z.object({ force: z.boolean().optional() });
