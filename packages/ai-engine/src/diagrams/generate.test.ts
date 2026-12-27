import { parseMermaid } from '@app/diagram-engine';
import { describe, expect, it } from 'vitest';
import type { LectureSpec } from '../lectures/spec';
import { fakeLlmProvider } from '../llm/fake';
import { LlmError } from '../llm/types';
import { buildDiagramPrompt, generateDiagrams, type DiagramCall } from './generate';

const lecture: LectureSpec = {
  title: 'HTTP routing',
  summary: 'How requests reach handlers.',
  objectives: ['a', 'b'],
  sections: [
    {
      heading: 'The router',
      body: 'Routes map paths.',
      code: {
        path: 'src/app.ts',
        startLine: 1,
        endLine: 9,
        language: 'ts',
        content: 'x',
        note: null,
      },
    },
    {
      heading: 'Handlers',
      body: 'Handlers answer.',
      code: {
        path: 'src/todos.ts',
        startLine: 3,
        endLine: 20,
        language: 'ts',
        content: 'y',
        note: null,
      },
    },
    { heading: 'Recap', body: 'Done.', code: null },
  ],
  takeaways: ['t1', 't2'],
  quiz: [],
  sources: [
    { path: 'src/app.ts', startLine: 1, endLine: 9, cited: true },
    { path: 'src/todos.ts', startLine: 3, endLine: 20, cited: true },
  ],
};

const flow = {
  kind: 'flowchart',
  title: 'Request path',
  caption: 'A request enters the app and reaches the todo handler.',
  flowchart: {
    direction: 'LR',
    nodes: [
      { id: 'client', label: 'Client', shape: 'external', ref: null },
      { id: 'app', label: 'Express app', shape: 'box', ref: 'S1' },
      { id: 'todos', label: 'Todo handler', shape: 'box', ref: 'S2' },
    ],
    edges: [
      { from: 'client', to: 'app', label: 'GET /todos', style: 'solid' },
      { from: 'app', to: 'todos', label: null, style: 'solid' },
    ],
    groups: [],
  },
  sequence: null,
  er: null,
};
const seq = {
  kind: 'sequence',
  title: 'One request',
  caption: 'The order in which the pieces talk to each other.',
  flowchart: null,
  er: null,
  sequence: {
    participants: [
      { id: 'c', label: 'Client', type: 'actor', ref: null },
      { id: 'h', label: 'Handler', type: 'participant', ref: 'S2' },
    ],
    steps: [
      { from: 'c', to: 'h', label: 'GET /todos', kind: 'call' },
      { from: 'h', to: 'c', label: '200 JSON', kind: 'reply' },
    ],
  },
};

function recorder() {
  const calls: DiagramCall[] = [];
  return { calls, onCall: async (c: DiagramCall) => void calls.push(c) };
}

describe('generateDiagrams', () => {
  it('accepts valid diagrams, compiles them and resolves refs to code', async () => {
    const { calls, onCall } = recorder();
    const out = await generateDiagrams(
      fakeLlmProvider([{ diagrams: [flow, seq] }]),
      lecture,
      parseMermaid,
      onCall,
    );
    expect(out.attempts).toBe(1);
    expect(out.diagrams.map((d) => [d.kind, d.method])).toEqual([
      ['flowchart', 'llm'],
      ['sequence', 'llm'],
    ]);
    expect(out.diagrams[0]!.mermaid).toMatch(/^flowchart LR/);
    expect(out.diagrams[0]!.refs).toEqual([
      { label: 'Express app', path: 'src/app.ts', startLine: 1, endLine: 9 },
      { label: 'Todo handler', path: 'src/todos.ts', startLine: 3, endLine: 20 },
    ]);
    expect(calls.map((c) => c.status)).toEqual(['ok']);
  });

  it('keeps the valid diagram when another is broken', async () => {
    const broken = {
      ...seq,
      sequence: { ...seq.sequence, steps: [{ from: 'c', to: 'ghost', label: 'x', kind: 'call' }] },
    };
    const out = await generateDiagrams(
      fakeLlmProvider([{ diagrams: [flow, broken] }]),
      lecture,
      parseMermaid,
      recorder().onCall,
    );
    expect(out.diagrams).toHaveLength(1);
    expect(out.problems.join()).toContain('unknown participant "ghost"');
  });

  it('repairs with the reasons, then succeeds', async () => {
    const badRef = {
      ...flow,
      flowchart: {
        ...flow.flowchart,
        nodes: flow.flowchart.nodes.map((n) => ({ ...n, ref: n.ref && 'S7' })),
      },
    };
    const prompts: string[] = [];
    const llm = fakeLlmProvider([
      (req) => (prompts.push(req.user), { diagrams: [badRef] }),
      (req) => (prompts.push(req.user), 'not json'),
      (req) => (prompts.push(req.user), { diagrams: [flow] }),
    ]);
    const { calls, onCall } = recorder();
    const out = await generateDiagrams(llm, lecture, parseMermaid, onCall);
    expect(out.attempts).toBe(3);
    expect(out.diagrams[0]!.method).toBe('llm');
    expect(prompts[1]).toContain('unknown source ref "S7"');
    expect(prompts[2]).toContain('not valid JSON');
    expect(calls.map((c) => c.status)).toEqual(['rejected', 'rejected', 'ok']);
  });

  it('falls back to the code map after two failed repairs, and without an LLM', async () => {
    const out = await generateDiagrams(
      fakeLlmProvider(['{}', '{}', '{}']),
      lecture,
      parseMermaid,
      recorder().onCall,
    );
    expect(out.attempts).toBe(3);
    expect(out.diagrams).toHaveLength(1);
    expect(out.diagrams[0]!.method).toBe('fallback');
    expect(out.diagrams[0]!.refs.map((r) => r.path)).toEqual(['src/app.ts', 'src/todos.ts']);
    const none = await generateDiagrams(null, lecture, parseMermaid, recorder().onCall);
    expect(none.diagrams[0]!.method).toBe('fallback');
  });

  it('rejects diagrams Mermaid cannot parse', async () => {
    const parse = async () => ({ ok: false as const, error: 'boom' });
    await expect(
      generateDiagrams(
        fakeLlmProvider([{ diagrams: [flow] }, { diagrams: [flow] }, { diagrams: [flow] }]),
        lecture,
        parse,
        recorder().onCall,
      ),
    ).rejects.toThrow(/code map failed/);
  });

  it('rethrows provider errors after recording them', async () => {
    const { calls, onCall } = recorder();
    const llm = fakeLlmProvider([new LlmError('rate limited', true)]);
    await expect(generateDiagrams(llm, lecture, parseMermaid, onCall)).rejects.toThrow(
      'rate limited',
    );
    expect(calls[0]!.status).toBe('error');
  });

  it('lists the sources by id in the prompt', () => {
    expect(buildDiagramPrompt(lecture).user).toContain('S2: src/todos.ts:3-20');
  });
});
