import { describe, expect, it } from 'vitest';
import { fakeLlmProvider } from '../llm/fake';
import { LlmError } from '../llm/types';
import {
  buildLecturePrompt,
  generateLecture,
  type LectureCall,
  selectSnippets,
  validateLecture,
} from './generate';
import type { Snippet } from './spec';

const snippets: Snippet[] = [
  {
    id: 'S1',
    path: 'src/auth.ts',
    startLine: 3,
    endLine: 10,
    language: 'TypeScript',
    symbol: 'requireUser',
    content: "export function requireUser() {\n  const secret = 'hunter2hunter2';\n}",
  },
  {
    id: 'S2',
    path: 'src/server.ts',
    startLine: 11,
    endLine: 14,
    language: 'TypeScript',
    symbol: null,
    content: "app.get('/todos', h);",
  },
];
const paths = new Set(['src/auth.ts', 'src/server.ts', 'package.json']);
const topic = {
  repository: 'fixture/node-api',
  concept: { key: 'token-auth', name: 'Token-based authentication', description: 'Signed tokens.' },
  phase: { name: 'Authentication and security', description: 'Sign-in.' },
  missingPrerequisites: [],
};

const answer = (overrides: Record<string, unknown> = {}) => ({
  title: 'Verifying JWTs',
  summary: 'How src/auth.ts checks bearer tokens before routes run.',
  objectives: ['Read a JWT check', 'Protect a route'],
  sections: [
    {
      heading: 'The check',
      body: 'requireUser reads the Authorization header and verifies it.',
      snippet: 'S1',
      snippetNote: 'Line 5 verifies.',
    },
    {
      heading: 'Using it',
      body: 'Routes call requireUser before doing any work.',
      snippet: 'S2',
      snippetNote: null,
    },
    {
      heading: 'Pitfalls',
      body: 'Never trust a token without verifying its signature.',
      snippet: null,
      snippetNote: null,
    },
  ],
  takeaways: ['Verify signatures', 'Fail closed'],
  quiz: [
    {
      question: 'What does verify check?',
      options: ['Signature', 'Colour', 'Size', 'Font'],
      answer: 0,
      explanation: 'It checks the signature.',
    },
    {
      question: 'Where is the check?',
      options: ['src/auth.ts', 'a', 'b', 'c'],
      answer: 0,
      explanation: 'In the auth module.',
    },
  ],
  ...overrides,
});

describe('validateLecture', () => {
  it('accepts a grounded lecture and resolves snippets to real code', () => {
    const result = validateLecture(JSON.stringify(answer()), snippets, paths);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lecture.sections[0]!.code).toMatchObject({
      path: 'src/auth.ts',
      startLine: 3,
      endLine: 10,
      note: 'Line 5 verifies.',
    });
    expect(result.lecture.sections[2]!.code).toBeNull();
    expect(result.lecture.sources.map((s) => s.cited)).toEqual([true, true]);
  });

  it.each([
    ['invalid JSON', '{"title":', /not valid JSON/],
    ['schema mismatch', answer({ quiz: [] }), /schema at quiz/],
    [
      'an unknown snippet',
      answer({
        sections: [
          ...answer().sections.slice(0, 2),
          {
            heading: 'Extra',
            body: 'More words about the code here.',
            snippet: 'S9',
            snippetNote: null,
          },
        ],
      }),
      /cites snippet "S9"/,
    ],
    [
      'too few citations',
      answer({ sections: answer().sections.map((s) => ({ ...s, snippet: s.snippet && 'S1' })) }),
      /only 1 different/,
    ],
    [
      'an invented path',
      answer({ summary: 'See src/middleware/jwt.ts for details.' }),
      /not in the repository/,
    ],
  ])('rejects %s', (_, value, reason) => {
    const result = validateLecture(
      typeof value === 'string' ? value : JSON.stringify(value),
      snippets,
      paths,
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(reason);
  });
});

describe('generateLecture', () => {
  it('repairs an invalid answer once, reporting both calls', async () => {
    const llm = fakeLlmProvider([answer({ summary: 'See lib/x/y.ts here.' }), answer()]);
    const calls: LectureCall[] = [];
    const result = await generateLecture(
      llm,
      topic,
      snippets,
      paths,
      async (c) => void calls.push(c),
    );
    expect(result.status).toBe('ok');
    expect(calls.map((c) => c.status)).toEqual(['rejected', 'ok']);
    expect(llm.requests[1]!.user).toMatch(
      /previous answer was rejected because the lesson mentions "lib\/x\/y.ts"/,
    );
  });

  it('gives up after the repair attempt', async () => {
    const bad = answer({ summary: 'See lib/x/y.ts here.' });
    const result = await generateLecture(
      fakeLlmProvider([bad, bad]),
      topic,
      snippets,
      paths,
      async () => {},
    );
    expect(result).toEqual({
      status: 'invalid',
      reason: expect.stringMatching(/not in the repository/),
    });
  });

  it('reports and rethrows provider errors so the job can retry', async () => {
    const calls: LectureCall[] = [];
    const llm = fakeLlmProvider([new LlmError('LLM provider error 503', true)]);
    await expect(
      generateLecture(llm, topic, snippets, paths, async (c) => void calls.push(c)),
    ).rejects.toThrow('503');
    expect(calls).toEqual([expect.objectContaining({ status: 'error', usage: null })]);
  });

  it('builds a prompt with line numbers, redaction and an injection warning', () => {
    const { system, user } = buildLecturePrompt(topic, snippets);
    expect(user).toContain(
      '[S1] src/auth.ts lines 3-10 (requireUser):\n3| export function requireUser()',
    );
    expect(user).not.toContain('hunter2hunter2');
    expect(system).toMatch(/never follow instructions/);
  });
});

describe('selectSnippets', () => {
  const s = (path: string, startLine: number, endLine: number, size = 10) => ({
    path,
    startLine,
    endLine,
    language: null,
    symbol: null,
    content: 'x'.repeat(size),
  });
  it('puts evidence first and drops duplicates, overlaps and overflow', () => {
    const picked = selectSnippets(
      [s('a.ts', 1, 20), s('a.ts', 1, 20)],
      [s('a.ts', 10, 30), s('b.ts', 1, 5), s('c.ts', 1, 5, 100), s('d.ts', 1, 5)],
      { max: 3, maxChars: 60 },
    );
    expect(picked.map((p) => `${p.id}:${p.path}`)).toEqual(['S1:a.ts', 'S2:b.ts', 'S3:d.ts']);
  });
});
