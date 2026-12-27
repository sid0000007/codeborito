import { z } from 'zod';

/** Bump when the scene format, layout or encoding changes (stored with every video). */
export const VIDEO_RENDERER_VERSION = 1;
/** Videos stay short: about three minutes of narration at a normal pace. */
export const MAX_TOTAL_WORDS = 480;

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

export const codeBlockSchema = z.object({
  path: z.string().min(1),
  startLine: z.number().int().min(1),
  endLine: z.number().int().min(1),
  language: z.string().nullable(),
  content: z.string(),
  /** Absolute line numbers to highlight, or null. */
  highlight: z.tuple([z.number().int(), z.number().int()]).nullable(),
});
export type CodeBlock = z.infer<typeof codeBlockSchema>;

export const sceneSchema = z.object({
  kind: z.enum(['title', 'code', 'points', 'summary']),
  heading: z.string().trim().min(1).max(90),
  /** Spoken text for this scene; the scene lasts exactly as long as its audio. */
  narration: z
    .string()
    .trim()
    .min(1)
    .max(700)
    .refine((t) => words(t) >= 3 && words(t) <= 110, 'narration must be 3-110 words'),
  bullets: z.array(z.string().trim().min(1).max(120)).max(5),
  code: codeBlockSchema.nullable(),
});
export type Scene = z.infer<typeof sceneSchema>;

export const videoScriptSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    /** Shown on the title scene, e.g. the repository name. */
    subtitle: z.string().max(120),
    scenes: z.array(sceneSchema).min(2).max(10),
  })
  .superRefine((s, ctx) => {
    const total = s.scenes.reduce((n, sc) => n + words(sc.narration), 0);
    if (total > MAX_TOTAL_WORDS)
      ctx.addIssue({
        code: 'custom',
        message: `narration is ${total} words; keep it under ${MAX_TOTAL_WORDS}`,
      });
    s.scenes.forEach((sc, i) => {
      if (sc.kind === 'code' && !sc.code)
        ctx.addIssue({
          code: 'custom',
          path: ['scenes', i, 'code'],
          message: 'a code scene needs code',
        });
      if (sc.code?.highlight) {
        const [a, b] = sc.code.highlight;
        if (a > b || a < sc.code.startLine || b > sc.code.endLine)
          ctx.addIssue({
            code: 'custom',
            path: ['scenes', i, 'code', 'highlight'],
            message: 'highlight must be within the code lines',
          });
      }
    });
  });
export type VideoScript = z.infer<typeof videoScriptSchema>;

/** Timing of each scene in the finished video. */
export interface SceneTiming {
  index: number;
  heading: string;
  narration: string;
  startMs: number;
  endMs: number;
}

/** WebVTT captions from scene timings (one cue per sentence, spread over the scene by length). */
export function toWebVtt(timings: SceneTiming[]): string {
  const stamp = (ms: number) => {
    const t = Math.max(0, Math.round(ms));
    const h = Math.floor(t / 3_600_000);
    const m = Math.floor((t % 3_600_000) / 60_000);
    const s = Math.floor((t % 60_000) / 1000);
    const f = t % 1000;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(f).padStart(3, '0')}`;
  };
  const cues: string[] = [];
  for (const t of timings) {
    const sentences = t.narration
      .match(/[^.!?]+[.!?]*\s*/g)
      ?.map((x) => x.trim())
      .filter(Boolean) ?? [t.narration];
    const total = sentences.reduce((n, s) => n + s.length, 0) || 1;
    let at = t.startMs;
    for (const s of sentences) {
      const end = Math.min(t.endMs, at + ((t.endMs - t.startMs) * s.length) / total);
      cues.push(`${stamp(at)} --> ${stamp(end)}\n${s.replace(/-->/g, '→')}`);
      at = end;
    }
  }
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}
