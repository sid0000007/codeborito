import { videoScriptSchema } from '@app/video';
import { describe, expect, it } from 'vitest';
import type { LectureSpec } from '../lectures/spec';
import { fakeLlmProvider } from '../llm/fake';
import { fallbackScript, generateNarration, type NarrationCall } from './generate';

const lecture: LectureSpec = {
  title: 'HTTP routing',
  summary: 'How a request reaches the **right** handler in `express`.',
  objectives: ['a', 'b'],
  sections: [
    {
      heading: 'Routers',
      body: 'A router groups the todo routes. Each route maps a method and path to a handler. ```ts\nx\n```',
      code: {
        path: 'src/routes/todos.ts',
        startLine: 3,
        endLine: 6,
        language: 'TypeScript',
        content: 'a\nb\nc\nd',
        note: null,
      },
    },
    {
      heading: 'Mounting',
      body: 'The app mounts the router under /api. Requests outside it never reach it.',
      code: null,
    },
  ],
  takeaways: ['Routers group routes', 'Mount routers on the app'],
  quiz: [],
  sources: [{ path: 'src/routes/todos.ts', startLine: 3, endLine: 6, cited: true }],
};
const record = () => {
  const calls: NarrationCall[] = [];
  return { calls, onCall: async (c: NarrationCall) => void calls.push(c) };
};
const scene = (o: Record<string, unknown>) => ({
  kind: 'points',
  heading: 'H',
  narration: 'Three spoken words here.',
  bullets: [],
  section: null,
  highlightStart: null,
  highlightEnd: null,
  ...o,
});

describe('generateNarration', () => {
  it('builds code scenes from the lecture, never from the model', async () => {
    const answer = {
      scenes: [
        scene({ kind: 'title', heading: 'Follow a request' }),
        scene({
          kind: 'code',
          heading: 'The router',
          section: 0,
          highlightStart: 4,
          highlightEnd: 5,
        }),
        scene({ kind: 'summary', heading: 'Recap', bullets: ['Routers group routes'] }),
      ],
    };
    const out = await generateNarration(
      fakeLlmProvider([answer]),
      lecture,
      'acme/api',
      record().onCall,
    );
    expect(out).toMatchObject({ method: 'llm', attempts: 1 });
    expect(out.script.scenes[1]!.code).toEqual({
      path: 'src/routes/todos.ts',
      startLine: 3,
      endLine: 6,
      language: 'TypeScript',
      content: 'a\nb\nc\nd',
      highlight: [4, 5],
    });
    expect(out.script.subtitle).toBe('acme/api');
  });

  it('repairs once, then falls back to the deterministic script', async () => {
    const bad = {
      scenes: [
        scene({ kind: 'code', section: 1 }),
        scene({ kind: 'code', section: 0, highlightStart: 1, highlightEnd: 99 }),
      ],
    };
    const llm = fakeLlmProvider([bad, bad]);
    const { calls, onCall } = record();
    const out = await generateNarration(llm, lecture, 'acme/api', onCall);
    expect(out).toMatchObject({ method: 'fallback', attempts: 2 });
    expect(calls.map((c) => c.status)).toEqual(['rejected', 'rejected']);
    expect(llm.requests[1]!.user).toMatch(/must name a section that has code/);
    expect(llm.requests[1]!.user).toMatch(/highlight must be within/);
  });

  it('uses the deterministic script without an LLM', async () => {
    expect((await generateNarration(null, lecture, 'acme/api', record().onCall)).method).toBe(
      'fallback',
    );
  });
});

describe('fallbackScript', () => {
  it('is valid, spoken (no markdown or code fences) and shows section code', () => {
    const script = fallbackScript(lecture, 'acme/api');
    expect(videoScriptSchema.safeParse(script).success).toBe(true);
    expect(script.scenes.map((s) => s.kind)).toEqual(['title', 'code', 'points', 'summary']);
    for (const s of script.scenes) expect(s.narration).not.toMatch(/[`*#]/);
    expect(script.scenes[0]!.narration).toBe(
      'HTTP routing. How a request reaches the right handler in express.',
    );
  });

  it('stays within the word budget for long lectures', () => {
    const long = {
      ...lecture,
      sections: Array.from({ length: 9 }, (_, i) => ({
        ...lecture.sections[0]!,
        heading: `S${i}`,
        body: 'Words go here. '.repeat(80),
      })),
    };
    expect(videoScriptSchema.safeParse(fallbackScript(long, 'acme/api')).success).toBe(true);
  });
});
